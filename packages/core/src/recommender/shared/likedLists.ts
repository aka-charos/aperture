/**
 * The liked-titles term (F-236): a film high on the lists of films the viewer
 * liked gets a stated lift. Pure, pinned by likedLists.test.ts; the reads are
 * in recommender/likedListsLoad.ts.
 *
 * The taste vector averages everything someone watched, so a film that fits
 * one of their favourites closely and the average only loosely ranks low. Each
 * liked film points at the films on its two lists: what a language model put
 * closest to it (next_title_orders) and its nearest by embedding. Measured on
 * held-out watches, the two together placed more of what people went on to
 * watch than the score alone; a stranger's liked films placed fewer.
 *
 * Films only. For shows the measurement could not tell (F-236).
 */

import { titleWeight, LIKED_WEIGHT } from '../../nextFromHere/rules.js'
import { PLACE_SMOOTHING } from '../../nextFromHere/modelOrder.js'

/** `movie_liked_weight`'s default: the lift at full strength. */
export const DEFAULT_LIKED_WEIGHT = 0.06

/** Past this the term stops being a nudge: at 0.12 half the list had changed and predictions were no better. */
export const MAX_LIKED_WEIGHT = 0.15

/** How many of the viewer's liked films point at others: the ones that weigh most in their taste vector. */
export const LIKED_FILMS_USED = 200

/** How many of a film's nearest by embedding its list holds. A model's list has about as many. */
export const NEAREST_LISTED = 30

/**
 * The lift grows with how many films the viewer liked: none up to the first of
 * these, full from the second. Below about 150 films seen the measurement
 * found no gain either way, and a ramp keeps a list from changing overnight.
 */
const LIKED_NONE_UP_TO = 50
const LIKED_FULL_AT = 150

/** The film with this many stronger ones gets the full lift, and so do those. */
const FULL_FROM = 10

/** Below this share of the full lift there is none, so what is stored stays what a person could be told. */
export const MIN_AFFINITY = 0.15

/** How many of the liked films behind a lift are kept, those it stands closest to first. */
export const LIKED_TITLES_STORED = 5

/** A film the viewer played and liked. */
export interface LikedFilm {
  id: string
  /** Its weight in the taste vector. */
  weight: number
}

/** The films closest to one film, each list closest first. */
export interface FilmLists {
  model: readonly string[]
  nearest: readonly string[]
}

/** Whether a played film is one the viewer liked: rated 7 or more, or finished without a rating (the author term's rule). */
export function isLikedFilm(rating: number | null | undefined): boolean {
  return titleWeight({ rating: rating ?? null, finished: true }) >= LIKED_WEIGHT
}

/** The liked films whose lists are read: the heaviest `LIKED_FILMS_USED`. */
export function filmsUsed(liked: readonly LikedFilm[]): LikedFilm[] {
  return [...liked]
    .filter((film) => film.weight > 0)
    .sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1))
    .slice(0, LIKED_FILMS_USED)
}

/** How much of the lift a viewer with this many liked films gets, 0 to 1. */
export function historyShare(likedFilms: number): number {
  return Math.max(0, Math.min(1, (likedFilms - LIKED_NONE_UP_TO) / (LIKED_FULL_AT - LIKED_NONE_UP_TO)))
}

/** What points at one candidate. */
interface Support {
  strength: number
  /** Liked films pointing at it. */
  count: number
  /**
   * The liked films it stands closest to, by place on their lists alone. Not by
   * strength: that holds the film's weight, which falls by the day, so the films
   * a person is shown, and the explanation written from them, would change with
   * nothing new to say.
   */
  closest: Array<{ id: string; near: number }>
}

const byNearness = (a: { id: string; near: number }, b: { id: string; near: number }) =>
  b.near - a.near || (a.id < b.id ? -1 : 1)

