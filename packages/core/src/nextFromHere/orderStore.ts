/**
 * The stored model orders (`next_title_orders`, 0239): what a page reads, what
 * is still to be asked, and how an answer is kept. The rules are pure and live
 * in modelOrder.ts; the asking is orderJob.ts and orderBatches.ts. F-228.
 */

import { query, queryOne } from '../lib/db.js'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../lib/ai-provider.js'
import { binderFor, libraryScopeSql, type LibraryScope } from '../lib/libraryScope.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../recommender/watchedExclusion.js'
import type { TrailView } from '../trails/graph.js'
import { formatTitleRef, type TitleRef } from '../trails/rules.js'
import { JOIN_WITHIN, withArrivals, type Arrival } from './modelOrder.js'

/** Days before a title the model could not answer for is asked again. */
const RETRY_AFTER_DAYS = 7
/**
 * A title is asked again once this many newer ones picked it: its own list has
 * then never been compared with them. An arrival picks 30 titles, so few reach
 * it: at the rate this library grew over a year, only the most picked do.
 */
export const ASK_AGAIN_AFTER = 5

/**
 * Notes which titles a model can be offered from `at` on: those in the scope's
 * credits index with an embedding. Run before anything is asked, by the job
 * and by an export, with the clock the orders are dated by.
 *
 * What makes a title NEW to an older list is that it could not be offered when
 * that list was made, and the library's own date does not say so: a title may
 * be synced hours before it is embedded, or sit for a year in a library
 * switched off. The first date stands: a title that drops out for a while (a
 * library switched off, a new embedding set half made) was still compared
 * before, and re-dating it would ask about every list again.
 */
export async function noteOfferableTitles(scope: LibraryScope, view: TrailView, at: Date): Promise<void> {
  const params: unknown[] = []
  const orderable = await orderableSql(scope, params)
  if (!orderable) return
  const bind = binderFor(params)
  const inIndex = view.index.titles.filter((_, title) => view.allowed[title]).map(({ id }) => id)
  await query(
    `INSERT INTO next_title_orders (media_type, media_id, first_offered_at)
     SELECT t.type, t.id, ${bind(at)}::timestamptz FROM (${orderable}) t WHERE t.id = ANY(${bind(inIndex)}::uuid[])
     ON CONFLICT (media_type, media_id) DO UPDATE SET first_offered_at = EXCLUDED.first_offered_at
      WHERE next_title_orders.first_offered_at IS NULL`,
    params
  )
}

/** A title's stored order. */
export interface StoredOrder {
  ref: TitleRef
  /** Refs, closest first, with the titles that came since it was made in their places (`withArrivals`). */
  picks: string[]
  orderedAt: Date
  firstOfferedAt: Date | null
}

/** The stored order for one title, or null when it has none. */
export async function loadModelOrder(ref: TitleRef): Promise<StoredOrder | null> {
  const stored = await queryOne<{ picks: string[]; ordered_at: Date; first_offered_at: Date | null }>(
    `SELECT picks, ordered_at, first_offered_at FROM next_title_orders
      WHERE media_type = $1 AND media_id = $2 AND picks IS NOT NULL`,
    [ref.type, ref.id]
  )
  if (!stored) return null
  const arrivals = await query<Arrival>(
    `SELECT media_type || ':' || media_id AS ref, array_position(picks, $1) AS place
       FROM next_title_orders
      WHERE picks @> ARRAY[$1]::text[]
        AND array_position(picks, $1) <= ${JOIN_WITHIN}
        AND first_offered_at > $2`,
    [formatTitleRef(ref), stored.ordered_at]
  )
  return {
    ref,
    picks: withArrivals(stored.picks, arrivals.rows),
    orderedAt: stored.ordered_at,
    firstOfferedAt: stored.first_offered_at,
  }
}

/**
 * Of these titles, the ones no model ever compared with the order's own title:
 * it could not be offered them, and they have no order that could have been
 * offered it. A title with no row is one no run has seen yet.
 */
