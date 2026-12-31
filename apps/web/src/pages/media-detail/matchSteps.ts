/**
 * The insights panel's arithmetic line: blended → preferences ± → director + →
 * films like it + → match. Pure, so the rounding rule is pinned (matchSteps.test.ts).
 *
 * Every step is derived from ROUNDED percentages, never rounded on its own:
 * rounding three floats independently lets the printed line fail to add up by
 * a point, and a line whose whole job is to be checked must add up.
 *
 * The two lifts are applied after the preference nudge, the author's (core
 * recommender/shared/authorAffinity.ts) before the liked films' (likedLists.ts),
 * so each step is read back from the match, last first, and the preference step
 * is what lies between the blend and the rest.
 */

export interface MatchSteps {
  basePct: number | null
  preferenceDeltaPct: number
  authorDeltaPct: number
  likedDeltaPct: number
  matchPct: number
}

export function matchSteps(scores: {
  final: number | null | undefined
  base: number | null | undefined
  authorLift?: number | null
  likedLift?: number | null
}): MatchSteps {
  const final = scores.final ?? 0
  const matchPct = Math.round(final * 100)
  const liked = liftOf(scores.likedLift)
  const author = liftOf(scores.authorLift)
  const beforeLikedPct = Math.round((final - liked) * 100)
  const likedDeltaPct = liked > 0 ? matchPct - beforeLikedPct : 0
  const authorDeltaPct = author > 0 ? beforeLikedPct - Math.round((final - liked - author) * 100) : 0
  const basePct = scores.base != null ? Math.round(scores.base * 100) : null
  const preferenceDeltaPct = basePct != null ? matchPct - likedDeltaPct - authorDeltaPct - basePct : 0
  return { basePct, preferenceDeltaPct, authorDeltaPct, likedDeltaPct, matchPct }
}

function liftOf(value: number | null | undefined): number {
  return value != null && Number.isFinite(value) && value > 0 ? value : 0
}

/** How many of the viewer's titles the tie line names before "and N more". */
export const AUTHOR_TITLES_NAMED = 3

/**
 * The titles a tie line names, and how many more it only counts. `liked` is
 * the server's count of the viewer's liked titles by that person, which may
 * exceed the titles it sent.
 */
export function namedTieTitles(
  titles: ReadonlyArray<{ title: string }>,
  liked: number
): { named: string[]; more: number } {
  const named = titles.slice(0, AUTHOR_TITLES_NAMED).map((t) => t.title)
  return { named, more: Math.max(0, Math.max(liked, titles.length) - named.length) }
}
