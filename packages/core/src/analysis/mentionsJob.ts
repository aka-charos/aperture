/**
 * The job that reads each stored analysis once for the works and people it
 * names (`link-analysis-mentions`), resolves them, and stores the result for
 * the analysis routes to lay as links. The rules are pure and live beside it:
 * `./mentionExtraction.ts` (prompt, checks), `./workResolution.ts` (where a
 * mention links), `./mentionsPending.ts` (what is due). Evidence: F-213.
 *
 * One model call per analysis, on the Analysis links role (Text Generation
 * while that is unset), with reasoning at the weakest the model offers unless
 * the role says otherwise (`./mentionsWriter.ts`). Measured on DeepSeek V4.1
 * Flash: about $0.002 an analysis at reasoning `low`, $0.0004 at `none`.
 *
 * Library lookups and TMDb are code, not the model. A mention TMDb could not
 * be asked about is stored unlinked with `retry`, and every run first tries
 * those again (`refreshStoredMentions`, oldest checked first), without a model
 * call. A TMDb title the library gains later needs nothing from the job: the
 * read links the library copy (`./mentionsLoad.ts`).
 */

import { generateObject, generateText } from 'ai'
import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { callUnlessStopped } from '../lib/streamStall.js'
import { getMentionsWriter, type MentionsWriter } from './mentionsWriter.js'
import { mentionsRoleLabel, type MentionsRole } from './mentionsWriterRules.js'
import { parseModelJson } from '../lib/modelJson.js'
import { describeAiError } from '../lib/aiErrors.js'
import { searchTmdbTitles, tmdbTitleMakers } from '../tmdb/titleSearch.js'
import { analysisSourceSql } from '../translation/pending.js'
import {
  EXTRACTION_PROMPT_VERSION,
  ExtractionAnswerSchema,
  checkMentions,
  extractionPrompt,
  readExtraction,
  textFallbackAfter,
  withoutFactlessRepeats,
  type ExtractedMention,
  type ExtractionSubject,
} from './mentionExtraction.js'
import { pendingMentionsSql, storeFailureSql, titleMakersSql } from './mentionsPending.js'
import {
  buildPersonIndex,
  chooseTmdbWork,
  decideLibraryWork,
  lookupNames,
  mediaTypeOfKind,
  resolveMentionedPerson,
  type CreditedPerson,
  type LibraryCandidate,
  type PersonIndex,
  type ResolvedMention,
  type TmdbCandidate,
  type WorkMediaType,
} from './workResolution.js'

const logger = createChildLogger('analysis-mentions-job')

export const DEFAULT_MAX_MENTION_TITLES_PER_RUN = 200
/** Five failed reads in a row is a provider problem, not five titles: the run stops. */
const CONSECUTIVE_FAILURE_LIMIT = 5
/** Calls in flight at once. */
const CONCURRENCY = 4
/**
 * The longest one analysis may take, both ways of asking and every retry
 * included. A slow free model took over four minutes a call; past this it is
 * not going to answer, and without a limit it held the job for good.
 */
const READ_DEADLINE_MS = 10 * 60_000
/** Stored rows the refresh pass revisits per run, the longest unchecked first. */
const REFRESH_ROWS_PER_RUN = 200
/** Rows in a row whose every retry failed again: TMDb is not answering, so the refresh stops for this run. */
const REFRESH_FAILURE_LIMIT = 5
/** TMDb results whose makers are asked for, per name searched. */
const TMDB_CANDIDATES = 4

export interface MentionsJobOptions {
  maxTitles?: number
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void
  onProgress?: (progress: { processed: number; total: number; current?: string }) => void
  shouldCancel?: () => boolean
}

export interface MentionsJobResult {
  read: number
  failed: number
  libraryWorks: number
  externalWorks: number
  people: number
  refreshed: number
  cancelled: boolean
  stopped: boolean
  /** The role the run read with; absent when it stopped before choosing one. */
  role?: MentionsRole
}

/** An analysis due for a read, with what the prompt and the checks need to know about its title. */
export interface PendingRow {
  media_type: 'movie' | 'series'
  media_id: string
  text: string
  hash: string
  title: string
  original_title: string | null
  year: number | null
  makers: string[] | null
}

async function pendingAnalyses(limit: number): Promise<PendingRow[]> {
  const result = await query<PendingRow>(pendingMentionsSql(), [EXTRACTION_PROMPT_VERSION, limit])
  return result.rows
}

// ---------------------------------------------------------------- the model

