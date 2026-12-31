import { createChildLogger } from '../lib/logger.js'
import { query, queryOne } from '../lib/db.js'
import {
  getEmbeddingInvocation,
  getActiveEmbeddingModelId,
  getActiveEmbeddingTableName,
} from '../lib/ai-provider.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../recommender/watchedExclusion.js'
import { computeConnectionReasons, type ConnectionReason } from './reasons.js'
import { selectWithCrossMediaSlots } from './crossMedia.js'
import { fillList } from './fillList.js'
import { topBilledActorsSql } from '../media/castLimits.js'
import { getTopMovies, getTopSeries } from '../topPicks/popularity.js'
import { listOrderFor } from '../nextFromHere/storedPicks.js'

const logger = createChildLogger('similarity')

// ============================================================================
// Types
// ============================================================================

export interface SimilarityItem {
  id: string
  title: string
  year: number | null
  poster_url: string | null
  type: 'movie' | 'series'
  genres: string[]
  directors: string[]
  actors: Array<{ name: string; role?: string; thumb?: string }>
  collection_name: string | null
  network: string | null
  keywords: string[]
  studios: Array<{ name: string }>
}

export interface SimilarityConnection {
  item: SimilarityItem
  similarity: number
  reasons: ConnectionReason[]
}

export interface SimilarityResult {
  center: SimilarityItem
  connections: SimilarityConnection[]
}

export interface GraphNode {
  id: string
  title: string
  year: number | null
  poster_url: string | null
  type: 'movie' | 'series'
  isCenter: boolean
  isPrimary?: boolean
  primaryLabel?: string
}

export interface GraphEdge {
  source: string
  target: string
  similarity: number
  reasons: ConnectionReason[]
}

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export type GraphSource = 'ai-movies' | 'ai-series' | 'watching' | 'top-movies' | 'top-series'

export interface SimilarityOptions {
  limit?: number
  includeCrossMedia?: boolean
  depth?: number // How many levels of connections to fetch (1 = direct only, 2 = include connections of connections)
  userId?: string // If provided, user preferences are applied (hide watched, full franchise mode)
  /**
   * What the viewer may be shown (lib/libraryScope.ts). Resolved from `userId`
   * when omitted; with neither, nothing is filtered — the internal callers that
   * have no viewer.
   */
  scope?: LibraryScope
  /**
   * Leave titles `userId` has played off the graph. On the multi-level graph an
   * explicit value overrides the stored preference (the Explore switch);
   * absent falls back to it.
   */
  hideWatched?: boolean
}

/** Deepest multi-level graph built. maxNodes stops growing at 3 anyway. */
export const MAX_GRAPH_DEPTH = 3
/** Most neighbours asked for per title, and most centres per graph. */
export const MAX_GRAPH_LIMIT = 50

/**
 * Clamp a requested count to [1, max], reading a missing or non-numeric value
 * as `fallback`. Every loop and LIMIT below is sized by these numbers.
 */
export function clampGraphCount(value: number | undefined, fallback: number, max: number): number {
  if (value == null || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(1, Math.floor(value)))
}

/**
 * `fn` over `items` with at most `concurrency` in flight, results in input
 * order. Each scoped kNN lookup holds a pooled connection for its transaction,
 * so an unbounded Promise.all over twenty centres would take the whole pool.
 */
async function mapLimited<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return results
}

/** Concurrent neighbour lookups while building one graph. */
const LOOKUP_CONCURRENCY = 4

/** Neighbours of one title by similarity alone, by its media type. */
function similarFor(
  item: { id: string; type: 'movie' | 'series' },
  options: SimilarityOptions
): Promise<SimilarityResult> {
  return item.type === 'movie' ? getSimilarMovies(item.id, options) : getSimilarSeries(item.id, options)
}

/**
 * How many of the nearest titles a list looks through when the start has a
 * stored order: as many as an HNSW scan returns by default, so it costs no
 * deeper search. The picks beyond them are read by id.
 */
export const ORDERED_SEARCH_LIMIT = 40

interface RelatedTitles extends SimilarityResult {
  /** Ids of the connections a language model chose for this title. */
  picked: ReadonlySet<string>
}

interface RelatedOptions extends SimilarityOptions {
  /** Ids to leave out (what the viewer has seen). The list is filled with the next closest. */
  skip?: ReadonlySet<string>
}

async function relatedTo(
  item: { id: string; type: 'movie' | 'series' },
  { skip, ...options }: RelatedOptions
): Promise<RelatedTitles> {
  const { limit = 12, includeCrossMedia = false } = options
  const scope = await resolveScope(options)
  const order = scope ? await listOrderFor(scope, item) : null
  const chosen = order?.picked.filter((pick) => includeCrossMedia || pick.type === item.type) ?? []
  const picks = chosen.filter((pick) => !skip?.has(pick.id))
  const picked: ReadonlySet<string> = new Set(picks.map((pick) => pick.id))
  const hiding = skip !== undefined && skip.size > 0
  if (chosen.length === 0 && !hiding) {
    return { ...(await similarFor(item, { ...options, scope })), picked }
  }

  let center: SimilarityItem | null = null
  const connections = await fillList(
    limit,
    Math.max(hiding ? limit * 4 : limit, chosen.length > 0 ? ORDERED_SEARCH_LIMIT : 0),
    async (depth) => {
      const near = await similarFor(item, { ...options, scope, limit: depth })
      center = near.center
      return near.connections
    },
    async (near) => {
      let listed = near.filter((conn) => !skip?.has(conn.item.id))
      if (scope && order && picks.length > 0) {
        const from = center!
        const reached = new Set(listed.map((conn) => conn.item.id))
        const deeper = picks.filter((pick) => !reached.has(pick.id))
        const items = await loadItems(deeper, scope)
        for (const pick of deeper) {
          const found = items.get(pick.id)
          if (found) listed.push(buildConnection(from, found, pick.similarity))
        }
        listed.sort((a, b) => b.similarity - a.similarity)
        listed = await order.arrange(listed, (conn) => conn.item)
      }
      return includeCrossMedia
        ? selectWithCrossMediaSlots(listed, (conn) => conn.item.type !== item.type, limit)
        : listed.slice(0, limit)
    }
  )
  return { center: center!, connections, picked }
}

/**
 * The titles to show beside one title: those a language model put closest to
 * it, in its order, then the nearest by similarity (nextFromHere/modelOrder.ts;
 * F-235). A title with no stored order lists by similarity.
 *
 * getSimilarMovies and getSimilarSeries stay plain similarity: the model is
 * asked about what they return, so an order inside them would feed on itself.
 */
export async function getRelatedTitles(
  item: { id: string; type: 'movie' | 'series' },
  options: SimilarityOptions = {}
): Promise<SimilarityResult> {
  const { center, connections } = await relatedTo(item, options)
  return { center, connections }
}

/** Every title of either type `userId` has played, for hide-watched filters. */
async function getUserWatchedIds(userId: string): Promise<Set<string>> {
  const [movies, series] = await Promise.all([getUserWatchedMovieIds(userId), getUserWatchedSeriesIds(userId)])
  return new Set([...movies, ...series])
}

/**
 * A nearest-neighbour query, filtered to `scope` when there is one. `sqlFor`
 * receives the scope clause (or TRUE) to place in its WHERE; a scoped query runs
 * through scopedAnnQuery, since a post-filtered HNSW scan otherwise comes back
 * nearly empty for a viewer allowed few libraries.
 */
async function annQuery<T>(
  sqlFor: (scopeSql: string) => string,
  params: unknown[],
  scope: LibraryScope | undefined,
  alias: string
): Promise<{ rows: T[] }> {
  if (!scope) return query<T>(sqlFor('TRUE'), params)
  const clause = libraryScopeSql(scope, alias, binderFor(params))
  return scopedAnnQuery<T>(sqlFor(clause), params)
}

