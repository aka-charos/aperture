import { createChildLogger } from '../lib/logger.js'
import { query, queryOne } from '../lib/db.js'
import { getLibraryScopeForUser, libraryScopeSql, scopedAnnQuery, type LibraryScope } from '../lib/libraryScope.js'
import { getMovieEmbedding, embedText } from '../recommender/movies/embeddings.js'
import { getSeriesEmbedding } from '../recommender/series/embeddings.js'
import { averageEmbeddings } from '../recommender/shared/embeddings.js'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../lib/ai-provider.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../recommender/watchedExclusion.js'
import { displayRatingSql } from '../ratings/displayRating.js'
import type { ChannelMediaType, ChannelRecommendation } from './types.js'
import { weightedRandomSample } from './utils.js'

const logger = createChildLogger('channels')

/**
 * Per-media-type wiring for the otherwise identical candidate queries. Movies and series live in
 * parallel tables with parallel embedding tables, so everything below is driven off this map
 * rather than duplicated.
 */
const MEDIA_SOURCES: Record<
  ChannelMediaType,
  { table: string; embeddingTable: 'embeddings' | 'series_embeddings'; joinColumn: string }
> = {
  movie: { table: 'movies', embeddingTable: 'embeddings', joinColumn: 'movie_id' },
  series: { table: 'series', embeddingTable: 'series_embeddings', joinColumn: 'series_id' },
}

/** Normalise the stored media_types column: unknown/empty values fall back to movie-only. */
export function parseChannelMediaTypes(raw: string[] | null | undefined): ChannelMediaType[] {
  const types = (raw ?? []).filter((t): t is ChannelMediaType => t === 'movie' || t === 'series')
  return types.length > 0 ? types : ['movie']
}

/**
 * Movies the user has played.
 *
 * Played, not "has a row": favoriting an unwatched film writes one, so the
 * bare version quietly made every bookmarked title ineligible for the channel
 * it was most likely to belong in.
 */
async function getWatchedMovieIds(userId: string): Promise<Set<string>> {
  const watched = await query<{ movie_id: string }>(
    `SELECT wh.movie_id FROM watch_history wh
     WHERE wh.user_id = $1 AND ${WATCH_HISTORY_PLAYED_SQL}`,
    [userId]
  )
  return new Set(watched.rows.map((r) => r.movie_id))
}

/**
 * Series the user has started. Watch history is episode-level, so "watched" means at least one
 * played episode — the same rule the series recommender uses to skip shows it already knows about.
 */
async function getWatchedSeriesIds(userId: string): Promise<Set<string>> {
  const watched = await query<{ series_id: string }>(
    `SELECT DISTINCT e.series_id
     FROM watch_history wh
     JOIN episodes e ON e.id = wh.episode_id
     WHERE wh.user_id = $1 AND wh.media_type = 'episode' AND e.series_id IS NOT NULL
       AND ${WATCH_HISTORY_PLAYED_SQL}`,
    [userId]
  )
  return new Set(watched.rows.map((r) => r.series_id))
}

interface CandidateContext {
  genreFilters: string[]
  /**
   * The OWNER's scope (lib/libraryScope.ts): the libraries the media server lets
   * them see and the operator enabled, and their parental rating. A channel is
   * written to the owner's media server as their playlist or collection, so it
   * holds only what they may open.
   */
  scope: LibraryScope
  watchedIds: Set<string>
  poolSize: number
  /** Keep the pool to titles carrying at least one of these TMDb keywords (`theme.ts`); empty = no limit. */
  requireKeywords: string[]
}

/**
 * Fetch a candidate pool for one media type, ordered by taste similarity when a taste vector is
 * available and by community rating otherwise.
 */
