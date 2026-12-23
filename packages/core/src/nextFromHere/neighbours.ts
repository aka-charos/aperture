/**
 * Which of the start's embedding neighbours may be listed, and how deep to
 * look for them. Pure (the lookup itself is injected), pinned by
 * nextFromHere.test.ts.
 *
 * Films and shows are ordered on one scale, but the lookup returns two lists,
 * each cut at its own length. A show further away than the last film returned
 * is further than films nobody asked for, so listing it would say it is closer
 * than they are. It is left out, and a list that comes up short looks deeper
 * instead (F-226).
 */

import { crossMediaSlots } from '../similarity/crossMedia.js'
import { MAX_NEIGHBOUR_POOL, NEIGHBOUR_POOL } from './rules.js'
import { pickClose, type Candidate, type Neighbour } from './taste.js'

/** One lookup's answer: the neighbours that may be listed, and whether a deeper one could add any. */
export interface NeighbourSearch {
  neighbours: Neighbour[]
  more: boolean
}

/**
 * What a lookup of `limit` places may list. `found` is its answer, closest
 * first; the start's own media type gets every place but the ones reserved for
 * the other (similarity/crossMedia.ts), and those too when the other type
 * cannot fill them. So fewer than that means there are no more of its own, and
 * every title of the other type found is one a closer title was not hidden
 * behind.
 */
export function comparableNeighbours<T extends { similarity: number }>(
  found: readonly T[],
  isOwnType: (neighbour: T) => boolean,
  limit: number
): { kept: T[]; more: boolean } {
  const more = found.length >= limit
  const own = found.filter(isOwnType)
  if (!more || own.length < limit - crossMediaSlots(limit)) return { kept: [...found], more }
  const furthestOwn = own.reduce((furthest, { similarity }) => Math.min(furthest, similarity), Infinity)
  return { kept: found.filter((n) => isOwnType(n) || n.similarity >= furthestOwn), more }
}

/**
 * The candidates from the start, from a search deep enough to list `wanted`
 * close ones. The first search is enough unless the viewer has seen most of
 * what is nearest, or one person made it; then each next one is twice as deep,
 * up to MAX_NEIGHBOUR_POOL. One that fails or adds nothing keeps what there was.
 */
export async function candidatesWithin(
  first: NeighbourSearch,
  wanted: number,
  score: (neighbours: readonly Neighbour[]) => Candidate[],
  search: (limit: number) => Promise<NeighbourSearch>
): Promise<Candidate[]> {
  let current = first
  let candidates = score(current.neighbours)
  for (let limit = NEIGHBOUR_POOL * 2; limit <= MAX_NEIGHBOUR_POOL; limit *= 2) {
    if (!current.more || pickClose(candidates, wanted).length >= wanted) break
    const deeper = await search(limit)
    if (deeper.neighbours.length <= current.neighbours.length) break
    current = deeper
    candidates = score(current.neighbours)
  }
  return candidates
}
