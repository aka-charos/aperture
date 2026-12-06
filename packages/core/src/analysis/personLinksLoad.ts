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
import { libraryScopeSql, type LibraryScope } from '../lib/libraryScope.js'
import { concurrencyLimit } from '../lib/asyncCache.js'
import { normalizePersonNameKey } from '../tmdb/person.js'
import { personInView, viewFor, viewIfBuilt } from '../trails/index.js'
import { linkSections, type PersonLinkContext } from './personLinks.js'
import { attachLinks, type AnalysisLink, type StripItem, type VisibleMention } from './mentionLinks.js'
import { loadAnalysisMentions } from './mentionsLoad.js'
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

/**
 * Every person the stored analyses link, as a reader in `scope` would see them
 * linked: the same reads and rules as the analysis routes (the title's
 * credits, the Trails index, the stored mentions), over the original text of
 * each analysis. For the refresh job that keeps their TMDb data ready
 * (`refresh-analysis-people`), so a hover card answers from the cache.
 *
 * Waits for the scope's Trails view (a reader never does): without it, people
 * linked through other library titles would be missed. A failed index build
 * still lists the credits and the mentions. An analysis that cannot be read is
 * skipped. `shouldCancel` is polled before each analysis is read.
 */
export async function analysisLinkedPeople(
  scope: LibraryScope,
  options: { shouldCancel?: () => boolean } = {}
): Promise<{ names: string[]; analyses: number; cancelled: boolean }> {
  await viewFor(scope).catch((err: unknown) => {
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
  return { names: [...names.values()], analyses, cancelled }
}

/** Analyses read at once while listing their people. */
const LISTING_CONCURRENCY = 4
