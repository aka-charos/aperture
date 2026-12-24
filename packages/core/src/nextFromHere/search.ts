/**
 * The embedding lookups Next from here reads: a start's nearest titles, and
 * how close named titles are to it. Shared by the page (index.ts) and by the
 * job that asks a model to order what they return (orderQuestions.ts), so both
 * see the same neighbours.
 */

import { query } from '../lib/db.js'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../lib/ai-provider.js'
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

/**
 * How close these titles are to the start, on the same measure as
 * `neighboursOf`: an exact read of a few rows by id, never an index scan. A
 * title with no embedding in the active set is left out. In the order given.
 */
export async function similaritiesTo(view: TrailView, start: number, titles: readonly number[]): Promise<Neighbour[]> {
  const model = titles.length > 0 ? await getActiveEmbeddingModelId() : null
  if (!model) return []
  const tables = {
    movie: { name: await getActiveEmbeddingTableName('embeddings'), id: 'movie_id' },
    series: { name: await getActiveEmbeddingTableName('series_embeddings'), id: 'series_id' },
  }
  const from = view.index.titles[start]
  const similarityOf = new Map<number, number>()
  await Promise.all(
    (['movie', 'series'] as const).map(async (type) => {
      const ids = titles.map((title) => view.index.titles[title]).filter((title) => title.type === type)
      if (ids.length === 0) return
      const rows = await query<{ id: string; similarity: number }>(
        `SELECT e.${tables[type].id}::text AS id, 1 - (e.embedding <=> s.embedding) AS similarity
           FROM ${tables[from.type].name} s
           JOIN ${tables[type].name} e ON e.model = $2 AND e.${tables[type].id} = ANY($3::uuid[])
          WHERE s.${tables[from.type].id} = $1 AND s.model = $2`,
        [from.id, model, ids.map((title) => title.id)]
      )
      for (const row of rows.rows) {
        const title = view.index.byRef.get(formatTitleRef({ type, id: row.id }))
        if (title !== undefined && row.similarity != null) similarityOf.set(title, row.similarity)
      }
    })
  )
  return titles.flatMap((title) => {
    const similarity = similarityOf.get(title)
    return similarity === undefined ? [] : [{ title, similarity }]
  })
}
