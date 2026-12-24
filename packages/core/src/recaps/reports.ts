/**
 * "Wrong video?" reports on season recaps (`season_recap_reports`, migrations
 * 0237 and 0238). A report is a flag an admin rules on, never a removal:
 *
 * - open: the recap stays for everyone, under a forced spoiler cover saying it
 *   was reported (decided by the API), and the job leaves the season alone
 *   (`StoredSeasonState.underReport`, `seasonDue`). The reporter may withdraw it.
 * - confirmed: the admin agreed; the video joins the season's rejected list
 *   and the season is looked up again on the next run.
 * - dismissed: the admin disagreed; the recap is shown as before.
 * - superseded: the season no longer shows that video.
 *
 * A report counts only against the video the season shows now: every read
 * joins `season_recaps` on the reported video id.
 */
import { query, queryOne, transaction } from '../lib/db.js'
import type { RecapReportDecision, RecapReportReason } from './reportRules.js'

/** Open reports on the video a season shows now, joined that way everywhere. */
const OPEN_ON_SHOWN_VIDEO_SQL = `
  r.status = 'open' AND EXISTS (
    SELECT 1 FROM season_recaps s
     WHERE s.tmdb_id = r.tmdb_id AND s.season_number = r.season_number
       AND s.status = 'found' AND s.video_id = r.video_id)`

export type OpenReportOutcome = 'reported' | 'alreadyReported' | 'notShown'

/** A viewer reports the recap a season shows now. Nothing changes for anyone until an admin rules. */
export async function openRecapReport(input: {
  tmdbId: number
  season: number
  videoId: string
  userId: string
  reason: RecapReportReason
  note: string | null
}): Promise<OpenReportOutcome> {
  const shown = await queryOne<{ shown: boolean }>(
    `SELECT TRUE AS shown FROM season_recaps
      WHERE tmdb_id = $1 AND season_number = $2 AND status = 'found' AND video_id = $3`,
    [input.tmdbId, input.season, input.videoId]
  )
  if (!shown) return 'notShown'
  const inserted = await query(
    `INSERT INTO season_recap_reports (tmdb_id, season_number, video_id, user_id, status, reason, note)
     VALUES ($1, $2, $3, $4, 'open', $5, $6)
     ON CONFLICT (tmdb_id, season_number, video_id, user_id) WHERE status = 'open' DO NOTHING`,
    [input.tmdbId, input.season, input.videoId, input.userId, input.reason, input.note]
  )
  return (inserted.rowCount ?? 0) > 0 ? 'reported' : 'alreadyReported'
}

/** The reporter takes back their own open report. Answers whether one was open. */
export async function withdrawRecapReport(input: {
  tmdbId: number
  season: number
  videoId: string
  userId: string
}): Promise<boolean> {
  const updated = await query(
    `UPDATE season_recap_reports SET status = 'withdrawn', resolved_by = $4, resolved_at = NOW()
      WHERE tmdb_id = $1 AND season_number = $2 AND video_id = $3 AND user_id = $4 AND status = 'open'`,
    [input.tmdbId, input.season, input.videoId, input.userId]
  )
  return (updated.rowCount ?? 0) > 0
}

/** Per season of a show: whether its shown recap is reported, and whether this viewer reported it. */
export async function readRecapReportFlags(
  tmdbId: number,
  userId: string
): Promise<Map<number, { reported: boolean; reportedByYou: boolean }>> {
  const result = await query<{ season_number: number; by_you: boolean }>(
    `SELECT r.season_number, bool_or(r.user_id = $2) AS by_you
       FROM season_recap_reports r
      WHERE r.tmdb_id = $1 AND ${OPEN_ON_SHOWN_VIDEO_SQL}
      GROUP BY r.season_number`,
    [tmdbId, userId]
  )
  return new Map(result.rows.map((r) => [r.season_number, { reported: true, reportedByYou: r.by_you === true }]))
}

/** Seasons waiting for an admin's ruling (one per season, however many reported it). */
export async function countOpenRecapReports(): Promise<number> {
  const row = await queryOne<{ n: string }>(
    `SELECT COUNT(DISTINCT (r.tmdb_id, r.season_number)) AS n
       FROM season_recap_reports r WHERE ${OPEN_ON_SHOWN_VIDEO_SQL}`
  )
  return Number(row?.n ?? 0)
}

/** Open reports whose video the season no longer shows: closed as superseded. */
export async function closeSupersededRecapReports(): Promise<number> {
  const updated = await query(
    `UPDATE season_recap_reports r SET status = 'superseded', resolved_at = NOW()
      WHERE r.status = 'open' AND NOT EXISTS (
        SELECT 1 FROM season_recaps s
         WHERE s.tmdb_id = r.tmdb_id AND s.season_number = r.season_number
           AND s.status = 'found' AND s.video_id = r.video_id)`
  )
  return updated.rowCount ?? 0
}