/** The scope a top-level entry point filters by: given, or the user's. */
async function resolveScope(options: { scope?: LibraryScope; userId?: string }): Promise<LibraryScope | undefined> {
  if (options.scope) return options.scope
  return options.userId ? getLibraryScopeForUser(options.userId) : undefined
}

// User similarity preferences
export interface SimilarityPreferences {
  fullFranchiseMode: boolean // Show entire franchise without limits
  hideWatched: boolean // Filter out already-watched content
}

/**
 * Fetch user's similarity graph preferences
 */
async function getUserSimilarityPreferences(userId: string): Promise<SimilarityPreferences> {
  const prefs = await queryOne<{
    similarity_full_franchise: boolean
    similarity_hide_watched: boolean
  }>(
    `SELECT similarity_full_franchise, similarity_hide_watched 
     FROM user_preferences WHERE user_id = $1`,
    [userId]
  )

  return {
    fullFranchiseMode: prefs?.similarity_full_franchise ?? false,
    hideWatched: prefs?.similarity_hide_watched ?? true, // Default to hiding watched
  }
}

/**
 * Get set of watched movie IDs for a user.
 *
 * This file used to hold two different answers: `play_count > 0` here and a
 * bare `EXISTS (... FROM watch_history)` in semanticSearch's hideWatched
 * clause, so the same switch hid different sets of titles depending on which
 * way you arrived at the graph. Both are now the one predicate.
 */
async function getUserWatchedMovieIds(userId: string): Promise<Set<string>> {
  const result = await query<{ movie_id: string }>(
    `SELECT DISTINCT wh.movie_id FROM watch_history wh
     WHERE wh.user_id = $1 AND wh.movie_id IS NOT NULL AND ${WATCH_HISTORY_PLAYED_SQL}`,
    [userId]
  )
  return new Set(result.rows.map((r) => r.movie_id))
}

/**
 * Get set of watched series IDs for a user (any episode watched)
 */
async function getUserWatchedSeriesIds(userId: string): Promise<Set<string>> {
  const result = await query<{ series_id: string }>(
    `SELECT DISTINCT e.series_id
     FROM watch_history wh
     JOIN episodes e ON e.id = wh.episode_id
     WHERE wh.user_id = $1 AND wh.episode_id IS NOT NULL AND ${WATCH_HISTORY_PLAYED_SQL}`,
    [userId]
  )
  return new Set(result.rows.map((r) => r.series_id))
}

// ============================================================================
// Movie Similarity
// ============================================================================

/** One row of a movie kNN query -- the columns every movie lookup here selects. */
interface MovieSimilarityRow {
  id: string
  title: string
  year: number | null
  poster_url: string | null
  genres: string[]
  directors: string[]
  actors: unknown
  collection_name: string | null
  keywords: string[]
  studios: unknown
  similarity: number
}

/** One row of a series kNN query. */
interface SeriesSimilarityRow {
  id: string
  title: string
  year: number | null
  poster_url: string | null
  genres: string[]
  directors: string[]
  actors: unknown
  network: string | null
  keywords: string[]
  studios: unknown
  similarity: number
}

/** A movie or series row without the kNN distance, for the source loaders. */
type MovieRow = Omit<MovieSimilarityRow, 'similarity'>
type SeriesRow = Omit<SeriesSimilarityRow, 'similarity'>

const MOVIE_SIMILARITY_COLUMNS = `m.id, m.title, m.year, m.poster_url, m.genres, m.directors,
            ${topBilledActorsSql('m.actors')} AS actors, m.collection_name, m.keywords, m.studios`

const SERIES_SIMILARITY_COLUMNS = `s.id, s.title, s.year, s.poster_url, s.genres, s.directors,
            ${topBilledActorsSql('s.actors')} AS actors, s.network, s.keywords, s.studios`

function movieRowToItem(row: MovieRow): SimilarityItem {
  return {
    id: row.id,
    title: row.title,
    year: row.year,
    poster_url: row.poster_url,
    type: 'movie',
    genres: row.genres || [],
    directors: row.directors || [],
    actors: parseActors(row.actors),
    collection_name: row.collection_name,
    network: null,
    keywords: row.keywords || [],
    studios: parseStudios(row.studios),
  }
}

function seriesRowToItem(row: SeriesRow): SimilarityItem {
  return {
    id: row.id,
    title: row.title,
    year: row.year,
    poster_url: row.poster_url,
    type: 'series',
    genres: row.genres || [],
    directors: row.directors || [],
    actors: parseActors(row.actors),
    collection_name: null,
    network: row.network,
    keywords: row.keywords || [],
    studios: parseStudios(row.studios),
  }
}

function buildConnection(
  center: SimilarityItem,
  item: SimilarityItem,
  similarity: number
): SimilarityConnection {
  return { item, similarity, reasons: computeConnectionReasons(center, item) }
}

/** Order-independent key for an edge, so A-B and B-A are drawn once. */
function edgeKey(a: string, b: string): string {
  return [a, b].sort().join('-')
}

/**
 * Fold neighbours from the other media type into a same-media neighbour list.
 *
 * Ranked by similarity across both -- the vectors share a space, so the numbers
 * are comparable -- but *selected* with a reserved cross-media share, because
 * the two distance distributions are not identical and a plain top-N would let
 * whichever sits higher take the whole list. See crossMedia.ts.
 */
function mergeCrossMedia(
  sameMedia: SimilarityConnection[],
  crossMedia: SimilarityConnection[],
  centerType: 'movie' | 'series',
  limit: number
): SimilarityConnection[] {
  const ranked = [...sameMedia, ...crossMedia].sort((a, b) => b.similarity - a.similarity)
  return selectWithCrossMediaSlots(ranked, (conn) => conn.item.type !== centerType, limit)
}