async function fetchCandidatePool(
  mediaType: ChannelMediaType,
  tasteProfile: number[] | null,
  modelId: string | null,
  ctx: CandidateContext
): Promise<ChannelRecommendation[]> {
  const source = MEDIA_SOURCES[mediaType]
  const whereClauses: string[] = []
  const params: unknown[] = []
  let paramIndex = 1

  // Genre filter
  if (ctx.genreFilters.length > 0) {
    whereClauses.push(`t.genres && $${paramIndex++}`)
    params.push(ctx.genreFilters)
  }

  // The seeds' shared theme, as a fact on the title. An array overlap, so the GIN index on
  // `keywords` answers it; the theme is lowercased (`theme.ts`) and stored keywords are TMDb's
  // own lowercase form.
  if (ctx.requireKeywords.length > 0) {
    whereClauses.push(`t.keywords && $${paramIndex++}::text[]`)
    params.push(ctx.requireKeywords)
  }

  // The owner's scope: libraries and parental rating.
  whereClauses.push(
    libraryScopeSql(ctx.scope, 't', (value) => {
      params.push(value)
      return `$${paramIndex++}`
    })
  )

  const fetchLimit = ctx.poolSize + ctx.watchedIds.size

  if (tasteProfile && modelId && ctx.requireKeywords.length > 0) {
    // A theme is a narrow filter (a few hundred titles), and a filtered nearest-neighbour scan
    // gives up after `hnsw.max_scan_tuples` rows, so it could come back short of themed titles
    // that exist. Instead: the themed ids first (from the keyword index), then each one's vector
    // looked up by id and every one sorted by exact distance. Ordering by the similarity
    // expression, not the bare `<=>`, keeps the planner off the HNSW index; the id list keeps it
    // off a join over every stored vector (it misjudges the theme's size and hash-joins them).
    // Measured on a 12,700-film library, "christmas": 186 titles, 12 ms warm (5.8 s as a join).
    const tableName = await getActiveEmbeddingTableName(source.embeddingTable)
    const modelParam = paramIndex++
    const vectorParam = paramIndex++
    const limitParam = paramIndex++
    const result = await query<{
      id: string
      provider_item_id: string
      title: string
      year: number | null
      similarity: number
    }>(
      `WITH themed AS MATERIALIZED (
         SELECT t.id FROM ${source.table} t WHERE ${whereClauses.join(' AND ')}
       )
       SELECT t.id, t.provider_item_id, t.title, t.year,
              1 - (e.embedding <=> $${vectorParam}::halfvec) AS similarity
       FROM ${tableName} e
       JOIN ${source.table} t ON t.id = e.${source.joinColumn}
       WHERE e.${source.joinColumn} = ANY(ARRAY(SELECT id FROM themed)) AND e.model = $${modelParam}
       ORDER BY similarity DESC
       LIMIT $${limitParam}`,
      [...params, modelId, `[${tasteProfile.join(',')}]`, fetchLimit]
    )
    return result.rows
      .filter((r) => !ctx.watchedIds.has(r.id) && !!r.provider_item_id)
      .slice(0, ctx.poolSize)
      .map((r) => ({
        mediaType,
        itemId: r.id,
        providerItemId: r.provider_item_id,
        title: r.title,
        year: r.year,
        score: Number(r.similarity),
      }))
  }

  if (tasteProfile && modelId) {
    const tableName = await getActiveEmbeddingTableName(source.embeddingTable)

    const embeddingWhereClauses = [...whereClauses, `e.model = $${paramIndex++}`]
    params.push(modelId)
    const embeddingWhereClause = ` WHERE ${embeddingWhereClauses.join(' AND ')}`

    const vectorStr = `[${tasteProfile.join(',')}]`
    params.push(vectorStr)

    // A post-filtered nearest-neighbour scan: widened, or a narrow scope
    // leaves the pool nearly empty (see scopedAnnQuery).
    const result = await scopedAnnQuery<{
      id: string
      provider_item_id: string
      title: string
      year: number | null
      similarity: number
    }>(
      `SELECT t.id, t.provider_item_id, t.title, t.year,
              1 - (e.embedding <=> $${paramIndex}::halfvec) as similarity
       FROM ${tableName} e
       JOIN ${source.table} t ON t.id = e.${source.joinColumn}
       ${embeddingWhereClause}
       ORDER BY e.embedding <=> $${paramIndex}::halfvec
       LIMIT $${paramIndex + 1}`,
      [...params, fetchLimit]
    )

    return result.rows
      .filter((r) => !ctx.watchedIds.has(r.id) && !!r.provider_item_id)
      .slice(0, ctx.poolSize)
      .map((r) => ({
        mediaType,
        itemId: r.id,
        providerItemId: r.provider_item_id,
        title: r.title,
        year: r.year,
        score: r.similarity,
      }))
  }

  // Fallback to rating-based ordering
  const whereClause = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : ''

  const result = await query<{
    id: string
    provider_item_id: string
    title: string
    year: number | null
    community_rating: number | null
  }>(
    `SELECT t.id, t.provider_item_id, t.title, t.year, ${displayRatingSql('t')} AS community_rating
     FROM ${source.table} t
     ${whereClause}
     ORDER BY ${displayRatingSql('t')} DESC NULLS LAST
     LIMIT $${paramIndex}`,
    [...params, fetchLimit]
  )

  return result.rows
    .filter((r) => !ctx.watchedIds.has(r.id) && !!r.provider_item_id)
    .slice(0, ctx.poolSize)
    .map((r) => ({
      mediaType,
      itemId: r.id,
      providerItemId: r.provider_item_id,
      title: r.title,
      year: r.year,
      score: r.community_rating ? Number(r.community_rating) / 10 : 0.5,
    }))
}

