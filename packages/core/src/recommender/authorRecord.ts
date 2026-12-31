/**
 * The database half of the author term (shared/authorAffinity.ts holds the
 * rule): the viewer's record of who made what, and the people behind each
 * candidate. One query each, per run.
 *
 * A show's people are its directors, else its TMDb creators, read the way
 * CLAUDE.md says every reader of creators must (`series.directors` is rewritten
 * by the sync; `tmdb_creators` is TMDb's list).
 */

import { query } from '../lib/db.js'
import { WATCH_HISTORY_PLAYED_SQL } from './watchedExclusion.js'
import { seriesCompletionRate } from './series/libraryEpisodes.js'
import {
  buildAuthorIndex,
  retieAuthorMatch,
  SERIES_FINISHED_SHARE,
  type AuthorIndex,
  type AuthorRecordTitle,
  type StoredAuthorMatch,
} from './shared/authorAffinity.js'

const SERIES_PEOPLE_SQL = `COALESCE(NULLIF(s.directors, '{}'), s.tmdb_creators, '{}')`

/**
 * Every title the viewer has played (a show: any regular episode), with their
 * rating. Played only, never merely rated or bookmarked, because the panel and
 * the writer say "titles of theirs you watched" and that has to be true; the
 * rating then decides how a played title counts (shared/authorAffinity.ts).
 * Most recent first, which is how ties between liked titles are shown.
 */
export async function loadAuthorIndex(userId: string, mediaType: 'movie' | 'series'): Promise<AuthorIndex> {
  return buildAuthorIndex(await loadAuthorRecord(userId, mediaType))
}

export async function loadAuthorRecord(
  userId: string,
  mediaType: 'movie' | 'series'
): Promise<AuthorRecordTitle[]> {
  if (mediaType === 'movie') {
    const result = await query<{ id: string; people: string[] | null; rating: number | null }>(
      `SELECT m.id, m.directors AS people, ur.rating
         FROM watch_history wh
         JOIN movies m ON m.id = wh.movie_id
         LEFT JOIN user_ratings ur ON ur.movie_id = m.id AND ur.user_id = wh.user_id
        WHERE wh.user_id = $1 AND ${WATCH_HISTORY_PLAYED_SQL}
          AND cardinality(m.directors) > 0
        ORDER BY wh.last_played_at DESC NULLS LAST, m.id`,
      [userId]
    )
    return result.rows.map((row) => ({
      id: row.id,
      people: row.people ?? [],
      rating: row.rating == null ? null : Number(row.rating),
      // The query reads played films only.
      finished: true,
    }))
  }

  const result = await query<{
    id: string
    people: string[] | null
    rating: number | null
    watched: string | null
    total: string | null
  }>(
    `SELECT s.id, ${SERIES_PEOPLE_SQL} AS people, ur.rating, w.watched,
            (SELECT NULLIF(COUNT(*), 0) FROM episodes le
              WHERE le.series_id = s.id AND le.season_number > 0) AS total
       FROM (
         SELECT e.series_id, COUNT(DISTINCT wh.episode_id) AS watched, MAX(wh.last_played_at) AS last
           FROM watch_history wh
           JOIN episodes e ON e.id = wh.episode_id
          WHERE wh.user_id = $1 AND ${WATCH_HISTORY_PLAYED_SQL} AND e.season_number > 0
          GROUP BY e.series_id
       ) w
       JOIN series s ON s.id = w.series_id
       LEFT JOIN user_ratings ur ON ur.series_id = s.id AND ur.user_id = $1
      WHERE cardinality(${SERIES_PEOPLE_SQL}) > 0
      ORDER BY w.last DESC NULLS LAST, s.id`,
    [userId]
  )
  return result.rows.map((row) => ({
    id: row.id,
    people: row.people ?? [],
    rating: row.rating == null ? null : Number(row.rating),
    finished: (seriesCompletionRate(row.watched, row.total) ?? 0) >= SERIES_FINISHED_SHARE,
  }))
}