export async function getSimilarMovies(
  movieId: string,
  options: SimilarityOptions = {}
): Promise<SimilarityResult> {
  const { limit = 12, includeCrossMedia = false } = options
  const scope = await resolveScope(options)

  // Get the source movie
  const sourceMovie = await queryOne<{
    id: string
    title: string
    year: number | null
    poster_url: string | null
    genres: string[]
    directors: string[]
    actors: unknown
    collection_name: string | null
    keywords: string[]
    studios: unknown
  }>(
    `SELECT id, title, year, poster_url, genres, directors, ${topBilledActorsSql('actors')} AS actors, 
            collection_name, keywords, studios
     FROM movies WHERE id = $1`,
    [movieId]
  )

  if (!sourceMovie) {
    throw new Error(`Movie not found: ${movieId}`)
  }

  const center: SimilarityItem = {
    id: sourceMovie.id,
    title: sourceMovie.title,
    year: sourceMovie.year,
    poster_url: sourceMovie.poster_url,
    type: 'movie',
    genres: sourceMovie.genres || [],
    directors: sourceMovie.directors || [],
    actors: parseActors(sourceMovie.actors),
    collection_name: sourceMovie.collection_name,
    network: null,
    keywords: sourceMovie.keywords || [],
    studios: parseStudios(sourceMovie.studios),
  }

  // Get the active embedding model
  const modelId = await getActiveEmbeddingModelId()
  if (!modelId) {
    logger.warn('No embedding model configured')
    return { center, connections: [] }
  }

  // Get the embedding table name
  const tableName = await getActiveEmbeddingTableName('embeddings')

  // Get the embedding for the source movie
  const embeddingResult = await queryOne<{ embedding: string }>(
    `SELECT embedding::text FROM ${tableName} WHERE movie_id = $1 AND model = $2`,
    [movieId, modelId]
  )

  if (!embeddingResult) {
    logger.warn({ movieId, modelId }, 'No embedding found for movie')
    return { center, connections: [] }
  }

  // Find similar movies using vector similarity
  const similarMovies = await annQuery<MovieSimilarityRow>(
    (inScope) => `SELECT ${MOVIE_SIMILARITY_COLUMNS},
            1 - (e.embedding <=> $1::halfvec) as similarity
     FROM ${tableName} e
     JOIN movies m ON m.id = e.movie_id
     WHERE m.id != $2 AND e.model = $3 AND ${inScope}
     ORDER BY e.embedding <=> $1::halfvec
     LIMIT $4`,
    [embeddingResult.embedding, movieId, modelId, limit],
    scope,
    'm'
  )

  let connections: SimilarityConnection[] = similarMovies.rows.map((row) =>
    buildConnection(center, movieRowToItem(row), row.similarity)
  )

  if (includeCrossMedia) {
    // Series live in their own table, written by their own canonical-text
    // builder -- but at the same dimension, by the same model, since
    // getActiveEmbeddingTableName derives both suffixes from one
    // getCurrentEmbeddingDimensions() call. So this film's own vector can be
    // measured against them without re-embedding anything.
    const seriesTable = await getActiveEmbeddingTableName('series_embeddings')
    const similarSeries = await annQuery<SeriesSimilarityRow>(
      (inScope) => `SELECT ${SERIES_SIMILARITY_COLUMNS},
              1 - (e.embedding <=> $1::halfvec) as similarity
       FROM ${seriesTable} e
       JOIN series s ON s.id = e.series_id
       WHERE e.model = $2 AND ${inScope}
       ORDER BY e.embedding <=> $1::halfvec
       LIMIT $3`,
      [embeddingResult.embedding, modelId, limit],
      scope,
      's'
    )

    connections = mergeCrossMedia(
      connections,
      similarSeries.rows.map((row) =>
        buildConnection(center, seriesRowToItem(row), row.similarity)
      ),
      'movie',
      limit
    )
  }

  logger.debug(
    {
      movieId,
      connectionCount: connections.length,
      crossMediaCount: connections.filter((conn) => conn.item.type !== 'movie').length,
    },
    'Found similar movies'
  )
  return { center, connections }
}

// ============================================================================
// Series Similarity
// ============================================================================

export async function getSimilarSeries(
  seriesId: string,
  options: SimilarityOptions = {}
): Promise<SimilarityResult> {
  const { limit = 12, includeCrossMedia = false } = options
  const scope = await resolveScope(options)

  // Get the source series
  const sourceSeries = await queryOne<{
    id: string
    title: string
    year: number | null
    poster_url: string | null
    genres: string[]
    directors: string[]
    actors: unknown
    network: string | null
    keywords: string[]
    studios: unknown
  }>(
    `SELECT id, title, year, poster_url, genres, directors, ${topBilledActorsSql('actors')} AS actors, 
            network, keywords, studios
     FROM series WHERE id = $1`,
    [seriesId]
  )

  if (!sourceSeries) {
    throw new Error(`Series not found: ${seriesId}`)
  }

  const center: SimilarityItem = {
    id: sourceSeries.id,
    title: sourceSeries.title,
    year: sourceSeries.year,
    poster_url: sourceSeries.poster_url,
    type: 'series',
    genres: sourceSeries.genres || [],
    directors: sourceSeries.directors || [],
    actors: parseActors(sourceSeries.actors),
    collection_name: null,
    network: sourceSeries.network,
    keywords: sourceSeries.keywords || [],
    studios: parseStudios(sourceSeries.studios),
  }

  // Get the active embedding model
  const modelId = await getActiveEmbeddingModelId()
  if (!modelId) {
    logger.warn('No embedding model configured')
    return { center, connections: [] }
  }

  // Get the embedding table name
  const tableName = await getActiveEmbeddingTableName('series_embeddings')

  // Get the embedding for the source series
  const embeddingResult = await queryOne<{ embedding: string }>(
    `SELECT embedding::text FROM ${tableName} WHERE series_id = $1 AND model = $2`,
    [seriesId, modelId]
  )

  if (!embeddingResult) {
    logger.warn({ seriesId, modelId }, 'No embedding found for series')
    return { center, connections: [] }
  }

  // Find similar series using vector similarity
  const similarSeries = await annQuery<SeriesSimilarityRow>(
    (inScope) => `SELECT ${SERIES_SIMILARITY_COLUMNS},
            1 - (e.embedding <=> $1::halfvec) as similarity
     FROM ${tableName} e
     JOIN series s ON s.id = e.series_id
     WHERE s.id != $2 AND e.model = $3 AND ${inScope}
     ORDER BY e.embedding <=> $1::halfvec
     LIMIT $4`,
    [embeddingResult.embedding, seriesId, modelId, limit],
    scope,
    's'
  )

  let connections: SimilarityConnection[] = similarSeries.rows.map((row) =>
    buildConnection(center, seriesRowToItem(row), row.similarity)
  )

  if (includeCrossMedia) {
    // Same space, different table -- see the note in getSimilarMovies.
    const movieTable = await getActiveEmbeddingTableName('embeddings')
    const similarMovies = await annQuery<MovieSimilarityRow>(
      (inScope) => `SELECT ${MOVIE_SIMILARITY_COLUMNS},
              1 - (e.embedding <=> $1::halfvec) as similarity
       FROM ${movieTable} e
       JOIN movies m ON m.id = e.movie_id
       WHERE e.model = $2 AND ${inScope}
       ORDER BY e.embedding <=> $1::halfvec
       LIMIT $3`,
      [embeddingResult.embedding, modelId, limit],
      scope,
      'm'
    )

    connections = mergeCrossMedia(
      connections,
      similarMovies.rows.map((row) =>
        buildConnection(center, movieRowToItem(row), row.similarity)
      ),
      'series',
      limit
    )
  }

  logger.debug(
    {
      seriesId,
      connectionCount: connections.length,
      crossMediaCount: connections.filter((conn) => conn.item.type !== 'series').length,
    },
    'Found similar series'
  )
  return { center, connections }
}

// ============================================================================
// Multi-Level Similarity Graph with Bubble Breaking
// ============================================================================

import {
  analyzeBubble,
  findDiverseContent,
  createAIDiverseReason,
  validateConnection,
} from './diverse.js'

// Constants for bubble breaking
const BUBBLE_THRESHOLD = 0.5 // 50% from same collection triggers AI escape

// Dynamic collection size limits - handles large franchises like James Bond (26) and Marvel
const COLLECTION_SIZE_CACHE = new Map<string, number>()

/**
 * Calculate dynamic limit for a collection based on its size.
 * Small collections (≤5): allow all
 * Medium collections (6-15): allow 50%, min 3
 * Large collections (>15): allow 30%, min 5, max 8
 */
function getDynamicCollectionLimit(collectionSize: number): number {
  if (collectionSize <= 5) return collectionSize // Allow all from small collections
  if (collectionSize <= 15) return Math.max(3, Math.floor(collectionSize * 0.5)) // 50% of medium
  return Math.min(8, Math.max(5, Math.floor(collectionSize * 0.3))) // 30% of large, capped at 8
}

/**
 * Get a multi-level similarity graph for a single item.
 * At depth=1, shows direct connections.
 * At depth=2+, uses smart exclusion to break out of franchise bubbles.
 * Falls back to AI suggestions when stuck in a tight bubble.
 *
 * If userId is provided, applies user preferences:
 * - fullFranchiseMode: Show entire franchise without collection limits
 * - hideWatched: Filter out already-watched content
 */