async function extract(
  writer: MentionsWriter,
  subject: ExtractionSubject,
  text: string,
  abortSignal: AbortSignal
): Promise<ExtractedMention[]> {
  const prompt = extractionPrompt(subject, text)
  const common = {
    model: writer.model,
    providerOptions: writer.providerOptions,
    maxOutputTokens: 8000,
    maxRetries: 2,
  }
  try {
    const { object } = await generateObject({ ...common, abortSignal, schema: ExtractionAnswerSchema, prompt })
    return readExtraction(object)
  } catch (structuredError) {
    // A model that cannot answer to a schema still answers JSON as text. A
    // provider that refused the call (a key, quota, an outage) would refuse
    // the second one too, and bill it where it answers. Nor after a Stop.
    if (abortSignal.aborted || !textFallbackAfter(describeAiError(structuredError))) throw structuredError
    const { text: answer, finishReason } = await generateText({ ...common, abortSignal, prompt })
    if (finishReason === 'length') throw new Error('The answer was cut off at the output limit')
    const cleaned = answer.replace(/^\s*```(?:json)?\s*/i, '').replace(/```\s*$/, '')
    try {
      return readExtraction(parseModelJson(cleaned))
    } catch {
      throw structuredError
    }
  }
}

// ---------------------------------------------------------------- the library

async function libraryCandidates(
  mentions: readonly ExtractedMention[]
): Promise<Map<string, LibraryCandidate[]>> {
  const byName = new Map<string, LibraryCandidate[]>()
  for (const mediaType of ['movie', 'series'] as const) {
    const names = [
      ...new Set(
        mentions.filter((m) => mediaTypeOfKind(m.kind) === mediaType).flatMap(lookupNames)
      ),
    ]
    if (names.length === 0) continue
    const table = mediaType === 'movie' ? 'movies' : 'series'
    const makers = titleMakersSql(mediaType, 't')
    const rows = await query<{
      name: string
      id: string
      title: string
      year: number | null
      makers: string[] | null
      tmdb_id: string | null
    }>(
      `SELECT c.name, t.id::text AS id, t.title, t.year, ${makers} AS makers, t.tmdb_id
         FROM unnest($1::text[]) AS c(name)
         JOIN ${table} t
           ON t.title_search_key = aperture_search_key(c.name)
           OR t.original_title_search_key = aperture_search_key(c.name)
        ORDER BY t.created_at, t.id`,
      [names]
    )
    for (const row of rows.rows) {
      const key = `${mediaType}\u0000${row.name}`
      if (!byName.has(key)) byName.set(key, [])
      byName.get(key)!.push({
        mediaType,
        id: row.id,
        title: row.title,
        year: row.year,
        makers: row.makers ?? [],
        tmdbId: tmdbIdOf(row.tmdb_id),
      })
    }
  }
  return byName
}

const tmdbIdOf = (value: string | null): number | null => {
  const id = Number.parseInt(String(value ?? ''), 10)
  return Number.isInteger(id) && id > 0 ? id : null
}

/**
 * The library title TMDb's id stands for, when the library holds it: the
 * oldest copy, with the TMDb id that lets the read pick the copy each viewer
 * may open (`./mentionsLoad.ts`).
 */
async function libraryByTmdbId(
  mediaType: WorkMediaType,
  tmdbId: number
): Promise<{ id: string; title: string; year: number | null } | null> {
  const rows = await query<{ id: string; title: string; year: number | null }>(
    `SELECT id::text AS id, title, year FROM ${mediaType === 'movie' ? 'movies' : 'series'}
      WHERE tmdb_id = $1 ORDER BY created_at, id LIMIT 1`,
    [String(tmdbId)]
  )
  return rows.rows[0] ?? null
}

let personIndex: Promise<PersonIndex> | null = null

/**
 * Every credited name with every title crediting it, read once per run. All of
 * them: the read links a person only when the viewer may open one of these,
 * so a sample loses the link for anyone whose libraries hold none of it.
 */
