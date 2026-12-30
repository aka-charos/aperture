/**
 * The nearest titles by embedding that Next from here reads. Shared by the
 * page (index.ts) and by the job that asks a model to order what they return
 * (orderQuestions.ts), so both see the same neighbours: plain similarity, never
 * a list a model has already ordered.
 */

import type { LibraryScope } from '../lib/libraryScope.js'
import { createChildLogger } from '../lib/logger.js'
import { getSimilarMovies, getSimilarSeries } from '../similarity/index.js'
import type { TrailView } from '../trails/graph.js'
import { formatTitleRef } from '../trails/rules.js'
import { comparableNeighbours, type NeighbourSearch } from './neighbours.js'
import { NEIGHBOUR_POOL } from './rules.js'
import type { Neighbour } from './taste.js'

const logger = createChildLogger('next-from-here')

/** The start's embedding neighbours, closest first; empty when it has no embedding. Throws when the lookup fails. */
export async function searchNeighbours(
  view: TrailView,
  scope: LibraryScope,
  start: number,
  limit: number
): Promise<NeighbourSearch> {
  const title = view.index.titles[start]
  const options = { limit, includeCrossMedia: true, scope }
  const result =
    title.type === 'movie' ? await getSimilarMovies(title.id, options) : await getSimilarSeries(title.id, options)
  const { kept, more } = comparableNeighbours(
    result.connections,
    (connection) => connection.item.type === title.type,
    limit
  )
  const neighbours: Neighbour[] = []
  for (const connection of kept) {
    const position = view.index.byRef.get(formatTitleRef({ type: connection.item.type, id: connection.item.id }))
    if (position !== undefined) neighbours.push({ title: position, similarity: connection.similarity })
  }
  return { neighbours, more }
}

/** `searchNeighbours` for a page: a failed lookup reads as no neighbours, and it never rejects. */
export async function neighboursOf(
  view: TrailView,
  scope: LibraryScope,
  start: number,
  limit: number = NEIGHBOUR_POOL
): Promise<NeighbourSearch> {
  try {
    return await searchNeighbours(view, scope, start, limit)
  } catch (err) {
    // The credits still answer; only the "close in feel" side is lost.
    logger.warn({ err, ref: formatTitleRef(view.index.titles[start]) }, 'Next from here: no embedding neighbours')
    return { neighbours: [], more: false }
  }
}