/** The people behind each candidate, for the ones that credit anyone. */
export async function loadCandidatePeople(
  ids: string[],
  mediaType: 'movie' | 'series'
): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map()
  const result = await query<{ id: string; people: string[] }>(
    mediaType === 'movie'
      ? `SELECT m.id, m.directors AS people FROM movies m
          WHERE m.id = ANY($1::uuid[]) AND cardinality(m.directors) > 0`
      : `SELECT s.id, ${SERIES_PEOPLE_SQL} AS people FROM series s
          WHERE s.id = ANY($1::uuid[]) AND cardinality(${SERIES_PEOPLE_SQL}) > 0`,
    [ids]
  )
  return new Map(result.rows.map((row) => [row.id, row.people]))
}

/** One title a stored tie names, as the library holds it now. */
export interface TitleRow {
  id: string
  title: string
  year: number | null
}

/** Titles by id, absent when the library no longer holds them. */
export async function loadTitleRows(
  ids: ReadonlySet<string>,
  mediaType: 'movie' | 'series'
): Promise<Map<string, TitleRow>> {
  if (ids.size === 0) return new Map()
  const result = await query<TitleRow>(
    `SELECT id, title, year FROM ${mediaType === 'movie' ? 'movies' : 'series'} WHERE id = ANY($1::uuid[])`,
    [[...ids]]
  )
  return new Map(result.rows.map((row) => [row.id, row]))
}

/** `Title (Year)`, the form the explanation writer and its checker read. */
export function titleRowName(row: TitleRow): string {
  return row.year ? `${row.title} (${row.year})` : row.title
}

/**
 * The titles stored on author ties, resolved on read like twin shared titles,
 * so a renamed title never leaves a stale name in a prompt or on the panel.
 * The one lookup for the writer, its checker and the insights route
 * (apps/api lib/authorMatch.ts). Ids the library no longer holds are absent.
 */
export async function loadAuthorTitleRows(
  matches: Array<StoredAuthorMatch | null | undefined>,
  mediaType: 'movie' | 'series'
): Promise<Map<string, TitleRow>> {
  const ids = new Set<string>()
  for (const match of matches) for (const person of match?.people ?? []) for (const id of person.titleIds) ids.add(id)
  return loadTitleRows(ids, mediaType)
}

/** loadAuthorTitleRows as `Title (Year)`, the form the writer and checker read. */
export async function resolveAuthorTitles(
  matches: Array<StoredAuthorMatch | null | undefined>,
  mediaType: 'movie' | 'series'
): Promise<Map<string, string>> {
  const rows = await loadAuthorTitleRows(matches, mediaType)
  return new Map([...rows].map(([id, row]) => [id, titleRowName(row)]))
}

/**
 * The stored ties of a run's picks, re-read against the viewer's CURRENT
 * record (shared/authorAffinity.ts `retieAuthorMatch`), for the explanation
 * refresh: a film rated low since the run must not be named as a reason, and
 * the count must be today's. Only picks that carried a tie are re-read, and
 * each keeps the lift its run applied. Returns item id -> refreshed tie.
 */
export async function retieStoredAuthorMatches(
  userId: string,
  mediaType: 'movie' | 'series',
  picks: Array<{ itemId: string; stored: StoredAuthorMatch }>
): Promise<Map<string, StoredAuthorMatch>> {
  if (picks.length === 0) return new Map()
  const [record, people] = await Promise.all([
    loadAuthorRecord(userId, mediaType),
    loadCandidatePeople(
      picks.map((pick) => pick.itemId),
      mediaType
    ),
  ])
  const index = buildAuthorIndex(record)
  return new Map(
    picks.map((pick) => [
      pick.itemId,
      retieAuthorMatch(pick.stored, pick.itemId, people.get(pick.itemId), record, index),
    ])
  )
}