function loadPersonIndex(): Promise<PersonIndex> {
  personIndex ??= query<CreditedPerson>(
    `WITH credits AS (
       SELECT 'movie:' || m.id AS ref, unnest(COALESCE(m.directors, '{}') || COALESCE(m.writers, '{}')
              || COALESCE(m.cinematographers, '{}') || COALESCE(m.composers, '{}') || COALESCE(m.editors, '{}')) AS name
         FROM movies m
       UNION ALL
       SELECT 'movie:' || m.id, a->>'name'
         FROM movies m, jsonb_array_elements(CASE WHEN jsonb_typeof(m.actors) = 'array' THEN m.actors ELSE '[]'::jsonb END) a
       UNION ALL
       SELECT 'series:' || s.id, unnest(COALESCE(NULLIF(s.directors, '{}'), s.tmdb_creators, '{}') || COALESCE(s.writers, '{}'))
         FROM series s
       UNION ALL
       SELECT 'series:' || s.id, a->>'name'
         FROM series s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.actors) = 'array' THEN s.actors ELSE '[]'::jsonb END) a
     )
     SELECT min(name) AS name, array_agg(DISTINCT ref) AS refs
       FROM credits
      WHERE name IS NOT NULL AND btrim(name) <> ''
      GROUP BY lower(name)`
  ).then((rows) => buildPersonIndex(rows.rows))
  personIndex.catch(() => {
    personIndex = null
  })
  return personIndex
}

// ---------------------------------------------------------------- TMDb

/** TMDb's title for a work mention the library lacks: chosen, none, or not asked (failed). */
async function resolveOnTmdb(
  mention: ExtractedMention
): Promise<{ target: ResolvedMention['target']; why: string; retry?: boolean }> {
  const mediaType = mediaTypeOfKind(mention.kind)
  if (!mediaType) return { target: null, why: 'kind not linked' }
  if (!mention.maker)
    return { target: null, why: 'not in the library, and no maker to check TMDb against' }
  const seen = new Map<number, TmdbCandidate>()
  const asked = new Set<number>()
  let failed = false
  for (const name of lookupNames(mention)) {
    const found = await searchTmdbTitles(mediaType, name, mention.year)
    if (found.status === 'failed') {
      failed = true
      continue
    }
    if (found.status !== 'ok') continue
    const fresh = found.data.slice(0, TMDB_CANDIDATES).filter((result) => !asked.has(result.tmdbId))
    for (const result of fresh) asked.add(result.tmdbId)
    const makers = await Promise.all(fresh.map((result) => tmdbTitleMakers(mediaType, result.tmdbId)))
    fresh.forEach((result, i) => {
      const answer = makers[i]
      // Withdrawn since the search listed it: not a candidate, and nothing to ask again.
      if (answer.status === 'not_found') return
      seen.set(result.tmdbId, { ...result, makers: answer.status === 'ok' ? answer.data : null })
    })
  }
  const chosen = chooseTmdbWork(mention, [...seen.values()])
  if (!chosen) {
    if (failed || [...seen.values()].some((c) => c.makers === null))
      return { target: null, why: 'TMDb could not be asked', retry: true }
    return { target: null, why: 'no TMDb title by that maker' }
  }
  const held = await libraryByTmdbId(mediaType, chosen.candidate.tmdbId)
  if (held) {
    return {
      target: {
        kind: 'title',
        mediaType,
        id: held.id,
        label: held.title,
        year: held.year,
        tmdbId: chosen.candidate.tmdbId,
      },
      why: `${chosen.why}, held under its TMDb id`,
    }
  }
  return {
    target: {
      kind: 'external',
      mediaType,
      tmdbId: chosen.candidate.tmdbId,
      label: chosen.candidate.title,
      year: chosen.candidate.year,
    },
    why: chosen.why,
  }
}

// ---------------------------------------------------------------- one analysis

/**
 * One analysis's mentions checked against its text and resolved: the whole
 * step after the model call. Exported for the read-only replay a change to
 * the rules is measured with (F-213).
 */
