/**
 * The people an analysis names, for one viewer: the reads behind
 * `./personLinks.ts`, which decides the matches.
 *
 * Two sources. The title's own credits and its cast's characters come from its
 * row, read inside the viewer's scope (`loadAnalysisTitlePeople`, which is
 * therefore also the analysis routes' answer to "may this viewer open the
 * title at all"). Other library people come from the Trails credits index,
 * narrowed to the same scope, so a person is linked only while a title of
 * theirs is one the viewer can open; that index is never waited for
 * (`viewIfBuilt`): a scope's first read after a restart or an hourly rebuild
 * links only the title's own credits.
 *
 * LINKING NEVER THROWS. People links decorate an analysis; a failure returns
 * the sections exactly as they came, with no links, and the reader keeps the
 * text.
 */

import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { libraryScopeKey, libraryScopeSql, type LibraryScope } from '../lib/libraryScope.js'
import { concurrencyLimit } from '../lib/asyncCache.js'
import { normalizePersonNameKey } from '../tmdb/person.js'
import { personInView, viewFor, viewIfBuilt } from '../trails/index.js'
import { linkSections, type PersonLinkContext } from './personLinks.js'
import { attachLinks, type AnalysisLink, type StripItem, type VisibleMention } from './mentionLinks.js'
import { EXTRACTION_PROMPT_VERSION, OLDEST_SHOWN_PROMPT_VERSION } from './mentionExtraction.js'
import { loadAnalysisMentions } from './mentionsLoad.js'
import { unshownReadsSql } from './mentionsPending.js'
import type { ParagraphMap } from './paragraphMap.js'
import { buildAnalysisSegments, type AnalysisSegment } from './segments.js'

const logger = createChildLogger('analysis-person-links')

/** A section of the analysis as the panel receives it. */
export interface LinkedAnalysisSegment extends AnalysisSegment {
  /**
   * What the section names, first mention of each, as ranges within `text`:
   * people found by rule (phase 1) and the works and people the stored
   * mentions add (`./mentionsLoad.ts`).
   */
  links: AnalysisLink[]
  /**
   * The people of the ORIGINAL section this one renders (for a translation,
   * the original's section in the same place, or the whole original when the
   * two are cut differently). Kept for an older panel; `strip` supersedes it.
   */
  people: string[]
  /** People and works, the same way: the strip the panel shows under a translation. */
  strip: StripItem[]
}

export interface LinkedAnalysis {
  original: LinkedAnalysisSegment[]
  translation: LinkedAnalysisSegment[] | null
}

/** The title's credits and the characters its cast plays, as stored. */
export type AnalysisTitlePeople = Pick<PersonLinkContext, 'credits' | 'characters'>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `actors` is a JSONB list of `{ name, role }`; anything else reads as no cast. */
const CAST = (alias: string) =>
  `CASE WHEN jsonb_typeof(${alias}.actors) = 'array' THEN ${alias}.actors ELSE '[]'::jsonb END`

/** The characters played in the analysed title `alias` (a `title_analysis` row) names. */
export function charactersSql(alias: string): string {
  return `ARRAY(
                SELECT a->>'role'
                  FROM (SELECT actors FROM movies WHERE ${alias}.media_type = 'movie' AND id = ${alias}.media_id
                        UNION ALL
                        SELECT actors FROM series WHERE ${alias}.media_type = 'series' AND id = ${alias}.media_id) t,
                       jsonb_array_elements(${CAST('t')}) a
                 WHERE a->>'role' IS NOT NULL)`
}

/** A film's credits, crew from TMDb enrichment included. */
const MOVIE_CREDITS_SQL = (alias: string) => `
  COALESCE(${alias}.directors, '{}') || COALESCE(${alias}.writers, '{}')
  || COALESCE(${alias}.cinematographers, '{}') || COALESCE(${alias}.composers, '{}')
  || COALESCE(${alias}.editors, '{}')
  || ARRAY(SELECT a->>'name' FROM jsonb_array_elements(${CAST(alias)}) a WHERE a->>'name' IS NOT NULL)`

/** A show's creators are read as every reader reads them (CLAUDE.md, creators rule). */
const SERIES_CREDITS_SQL = (alias: string) => `
  COALESCE(NULLIF(${alias}.directors, '{}'), ${alias}.tmdb_creators, '{}') || COALESCE(${alias}.writers, '{}')
  || ARRAY(SELECT a->>'name' FROM jsonb_array_elements(${CAST(alias)}) a WHERE a->>'name' IS NOT NULL)`