export async function neverComparedWith(order: StoredOrder, refs: readonly TitleRef[]): Promise<Set<string>> {
  const rows = await query<{ ref: string }>(
    `SELECT media_type || ':' || media_id AS ref
       FROM next_title_orders
      WHERE (media_type, media_id) IN (SELECT * FROM unnest($1::text[], $2::uuid[]))
        AND (first_offered_at <= $3 OR (picks IS NOT NULL AND ordered_at >= $4))`,
    [refs.map(({ type }) => type), refs.map(({ id }) => id), order.orderedAt, order.firstOfferedAt]
  )
  const compared = new Set(rows.rows.map(({ ref }) => ref))
  return new Set(refs.map(formatTitleRef).filter((ref) => !compared.has(ref)))
}

/**
 * Every title an order can be made for: in an enabled library, with an
 * embedding in the active set. Binds onto `params`.
 */
async function orderableSql(scope: LibraryScope, params: unknown[]): Promise<string | null> {
  const model = await getActiveEmbeddingModelId()
  if (!model) return null
  const bind = binderFor(params)
  const modelParam = bind(model)
  const part = async (type: 'movie' | 'series') => {
    const table = await getActiveEmbeddingTableName(type === 'movie' ? 'embeddings' : 'series_embeddings')
    return `SELECT '${type}' AS type, t.id, t.imdb_vote_count AS votes
       FROM ${type === 'movie' ? 'movies' : 'series'} t
      WHERE ${libraryScopeSql(scope, 't', bind)}
        AND EXISTS (SELECT 1 FROM ${table} e WHERE e.${type}_id = t.id AND e.model = ${modelParam})`
  }
  return `${await part('movie')}\n UNION ALL\n${await part('series')}`
}

/** Titles to ask about, and how many are due in all. */
export interface DueOrders {
  refs: TitleRef[]
  total: number
}

/**
 * The titles due an order: those never asked, the household's most watched
 * first, then the best known; after them, those enough newer titles picked.
 */
export async function dueOrders(scope: LibraryScope, limit: number): Promise<DueOrders> {
  const params: unknown[] = []
  const orderable = await orderableSql(scope, params)
  if (!orderable) return { refs: [], total: 0 }
  const bind = binderFor(params)
  const rows = await query<{ type: 'movie' | 'series'; id: string; total: string }>(
    `WITH orderable AS (${orderable}),
     watched AS (
       SELECT 'movie' AS type, wh.movie_id AS id, COUNT(DISTINCT wh.user_id) AS people
         FROM watch_history wh
        WHERE wh.movie_id IS NOT NULL AND ${WATCH_HISTORY_PLAYED_SQL}
        GROUP BY wh.movie_id
       UNION ALL
       SELECT 'series', e.series_id, COUNT(DISTINCT wh.user_id)
         FROM watch_history wh JOIN episodes e ON e.id = wh.episode_id
        WHERE ${WATCH_HISTORY_PLAYED_SQL}
        GROUP BY e.series_id
     ),
     picked AS (
       SELECT pick.ref, o.first_offered_at
         FROM next_title_orders o
         JOIN orderable t ON t.type = o.media_type AND t.id = o.media_id
        CROSS JOIN LATERAL unnest(o.picks) AS pick(ref)
        WHERE o.first_offered_at > (SELECT MIN(ordered_at) FROM next_title_orders)
     ),
     outdated AS (
       SELECT o.media_type, o.media_id
         FROM next_title_orders o
         JOIN picked ON picked.ref = o.media_type || ':' || o.media_id AND picked.first_offered_at > o.ordered_at
        GROUP BY o.media_type, o.media_id
       HAVING COUNT(*) >= ${ASK_AGAIN_AFTER}
     )
     SELECT t.type, t.id::text AS id, COUNT(*) OVER () AS total
       FROM orderable t
       LEFT JOIN next_title_orders o ON o.media_type = t.type AND o.media_id = t.id
       LEFT JOIN outdated d ON d.media_type = t.type AND d.media_id = t.id
       LEFT JOIN watched w ON w.type = t.type AND w.id = t.id
      WHERE (o.picks IS NULL OR d.media_id IS NOT NULL)
        AND (o.failed_at IS NULL OR o.failed_at < NOW() - INTERVAL '${RETRY_AFTER_DAYS} days')
      ORDER BY (o.picks IS NOT NULL), COALESCE(w.people, 0) DESC, COALESCE(t.votes, 0) DESC, t.id
      LIMIT ${bind(limit)}`,
    params
  )
  return {
    refs: rows.rows.map(({ type, id }) => ({ type, id })),
    total: Number(rows.rows[0]?.total ?? 0),
  }
}