export async function resolveAnalysisMentions(
  row: Pick<PendingRow, 'media_type' | 'text' | 'title' | 'original_title' | 'year' | 'makers'>,
  mentions: readonly ExtractedMention[]
): Promise<ResolvedMention[]> {
  const subject: ExtractionSubject = {
    mediaType: row.media_type,
    title: row.title,
    originalTitle: row.original_title,
    year: row.year,
    makers: row.makers ?? [],
  }
  const checked = checkMentions(row.text, subject, withoutFactlessRepeats(mentions))
  const kept = checked.filter((m) => m.check === 'kept')
  const candidates = await libraryCandidates(kept)
  const people = kept.some((m) => m.kind === 'person') ? await loadPersonIndex() : null

  const resolved: ResolvedMention[] = []
  for (const mention of checked) {
    const { check, ...plain } = mention
    if (check !== 'kept') {
      resolved.push({ ...plain, target: null, why: check })
      continue
    }
    if (mention.kind === 'person') {
      const person = people ? resolveMentionedPerson(mention, people) : null
      resolved.push({
        ...plain,
        target: person ? { kind: 'person', name: person.name, refs: person.refs } : null,
        why: person ? 'credited in the library' : 'not credited in the library',
      })
      continue
    }
    const mediaType = mediaTypeOfKind(mention.kind)
    if (!mediaType) {
      resolved.push({ ...plain, target: null, why: 'kind not linked' })
      continue
    }
    const pool = lookupNames(mention).flatMap(
      (name) => candidates.get(`${mediaType}\u0000${name}`) ?? []
    )
    const decision = decideLibraryWork(mention, pool)
    if (decision.decision === 'library') {
      const { candidate } = decision
      resolved.push({
        ...plain,
        target: {
          kind: 'title',
          mediaType,
          id: candidate.id,
          label: candidate.title,
          year: candidate.year,
          ...(candidate.tmdbId != null ? { tmdbId: candidate.tmdbId } : {}),
        },
        why: decision.why,
      })
    } else if (decision.decision === 'ambiguous') {
      resolved.push({ ...plain, target: null, why: decision.why })
    } else {
      resolved.push({ ...plain, ...(await resolveOnTmdb(mention)) })
    }
  }
  return resolved
}

async function storeRead(
  row: PendingRow,
  mentions: ResolvedMention[],
  model: string
): Promise<void> {
  await query(
    `INSERT INTO title_analysis_mentions (media_type, media_id, source_hash, prompt_version, mentions, model, failed_at, failure, attempts, extracted_at, checked_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NULL, NULL, 0, NOW(), NOW())
     ON CONFLICT (media_type, media_id) DO UPDATE SET
       source_hash = EXCLUDED.source_hash, prompt_version = EXCLUDED.prompt_version, mentions = EXCLUDED.mentions,
       model = EXCLUDED.model, failed_at = NULL, failure = NULL, attempts = 0, extracted_at = NOW(), checked_at = NOW()`,
    [
      row.media_type,
      row.media_id,
      row.hash,
      EXTRACTION_PROMPT_VERSION,
      JSON.stringify(mentions),
      model,
    ]
  )
}

async function storeFailure(row: PendingRow, failure: string, model: string): Promise<void> {
  await query(storeFailureSql(), [
    row.media_type,
    row.media_id,
    row.hash,
    EXTRACTION_PROMPT_VERSION,
    model,
    failure.slice(0, 500),
  ])
}

// ---------------------------------------------------------------- refresh

/**
 * Stored rows whose mentions TMDb could not be asked about, asked again
 * without a model call. Only rows read from the analysis as it stands (a stale
 * row is read again anyway), the longest unchecked first: every visit stamps
 * `checked_at`, so the same rows never hold the head of the queue. Stops for
 * the run once TMDb keeps failing. Returns how many rows changed.
 */
export async function refreshStoredMentions(
  shouldCancel: () => boolean = () => false
): Promise<number> {
  const rows = await query<{ media_type: string; media_id: string; mentions: ResolvedMention[] }>(
    `SELECT m.media_type, m.media_id::text AS media_id, m.mentions
       FROM title_analysis_mentions m
       JOIN title_analysis ta ON ta.media_type = m.media_type AND ta.media_id = m.media_id
      WHERE m.mentions @> '[{"retry": true}]'::jsonb
        AND m.prompt_version = $2
        AND m.source_hash = md5(${analysisSourceSql('ta')})
      ORDER BY m.checked_at, m.media_id
      LIMIT $1`,
    [REFRESH_ROWS_PER_RUN, EXTRACTION_PROMPT_VERSION]
  )
  let changed = 0
  let failingRows = 0
  for (const row of rows.rows) {
    if (shouldCancel() || failingRows >= REFRESH_FAILURE_LIMIT) break
    let answered = false
    const next: ResolvedMention[] = []
    for (const mention of row.mentions) {
      if (!mention.retry) {
        next.push(mention)
        continue
      }
      const again = await resolveOnTmdb(mention)
      // `retry: undefined` drops the key when the row is written.
      next.push({ ...mention, ...again, retry: again.retry })
      answered = answered || !again.retry
    }
    failingRows = answered ? 0 : failingRows + 1
    await query(
      `UPDATE title_analysis_mentions
          SET mentions = CASE WHEN $3 THEN $4::jsonb ELSE mentions END, checked_at = NOW()
        WHERE media_type = $1 AND media_id = $2`,
      [row.media_type, row.media_id, answered, JSON.stringify(next)]
    )
    if (answered) changed += 1
  }
  return changed
}