export async function getSimilarWithDepth(
  itemId: string,
  itemType: 'movie' | 'series',
  options: SimilarityOptions = {}
): Promise<GraphData> {
  const { userId } = options
  const limit = clampGraphCount(options.limit, 6, MAX_GRAPH_LIMIT)
  const depth = clampGraphCount(options.depth, 1, MAX_GRAPH_DEPTH)
  const scope = await resolveScope(options)

  // Fetch user preferences if userId provided
  const stored: SimilarityPreferences = userId
    ? await getUserSimilarityPreferences(userId)
    : { fullFranchiseMode: false, hideWatched: false }
  const prefs: SimilarityPreferences = {
    ...stored,
    hideWatched: options.hideWatched ?? stored.hideWatched,
  }

  // Get watched content IDs if hiding watched
  const watchedIds: Set<string> =
    prefs.hideWatched && userId
      ? itemType === 'movie'
        ? await getUserWatchedMovieIds(userId)
        : await getUserWatchedSeriesIds(userId)
      : new Set()

  logger.debug(
    {
      userId,
      fullFranchiseMode: prefs.fullFranchiseMode,
      hideWatched: prefs.hideWatched,
      watchedCount: watchedIds.size,
    },
    'Similarity graph preferences'
  )

  // Calculate max nodes based on depth - prevents exponential explosion
  // depth=1: just center + limit = ~13 nodes
  // depth=2: ~25 nodes
  // depth=3: ~45 nodes (max for usable visualization)
  const maxNodes = depth === 1 ? limit + 1 : depth === 2 ? 25 : 45

  const nodes: Map<string, GraphNode> = new Map()
  const edges: GraphEdge[] = []
  const seenEdges = new Set<string>()
  const processedIds = new Set<string>()

  // Track collection counts for smart exclusion (skipped in fullFranchiseMode)
  const collectionCounts = new Map<string, number>()
  // Cache collection sizes for dynamic limits
  const collectionSizes = new Map<string, number>()

  // Track all items added for bubble analysis
  const allItems: SimilarityItem[] = []

  // Track full SimilarityItem data by ID for validation
  const itemsById = new Map<string, SimilarityItem>()

  // Helper to get collection size (cached)
  const getCollectionSize = async (collectionName: string): Promise<number> => {
    if (collectionSizes.has(collectionName)) {
      return collectionSizes.get(collectionName)!
    }
    // Check global cache first
    if (COLLECTION_SIZE_CACHE.has(collectionName)) {
      const size = COLLECTION_SIZE_CACHE.get(collectionName)!
      collectionSizes.set(collectionName, size)
      return size
    }
    // Query database for collection size
    const table = itemType === 'movie' ? 'movies' : 'series'
    const result = await queryOne<{ count: string }>(
      `SELECT COUNT(*) as count FROM ${table} WHERE collection_name = $1`,
      [collectionName]
    )
    const size = parseInt(result?.count || '1', 10)
    collectionSizes.set(collectionName, size)
    COLLECTION_SIZE_CACHE.set(collectionName, size) // Cache globally
    return size
  }

  // Helper to check if we can add from a collection (dynamic limits)
  // In fullFranchiseMode, no limits are applied
  const canAddFromCollection = async (collectionName: string | null): Promise<boolean> => {
    if (prefs.fullFranchiseMode) return true // Full franchise mode bypasses limits
    if (!collectionName) return true
    const count = collectionCounts.get(collectionName) || 0
    const collectionSize = await getCollectionSize(collectionName)
    const maxAllowed = getDynamicCollectionLimit(collectionSize)
    return count < maxAllowed
  }

  // Helper to check if item is watched (for filtering)
  const isWatched = (itemId: string): boolean => {
    return watchedIds.has(itemId)
  }

  // Helper to increment collection count
  const trackCollection = (collectionName: string | null) => {
    if (collectionName) {
      collectionCounts.set(collectionName, (collectionCounts.get(collectionName) || 0) + 1)
    }
  }

  // Helper to add a node (respects hideWatched preference)
  const addNode = (item: SimilarityItem, isCenter = false) => {
    // Never filter out the center node, but filter others if hideWatched is enabled
    if (!isCenter && prefs.hideWatched && isWatched(item.id)) {
      return false // Don't add watched items
    }
    if (!nodes.has(item.id)) {
      nodes.set(item.id, {
        id: item.id,
        title: item.title,
        year: item.year,
        poster_url: item.poster_url,
        type: item.type,
        isCenter,
      })
      allItems.push(item)
      itemsById.set(item.id, item) // Track full item data for validation
      return true
    }
    return false
  }

  // Helper to add an edge
  const addEdge = (sourceId: string, conn: SimilarityConnection) => {
    const edgeKey = [sourceId, conn.item.id].sort().join('-')
    if (!seenEdges.has(edgeKey)) {
      seenEdges.add(edgeKey)
      edges.push({
        source: sourceId,
        target: conn.item.id,
        similarity: conn.similarity,
        reasons: conn.reasons,
      })
      return true
    }
    return false
  }

  // Helper to add an AI-diverse edge
  const addAIDiverseEdge = (sourceId: string, item: SimilarityItem, centerTitle: string) => {
    const edgeKey = [sourceId, item.id].sort().join('-')
    if (!seenEdges.has(edgeKey)) {
      seenEdges.add(edgeKey)
      edges.push({
        source: sourceId,
        target: item.id,
        similarity: 0.5, // Default similarity for AI suggestions
        reasons: [createAIDiverseReason(centerTitle)],
      })
      return true
    }
    return false
  }

  // Get the center item's similarity data
  const centerResult = await relatedTo({ id: itemId, type: itemType }, { limit, scope, skip: watchedIds })

  // Add center node
  addNode(centerResult.center, true)
  trackCollection(centerResult.center.collection_name)
  processedIds.add(centerResult.center.id)

  // Track items at each level for deeper exploration
  let currentLevelIds: Array<{ id: string; type: 'movie' | 'series' }> = []

  // Add first level connections (no exclusion yet - show actual similar items)
  for (const conn of centerResult.connections) {
    const added = addNode(conn.item)
    if (added) {
      trackCollection(conn.item.collection_name)
      addEdge(centerResult.center.id, conn)
      currentLevelIds.push({ id: conn.item.id, type: conn.item.type })
    }
  }

  // Process additional levels based on depth WITH smart exclusion
  for (let currentDepth = 2; currentDepth <= depth; currentDepth++) {
    // Stop if we've hit the max nodes cap
    if (nodes.size >= maxNodes) {
      logger.info(
        { currentDepth, nodeCount: nodes.size, maxNodes },
        'Stopping expansion - max nodes reached'
      )
      break
    }

    const nextLevelIds: Array<{ id: string; type: 'movie' | 'series' }> = []
    // Reduce connections per node as we go deeper
    const levelLimit = Math.max(2, Math.floor(limit / currentDepth))
    let addedAtThisLevel = 0

    for (const { id, type } of currentLevelIds) {
      // Stop if we've hit the max nodes cap
      if (nodes.size >= maxNodes) break

      if (processedIds.has(id)) continue
      processedIds.add(id)

      try {
        // Request more items so we can filter
        const result = await relatedTo({ id, type }, { limit: levelLimit * 3, scope, skip: watchedIds })

        let addedForThisNode = 0
        for (const conn of result.connections) {
          // Stop if we've hit the max nodes cap
          if (nodes.size >= maxNodes) break
          if (addedForThisNode >= levelLimit) break

          // Skip the original center node
          if (conn.item.id === itemId) continue

          // Skip if already in graph
          if (nodes.has(conn.item.id)) continue

          // SMART EXCLUSION: Skip if collection is over-represented (dynamic limits based on franchise size)
          if (!(await canAddFromCollection(conn.item.collection_name))) {
            logger.debug(
              { title: conn.item.title, collection: conn.item.collection_name },
              'Skipping - collection over-represented'
            )
            continue
          }

          // CONNECTION VALIDATION: Title patterns, genre gate, collection chains
          // Find the full source item for validation. These catch what similarity
          // gets wrong; a title a model chose for this one was judged already.
          const sourceItem = result.picked.has(conn.item.id) ? undefined : itemsById.get(id)
          if (sourceItem) {
            const validation = await validateConnection(sourceItem, conn.item, { useAI: true })
            if (!validation.isValid) {
              logger.debug(
                {
                  source: sourceItem.title,
                  target: conn.item.title,
                  reason: validation.reason,
                  cached: validation.fromCache,
                },
                'Connection rejected by validation'
              )
              continue
            }
          }

          const added = addNode(conn.item)
          if (added) {
            trackCollection(conn.item.collection_name)
            if (addEdge(id, conn)) {
              addedForThisNode++
              addedAtThisLevel++
              if (!processedIds.has(conn.item.id)) {
                nextLevelIds.push({ id: conn.item.id, type: conn.item.type })
              }
            }
          }
        }
      } catch (error) {
        // Skip items without embeddings
        logger.debug({ id, type, error }, 'Skipping item without embedding')
      }
    }

    // BUBBLE DETECTION: Check if we're still stuck
    const bubbleAnalysis = analyzeBubble(allItems, BUBBLE_THRESHOLD)

    if (bubbleAnalysis.isBubbled && addedAtThisLevel < 2) {
      logger.info(
        {
          depth: currentDepth,
          dominantCollection: bubbleAnalysis.dominantCollection,
          percentage: Math.round(bubbleAnalysis.collectionPercentage * 100),
          addedAtLevel: addedAtThisLevel,
        },
        'Bubble detected - triggering AI escape'
      )

      // AI ESCAPE: Get diverse recommendations
      try {
        const diverseResult = await findDiverseContent(centerResult.center, allItems, {
          limit: Math.max(4, limit - addedAtThisLevel),
          type: itemType,
          userId: userId ?? undefined,
          scope,
        })

        for (const item of diverseResult.items) {
          if (nodes.has(item.id)) continue

          const added = addNode(item)
          if (added) {
            trackCollection(item.collection_name)

            // Connect to center with AI diverse edge
            addAIDiverseEdge(centerResult.center.id, item, centerResult.center.title)
            nextLevelIds.push({ id: item.id, type: item.type })
          }
        }

        logger.info({ addedFromAI: diverseResult.items.length }, 'Added diverse content from AI')
      } catch (error) {
        logger.error({ error }, 'AI escape failed')
      }
    }

    currentLevelIds = nextLevelIds
  }

  logger.debug(
    {
      itemId,
      itemType,
      depth,
      nodeCount: nodes.size,
      edgeCount: edges.length,
      collectionDistribution: Object.fromEntries(collectionCounts),
    },
    'Built multi-level similarity graph with bubble breaking'
  )

  return {
    nodes: Array.from(nodes.values()),
    edges,
  }
}

