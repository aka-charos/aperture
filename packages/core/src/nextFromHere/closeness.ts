/** How close named titles are to a start, read by id. */

import { query } from '../lib/db.js'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../lib/ai-provider.js'
import type { TrailView } from '../trails/graph.js'
import { formatTitleRef } from '../trails/rules.js'
import type { Neighbour } from './taste.js'

/**
 * How close these titles are to the start, on the same measure as
 * `neighboursOf` (search.ts): an exact read of a few rows by id, never an index scan. A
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