/** Every film the lists name, with how strongly. A film on both lists of one liked film counts twice. */
export function likedSupport(films: readonly LikedFilm[], lists: ReadonlyMap<string, FilmLists>): Map<string, Support> {
  const support = new Map<string, Support>()
  for (const film of films) {
    const own = lists.get(film.id)
    if (!own) continue
    const named = new Map<string, number>()
    for (const list of [own.model, own.nearest]) {
      list.forEach((id, place) => named.set(id, (named.get(id) ?? 0) + 1 / (PLACE_SMOOTHING + place)))
    }
    named.delete(film.id)
    for (const [id, near] of named) {
      const at = support.get(id) ?? { strength: 0, count: 0, closest: [] }
      at.strength += film.weight * near
      at.count += 1
      at.closest.push({ id: film.id, near })
      if (at.closest.length > LIKED_TITLES_STORED) at.closest.sort(byNearness).pop()
      support.set(id, at)
    }
  }
  return support
}

/** What a candidate stores in score_breakdown.likedMatch. */
export interface StoredLikedMatch {
  /** The lift applied to the match, after the cap at 1. */
  lift: number
  /** How much of the full lift it earned, in [MIN_AFFINITY, 1]. */
  affinity: number
  /** The liked films it stands closest to, closest first (capped at LIKED_TITLES_STORED). */
  titleIds: string[]
  /** How many liked films point at it (uncapped). */
  count: number
}

/**
 * Add the term to a scored pool, in place, and return what each lifted
 * candidate stores. Run after the author term, so both stay steps the insights
 * panel can show. The caller re-sorts.
 *
 * Strength is relative to this pool: the tenth strongest candidate and up get
 * the full lift, as far as the viewer's history earns one (`historyShare`;
 * `likedFilms` counts them all, not only those used). A weight outside [0, MAX_LIKED_WEIGHT] or not finite is off,
 * never clamped into a lift nobody configured.
 */
export function applyLikedLifts<C extends { id: string; finalScore: number }>(
  candidates: C[],
  support: ReadonlyMap<string, Support>,
  weight: number,
  likedFilms: number
): Map<string, StoredLikedMatch> {
  const stored = new Map<string, StoredLikedMatch>()
  if (!Number.isFinite(weight) || weight <= 0 || weight > MAX_LIKED_WEIGHT || support.size === 0) return stored
  const share = historyShare(likedFilms)
  if (share === 0) return stored
  const strengths = candidates.flatMap((candidate) => support.get(candidate.id)?.strength ?? []).sort((a, b) => b - a)
  const full = strengths[Math.min(FULL_FROM, strengths.length) - 1]
  if (!(full > 0)) return stored
  for (const candidate of candidates) {
    const at = support.get(candidate.id)
    if (!at) continue
    const affinity = share * Math.min(1, at.strength / full)
    if (affinity < MIN_AFFINITY) continue
    const lift = Math.max(0, Math.min(1, candidate.finalScore + weight * affinity) - candidate.finalScore)
    candidate.finalScore += lift
    stored.set(candidate.id, {
      lift,
      affinity: Math.round(affinity * 1000) / 1000,
      titleIds: [...at.closest].sort(byNearness).map(({ id }) => id),
      count: at.count,
    })
  }
  return stored
}

/**
 * Whether the lists are part of why a film is recommended, for the explanation:
 * at least half the full lift. Below that the panel still shows the step, but
 * a sentence built on it would claim more than it did.
 */
export function likedIsReason(match: StoredLikedMatch | null | undefined): match is StoredLikedMatch {
  return match != null && match.affinity >= 0.5 && match.titleIds.length > 0
}

/** Read score_breakdown.likedMatch back; null for a pick without one and for any unexpected shape. */
export function readLikedMatch(scoreBreakdown: unknown): StoredLikedMatch | null {
  if (typeof scoreBreakdown !== 'object' || scoreBreakdown === null) return null
  const raw = (scoreBreakdown as Record<string, unknown>).likedMatch
  if (typeof raw !== 'object' || raw === null) return null
  const { lift, affinity, titleIds, count } = raw as Record<string, unknown>
  if (typeof lift !== 'number' || !Number.isFinite(lift) || !Array.isArray(titleIds)) return null
  const ids = titleIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
  return {
    lift,
    affinity: typeof affinity === 'number' && Number.isFinite(affinity) ? affinity : 0,
    titleIds: ids,
    count: typeof count === 'number' && Number.isFinite(count) ? Math.max(count, ids.length) : ids.length,
  }
}