// ============================================================================
// Graph Data for Explore Page
// ============================================================================

export async function getGraphForSource(
  source: GraphSource,
  userId: string,
  options: SimilarityOptions = {}
): Promise<GraphData> {
  const { includeCrossMedia = false, hideWatched = false } = options
  const limit = clampGraphCount(options.limit, 20, MAX_GRAPH_LIMIT)
  const connectionsPerNode = 3 // How many connections to show per center node
  // Always the viewer's: every source here is someone's graph.
  const scope = options.scope ?? (await getLibraryScopeForUser(userId))
  // Centres stay whatever the source holds (Currently Watching is watched by
  // definition); only the neighbours drawn around them are filtered.
  const watchedIds = hideWatched ? await getUserWatchedIds(userId) : new Set<string>()

  let centerItems: SimilarityItem[] = []

  switch (source) {
    case 'ai-movies':
      centerItems = await getUserAIMovies(userId, limit, scope)
      break
    case 'ai-series':
      centerItems = await getUserAISeries(userId, limit, scope)
      break
    case 'watching':
      centerItems = await getUserWatchingSeries(userId, limit, scope)
      break
    case 'top-movies':
      centerItems = await getTopPicksMovies(limit, scope)
      break
    case 'top-series':
      centerItems = await getTopPicksSeries(limit, scope)
      break
    default:
      throw new Error(`Unknown graph source: ${source}`)
  }

  if (centerItems.length === 0) {
    return { nodes: [], edges: [] }
  }

  // Get source label for primary nodes
  const sourceLabels: Record<GraphSource, string> = {
    'ai-movies': 'AI Movie Picks',
    'ai-series': 'AI Series Picks',
    watching: 'Currently Watching',
    'top-movies': 'Top Pick Movies',
    'top-series': 'Top Pick Series',
  }
  const sourceLabel = sourceLabels[source]

  // Build graph with center nodes and their connections
  const nodes: Map<string, GraphNode> = new Map()
  const edges: GraphEdge[] = []
  const seenEdges = new Set<string>()

  // Add center nodes with primary labels
  centerItems.forEach((item, index) => {
    nodes.set(item.id, {
      id: item.id,
      title: item.title,
      year: item.year,
      poster_url: item.poster_url,
      type: item.type,
      isCenter: true,
      isPrimary: true,
      primaryLabel: `#${index + 1} ${sourceLabel}`,
    })
  })

  // Neighbour lists are independent, so they are fetched together; only the
  // selection below depends on order (seenEdges), and it stays sequential.
  // A watched title that is a centre itself is on the graph already.
  const hidden = new Set([...watchedIds].filter((id) => !nodes.has(id)))
  const neighbourLists = await mapLimited(centerItems, LOOKUP_CONCURRENCY, (centerItem) =>
    relatedTo(centerItem, { limit: connectionsPerNode * 2, includeCrossMedia, scope, skip: hidden })
  )

  // Get connections for each center node
  centerItems.forEach((centerItem, index) => {
    const result = neighbourLists[index]

    // Rank: connections to other center nodes first (they tie the graph
    // together), then as they came, closest first. Edges already drawn are
    // dropped before ranking rather than skipped during selection, or a
    // duplicate would eat a slot and the node would come back with fewer
    // connections than it has.
    const ranked = result.connections
      .filter((conn) => !seenEdges.has(edgeKey(centerItem.id, conn.item.id)))
      .sort((a, b) => {
        const aIsCenter = nodes.get(a.item.id)?.isCenter ?? false
        const bIsCenter = nodes.get(b.item.id)?.isCenter ?? false
        return Number(bIsCenter) - Number(aIsCenter)
      })

    // Only three connections are drawn per node, so cross-media needs its
    // reserved slot here too: getSimilarMovies/Series already reserved one out
    // of the six fetched, but a plain slice(0, 3) over a ranking the other
    // media type sits low in would drop it again -- which is precisely how this
    // feature managed to be a no-op for its whole existence.
    const picked = includeCrossMedia
      ? selectWithCrossMediaSlots(
          ranked,
          (conn) => conn.item.type !== centerItem.type,
          connectionsPerNode
        )
      : ranked.slice(0, connectionsPerNode)

    for (const conn of picked) {
      seenEdges.add(edgeKey(centerItem.id, conn.item.id))

      // Add target node if not exists
      if (!nodes.has(conn.item.id)) {
        nodes.set(conn.item.id, {
          id: conn.item.id,
          title: conn.item.title,
          year: conn.item.year,
          poster_url: conn.item.poster_url,
          type: conn.item.type,
          isCenter: false,
        })
      }

      // Add edge
      edges.push({
        source: centerItem.id,
        target: conn.item.id,
        similarity: conn.similarity,
        reasons: conn.reasons,
      })
    }
  })

  // Every browse source is one media type, so anything else on the graph
  // arrived through a reserved cross-media slot. With the toggle on this must
  // be non-zero on a library holding both; zero means the reservation is not
  // reaching the graph, which is the failure this feature already had once.
  const centerTypes = new Set(centerItems.map((item) => item.type))
  const crossMediaNodeCount = Array.from(nodes.values()).filter(
    (node) => !node.isCenter && !centerTypes.has(node.type)
  ).length

  logger.debug(
    {
      source,
      userId,
      nodeCount: nodes.size,
      edgeCount: edges.length,
      includeCrossMedia,
      crossMediaNodeCount,
    },
    'Built graph for source'
  )

  return {
    nodes: Array.from(nodes.values()),
    edges,
  }
}