/** Rows whose analysis is gone (deleted, or its title removed with it): nothing reads them again. */
async function removeOrphanedRows(): Promise<number> {
  const result = await query(
    `DELETE FROM title_analysis_mentions m
      WHERE NOT EXISTS (SELECT 1 FROM title_analysis ta WHERE ta.media_type = m.media_type AND ta.media_id = m.media_id)`
  )
  return result.rowCount ?? 0
}

// ---------------------------------------------------------------- the run

export async function linkAnalysisMentions(
  options: MentionsJobOptions = {}
): Promise<MentionsJobResult> {
  const log = options.onLog ?? (() => undefined)
  const shouldCancel = options.shouldCancel ?? (() => false)
  const result: MentionsJobResult = {
    read: 0,
    failed: 0,
    libraryWorks: 0,
    externalWorks: 0,
    people: 0,
    refreshed: 0,
    cancelled: false,
    stopped: false,
  }
  personIndex = null

  const orphans = await removeOrphanedRows()
  if (orphans > 0) log('info', `Removed ${orphans} stored reads whose analysis no longer exists`)
  result.refreshed = await refreshStoredMentions(shouldCancel)
  if (result.refreshed > 0)
    log('info', `Updated ${result.refreshed} stored analyses without a model call (TMDb asked again)`)

  const writer = await getMentionsWriter()
  result.role = writer.role
  const model = `${writer.provider}:${writer.modelId}`
  const pending = await pendingAnalyses(
    Math.max(1, options.maxTitles ?? DEFAULT_MAX_MENTION_TITLES_PER_RUN)
  )
  const notes = [
    writer.effort ? `reasoning ${writer.effort}` : 'no reasoning level sent: none is listed for this model',
    writer.role === 'textGeneration' ? 'borrowed from Text Generation: Analysis links is not set' : null,
  ].filter(Boolean)
  log(
    'info',
    `${pending.length} analyses to read with ${model}${notes.length ? ` (${notes.join('; ')})` : ''}`
  )

  let next = 0
  let done = 0
  let consecutiveFailures = 0
  const worker = async () => {
    while (next < pending.length) {
      if (shouldCancel()) {
        result.cancelled = true
        return
      }
      if (result.stopped) return
      const row = pending[next++]
      const label = `${row.title}${row.year ? ` (${row.year})` : ''}`
      try {
        const subject: ExtractionSubject = {
          mediaType: row.media_type,
          title: row.title,
          originalTitle: row.original_title,
          year: row.year,
          makers: row.makers ?? [],
        }
        const mentions = await callUnlessStopped(
          { deadlineMs: READ_DEADLINE_MS, shouldCancel },
          (signal) => extract(writer, subject, row.text, signal)
        )
        const resolved = await resolveAnalysisMentions(row, mentions)
        await storeRead(row, resolved, model)
        consecutiveFailures = 0
        result.read += 1
        const library = resolved.filter((m) => m.target?.kind === 'title').length
        const external = resolved.filter((m) => m.target?.kind === 'external').length
        const people = resolved.filter((m) => m.target?.kind === 'person').length
        result.libraryWorks += library
        result.externalWorks += external
        result.people += people
        log(
          'info',
          `${label}: ${mentions.length} mentions; ${library} library titles, ${external} on TMDb, ${people} people`
        )
      } catch (err) {
        // Stop ended the call. That says nothing about the analysis: it stays due.
        if (shouldCancel()) {
          result.cancelled = true
          return
        }
        result.failed += 1
        consecutiveFailures += 1
        const described = describeAiError(err)
        const message = err instanceof Error ? err.message : String(err)
        logger.warn(
          { ...described, mediaType: row.media_type, mediaId: row.media_id },
          'Analysis mentions read failed'
        )
        log('warn', `${label}: could not be read (${message.slice(0, 160)})`)
        await storeFailure(row, message, model).catch((storeErr) =>
          logger.warn({ err: storeErr }, 'Could not record a failed mentions read')
        )
        if (consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT && !result.stopped) {
          result.stopped = true
          log(
            'error',
            `${CONSECUTIVE_FAILURE_LIMIT} reads failed in a row; stopping (check ${mentionsRoleLabel(writer.role)} in Admin > AI)`
          )
        }
      } finally {
        done += 1
        options.onProgress?.({ processed: done, total: pending.length, current: label })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, worker))
  personIndex = null
  return result
}
