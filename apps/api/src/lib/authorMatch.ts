/**
 * The author term on the insights panel (core recommender/shared/authorAffinity.ts,
 * F-202): who made this pick that the viewer keeps coming back to, which of
 * their titles the viewer watched, and how much that lifted the match.
 *
 * Stored as ids in `score_breakdown.authorMatch` and resolved to titles here,
 * on read, as twin shared titles are, so a renamed title never leaves a stale
 * name frozen in a run. The titles are the viewer's own played record, so no
 * library scope applies beyond the account whose picks these are.
 *
 * Absent (no key) for a pick without a tie and for runs from before the term;
 * `people` may be empty when the lift stands but nobody can be named.
 */

import { loadAuthorTitleRows, readAuthorMatch } from '@aperture/core'

export interface AuthorMatchPayload {
  /** The lift applied to the match, 0-1 (the panel rounds it with the rest). */
  lift: number
  people: Array<{
    name: string
    /** How many of their titles the viewer liked; may exceed `titles`. */
    liked: number
    titles: Array<{ id: string; title: string; year: number | null }>
  }>
}

export async function resolveAuthorMatch(
  scoreBreakdown: unknown,
  mediaType: 'movie' | 'series'
): Promise<{ authorMatch?: AuthorMatchPayload }> {
  const stored = readAuthorMatch(scoreBreakdown)
  if (!stored) return {}
  // Core's lookup, the one the explanation writer uses, so the panel and the
  // prose name the same titles.
  const byId = await loadAuthorTitleRows([stored], mediaType)
  const people = stored.people
    .map((p) => ({
      name: p.name,
      liked: p.liked,
      titles: p.titleIds.flatMap((id) => {
        const row = byId.get(id)
        return row ? [{ id: row.id, title: row.title, year: row.year }] : []
      }),
    }))
    .filter((p) => p.titles.length > 0)
  // The lift is sent even with nobody left to name (titles gone from the
  // library, or a refresh that found the tie no longer holds): it is part of
  // the stored score, and without it the panel would print it as preferences.
  return stored.lift > 0 || people.length > 0 ? { authorMatch: { lift: stored.lift, people } } : {}
}