/**
 * The title's credits and characters, or null when the title is missing or
 * outside the viewer's scope — which is how the analysis routes tell an
 * out-of-scope title from one they may answer about (one query, not two).
 */
export async function loadAnalysisTitlePeople(
  mediaType: 'movie' | 'series',
  mediaId: string,
  scope: LibraryScope
): Promise<AnalysisTitlePeople | null> {
  if (!UUID.test(mediaId)) return null
  const params: unknown[] = [mediaId]
  const bind = (value: unknown) => {
    params.push(value)
    return `$${params.length}`
  }
  const table = mediaType === 'movie' ? 'movies' : 'series'
  const credits = mediaType === 'movie' ? MOVIE_CREDITS_SQL('t') : SERIES_CREDITS_SQL('t')
  const result = await query<{ credits: string[] | null; characters: string[] | null }>(
    `SELECT ${credits} AS credits,
            ARRAY(SELECT a->>'role' FROM jsonb_array_elements(${CAST('t')}) a WHERE a->>'role' IS NOT NULL) AS characters
       FROM ${table} t
      WHERE t.id = $1 AND ${libraryScopeSql(scope, 't', bind)}`,
    params
  )
  const row = result.rows[0]
  if (!row) return null
  return { credits: row.credits ?? [], characters: row.characters ?? [] }
}

const unlinked = (segments: readonly AnalysisSegment[]): LinkedAnalysisSegment[] =>
  segments.map((segment) => ({ ...segment, links: [], people: [], strip: [] }))

/**
 * The analysis's sections with the people and works each names, for this
 * viewer. A translation's sections are linked where a name survived in its own
 * script, and carry the original's strip. `mentions` are the stored mentions
 * this viewer may open (`loadAnalysisMentions`); none links people alone.
 */
export function linkAnalysisSegments(
  scope: LibraryScope,
  title: AnalysisTitlePeople,
  original: readonly AnalysisSegment[],
  translation: readonly AnalysisSegment[] | null,
  mentions: readonly VisibleMention[] = []
): LinkedAnalysis {
  if (original.length === 0) {
    return { original: [], translation: translation ? unlinked(translation) : null }
  }
  try {
    const view = viewIfBuilt(scope)
    const context: PersonLinkContext = {
      ...title,
      libraryPerson: view ? (name) => personInView(view, name) : undefined,
    }
    const linked = linkSections(
      original.map((segment) => segment.text),
      translation ? translation.map((segment) => segment.text) : null,
      context
    )
    return attachLinks(original, translation, linked, mentions)
  } catch (err) {
    logger.warn({ err }, 'Could not link the people an analysis names; showing it without links')
    return { original: unlinked(original), translation: translation ? unlinked(translation) : null }
  }
}

/** What {@link analysisLinkedPeople} found. */
export interface AnalysisLinkedPeople {
  names: string[]
  /** Analyses whose people were listed. */
  analyses: number
  /**
   * Every analysis in scope was read, the Trails index was there to read them
   * with, AND no analysis is waiting to have its mentions read again (people
   * named only by surname are known from those alone). Anything that DELETES
   * by this list (people missing from it) must act only on a complete one: a
   * partial list leaves people out.
   */
  complete: boolean
  cancelled: boolean
}

/**
 * Every person the stored analyses link, as a reader in `scope` would see them
 * linked: the same reads and rules as the analysis routes (the title's
 * credits, the Trails index, the stored mentions), over the original text of
 * each analysis. For the jobs that keep their TMDb data ready
 * (`refresh-analysis-people`) and translate their biographies
 * (`translate-person-biographies`).
 *
 * Waits for the scope's Trails view (a reader never does): without it, people
 * linked through other library titles would be missed. A failed index build
 * still lists the credits and the mentions, and an analysis that cannot be
 * read is skipped; either makes the list incomplete (`complete: false`). An
 * analysis of a title outside the scope is not a failure: no reader there sees
 * it. `shouldCancel` is polled before each analysis is read.
 *
 * A listing that read everything there was to read is kept for
 * {@link LISTING_REUSE_MS} for the same scope and the same stored analyses and
 * mentions, so the two jobs run back to back in a chain list once. Analyses
 * waiting for a re-read make it incomplete, not unkept: a re-read changes the
 * key.
 */