/** A seed of the media the channel holds, as one build reads it. */
export interface ChannelSeed {
  mediaType: ChannelMediaType
  id: string
  providerItemId: string | null
  title: string
  year: number | null
  keywords: string[] | null
}

/** The channel row as a build reads it, with the owner's parental rating. */
export interface ChannelContextRow {
  id: string
  owner_id: string
  name: string
  description: string | null
  genre_filters: string[] | null
  text_preferences: string | null
  example_movie_ids: string[] | null
  example_series_ids: string[] | null
  media_types: string[] | null
  include_seeds: boolean
  web_expand: boolean | null
  min_items: number | null
  max_items: number | null
  max_parental_rating: number | null
}

/**
 * Everything one build reads about its channel and owner, read once and shared by the web
 * search, the theme and the library fill (`build.ts`).
 */
export interface ChannelContext {
  channel: ChannelContextRow
  mediaTypes: ChannelMediaType[]
  /** Seeds of the media the channel holds, in the order they were picked. */
  seeds: ChannelSeed[]
  /** What the owner has played, per media type. */
  watchedIds: Record<ChannelMediaType, Set<string>>
  /** The OWNER's scope: the list is written to their media server. */
  scope: LibraryScope
}

/**
 * Seeds of the media the channel holds: a series seed left from when it was mixed would spend
 * a search and a theme vote on titles the list can never keep. Picked order preserved.
 */
async function loadSeeds(
  channel: ChannelContextRow,
  mediaTypes: ChannelMediaType[]
): Promise<ChannelSeed[]> {
  const seeds: ChannelSeed[] = []
  for (const [mediaType, ids] of [
    ['movie', channel.example_movie_ids ?? []],
    ['series', channel.example_series_ids ?? []],
  ] as const) {
    if (!mediaTypes.includes(mediaType) || ids.length === 0) continue
    const result = await query<{
      id: string
      provider_item_id: string | null
      title: string
      year: number | null
      keywords: string[] | null
    }>(
      `SELECT id, provider_item_id, title, year, keywords FROM ${MEDIA_SOURCES[mediaType].table} WHERE id = ANY($1)`,
      [ids]
    )
    const byId = new Map(result.rows.map((r) => [r.id, r]))
    for (const id of ids) {
      const row = byId.get(id)
      if (!row) continue
      seeds.push({
        mediaType,
        id: row.id,
        providerItemId: row.provider_item_id,
        title: row.title,
        year: row.year,
        keywords: row.keywords,
      })
    }
  }
  return seeds
}

export async function loadChannelContext(channelId: string): Promise<ChannelContext> {
  const channel = await queryOne<ChannelContextRow>(
    `SELECT c.id, c.owner_id, c.name, c.description, c.genre_filters, c.text_preferences,
            c.example_movie_ids, c.example_series_ids, c.media_types, c.include_seeds,
            c.web_expand, c.min_items, c.max_items, u.max_parental_rating
     FROM channels c
     JOIN users u ON u.id = c.owner_id
     WHERE c.id = $1`,
    [channelId]
  )
  if (!channel) throw new Error(`Channel not found: ${channelId}`)

  const mediaTypes = parseChannelMediaTypes(channel.media_types)
  const none = Promise.resolve(new Set<string>())
  const [seeds, watchedMovies, watchedSeries, scope] = await Promise.all([
    loadSeeds(channel, mediaTypes),
    mediaTypes.includes('movie') ? getWatchedMovieIds(channel.owner_id) : none,
    mediaTypes.includes('series') ? getWatchedSeriesIds(channel.owner_id) : none,
    getLibraryScopeForUser(channel.owner_id),
  ])
  return { channel, mediaTypes, seeds, watchedIds: { movie: watchedMovies, series: watchedSeries }, scope }
}

/**
 * A channel's seeds as recommendation entries.
 *
 * Seeds are what the user picked by hand, so nothing is filtered here beyond needing a
 * provider item id — in particular they are NOT dropped for being watched, which is the whole
 * point of including them (a seed is usually a film the owner already loves).
 */
function seedItems(seeds: ChannelSeed[]): ChannelRecommendation[] {
  return seeds.flatMap((seed) =>
    seed.providerItemId
      ? [
          {
            mediaType: seed.mediaType,
            itemId: seed.id,
            providerItemId: seed.providerItemId,
            title: seed.title,
            year: seed.year,
            score: 1,
            isSeed: true,
          },
        ]
      : []
  )
}

