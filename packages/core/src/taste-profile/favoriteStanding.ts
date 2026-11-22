/**
 * What a favourite flag means, decided once for the taste builder, the
 * evidence pool and both explanation generators.
 *
 * Most viewers use the media server's favourite as a "want to watch" list, and
 * the media servers make that list hard to tidy, so the flag carries three
 * different meanings:
 *
 * - **bookmark**: favourited, never played. Real taste evidence (the viewer
 *   chose it), worth a little less than a watch: BOOKMARK_WEIGHT, no favourite
 *   bonus, and it decays from when it first appeared like anything else.
 * - **unsettled**: played, still flagged, but so recently that the flag may
 *   simply be the bookmark nobody removed. Counts as an ordinary watch.
 * - **settled**: still flagged after the viewer moved on (FAVORITE_SETTLED_TITLES
 *   other titles played since, or FAVORITE_SETTLED_DAYS, or a rewatch). This is
 *   the deliberate "loved it", and the only one that earns FAVORITE_BONUS or may
 *   be called a favourite to the viewer.
 *
 * Pure: no database, no clock (callers pass `now`). The thresholds are
 * judgement calls agreed with the operator (2026-11-20), not measurements; the
 * holdout showed the settled rule moves no ranking measurably, its job is to
 * stop a leftover bookmark flag being called "loved". See F-201.
 */

export const FAVORITE_BONUS = 1.5

/** A bookmark's weight before rating and recency, against 1.0 for a watch. */
export const BOOKMARK_WEIGHT = 0.85

/** Other titles (same media type) played since this one, after which a still-set flag is deliberate. */
export const FAVORITE_SETTLED_TITLES = 20

/** Days since the last play after which a still-set flag is deliberate, for viewers who watch little. */
export const FAVORITE_SETTLED_DAYS = 90

/**
 * Plays a film needs before it counts as a rewatch, which settles its flag at
 * once. Not 2: the media server's play count runs high (a viewing in two
 * sittings can count twice; movies/taste.ts caps it for the same reason), and
 * on the measured instance 1,330 played films stood at 2 against 492 at 3, a
 * drop too steep to be rewatching alone (F-201).
 */
export const REWATCH_MIN_PLAYS = 3

/** Whether a film's play count says it was watched again (REWATCH_MIN_PLAYS). Films only. */
export function isFilmRewatch(playCount: number | null | undefined): boolean {
  return playCount != null && playCount >= REWATCH_MIN_PLAYS
}

export type FavoriteStanding = 'none' | 'bookmark' | 'unsettled' | 'settled'

export interface FavoriteFacts {
  isFavorite: boolean
  /** Ever played (a film; for a show, any episode). */
  played: boolean
  /** Watched again (isFilmRewatch). Films only; a show's episode count is not a rewatch. */
  rewatched: boolean
  lastPlayedAt: Date | null
  /**
   * Other titles played after this one's last play. Undefined when the caller
   * did not count, which keeps the old behaviour (the flag is trusted).
   */
  titlesPlayedSince?: number
}

const DAY_MS = 24 * 60 * 60 * 1000

export function favoriteStanding(facts: FavoriteFacts, now: number): FavoriteStanding {
  if (!facts.isFavorite) return 'none'
  if (!facts.played) return 'bookmark'
  if (facts.rewatched) return 'settled'
  if (facts.titlesPlayedSince === undefined) return 'settled'
  if (facts.titlesPlayedSince >= FAVORITE_SETTLED_TITLES) return 'settled'
  // Played but undated: nothing says the flag is a fresh bookmark.
  if (facts.lastPlayedAt === null) return 'settled'
  if ((now - facts.lastPlayedAt.getTime()) / DAY_MS >= FAVORITE_SETTLED_DAYS) return 'settled'
  return 'unsettled'
}

/**
 * The ids of a viewer's SETTLED favourites, from their whole played history of
 * one media type. The one place the rows -> counts -> standing mapping is
 * written, for every reader that needs "is this a favourite to call a
 * favourite" (evidence pools, both writers' viewer blocks, the fallback
 * centroids). Pass every played title, never a truncated list: a count of
 * "titles played since" taken from a top-N list is too low.
 */
export function settledFavoriteIds(
  items: ReadonlyArray<{
    id: string
    isFavorite: boolean
    played: boolean
    rewatched: boolean
    lastPlayedAt: Date | null
  }>,
  now: number
): Set<string> {
  const since = titlesPlayedAfter(items)
  const settled = new Set<string>()
  for (const item of items) {
    const standing = favoriteStanding(
      {
        isFavorite: item.isFavorite,
        played: item.played,
        rewatched: item.rewatched,
        lastPlayedAt: item.lastPlayedAt,
        titlesPlayedSince: item.played && item.lastPlayedAt !== null ? (since.get(item.id) ?? 0) : undefined,
      },
      now
    )
    if (standing === 'settled') settled.add(item.id)
  }
  return settled
}

/**
 * For each played, dated item, how many other played items were last played
 * after it. Items not played, or played with no date, get no entry (they are
 * decided without a count). Ties do not count as "after".
 *
 * `population` is the last-play time of EVERY played title of the media type,
 * when `items` is only part of it (the taste builder leaves out excluded
 * libraries). Moving on is watching anything, so every reader counts over the
 * whole played history and the same favourite is settled for all of them
 * (F-201). Absent, the items are the population.
 */
export function titlesPlayedAfter(
  items: ReadonlyArray<{ id: string; played: boolean; lastPlayedAt: Date | null }>,
  population?: ReadonlyArray<Date>
): Map<string, number> {
  const times = (
    population
      ? population.map((at) => at.getTime())
      : items.filter((item) => item.played && item.lastPlayedAt !== null).map((item) => item.lastPlayedAt!.getTime())
  ).sort((a, b) => a - b)

  const result = new Map<string, number>()
  for (const item of items) {
    if (!item.played || item.lastPlayedAt === null) continue
    const t = item.lastPlayedAt.getTime()
    // First index with a time strictly after t.
    let lo = 0
    let hi = times.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (times[mid] <= t) lo = mid + 1
      else hi = mid
    }
    result.set(item.id, times.length - lo)
  }
  return result
}
