/**
 * The job that reads each stored analysis once for the works and people it
 * names (`link-analysis-mentions`), resolves them, and stores the result for
 * the analysis routes to lay as links. The rules are pure and live beside it:
 * `./mentionExtraction.ts` (prompt, checks), `./workResolution.ts` (where a
 * mention links), `./mentionsPending.ts` (what is due). Evidence: F-213.
 *
 * One model call per analysis, on the Text Generation role at the short-text
 * reasoning setting (`getShortTextWriter`): extraction needs no deep thinking,
 * and the role's own setting would bill a long scratchpad on every call.
 * Measured on 50 analyses: about $0.002 and 15 s each.
 *
 * Library lookups and TMDb are code, not the model. A mention TMDb could not
 * be asked about is stored unlinked with `retry`, and every run first tries
 * those again, along with TMDb titles that may have entered the library since
 * (`refreshStoredMentions`): neither costs a model call.
 */

import { generateObject, generateText } from 'ai'
import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { getShortTextWriter, type ShortTextWriter } from '../lib/shortText.js'
import { parseModelJson } from '../lib/modelJson.js'
import { describeAiError } from '../lib/aiErrors.js'
import { searchTmdbTitles, tmdbTitleMakers } from '../tmdb/titleSearch.js'
import {
  EXTRACTION_PROMPT_VERSION,
  ExtractionAnswerSchema,
  checkMentions,
  extractionPrompt,
  readExtraction,
  type ExtractedMention,
  type ExtractionSubject,
} from './mentionExtraction.js'
import { pendingMentionsSql, titleMakersSql } from './mentionsPending.js'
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
/** Stored rows the refresh pass revisits per run. */
const REFRESH_ROWS_PER_RUN = 500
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
  writer: ShortTextWriter,
  subject: ExtractionSubject,
  text: string
): Promise<ExtractedMention[]> {
  const prompt = extractionPrompt(subject, text)
  const common = {
    model: writer.model,
    providerOptions: writer.providerOptions,
    maxOutputTokens: 8000,
    maxRetries: 2,
  }
  try {
    const { object } = await generateObject({ ...common, schema: ExtractionAnswerSchema, prompt })
    return readExtraction(object)
  } catch (structuredError) {
    // A model that cannot answer to a schema still answers JSON as text.
    const { text: answer, finishReason } = await generateText({ ...common, prompt })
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
    }>(
      `SELECT c.name, t.id::text AS id, t.title, t.year, ${makers} AS makers
         FROM unnest($1::text[]) AS c(name)
         JOIN ${table} t
           ON t.title_search_key = aperture_search_key(c.name)
           OR t.original_title_search_key = aperture_search_key(c.name)`,
      [names]
    )
    for (const row of rows.rows) {
      const key = `${mediaType}\u0000${row.name}`
      if (!byName.has(key)) byName.set(key, [])
      byName
        .get(key)!
        .push({ mediaType, id: row.id, title: row.title, year: row.year, makers: row.makers ?? [] })
    }
  }
  return byName
}

/** The library title TMDb's id stands for, when the library holds exactly one. */
async function libraryByTmdbId(
  mediaType: WorkMediaType,
  tmdbId: number
): Promise<{ id: string; title: string; year: number | null } | null> {
  const rows = await query<{ id: string; title: string; year: number | null }>(
    `SELECT id::text AS id, title, year FROM ${mediaType === 'movie' ? 'movies' : 'series'} WHERE tmdb_id = $1 LIMIT 2`,
    [String(tmdbId)]
  )
  return rows.rows.length === 1 ? rows.rows[0] : null
}

let personIndex: Promise<PersonIndex> | null = null

