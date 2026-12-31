/**
 * The liked-titles term on the insights panel (core
 * recommender/shared/likedLists.ts, F-236): the watched films this one stands
 * among the closest to, and how much that lifted the match. Films only.
 *
 * Stored as ids in `score_breakdown.likedMatch` and resolved to titles here,
 * on read, like the author tie (authorMatch.ts), by the lookup the explanation
 * writer uses. The films are the viewer's own played ones.
 */

import { loadLikedTitleRows, readLikedMatch } from '@aperture/core'

export interface LikedMatchPayload {
  /** The lift applied to the match, 0-1. */
  lift: number
  /** How many of the viewer's liked films point at it; may exceed `titles`. */
  count: number
  titles: Array<{ id: string; title: string; year: number | null }>
}

/** Absent (no key) for a pick without the lift and for runs from before the term. */
export async function resolveLikedMatch(scoreBreakdown: unknown): Promise<{ likedMatch?: LikedMatchPayload }> {
  const stored = readLikedMatch(scoreBreakdown)
  if (!stored) return {}
  const rows = await loadLikedTitleRows([stored])
  const titles = stored.titleIds.flatMap((id) => {
    const row = rows.get(id)
    return row ? [{ id: row.id, title: row.title, year: row.year }] : []
  })
  // Sent even with nobody left to name: the lift is part of the stored score,
  // and without it the panel would print it as preferences.
  return { likedMatch: { lift: stored.lift, count: Math.max(stored.count, titles.length), titles } }
}