export async function analysisLinkedPeople(
  scope: LibraryScope,
  options: { shouldCancel?: () => boolean } = {}
): Promise<AnalysisLinkedPeople> {
  const key = `${libraryScopeKey(scope)}|${await analysesFingerprint()}`
  if (lastListing && lastListing.key === key && Date.now() - lastListing.at < LISTING_REUSE_MS) {
    return { ...lastListing.result, names: [...lastListing.result.names] }
  }
  const { readAll, ...result } = await listAnalysisLinkedPeople(scope, options)
  if (readAll) {
    lastListing = { key, at: Date.now(), result: { ...result, names: [...result.names] } }
  }
  return result
}

/** How long a complete listing is reused: long enough for a chain's next step. */
const LISTING_REUSE_MS = 15 * 60 * 1000

let lastListing: { key: string; at: number; result: AnalysisLinkedPeople } | null = null

/**
 * What the listing reads that changes between runs: the stored analyses and
 * their mentions. Credits and the Trails index move too, but only with a
 * library sync, which {@link LISTING_REUSE_MS} bounds.
 */
async function analysesFingerprint(): Promise<string> {
  const row = (
    await query<{ fingerprint: string }>(
      `SELECT concat_ws('|',
                (SELECT count(*) FROM title_analysis),
                (SELECT max(analyzed_at) FROM title_analysis),
                (SELECT count(*) FROM title_analysis_mentions),
                (SELECT max(GREATEST(extracted_at, checked_at)) FROM title_analysis_mentions)
              ) AS fingerprint`
    )
  ).rows[0]
  return row?.fingerprint ?? ''
}

async function listAnalysisLinkedPeople(
  scope: LibraryScope,
  options: { shouldCancel?: () => boolean }
): Promise<AnalysisLinkedPeople & { readAll: boolean }> {
  // Asked before and after: an analysis rewritten, or read again, while the
  // rest are being listed shows up in one of the two.
  const unshownBefore = await unshownReads()
  let indexBuilt = true
  await viewFor(scope).catch((err: unknown) => {
    indexBuilt = false
    logger.warn({ err }, 'Trails index unavailable; listing the people analyses link without it')
  })
  const rows = await query<{
    media_type: 'movie' | 'series'
    media_id: string
    analysis: string
    paragraph_map: ParagraphMap | null
  }>(
    `SELECT media_type, media_id, analysis, paragraph_map
       FROM title_analysis
      WHERE analysis IS NOT NULL AND btrim(analysis) <> ''
      ORDER BY media_type, media_id`
  )

  // A few analyses read at once (each is two reads and no TMDb call), their
  // people merged in the analyses' order so the list is the same every run.
  const limit = concurrencyLimit(LISTING_CONCURRENCY)
  let cancelled = false
  let failed = 0
  const perAnalysis = await Promise.all(
    rows.rows.map((row) =>
      limit(async (): Promise<string[] | null> => {
        if (cancelled || options.shouldCancel?.()) {
          cancelled = true
          return null
        }
        try {
          const [title, mentions] = await Promise.all([
            loadAnalysisTitlePeople(row.media_type, row.media_id, scope),
            loadAnalysisMentions(row.media_type, row.media_id, scope),
          ])
          if (!title) return null
          const segments = buildAnalysisSegments(row.analysis, row.paragraph_map)
          const linked = linkAnalysisSegments(scope, title, segments, null, mentions)
          return linked.original.flatMap((segment) =>
            segment.links.filter((link) => link.kind === 'person').map((link) => link.name.trim())
          )
        } catch (err) {
          failed += 1
          logger.warn(
            { err, mediaType: row.media_type, mediaId: row.media_id },
            'Could not list the people an analysis links'
          )
          return null
        }
      })
    )
  )

  // Keyed as the person caches key a name, first spelling kept.
  const names = new Map<string, string>()
  let analyses = 0
  for (const linked of perAnalysis) {
    if (!linked) continue
    analyses += 1
    for (const name of linked) {
      const key = normalizePersonNameKey(name)
      if (key && !names.has(key)) names.set(key, name)
    }
  }
  const readAll = indexBuilt && failed === 0 && !cancelled
  const complete = readAll && unshownBefore === 0 && (await unshownReads()) === 0
  return { names: [...names.values()], analyses, complete, cancelled, readAll }
}

/** Analyses read once whose mentions cannot be shown until they are read again. */
async function unshownReads(): Promise<number> {
  const result = await query<{ n: number }>(unshownReadsSql(), [
    OLDEST_SHOWN_PROMPT_VERSION,
    EXTRACTION_PROMPT_VERSION,
  ])
  return result.rows[0]?.n ?? 0
}

/** Analyses read at once while listing their people. */
const LISTING_CONCURRENCY = 4