/** Every credited name with a few titles crediting it, read once per run. */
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
     SELECT min(name) AS name, (array_agg(DISTINCT ref))[1:5] AS refs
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
  let failed = false
  for (const name of lookupNames(mention)) {
    const found = await searchTmdbTitles(mediaType, name, mention.year)
    if (found.status === 'failed') {
      failed = true
      continue
    }
    if (found.status !== 'ok') continue
    for (const result of found.data.slice(0, TMDB_CANDIDATES)) {
      if (seen.has(result.tmdbId)) continue
      seen.set(result.tmdbId, {
        ...result,
        makers: await tmdbTitleMakers(mediaType, result.tmdbId),
      })
    }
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
      target: { kind: 'title', mediaType, id: held.id, label: held.title, year: held.year },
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
  const checked = checkMentions(row.text, subject, mentions)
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
    `INSERT INTO title_analysis_mentions (media_type, media_id, source_hash, prompt_version, mentions, model, failed_at, failure, attempts, extracted_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NULL, NULL, 0, NOW())
     ON CONFLICT (media_type, media_id) DO UPDATE SET
       source_hash = EXCLUDED.source_hash, prompt_version = EXCLUDED.prompt_version, mentions = EXCLUDED.mentions,
       model = EXCLUDED.model, failed_at = NULL, failure = NULL, attempts = 0, extracted_at = NOW()`,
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
  await query(
    `INSERT INTO title_analysis_mentions (media_type, media_id, source_hash, prompt_version, mentions, model, failed_at, failure, attempts)
     VALUES ($1, $2, $3, $4, NULL, $5, NOW(), $6, 1)
     ON CONFLICT (media_type, media_id) DO UPDATE SET
       source_hash = EXCLUDED.source_hash, prompt_version = EXCLUDED.prompt_version, mentions = NULL,
       model = EXCLUDED.model, failed_at = NOW(), failure = EXCLUDED.failure,
       attempts = title_analysis_mentions.attempts + 1`,
    [
      row.media_type,
      row.media_id,
      row.hash,
      EXTRACTION_PROMPT_VERSION,
      model,
      failure.slice(0, 500),
    ]
  )
}

// ---------------------------------------------------------------- refresh

/**
 * Stored rows revisited without a model call: mentions TMDb could not be asked
 * about are asked again, and TMDb titles the library has gained since become
 * library titles. Returns how many rows changed.
 */
export async function refreshStoredMentions(
  shouldCancel: () => boolean = () => false
): Promise<number> {
  const rows = await query<{ media_type: string; media_id: string; mentions: ResolvedMention[] }>(
    `SELECT media_type, media_id::text AS media_id, mentions FROM title_analysis_mentions
      WHERE mentions @> '[{"retry": true}]'::jsonb OR mentions @> '[{"target": {"kind": "external"}}]'::jsonb
      ORDER BY extracted_at
      LIMIT $1`,
    [REFRESH_ROWS_PER_RUN]
  )
  let changed = 0
  for (const row of rows.rows) {
    if (shouldCancel()) break
    let touched = false
    const next: ResolvedMention[] = []
    for (const mention of row.mentions) {
      if (mention.retry) {
        const again = await resolveOnTmdb(mention)
        next.push({ ...mention, ...again, retry: again.retry })
        touched = touched || !again.retry
        continue
      }
      if (mention.target?.kind === 'external') {
        const held = await libraryByTmdbId(mention.target.mediaType, mention.target.tmdbId)
        if (held) {
          next.push({
            ...mention,
            target: {
              kind: 'title',
              mediaType: mention.target.mediaType,
              id: held.id,
              label: held.title,
              year: held.year,
            },
            why: `${mention.why}; now in the library`,
          })
          touched = true
          continue
        }
      }
      next.push(mention)
    }
    if (!touched) continue
    await query(
      `UPDATE title_analysis_mentions SET mentions = $3::jsonb WHERE media_type = $1 AND media_id = $2`,
      [row.media_type, row.media_id, JSON.stringify(next)]
    )
    changed += 1
  }
  return changed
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

  result.refreshed = await refreshStoredMentions(shouldCancel)
  if (result.refreshed > 0)
    log(
      'info',
      `Updated ${result.refreshed} stored analyses without a model call (TMDb asked again, or titles now in the library)`
    )

  const writer = await getShortTextWriter()
  const model = `${writer.provider}:${writer.modelId}`
  const pending = await pendingAnalyses(
    Math.max(1, options.maxTitles ?? DEFAULT_MAX_MENTION_TITLES_PER_RUN)
  )
  log(
    'info',
    `${pending.length} analyses to read with ${model}${writer.effort ? ` (reasoning ${writer.effort})` : ''}`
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
        const mentions = await extract(
          writer,
          {
            mediaType: row.media_type,
            title: row.title,
            originalTitle: row.original_title,
            year: row.year,
            makers: row.makers ?? [],
          },
          row.text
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
            `${CONSECUTIVE_FAILURE_LIMIT} reads failed in a row; stopping (check the Text Generation role in Settings > AI)`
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
