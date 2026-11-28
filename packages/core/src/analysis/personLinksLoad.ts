/**
 * The people an analysis names, for one viewer: the reads behind
 * `./personLinks.ts`, which decides the matches.
 *
 * Two sources. The title's own credits and its cast's characters come from its
 * row, read inside the viewer's scope (a title they may not open has no
 * people to link, as it has no page). Other library people come from the
 * Trails credits index, narrowed to the same scope, so a person is linked only
 * while a title of theirs is one the viewer can open; that index is never
 * waited for (`viewIfBuilt`): in the seconds after a restart only the title's
 * own credits link.
 *
 * NEVER THROWS. People links decorate an analysis; a failed read returns the
 * sections exactly as they came, with no links, and the reader keeps the text.
 */

import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { libraryScopeSql, type LibraryScope } from '../lib/libraryScope.js'
import { personInView, viewIfBuilt } from '../trails/index.js'
import { analysisPeople, linkAnalysisPeople, type PersonLink, type PersonLinkContext } from './personLinks.js'
import type { AnalysisSegment } from './segments.js'

const logger = createChildLogger('analysis-person-links')

/** A section of the analysis as the panel receives it. */
export interface LinkedAnalysisSegment extends AnalysisSegment {
  /** The people the section names, first mention of each, as ranges within `text`. */
  links: PersonLink[]
  /**
   * The people of the ORIGINAL section this one renders (for a translation,
   * the original's section in the same place, or the whole original when the
   * two are cut differently): the strip the panel shows under a translation,
   * whose names are mostly rewritten in another script and cannot be linked
   * where they stand.
   */
  people: string[]
}

export interface LinkedAnalysis {
  original: LinkedAnalysisSegment[]
  translation: LinkedAnalysisSegment[] | null
}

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

/** The title's credits and characters, or null when it is missing or out of scope. */
async function loadTitlePeople(
  mediaType: 'movie' | 'series',
  mediaId: string,
  scope: LibraryScope
): Promise<Pick<PersonLinkContext, 'credits' | 'characters'> | null> {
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
  segments.map((segment) => ({ ...segment, links: [], people: [] }))

/**
 * The analysis's sections with the people each names, for this viewer. A
 * translation's sections are linked where a name survived in its own script,
 * and carry the original's people for the strip.
 */
export async function linkAnalysisSegments(
  mediaType: 'movie' | 'series',
  mediaId: string,
  scope: LibraryScope,
  original: readonly AnalysisSegment[],
  translation: readonly AnalysisSegment[] | null
): Promise<LinkedAnalysis> {
  const fallback: LinkedAnalysis = {
    original: unlinked(original),
    translation: translation ? unlinked(translation) : null,
  }
  if (original.length === 0) return fallback

  try {
    const title = await loadTitlePeople(mediaType, mediaId, scope)
    if (!title) return fallback

    const view = await viewIfBuilt(scope).catch((err: unknown) => {
      logger.warn({ err }, 'Credits index unavailable; linking only the title\'s own credits')
      return null
    })
    const context: PersonLinkContext = {
      ...title,
      libraryPerson: view ? (name) => personInView(view, name) : undefined,
    }

    const originalTexts = original.map((segment) => segment.text)
    const originalPeople = linkAnalysisPeople(originalTexts, context)
    const linkedOriginal = original.map((segment, i) => ({
      ...segment,
      links: originalPeople[i].links,
      people: originalPeople[i].people,
    }))

    if (!translation) return { original: linkedOriginal, translation: null }

    const translatedPeople = linkAnalysisPeople(
      translation.map((segment) => segment.text),
      context,
      originalTexts
    )
    // The translation is cut into the original's sections only when its
    // paragraphs line up (translation/store.ts); otherwise it is one run, and
    // the strip under it lists everyone.
    const aligned = translation.length === original.length
    const everyone = analysisPeople(originalPeople)
    return {
      original: linkedOriginal,
      translation: translation.map((segment, i) => ({
        ...segment,
        links: translatedPeople[i].links,
        people: aligned ? originalPeople[i].people : everyone,
      })),
    }
  } catch (err) {
    logger.warn({ err, mediaType, mediaId }, 'Could not link the people an analysis names; showing it without links')
    return fallback
  }
}
