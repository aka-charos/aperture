/**
 * Season recaps in the database (`season_recaps`, `season_recap_reveals`,
 * `season_recap_reports`, migration 0237).
 */
import { query, queryOne } from '../lib/db.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../recommender/watchedExclusion.js'
import type { CheckedRecap } from './choose.js'
import type { StoredSeasonState } from './due.js'
import type { EnglishCaptions } from './watchPage.js'

/** TMDb's numbering for one season, as the finder saw it. */
export interface TmdbNumbering {
  episodeCount: number | null
  lastSeason: number | null
}

export interface StoredSeason extends StoredSeasonState {
  season: number
  rejected: string[]
}

/** What the show page gets for one season with a recap. */
export interface SeasonRecap {
  season: number
  videoId: string
  title: string
  channelName: string
  lengthSeconds: number
  viewCount: number
  publishedAt: string
  englishCaptions: EnglishCaptions
  source: 'tmdb' | 'search'
  covers: { from: number; to: number }
}

const isoOrNull = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null

/** Every stored season of a show. */
export async function loadSeasonStates(tmdbId: number): Promise<Map<number, StoredSeason>> {
  const result = await query<{
    season_number: number
    status: StoredSeasonState['status']
    checked_at: Date | null
    attempted_at: Date | null
    next_season_air_date: string | null
    rejected_video_ids: string[]
  }>(
    `SELECT season_number, status, checked_at, attempted_at,
            to_char(next_season_air_date, 'YYYY-MM-DD') AS next_season_air_date, rejected_video_ids
       FROM season_recaps WHERE tmdb_id = $1`,
    [tmdbId]
  )
  return new Map(
    result.rows.map((r) => [
      r.season_number,
      {
        season: r.season_number,
        status: r.status,
        checkedAt: isoOrNull(r.checked_at),
        attemptedAt: isoOrNull(r.attempted_at),
        nextSeasonAirDate: r.next_season_air_date,
        rejected: r.rejected_video_ids ?? [],
      },
    ])
  )
}

/** A lookup that reached an answer: a recap, or none. Replaces the season's previous answer. */
export async function storeSeasonAnswer(input: {
  tmdbId: number
  season: number
  recap: CheckedRecap | null
  nextSeasonAirDate: string | null
  refusals: Record<string, number>
  candidatesSeen: number
  numbering: TmdbNumbering
}): Promise<void> {
  const r = input.recap
  await query(
    `INSERT INTO season_recaps (
        tmdb_id, season_number, status, video_id, title, channel_name, channel_id,
        length_seconds, view_count, published_at, english_captions, source,
        covers_from, covers_to, next_season_air_date, refusals, candidates_seen,
        tmdb_episode_count, tmdb_last_season,
        checked_at, attempted_at, last_failure, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), NOW(), NULL, NOW())
     ON CONFLICT (tmdb_id, season_number) DO UPDATE SET
        status = EXCLUDED.status, video_id = EXCLUDED.video_id, title = EXCLUDED.title,
        channel_name = EXCLUDED.channel_name, channel_id = EXCLUDED.channel_id,
        length_seconds = EXCLUDED.length_seconds, view_count = EXCLUDED.view_count,
        published_at = EXCLUDED.published_at, english_captions = EXCLUDED.english_captions,
        source = EXCLUDED.source, covers_from = EXCLUDED.covers_from, covers_to = EXCLUDED.covers_to,
        next_season_air_date = EXCLUDED.next_season_air_date, refusals = EXCLUDED.refusals,
        candidates_seen = EXCLUDED.candidates_seen, tmdb_episode_count = EXCLUDED.tmdb_episode_count,
        tmdb_last_season = EXCLUDED.tmdb_last_season, checked_at = NOW(), attempted_at = NOW(),
        last_failure = NULL, updated_at = NOW()`,
    [
      input.tmdbId,
      input.season,
      r ? 'found' : 'none',
      r?.facts.videoId ?? null,
      r?.facts.title ?? null,
      r?.facts.channelName ?? null,
      r?.facts.channelId ?? null,
      r?.facts.lengthSeconds ?? null,
      r?.facts.viewCount ?? null,
      r?.facts.publishedAt ?? null,
      r?.facts.englishCaptions ?? null,
      r?.source ?? null,
      r?.covers.from ?? null,
      r?.covers.to ?? null,
      input.nextSeasonAirDate,
      JSON.stringify(input.refusals),
      input.candidatesSeen,
      input.numbering.episodeCount,
      input.numbering.lastSeason,
    ]
  )
}