export interface ChannelRecommendationOptions {
  /** Generated picks wanted (seeds sit on top). 0 returns seeds only. */
  limit?: number
  /** Titles already in the list (web picks): never picked again. */
  excludeIds?: Iterable<string>
  /** Keep picks to titles carrying one of these keywords (the seeds' theme); empty = no limit. */
  requireKeywords?: string[]
  /** The channel as the build already read it (`loadChannelContext`); read here when absent. */
  context?: ChannelContext
}

/**
 * Generate recommendations for a specific channel. A bare number is the limit (older callers).
 */
export async function generateChannelRecommendations(
  channelId: string,
  options: number | ChannelRecommendationOptions = {}
): Promise<ChannelRecommendation[]> {
  const opts = typeof options === 'number' ? { limit: options } : options
  const limit = Math.max(0, opts.limit ?? 20)
  const excludeIds = new Set(opts.excludeIds ?? [])
  const context = opts.context ?? (await loadChannelContext(channelId))
  const { channel, mediaTypes } = context

  logger.info({
    channelId,
    name: channel.name,
    mediaTypes,
    maxParentalRating: channel.max_parental_rating
  }, 'Generating channel recommendations')

  // Build channel taste profile from example movies + example series + free-text preferences.
  // All three are embedded in the same vector space and averaged together, so a channel defined
  // only by text preferences still gets a real taste vector (instead of silently falling back to
  // rating-only ordering), and a mixed-media channel is steered by both kinds of seed.
  let tasteProfile: number[] | null = null
  const embeddings: number[][] = []

  if (channel.example_movie_ids && channel.example_movie_ids.length > 0) {
    for (const movieId of channel.example_movie_ids) {
      const emb = await getMovieEmbedding(movieId)
      if (emb) {
        embeddings.push(emb)
      }
    }
  }

  if (channel.example_series_ids && channel.example_series_ids.length > 0) {
    for (const seriesId of channel.example_series_ids) {
      const emb = await getSeriesEmbedding(seriesId)
      if (emb) {
        embeddings.push(emb)
      }
    }
  }

  if (channel.text_preferences && channel.text_preferences.trim()) {
    try {
      const textEmb = await embedText(channel.text_preferences)
      if (textEmb) {
        embeddings.push(textEmb)
      }
    } catch (err) {
      logger.warn({ err, channelId }, 'Failed to embed channel text preferences; using example items only')
    }
  }

  if (embeddings.length > 0) {
    tasteProfile = averageEmbeddings(embeddings)
  }

  let modelId: string | null = null
  if (tasteProfile) {
    modelId = await getActiveEmbeddingModelId()
    if (!modelId) {
      logger.warn('No embedding model configured, falling back to rating-based recommendations')
    }
  }

  // Fetch more candidates than needed (3x) to enable variety through weighted sampling
  const poolSize = limit * 3

  // Titles the list already holds count as unavailable, like watched ones; the pool query
  // over-fetches by the size of this set, so excluding them never shrinks the pool.
  const unavailable = (watched: Set<string>) =>
    excludeIds.size === 0 ? watched : new Set([...watched, ...excludeIds])

  // Nothing left to fill (web picks took the whole range): skip the pool queries.
  const pools =
    limit === 0
      ? []
      : await Promise.all(
          mediaTypes.map((mediaType) =>
            fetchCandidatePool(mediaType, tasteProfile, modelId, {
              genreFilters: channel.genre_filters ?? [],
              scope: context.scope,
              watchedIds: unavailable(context.watchedIds[mediaType]),
              poolSize,
              requireKeywords: opts.requireKeywords ?? [],
            })
          )
        )

  // Merge the per-type pools before sampling. Scores are comparable across media types (both are
  // cosine similarity against the same taste vector, or both a normalised community rating), so a
  // mixed channel ends up weighted by actual fit instead of a fixed movie/series quota.
  const pool = pools.flat()

  // Weighted random sampling for variety
  const candidates = weightedRandomSample(pool, limit)

  // Opt-in: put the channel's own seeds in the output, ahead of the picks they inspired. They sit
  // on top of the limit rather than eating into it — the user asked for these titles by name, so
  // they should not cost the channel any recommendations.
  const seeds = channel.include_seeds ? seedItems(context.seeds) : []
  const seedIds = new Set(seeds.map((s) => s.itemId))
  const result = [...seeds, ...candidates.filter((c) => !seedIds.has(c.itemId))]

  logger.info(
    {
      channelId,
      mediaTypes,
      candidateCount: result.length,
      seedCount: seeds.length,
      seriesCount: result.filter((c) => c.mediaType === 'series').length,
      topScores: candidates.slice(0, 3).map((c) => c.score.toFixed(3)),
    },
    'Generated channel recommendations with variability'
  )

  return result
}
