/**
 * When a season's recap is looked up (again), and whether a viewer sees it
 * behind a spoiler cover. Pure, pinned by recaps.test.ts.
 */

/** A found recap is re-checked this often: videos are deleted, made private or blocked. */
export const FOUND_RECHECK_DAYS = 30
/** "None found" around a new season (recaps appear in the weeks before it) is asked again this often… */
export const NONE_RECHECK_NEAR_DAYS = 7
/** …and otherwise this often. */
export const NONE_RECHECK_FAR_DAYS = 60
/** How near a next-season premiere, either side, counts as near. */
export const PREMIERE_NEAR_DAYS = 60
/** After a failed attempt (fastCRW down, page unreadable), no retry sooner than this. */
export const FAILURE_BACKOFF_HOURS = 12

const DAY = 24 * 60 * 60 * 1000

export interface StoredSeasonState {
  status: 'found' | 'none' | 'unknown'
  /** Last lookup that reached an answer. Null for a row only failures wrote. */
  checkedAt: string | null
  /** Last lookup of any outcome. */
  attemptedAt: string | null
  /** Premiere of the season after this one, as TMDb last said. */
  nextSeasonAirDate: string | null
  /** The recap it shows has an open report: left alone until an admin rules (core recaps/reports.ts). Absent = no. */
  underReport?: boolean
}

/** Whether a season is due a lookup at `now` (null state = never looked up). */
export function seasonDue(state: StoredSeasonState | null, now: number): boolean {
  if (!state) return true
  if (state.underReport === true) return false
  if (state.attemptedAt && now - Date.parse(state.attemptedAt) < FAILURE_BACKOFF_HOURS * 60 * 60 * 1000) {
    return false
  }
  if (state.status === 'unknown' || !state.checkedAt) return true
  const age = now - Date.parse(state.checkedAt)
  if (Number.isNaN(age)) return true
  if (state.status === 'found') return age >= FOUND_RECHECK_DAYS * DAY
  const premiere = state.nextSeasonAirDate ? Date.parse(state.nextSeasonAirDate) : NaN
  const near = !Number.isNaN(premiere) && Math.abs(premiere - now) <= PREMIERE_NEAR_DAYS * DAY
  return age >= (near ? NONE_RECHECK_NEAR_DAYS : NONE_RECHECK_FAR_DAYS) * DAY
}

/**
 * Whether the library numbers the show's seasons as TMDb does, so that the
 * library's season `season` is TMDb's season `season`. Recaps are stored by
 * TMDb season and drawn on the library's, so where they may disagree
 * (absolute numbering, split or merged seasons) no recap is drawn.
 *
 * The same two signs gap analysis doubts a comparison by
 * (gap-analysis/seriesRules.ts `compareShowSeasons`), applied always rather
 * than only beside a gap: the library holds a season past TMDb's last, or a
 * season with more episodes than TMDb gives it. A season whose TMDb count is
 * unknown can't be vouched for. `heldEpisodes` counts distinct episode
 * numbers per library season (a two-part file counts once, as TMDb often
 * lists it).
 */
export function numberingAgrees(input: {
  season: number
  heldEpisodes: ReadonlyMap<number, number>
  tmdbEpisodeCounts: ReadonlyMap<number, number>
  tmdbLastSeason: number | null
}): boolean {
  const count = input.tmdbEpisodeCounts.get(input.season)
  if (count === undefined || input.tmdbLastSeason === null) return false
  for (const [n, held] of input.heldEpisodes) {
    if (n <= 0 || held <= 0) continue
    if (n > input.tmdbLastSeason) return false
    const tmdb = input.tmdbEpisodeCounts.get(n)
    if (tmdb !== undefined && held > tmdb) return false
  }
  return true
}

/**
 * Whether a viewer sees season `season`'s recap behind a spoiler cover. Never
 * whether they may see it: people watch elsewhere, so the record here is no
 * proof they haven't seen a season. Uncovered once they played an episode of
 * this season or a later one, or once they said they had seen it.
 */
export function recapCovered(
  season: number,
  highestPlayedSeason: number | null,
  revealedThrough: number | null
): boolean {
  if (highestPlayedSeason !== null && highestPlayedSeason >= season) return false
  if (revealedThrough !== null && revealedThrough >= season) return false
  return true
}