/** One reported recap, as the admin page lists it. */
export interface ReportedRecap {
  tmdbId: number
  season: number
  videoId: string
  title: string
  channelName: string
  lengthSeconds: number
  covers: { from: number; to: number }
  /** The show as the library names it, and a library copy to link to (null when none is held any more). */
  showTitle: string | null
  seriesId: string | null
  reports: Array<{
    id: string
    userName: string | null
    reason: RecapReportReason | null
    note: string | null
    createdAt: string
  }>
}

/** Every recap with an open report, oldest report first. */
export async function listOpenRecapReports(): Promise<ReportedRecap[]> {
  await closeSupersededRecapReports()
  const result = await query<{
    id: string
    tmdb_id: number
    season_number: number
    video_id: string
    reason: RecapReportReason | null
    note: string | null
    created_at: Date
    user_name: string | null
    title: string
    channel_name: string
    length_seconds: number
    covers_from: number
    covers_to: number
    series_id: string | null
    show_title: string | null
  }>(
    `SELECT r.id, r.tmdb_id, r.season_number, r.video_id, r.reason, r.note, r.created_at,
            COALESCE(NULLIF(u.display_name, ''), u.username) AS user_name,
            s.title, s.channel_name, s.length_seconds, s.covers_from, s.covers_to,
            show.id AS series_id, show.title AS show_title
       FROM season_recap_reports r
       JOIN season_recaps s
         ON s.tmdb_id = r.tmdb_id AND s.season_number = r.season_number
        AND s.status = 'found' AND s.video_id = r.video_id
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN LATERAL (
         SELECT id, title FROM series WHERE tmdb_id = r.tmdb_id::text ORDER BY created_at, id LIMIT 1
       ) show ON TRUE
      WHERE r.status = 'open'
      ORDER BY r.created_at, r.id`
  )
  const byRecap = new Map<string, ReportedRecap>()
  for (const r of result.rows) {
    const key = `${r.tmdb_id}:${r.season_number}`
    let entry = byRecap.get(key)
    if (!entry) {
      entry = {
        tmdbId: r.tmdb_id,
        season: r.season_number,
        videoId: r.video_id,
        title: r.title,
        channelName: r.channel_name,
        lengthSeconds: r.length_seconds,
        covers: { from: r.covers_from, to: r.covers_to },
        showTitle: r.show_title,
        seriesId: r.series_id,
        reports: [],
      }
      byRecap.set(key, entry)
    }
    entry.reports.push({
      id: String(r.id),
      userName: r.user_name,
      reason: r.reason,
      note: r.note,
      createdAt: r.created_at.toISOString(),
    })
  }
  return [...byRecap.values()]
}

export type ResolveOutcome = 'confirmed' | 'dismissed' | 'nothingOpen'

/**
 * An admin rules on a reported recap. Confirm rejects the video for that
 * season (never picked again) and clears the season so the next run looks for
 * another; dismiss leaves the recap as it is. Either way every open report on
 * that video closes with the admin's name.
 */
export async function resolveRecapReports(input: {
  tmdbId: number
  season: number
  videoId: string
  decision: RecapReportDecision
  adminId: string
}): Promise<ResolveOutcome> {
  return transaction(async (client) => {
    // Lock the season row so a concurrent ruling or job answer can't interleave.
    const shown = await client.query(
      `SELECT 1 FROM season_recaps
        WHERE tmdb_id = $1 AND season_number = $2 AND status = 'found' AND video_id = $3
        FOR UPDATE`,
      [input.tmdbId, input.season, input.videoId]
    )
    if (shown.rowCount === 0) return 'nothingOpen'
    const closed = await client.query(
      `UPDATE season_recap_reports SET status = $5, resolved_by = $4, resolved_at = NOW()
        WHERE tmdb_id = $1 AND season_number = $2 AND video_id = $3 AND status = 'open'`,
      [input.tmdbId, input.season, input.videoId, input.adminId, input.decision === 'confirm' ? 'confirmed' : 'dismissed']
    )
    if ((closed.rowCount ?? 0) === 0) return 'nothingOpen'
    if (input.decision === 'dismiss') return 'dismissed'
    await client.query(
      `UPDATE season_recaps SET
          rejected_video_ids = array_append(rejected_video_ids, $3),
          status = 'unknown', video_id = NULL, title = NULL, channel_name = NULL, channel_id = NULL,
          length_seconds = NULL, view_count = NULL, published_at = NULL, english_captions = NULL,
          source = NULL, covers_from = NULL, covers_to = NULL,
          checked_at = NULL, attempted_at = NULL, updated_at = NOW()
        WHERE tmdb_id = $1 AND season_number = $2 AND video_id = $3`,
      [input.tmdbId, input.season, input.videoId]
    )
    return 'confirmed'
  })
}