/** A lookup that failed: the previous answer stays, only the attempt is recorded. */
export async function storeSeasonFailure(tmdbId: number, season: number, message: string): Promise<void> {
  await query(
    `INSERT INTO season_recaps (tmdb_id, season_number, status, attempted_at, last_failure)
     VALUES ($1, $2, 'unknown', NOW(), $3)
     ON CONFLICT (tmdb_id, season_number) DO UPDATE SET
        attempted_at = NOW(), last_failure = EXCLUDED.last_failure, updated_at = NOW()`,
    [tmdbId, season, message.slice(0, 500)]
  )
}

/** The recaps found for a show, by season. */
export async function readShowRecaps(tmdbId: number): Promise<SeasonRecap[]> {
  const result = await query<{
    season_number: number
    video_id: string
    title: string
    channel_name: string
    length_seconds: number
    view_count: string
    published_at: Date
    english_captions: EnglishCaptions
    source: 'tmdb' | 'search'
    covers_from: number
    covers_to: number
  }>(
    `SELECT season_number, video_id, title, channel_name, length_seconds, view_count,
            published_at, english_captions, source, covers_from, covers_to
       FROM season_recaps
      WHERE tmdb_id = $1 AND status = 'found' AND video_id IS NOT NULL
      ORDER BY season_number`,
    [tmdbId]
  )
  return result.rows.map((r) => ({
    season: r.season_number,
    videoId: r.video_id,
    title: r.title,
    channelName: r.channel_name,
    lengthSeconds: r.length_seconds,
    viewCount: Number(r.view_count),
    publishedAt: r.published_at.toISOString(),
    englishCaptions: r.english_captions ?? 'none',
    source: r.source,
    covers: { from: r.covers_from, to: r.covers_to },
  }))
}

/**
 * What the show page needs to tell whether the library numbers seasons as
 * TMDb does (`numberingAgrees`): TMDb's episode count per stored season and
 * its last season, and the episodes this library copy holds per season.
 */
export async function readSeasonNumbering(
  tmdbId: number,
  seriesId: string
): Promise<{
  tmdbEpisodeCounts: Map<number, number>
  tmdbLastSeason: number | null
  heldEpisodes: Map<number, number>
}> {
  const [tmdb, held] = await Promise.all([
    query<{ season_number: number; tmdb_episode_count: number | null; tmdb_last_season: number | null }>(
      `SELECT season_number, tmdb_episode_count, tmdb_last_season FROM season_recaps WHERE tmdb_id = $1`,
      [tmdbId]
    ),
    query<{ season_number: number; episodes: string }>(
      `SELECT season_number, COUNT(DISTINCT episode_number) AS episodes
         FROM episodes WHERE series_id = $1 AND season_number > 0
        GROUP BY season_number`,
      [seriesId]
    ),
  ])
  const tmdbEpisodeCounts = new Map<number, number>()
  let tmdbLastSeason: number | null = null
  for (const r of tmdb.rows) {
    if (r.tmdb_episode_count != null) tmdbEpisodeCounts.set(r.season_number, r.tmdb_episode_count)
    if (r.tmdb_last_season != null) tmdbLastSeason = Math.max(tmdbLastSeason ?? 0, r.tmdb_last_season)
  }
  return {
    tmdbEpisodeCounts,
    tmdbLastSeason,
    heldEpisodes: new Map(held.rows.map((r) => [r.season_number, Number(r.episodes)])),
  }
}