// ============================================================================
// Semantic Search
// ============================================================================

export interface SemanticSearchOptions {
  type?: 'movie' | 'series' | 'both'
  limit?: number
  hideWatched?: boolean
  userId?: string
  /** What the viewer may be shown; resolved from `userId` when omitted. */
  scope?: LibraryScope
}

export interface SemanticSearchResult {
  query: string
  results: Array<{
    item: SimilarityItem
    similarity: number
  }>
}

/**
 * Semantic search across library content using natural language queries.
 *
 * This function embeds the search query using OpenAI and searches the
 * pre-computed content embeddings to find semantically similar items.
 *
 * Example queries:
 * - "Psychological thrillers with twist endings"
 * - "Family-friendly animated movies"
 * - "Dark sci-fi series about AI"
 *
 * Cost: ~$0.000003 per search (one embedding generation)
 */
export async function semanticSearch(
  searchQuery: string,
  options: SemanticSearchOptions = {}
): Promise<SemanticSearchResult> {
  const { type = 'both', hideWatched = false, userId } = options
  const limit = clampGraphCount(options.limit, 20, MAX_GRAPH_LIMIT)
  const scope = await resolveScope(options)

  if (!searchQuery.trim()) {
    return { query: searchQuery, results: [] }
  }

  logger.info(
    { searchQuery, type, limit, hideWatched, userId: userId ? 'present' : 'absent' },
    'Performing semantic search'
  )

  // Get the active embedding model
  const modelId = await getActiveEmbeddingModelId()
  if (!modelId) {
    logger.warn('No embedding model configured for semantic search')
    return { query: searchQuery, results: [] }
  }

  // Generate embedding for the search query. Through the same invocation as
  // the library pass: a query embedded in a different space than the items it
  // is about to be compared against still returns a confident ranking.
  const { embedOne } = await getEmbeddingInvocation()
  const queryEmbedding = await embedOne(searchQuery)

  const embeddingVector = `[${queryEmbedding.join(',')}]`

  const results: Array<{ item: SimilarityItem; similarity: number }> = []

  // Search movies
  if (type === 'movie' || type === 'both') {
    const movieLimit = type === 'both' ? Math.ceil(limit / 2) : limit
    const movieTableName = await getActiveEmbeddingTableName('embeddings')

    // Build watched filter clause
    const watchedFilter =
      hideWatched && userId
        ? `AND NOT EXISTS (
           SELECT 1 FROM watch_history wh
           WHERE wh.movie_id = m.id
             AND wh.user_id = $4
             AND wh.media_type = 'movie'
             AND ${WATCH_HISTORY_PLAYED_SQL}
         )`
        : ''
    const movieParams =
      hideWatched && userId
        ? [embeddingVector, modelId, movieLimit, userId]
        : [embeddingVector, modelId, movieLimit]

    const movieResults = await annQuery<{
      id: string
      title: string
      year: number | null
      poster_url: string | null
      genres: string[]
      directors: string[]
      actors: unknown
      collection_name: string | null
      keywords: string[]
      studios: unknown
      similarity: number
    }>(
      (inScope) => `SELECT m.id, m.title, m.year, m.poster_url, m.genres, m.directors, 
              ${topBilledActorsSql('m.actors')} AS actors, m.collection_name, m.keywords, m.studios,
              1 - (e.embedding <=> $1::halfvec) as similarity
       FROM ${movieTableName} e
       JOIN movies m ON m.id = e.movie_id
       WHERE e.model = $2 AND ${inScope}
       ${watchedFilter}
       ORDER BY e.embedding <=> $1::halfvec
       LIMIT $3`,
      [...movieParams],
      scope,
      'm'
    )

    for (const row of movieResults.rows) {
      results.push({
        item: {
          id: row.id,
          title: row.title,
          year: row.year,
          poster_url: row.poster_url,
          type: 'movie',
          genres: row.genres || [],
          directors: row.directors || [],
          actors: parseActors(row.actors),
          collection_name: row.collection_name,
          network: null,
          keywords: row.keywords || [],
          studios: parseStudios(row.studios),
        },
        similarity: row.similarity,
      })
    }
  }

  // Search series
  if (type === 'series' || type === 'both') {
    const seriesLimit = type === 'both' ? Math.floor(limit / 2) : limit
    const seriesTableName = await getActiveEmbeddingTableName('series_embeddings')

    // Build watched filter clause for series (checks if any episode was watched)
    const seriesWatchedFilter =
      hideWatched && userId
        ? `AND NOT EXISTS (
           SELECT 1 FROM watch_history wh
           JOIN episodes ep ON ep.id = wh.episode_id
           WHERE ep.series_id = s.id
             AND wh.user_id = $4
             AND wh.media_type = 'episode'
             AND ${WATCH_HISTORY_PLAYED_SQL}
         )`
        : ''
    const seriesParams =
      hideWatched && userId
        ? [embeddingVector, modelId, seriesLimit, userId]
        : [embeddingVector, modelId, seriesLimit]

    const seriesResults = await annQuery<{
      id: string
      title: string
      year: number | null
      poster_url: string | null
      genres: string[]
      directors: string[]
      actors: unknown
      network: string | null
      keywords: string[]
      studios: unknown
      similarity: number
    }>(
      (inScope) => `SELECT s.id, s.title, s.year, s.poster_url, s.genres, s.directors, 
              ${topBilledActorsSql('s.actors')} AS actors, s.network, s.keywords, s.studios,
              1 - (e.embedding <=> $1::halfvec) as similarity
       FROM ${seriesTableName} e
       JOIN series s ON s.id = e.series_id
       WHERE e.model = $2 AND ${inScope}
       ${seriesWatchedFilter}
       ORDER BY e.embedding <=> $1::halfvec
       LIMIT $3`,
      [...seriesParams],
      scope,
      's'
    )

    for (const row of seriesResults.rows) {
      results.push({
        item: {
          id: row.id,
          title: row.title,
          year: row.year,
          poster_url: row.poster_url,
          type: 'series',
          genres: row.genres || [],
          directors: row.directors || [],
          actors: parseActors(row.actors),
          collection_name: null,
          network: row.network,
          keywords: row.keywords || [],
          studios: parseStudios(row.studios),
        },
        similarity: row.similarity,
      })
    }
  }

  // Sort combined results by similarity
  results.sort((a, b) => b.similarity - a.similarity)

  // If searching both types, limit total to requested limit
  const finalResults = results.slice(0, limit)

  logger.info(
    { searchQuery, resultCount: finalResults.length, types: type },
    'Semantic search completed'
  )

  return { query: searchQuery, results: finalResults }
}

/**
 * Build graph data from semantic search results.
 * Creates a branching graph that expands outward to discover more content.
 *
 * Strategy:
 * 1. Search results become "seed" nodes (centers)
 * 2. Each seed branches out to find NEW similar content not in the search
 * 3. Minimal connections between seeds (only strong metadata matches)
 * 4. Creates a spider-web that discovers more content
 */
