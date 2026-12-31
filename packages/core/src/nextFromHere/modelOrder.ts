/**
 * How a stored model order changes what Next from here lists, and every other
 * list that starts from one title (storedPicks.ts). F-228. Pure, pinned by
 * modelOrder.test.ts.
 *
 * A language model was shown the titles nearest to a start by embedding and
 * named the ones closest to it, best first (orderPrompt.ts asks, orderStore.ts
 * keeps the answers). It knows the titles, where the embedding only knows the
 * text describing them: a title that shares a number or a place with the start
 * stands high by embedding and is passed over here.
 *
 * The picks come first; the order everything else already had decides what
 * follows. Within the picks the model's order leads and the embedding's nudges
 * it (`EMBEDDING_NUDGE`): the blend that did best on the films it was tuned on
 * without letting a passed-over title back above a pick.
 *
 * Only a title the model could choose from is ever passed over. One the
 * library gained since, and that has no order of its own yet, was never
 * compared with the start, so it keeps the place its similarity gives it.
 */

import type { Candidate, Neighbour } from './taste.js'

/** How many titles a model is asked for: enough that a viewer who has seen half of them still gets a full list. */
export const PICKS_ASKED = 30

/** The constant of a reciprocal rank: the first few places differ, the later ones hardly do. */
export const PLACE_SMOOTHING = 10
/** What the existing order's place counts for, beside the model's 1. */
const EMBEDDING_NUDGE = 0.25

/**
 * An arrival joins an older title's list only when it put that title among its
 * own first few. Over 258 titles asked with one prompt, a title ranked in the
 * first five picked the other back 75% of the time, mostly in its own first
 * five; from the sixth place down it was 40 to 44%.
 */
export const JOIN_WITHIN = 5

/** A title that came after the start's order was made, and the place its own order gave the start (1 is closest). */
export interface Arrival {
  ref: string
  place: number
}

/**
 * The start's picks with the titles added since. Each arrival takes the place
 * it gave the start, just before the pick already there: the pair was judged
 * once, from the other side. One already picked keeps its place.
 */
export function withArrivals(picks: readonly string[], arrivals: readonly Arrival[]): string[] {
  const held = new Set(picks)
  const joining = arrivals
    .filter((arrival) => !held.has(arrival.ref) && arrival.place >= 1 && arrival.place <= JOIN_WITHIN)
    .sort((a, b) => a.place - b.place || (a.ref < b.ref ? -1 : 1))
  const out: string[] = []
  let next = 0
  picks.forEach((ref, index) => {
    while (next < joining.length && joining[next].place <= index + 1) out.push(joining[next++].ref)
    out.push(ref)
  })
  while (next < joining.length) out.push(joining[next++].ref)
  return out
}

/** The neighbours with the picks a search did not reach, closest first. A pick may lie deeper than a page searches. */
export function withPickedNeighbours(found: readonly Neighbour[], picks: readonly Neighbour[]): Neighbour[] {
  const have = new Set(found.map(({ title }) => title))
  const missing = picks.filter(({ title }) => !have.has(title))
  if (missing.length === 0) return [...found]
  return [...found, ...missing].sort((a, b) => b.similarity - a.similarity)
}

/**
 * `after`, a re-ordering of `before`, with the titles that keep their place
 * put back where they stood. The rest fill the places left, in `after`'s order.
 */
function keepingPlaces<T>(before: readonly T[], after: readonly T[], keeps: (title: T) => boolean): T[] {
  const rest = after.filter((title) => !keeps(title))
  let next = 0
  return before.map((title) => (keeps(title) ? title : rest[next++]))
}

/**
 * The neighbours in the order "closest in feel" counts them: the picks as the
 * model placed them, then the rest by similarity, with a title never compared
 * with the start at its own place. It is what a reason quotes ("#4"), so it
 * must follow the judgement the list was made by. `neighbours` closest first.
 */
export function closestFirst(
  neighbours: readonly Neighbour[],
  picks: readonly number[],
  neverCompared: ReadonlySet<number> = new Set()
): number[] {
  const byCloseness = [...new Set(neighbours.map(({ title }) => title))]
  if (picks.length === 0) return byCloseness
  const near = new Set(byCloseness)
  const picked = new Set(picks.filter((title) => near.has(title)))
  return keepingPlaces(
    byCloseness,
    [...picked, ...byCloseness.filter((title) => !picked.has(title))],
    (title) => neverCompared.has(title) && !picked.has(title)
  )
}

/**
 * Titles in the order to list them: the picks first, by the model's place with
 * a nudge from the similarity one, then the rest by similarity, with a title
 * never compared with the start still at the place it had. `byCloseness` holds
 * every title once, closest first; a pick that is not in it is left out.
 */
export function inPickedOrder<T>(
  byCloseness: readonly T[],
  picks: readonly T[],
  neverCompared: ReadonlySet<T> = new Set()
): T[] {
  const placeOf = new Map(picks.map((title, place) => [title, place]))
  const blended = byCloseness
    .flatMap((title, standing) => {
      const place = placeOf.get(title)
      if (place === undefined) return []
      return [{ title, place, weight: 1 / (PLACE_SMOOTHING + place) + EMBEDDING_NUDGE / (PLACE_SMOOTHING + standing) }]
    })
    .sort((a, b) => b.weight - a.weight || a.place - b.place)
    .map(({ title }) => title)
  const picked = new Set(blended)
  return keepingPlaces(
    byCloseness,
    [...blended, ...byCloseness.filter((title) => !picked.has(title))],
    (title) => neverCompared.has(title) && !picked.has(title)
  )
}

/**
 * The candidates in that order. `candidates` in the order they already had,
 * neighbours before the rest. Only a neighbour is lifted: a pick with no
 * embedding left is a title that shares someone, and stays where that puts it.
 */
export function picksFirst(
  candidates: readonly Candidate[],
  picks: readonly number[],
  neverCompared: ReadonlySet<number> = new Set()
): Candidate[] {
  if (picks.length === 0) return [...candidates]
  const near = candidates.filter((candidate) => candidate.quadrant !== 'linkedDifferent')
  const order = inPickedOrder(near.map(({ title }) => title), picks, neverCompared)
  const byTitle = new Map(near.map((candidate) => [candidate.title, candidate]))
  return [
    // Only the order means anything; 1 or more keeps them above the rest (taste.ts `Candidate.score`).
    ...order.map((title, place) => ({ ...byTitle.get(title)!, score: order.length - place })),
    ...candidates.filter((candidate) => candidate.quadrant === 'linkedDifferent'),
  ]
}