/** One answer to keep. */
export interface ModelOrder {
  ref: TitleRef
  picks: string[]
  /** 'provider:model' for the job, the name given at import otherwise. */
  model: string
  /** When the candidates were read. */
  askedAt: Date
}

/**
 * Keeps an answer, unless the title already has one from candidates read later
 * (an import that waited while the job went on) or has left the library.
 * Returns whether it was kept.
 */
export async function storeModelOrder({ ref, picks, model, askedAt }: ModelOrder): Promise<boolean> {
  const result = await query(
    `INSERT INTO next_title_orders (media_type, media_id, picks, model, ordered_at)
     SELECT $1, $2::uuid, $3::text[], $4, $5
      WHERE EXISTS (SELECT 1 FROM ${ref.type === 'movie' ? 'movies' : 'series'} WHERE id = $2::uuid)
     ON CONFLICT (media_type, media_id) DO UPDATE SET
       picks = EXCLUDED.picks, model = EXCLUDED.model, ordered_at = EXCLUDED.ordered_at,
       failed_at = NULL, failure = NULL
      WHERE next_title_orders.ordered_at IS NULL OR next_title_orders.ordered_at < EXCLUDED.ordered_at`,
    [ref.type, ref.id, picks, model, askedAt]
  )
  return (result.rowCount ?? 0) > 0
}

/** Records that a title could not be ordered, so it waits its turn again. The picks it had stay. */
export async function storeOrderFailure(ref: TitleRef, failure: string): Promise<void> {
  await query(
    `INSERT INTO next_title_orders (media_type, media_id, failed_at, failure)
     VALUES ($1, $2, NOW(), $3)
     ON CONFLICT (media_type, media_id) DO UPDATE SET failed_at = NOW(), failure = EXCLUDED.failure`,
    [ref.type, ref.id, failure.slice(0, 500)]
  )
}

/**
 * Forgets every order one model made, so those titles list by similarity again
 * and are due to be asked. Returns how many.
 */
export async function clearModelOrders(model: string): Promise<number> {
  const result = await query(
    `UPDATE next_title_orders SET picks = NULL, model = NULL, ordered_at = NULL WHERE model = $1 AND picks IS NOT NULL`,
    [model]
  )
  return result.rowCount ?? 0
}

/** Drops the orders of titles the library no longer holds. */
export async function removeOrphanedOrders(): Promise<number> {
  const result = await query(
    `DELETE FROM next_title_orders o
      WHERE (o.media_type = 'movie' AND NOT EXISTS (SELECT 1 FROM movies m WHERE m.id = o.media_id))
         OR (o.media_type = 'series' AND NOT EXISTS (SELECT 1 FROM series s WHERE s.id = o.media_id))`
  )
  return result.rowCount ?? 0
}

/** How far the library is covered, for the console. */
export interface ModelOrderCoverage {
  /** Titles an order can be made for. */
  total: number
  /** Of those, the ones that have one. */
  ordered: number
  /** Which model made how many, most first. */
  byModel: Array<{ model: string; titles: number }>
}

export async function modelOrderCoverage(scope: LibraryScope): Promise<ModelOrderCoverage> {
  const params: unknown[] = []
  const orderable = await orderableSql(scope, params)
  if (!orderable) return { total: 0, ordered: 0, byModel: [] }
  const rows = await query<{ model: string | null; ordered: boolean; titles: string }>(
    `SELECT o.model, o.picks IS NOT NULL AS ordered, COUNT(*) AS titles
       FROM (${orderable}) t
       LEFT JOIN next_title_orders o ON o.media_type = t.type AND o.media_id = t.id AND o.picks IS NOT NULL
      GROUP BY 1, 2
      ORDER BY COUNT(*) DESC, o.model`,
    params
  )
  const byModel = rows.rows
    .filter((row) => row.ordered)
    .map((row) => ({ model: row.model ?? '', titles: Number(row.titles) }))
  return {
    total: rows.rows.reduce((sum, row) => sum + Number(row.titles), 0),
    ordered: byModel.reduce((sum, row) => sum + row.titles, 0),
    byModel,
  }
}