export async function buildGraphFromSemanticSearch(
  searchResults: SemanticSearchResult,
  options: {
    useAI?: boolean
    connectionsPerSeed?: number
    scope?: LibraryScope
    /**
     * Leave titles this user has played off the discovered ring. The seeds were
     * already filtered by semanticSearch; without this, the neighbours drawn
     * around them came back watched or not regardless of the switch.
     */
    hideWatchedFor?: string
  } = {}
): Promise<GraphData> {
  const { connectionsPerSeed = 3, scope, hideWatchedFor } = options

  if (searchResults.results.length === 0) {
    return { nodes: [], edges: [] }
  }

  const seedItems = searchResults.results.map((r) => r.item)
  const nodes: Map<string, GraphNode> = new Map()
  const edges: GraphEdge[] = []
  const seenEdges = new Set<string>()
  const seedIds = new Set(seedItems.map((s) => s.id))
  const watchedIds = hideWatchedFor ? await getUserWatchedIds(hideWatchedFor) : new Set<string>()

  // Helper to add edge without duplicates
  const addEdge = (
    sourceId: string,
    targetId: string,
    similarity: number,
    reasons: ConnectionReason[]
  ) => {
    const edgeKey = [sourceId, targetId].sort().join('-')
    if (!seenEdges.has(edgeKey) && sourceId !== targetId) {
      seenEdges.add(edgeKey)
      edges.push({ source: sourceId, target: targetId, similarity, reasons })
      return true
    }
    return false
  }

  /** A neighbour list, or none when the lookup fails; one bad seed costs only itself. */
  const neighboursOf = async (item: { id: string; type: 'movie' | 'series' }, limit: number) => {
    try {
      return (await relatedTo(item, { limit, scope, skip: watchedIds })).connections
    } catch (error) {
      logger.debug({ id: item.id, error }, 'Failed to get similar items')
      return []
    }
  }

  // Add all search results as CENTER nodes (seeds)
  for (const item of seedItems) {
    nodes.set(item.id, {
      id: item.id,
      title: item.title,
      year: item.year,
      poster_url: item.poster_url,
      type: item.type,
      isCenter: true, // Search results are the "centers"
    })
  }

  logger.info(
    { query: searchResults.query, seedCount: seedItems.length, connectionsPerSeed },
    'Building branching graph from semantic search'
  )

  // ============================================================================
  // PHASE 1: Branch out from each seed to find NEW content
  // This is the key change - we discover MORE movies, not just connect seeds.
  // The lists are fetched together; adding them stays sequential, in seed
  // order, so which seed claims a shared neighbour does not depend on timing.
  // ============================================================================
  let discoveredCount = 0
  // More than are drawn: other seeds among them are passed over below.
  const seedNeighbours = await mapLimited(seedItems, LOOKUP_CONCURRENCY, (seed) =>
    neighboursOf(seed, connectionsPerSeed * 3)
  )

  seedItems.forEach((seed, index) => {
    let addedForThisSeed = 0

    for (const conn of seedNeighbours[index]) {
      if (addedForThisSeed >= connectionsPerSeed) break

      // SKIP items that are already seeds - we want NEW content
      if (seedIds.has(conn.item.id)) continue

      // Add this discovered node if not already in graph
      if (!nodes.has(conn.item.id)) {
        nodes.set(conn.item.id, {
          id: conn.item.id,
          title: conn.item.title,
          year: conn.item.year,
          poster_url: conn.item.poster_url,
          type: conn.item.type,
          isCenter: false, // Discovered items are NOT centers
        })
        discoveredCount++
      }

      // Connect seed to discovered item
      addEdge(seed.id, conn.item.id, conn.similarity, conn.reasons)
      addedForThisSeed++
    }
  })

  logger.info({ query: searchResults.query, discoveredCount }, 'Discovered new content from seeds')

  // ============================================================================
  // PHASE 2: Add SELECTIVE connections between seeds
  // Only connect seeds that have STRONG metadata overlap (same director, collection, etc.)
  // Avoid connecting everything to everything
  // ============================================================================
  let seedConnectionCount = 0
  const maxSeedConnections = Math.min(seedItems.length, 5) // Limit seed-to-seed connections

  for (let i = 0; i < seedItems.length && seedConnectionCount < maxSeedConnections; i++) {
    for (let j = i + 1; j < seedItems.length && seedConnectionCount < maxSeedConnections; j++) {
      const source = seedItems[i]
      const target = seedItems[j]

      const reasons = computeConnectionReasons(source, target)

      // Only connect seeds if they have STRONG connections (director, actor, collection)
      const strongReasons = reasons.filter(
        (r) => r.type === 'director' || r.type === 'actor' || r.type === 'collection'
      )

      if (strongReasons.length > 0) {
        if (addEdge(source.id, target.id, 0.85, strongReasons)) {
          seedConnectionCount++
        }
      }
    }
  }

  logger.info(
    { query: searchResults.query, seedConnectionCount },
    'Added selective seed-to-seed connections'
  )

  // ============================================================================
  // PHASE 3: Connect discovered nodes that share strong metadata
  // This creates interesting cross-connections in the outer ring
  // ============================================================================
  const discoveredItems = Array.from(nodes.values())
    .filter((n) => !n.isCenter)
    .slice(0, 20) // Limit to avoid O(n²) explosion

  let crossConnectionCount = 0
  const maxCrossConnections = Math.min(discoveredItems.length, 8)
  const discoveredNeighbours = await mapLimited(discoveredItems, LOOKUP_CONCURRENCY, (node) =>
    neighboursOf(node, 10)
  )

  for (let i = 0; i < discoveredItems.length && crossConnectionCount < maxCrossConnections; i++) {
    const nodeA = discoveredItems[i]

    for (const conn of discoveredNeighbours[i]) {
      if (crossConnectionCount >= maxCrossConnections) break

      // Only connect to other discovered nodes (not seeds)
      if (nodes.has(conn.item.id) && !seedIds.has(conn.item.id) && conn.item.id !== nodeA.id) {
        // Require meaningful connection (not just generic similarity)
        const meaningfulReasons = conn.reasons.filter((r) => r.type !== 'similarity')
        if (meaningfulReasons.length > 0) {
          if (addEdge(nodeA.id, conn.item.id, conn.similarity, meaningfulReasons)) {
            crossConnectionCount++
          }
        }
      }
    }
  }

  logger.info(
    { query: searchResults.query, crossConnectionCount },
    'Added cross-connections between discovered items'
  )

  // ============================================================================
  // PHASE 4: Ensure minimum connectivity for orphan seeds
  // If a seed has no connections, link its best match. Phase 1 already holds
  // that list, so nothing is asked again.
  // ============================================================================
  seedItems.forEach((seed, index) => {
    const hasConnection = edges.some((e) => e.source === seed.id || e.target === seed.id)
    if (hasConnection) return

    const conn = seedNeighbours[index][0]
    if (!conn) return

    // Add the discovered node
    if (!nodes.has(conn.item.id)) {
      nodes.set(conn.item.id, {
        id: conn.item.id,
        title: conn.item.title,
        year: conn.item.year,
        poster_url: conn.item.poster_url,
        type: conn.item.type,
        isCenter: false,
      })
    }

    addEdge(seed.id, conn.item.id, conn.similarity, conn.reasons)
  })

  logger.info(
    {
      query: searchResults.query,
      totalNodes: nodes.size,
      seedNodes: seedItems.length,
      discoveredNodes: nodes.size - seedItems.length,
      totalEdges: edges.length,
    },
    'Built branching semantic search graph'
  )

  return {
    nodes: Array.from(nodes.values()),
    edges,
  }
}