/** The highest season of the show a viewer has played an episode of, in any library copy. */
export async function highestPlayedSeason(userId: string, tmdbId: number): Promise<number | null> {
  const row = await queryOne<{ top: number | null }>(
    `SELECT MAX(e.season_number) AS top
       FROM watch_history wh
       JOIN episodes e ON e.id = wh.episode_id
       JOIN series s ON s.id = e.series_id
      WHERE wh.user_id = $1 AND s.tmdb_id = $2 AND e.season_number > 0
        AND ${WATCH_HISTORY_PLAYED_SQL}`,
    [userId, String(tmdbId)]
  )
  return row?.top ?? null
}

export async function revealedThrough(userId: string, tmdbId: number): Promise<number | null> {
  const row = await queryOne<{ through_season: number }>(
    `SELECT through_season FROM season_recap_reveals WHERE user_id = $1 AND tmdb_id = $2`,
    [userId, tmdbId]
  )
  return row?.through_season ?? null
}

/** Record that a viewer has seen the show through `season` (never lowers it). */
export async function recordReveal(userId: string, tmdbId: number, season: number): Promise<void> {
  await query(
    `INSERT INTO season_recap_reveals (user_id, tmdb_id, through_season)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, tmdb_id) DO UPDATE SET
        through_season = GREATEST(season_recap_reveals.through_season, EXCLUDED.through_season),
        updated_at = NOW()
      WHERE season_recap_reveals.through_season < EXCLUDED.through_season`,
    [userId, tmdbId, season]
  )
}

/**
 * A viewer reports the season's recap as wrong. Only the video currently
 * shown can be reported; it joins the season's rejected list and the season
 * is looked up again on the next run. Answers whether anything changed.
 */
export async function reportWrongRecap(input: {
  tmdbId: number
  season: number
  videoId: string
  userId: string
}): Promise<boolean> {
  const updated = await query(
    `UPDATE season_recaps SET
        rejected_video_ids = array_append(rejected_video_ids, $3),
        status = 'unknown', video_id = NULL, title = NULL, channel_name = NULL, channel_id = NULL,
        length_seconds = NULL, view_count = NULL, published_at = NULL, english_captions = NULL,
        source = NULL, covers_from = NULL, covers_to = NULL,
        checked_at = NULL, attempted_at = NULL, updated_at = NOW()
      WHERE tmdb_id = $1 AND season_number = $2 AND video_id = $3`,
    [input.tmdbId, input.season, input.videoId]
  )
  if ((updated.rowCount ?? 0) === 0) return false
  await query(
    `INSERT INTO season_recap_reports (tmdb_id, season_number, video_id, user_id) VALUES ($1, $2, $3, $4)`,
    [input.tmdbId, input.season, input.videoId, input.userId]
  )
  return true
}

/** A show the finder looks at: watched by someone (played, or followed on the Watching page). */
export interface WatchedShow {
  tmdbId: number
  names: string[]
}

/**
 * Every show someone has played an episode of or follows, most recently
 * played first (a recap is wanted where viewing is happening), then the
 * followed ones never played. Library titles travel as names for the title check.
 */
export async function listWatchedShows(): Promise<WatchedShow[]> {
  const result = await query<{ tmdb_id: string; names: string[] }>(
    `WITH played AS (
        SELECT e.series_id, MAX(wh.last_played_at) AS last_played
          FROM watch_history wh
          JOIN episodes e ON e.id = wh.episode_id
         WHERE ${WATCH_HISTORY_PLAYED_SQL}
         GROUP BY e.series_id
     ), followed AS (
        SELECT series_id, MAX(added_at) AS added FROM user_watching_series GROUP BY series_id
     )
     SELECT s.tmdb_id,
            array_remove(array_agg(DISTINCT s.title) || array_agg(DISTINCT s.original_title), NULL) AS names
       FROM series s
       LEFT JOIN played p ON p.series_id = s.id
       LEFT JOIN followed f ON f.series_id = s.id
      WHERE s.tmdb_id ~ '^[0-9]+$' AND (p.series_id IS NOT NULL OR f.series_id IS NOT NULL)
      GROUP BY s.tmdb_id
      ORDER BY MAX(p.last_played) DESC NULLS LAST, MAX(f.added) DESC NULLS LAST, s.tmdb_id`,
    []
  )
  return result.rows.map((r) => ({ tmdbId: Number(r.tmdb_id), names: [...new Set(r.names ?? [])] }))
}