// ============================================================================
// Data Source Helpers
// ============================================================================

/**
 * The selected picks of the viewer's NEWEST completed run, in the order the
 * recommendations page shows them (selected_rank).
 *
 * Pinned to one run: pruneOldRecommendationRuns keeps the selected rows of
 * superseded runs on purpose, so reading every run fills a graph larger than
 * one run's picks with stale titles, and a film picked twice comes back twice.
 * rc.rank is the position among everything scored and would bury the
 * reserved-slot picks; selected_rank is what My Recommendations numbers.
 */
function latestPicksSql(mediaType: 'movie' | 'series', inScope: string): string {
  const table = mediaType === 'movie' ? 'movies m ON m.id = rc.movie_id' : 'series s ON s.id = rc.series_id'
  const columns = mediaType === 'movie' ? MOVIE_SIMILARITY_COLUMNS : SERIES_SIMILARITY_COLUMNS
  return `SELECT ${columns}
     FROM recommendation_candidates rc
     JOIN ${table}
     WHERE rc.run_id = (
             SELECT id FROM recommendation_runs
              WHERE user_id = $1 AND status = 'completed' AND media_type = '${mediaType}'
              ORDER BY created_at DESC
              LIMIT 1
           )
       AND rc.is_selected = true
       AND ${inScope}
     ORDER BY rc.selected_rank ASC NULLS LAST, rc.rank
     LIMIT $2`
}

async function getUserAIMovies(userId: string, limit: number, scope: LibraryScope): Promise<SimilarityItem[]> {
  const params: unknown[] = [userId, limit]
  const inScope = libraryScopeSql(scope, 'm', binderFor(params))
  const result = await query<MovieRow>(latestPicksSql('movie', inScope), params)
  return result.rows.map(movieRowToItem)
}

async function getUserAISeries(userId: string, limit: number, scope: LibraryScope): Promise<SimilarityItem[]> {
  const params: unknown[] = [userId, limit]
  const inScope = libraryScopeSql(scope, 's', binderFor(params))
  const result = await query<SeriesRow>(latestPicksSql('series', inScope), params)
  return result.rows.map(seriesRowToItem)
}

async function getUserWatchingSeries(userId: string, limit: number, scope: LibraryScope): Promise<SimilarityItem[]> {
  const params: unknown[] = [userId, limit]
  const inScope = libraryScopeSql(scope, 's', binderFor(params))
  const result = await query<{
    id: string
    title: string
    year: number | null
    poster_url: string | null
    genres: string[]
    directors: string[]
    actors: unknown
    network: string | null
    keywords: string[]
    studios: unknown
  }>(
    `SELECT s.id, s.title, s.year, s.poster_url, s.genres, s.directors, 
            ${topBilledActorsSql('s.actors')} AS actors, s.network, s.keywords, s.studios
     FROM user_watching_series uws
     JOIN series s ON uws.series_id = s.id
     WHERE uws.user_id = $1 AND ${inScope}
     ORDER BY uws.added_at DESC
     LIMIT $2`,
    params
  )

  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    year: row.year,
    poster_url: row.poster_url,
    type: 'series' as const,
    genres: row.genres || [],
    directors: row.directors || [],
    actors: parseActors(row.actors),
    collection_name: null,
    network: row.network,
    keywords: row.keywords || [],
    studios: parseStudios(row.studios),
  }))
}

/**
 * Library rows for `ids`, in that order, as far as the viewer may open them.
 * Top Picks is one server-wide list; like the Top Picks page, the graph shows
 * it only within the viewer's scope and keeps its order.
 */
async function rowsInOrder<T>(
  table: 'movies' | 'series',
  ids: string[],
  limit: number,
  scope: LibraryScope
): Promise<T[]> {
  if (ids.length === 0) return []
  const alias = table === 'movies' ? 'm' : 's'
  const columns = table === 'movies' ? MOVIE_SIMILARITY_COLUMNS : SERIES_SIMILARITY_COLUMNS
  const params: unknown[] = [ids, limit]
  const inScope = libraryScopeSql(scope, alias, binderFor(params))
  const result = await query<T>(
    `SELECT ${columns}
     FROM ${table} ${alias}
     WHERE ${alias}.id = ANY($1::uuid[]) AND ${inScope}
     ORDER BY array_position($1::uuid[], ${alias}.id)
     LIMIT $2`,
    params
  )
  return result.rows
}

/** Library rows of either type by id, as far as the viewer may open them. */
async function loadItems(
  titles: ReadonlyArray<{ id: string; type: 'movie' | 'series' }>,
  scope: LibraryScope
): Promise<Map<string, SimilarityItem>> {
  const ids = (type: 'movie' | 'series') => titles.filter((title) => title.type === type).map((title) => title.id)
  const [movies, series] = await Promise.all([
    rowsInOrder<MovieRow>('movies', ids('movie'), titles.length, scope),
    rowsInOrder<SeriesRow>('series', ids('series'), titles.length, scope),
  ])
  return new Map([...movies.map(movieRowToItem), ...series.map(seriesRowToItem)].map((item) => [item.id, item]))
}

/**
 * The Top Picks list itself (getTopMovies, the source the Top Picks page and
 * home rows read), not a stand-in. This used to rank by community_rating, so
 * "Top Pick Movies" here named a different list from the page of that name.
 */
async function getTopPicksMovies(limit: number, scope: LibraryScope): Promise<SimilarityItem[]> {
  const picks = await getTopMovies()
  const rows = await rowsInOrder<MovieRow>('movies', picks.map((p) => p.movieId), limit, scope)
  return rows.map(movieRowToItem)
}

async function getTopPicksSeries(limit: number, scope: LibraryScope): Promise<SimilarityItem[]> {
  const picks = await getTopSeries()
  const rows = await rowsInOrder<SeriesRow>('series', picks.map((p) => p.seriesId), limit, scope)
  return rows.map(seriesRowToItem)
}

// ============================================================================
// Utility Functions
// ============================================================================

function parseActors(actors: unknown): Array<{ name: string; role?: string; thumb?: string }> {
  if (!actors) return []
  if (Array.isArray(actors)) {
    return actors.map((a) => {
      if (typeof a === 'string') return { name: a }
      if (typeof a === 'object' && a !== null) {
        return {
          name: (a as Record<string, unknown>).name as string,
          role: (a as Record<string, unknown>).role as string | undefined,
          thumb: (a as Record<string, unknown>).thumb as string | undefined,
        }
      }
      return { name: String(a) }
    })
  }
  return []
}

function parseStudios(studios: unknown): Array<{ name: string }> {
  if (!studios) return []
  if (Array.isArray(studios)) {
    return studios.map((s) => {
      if (typeof s === 'string') return { name: s }
      if (typeof s === 'object' && s !== null) {
        return { name: ((s as Record<string, unknown>).name as string) || String(s) }
      }
      return { name: String(s) }
    })
  }
  return []
}

// Re-export types and reasons
export {
  computeConnectionReasons,
  getPrimaryConnectionType,
  CONNECTION_COLORS,
  type ConnectionReason,
  type ConnectionType,
} from './reasons.js'

// Re-export diverse functions
export {
  analyzeBubble,
  findDiverseContent,
  createAIDiverseReason,
  validateConnection,
  getValidationCacheStats,
  type BubbleAnalysis,
  type DiverseResult,
  type ConnectionValidation,
} from './diverse.js'
import {
  binderFor,
  getLibraryScopeForUser,
  libraryScopeSql,
  scopedAnnQuery,
  type LibraryScope,
} from '../lib/libraryScope.js'
