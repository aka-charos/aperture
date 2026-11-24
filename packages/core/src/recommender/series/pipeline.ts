/**
 * Series Recommendation Pipeline
 *
 * Generates TV series recommendations for users based on their
 * episode watching history, using both series and episode embeddings.
 */

import { createChildLogger } from '../../lib/logger.js'
import { numericOrNull } from '../../lib/numeric.js'
import { query, queryOne } from '../../lib/db.js'
import {
  createJobProgress,
  updateJobProgress,
  setJobStep,
  addLog,
  completeJob,
  failJob,
  isJobCancelled,
} from '../../jobs/progress.js'
import { randomUUID } from 'crypto'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../../lib/ai-provider.js'
import { averageEmbeddings } from '../shared/index.js'
import {
  calculateRatingScore,
  buildGenreFamiliarity,
  buildSimilarityScale,
  normalizeSimilarity,
  calculateGenreNoveltyScore,
  calculateBaseScore,
  selectWithMmr,
  shortlistIds,
  similarityFromEmbeddings,
  applyPreferenceAdjustment,
  DEFAULT_PREFERENCE_DIMENSION_WEIGHTS,
  type PreferenceDimensionWeights,
  buildTwinIndex,
  computeReservedInterestSlots,
  computeReservedTwinSlots,
  computeReservedAcclaimedSlots,
  isAcclaimed,
  pickAcclaimedSlotFillers,
  type StoredAcclaimedPick,
  pickInterestSlotFillers,
  pickTwinSlotFillers,
  summarizeScoreComponents,
  EVIDENCE_HISTORY_LIMIT,
  type InterestCandidateMatch,
  type InterestMatchIndex,
  type TwinDonor,
  type TwinIndex,
  effectiveBlendWeights,
  spreadOf,
  type BlendWeights,
} from '../shared/index.js'
import { ensureQualityRatings } from '../../ratings/qualityRatings.js'
import { scoringRating } from '../../ratings/unifiedRating.js'
import { getDonorWatchedIds, getTwinPairs } from '../twinAffinity.js'
import { getRecommendationConfig } from '../../lib/recommendationConfig.js'
import { refreshTasteSynopsis } from '../../lib/tasteSynopsisRefresh.js'
import { storeSeriesEvidence, getSeriesOverviews } from './storage.js'
import { judgeRunEvidence } from '../judgeEvidence.js'
import { loadInterestMatchIndex } from '../interestMatches.js'
import { findNearestSharedTitles, storedSharedFields } from '../twinNearShared.js'
import { noveltyForExplanation, ownStandingAt } from '../shared/explanationPrompt.js'
import { twinMatchExtras, type StoredTwinPick } from '../storage.js'
import { getSeriesEmbeddings } from './embeddings.js'
import {
  embeddingColumnFor,
  isCenteringReady,
  resolveEmbeddingSpace,
  type EmbeddingSpace,
} from '../centering.js'
import {
  generateSeriesExplanations,
  storeSeriesExplanations,
  type SeriesForExplanation,
} from './explanations.js'
import { syncSeriesWatchHistoryForUser } from './sync.js'
import {
  shouldRegenerateRecommendations,
  pruneOldRecommendationRuns,
  RECOMMENDATION_RUNS_TO_KEEP,
} from '../activityGate.js'

// New taste profile system
import {
  getUserTasteProfile,
  storeTasteProfile as storeNewTasteProfile,
  getUserTasteClusters,
  getFranchiseAffinityMap,
  getUserGenreWeights,
  buildGenreWeightMap,
  genreAffinityFromWeights,
  getUserCustomInterests,
  detectAndUpdateFranchises,
} from '../../taste-profile/index.js'
import { getItemFranchises } from '../../taste-profile/franchise.js'
import { loadAuthorIndex, loadCandidatePeople } from '../authorRecord.js'
import { applyAuthorLifts, type StoredAuthorMatch } from '../shared/authorAffinity.js'
import { settledFavoriteIds } from '../../taste-profile/favoriteStanding.js'
import { seriesFallbackWeight } from '../../taste-profile/builder.js'
import { DEFAULT_MIN_FRANCHISE_ITEMS, DEFAULT_MIN_FRANCHISE_SIZE } from '../../taste-profile/types.js'
import { getDislikedSeriesIds } from './taste.js'
import { getWatchedGenreCounts } from '../genreFamiliarity.js'
import { getWatchedYears, summarizeEraFit } from '../eraDiagnostics.js'
import { getEffectiveAiExplanationSetting } from '../../lib/userSettings.js'
import {
  WATCH_HISTORY_PLAYED_SQL,
  WATCH_HISTORY_TASTE_SQL,
  withoutExcludedIds,
} from '../watchedExclusion.js'
import { libraryEpisodeCountSql, REGULAR_EPISODE_SQL, seriesCompletionRate } from './libraryEpisodes.js'
import { loadConfigForUser } from '../config.js'
import {
  binderFor,
  getLibraryScopeForUser,
  libraryScopeSql,
  loadConfiguredLibraries,
  resolveLibraryScope,
  type LibraryScope,
} from '../../lib/libraryScope.js'
import { loadRecommendationRecipients } from '../recipients.js'
import { inputCountsSql, outputCountsSql } from '../gateCounts.js'
import { withRunCounts } from '../runCountsFallback.js'
import type { PipelineConfig } from '../types.js'

const logger = createChildLogger('series-recommender')

// Types
export interface SeriesUser {
  id: string
  username: string
  providerUserId: string
  maxParentalRating?: number | null
  /** What this viewer may be shown; read by the pipeline when omitted. */
  scope?: LibraryScope
}

export interface WatchedSeriesData {
  seriesId: string
  episodesWatched: number
  totalEpisodes: number | null
  /**
   * A favourite the viewer kept after moving on (favoriteStanding.ts): the
   * only kind the evidence may call "a favorite of theirs".
   */
  isFavorite: boolean
  /** Any episode played. False is a bookmark: taste input, never evidence. */
  played: boolean
  lastPlayedAt: Date | null
  weight: number // Computed engagement weight
}

export interface SeriesCandidate {
  seriesId: string
  id: string // Alias for seriesId - used by shared selection algorithm
  title: string
  year: number | null
  genres: string[]
  network: string | null
  status: string | null
  /** Raw cosine to the taste vector. See BaseCandidate. */
  similarity: number
  /** Pool-relative similarity, which is what the score blend reads. See BaseCandidate. */
  normalizedSimilarity: number
  novelty: number
  ratingScore: number
  /**
   * The rating ratingScore was computed from (scoringRating); null when the
   * title had none and scored the neutral default. Stored (0216) so the
   * insights panel can name it after the title's rating moves.
   */
  scoredRating?: number | null
  /** Raw rating, kept beside ratingScore for the acclaimed-slot gate. */
  communityRating?: number | null
  /**
   * Votes behind communityRating. Read ONLY by the acclaimed-slot gate,
   * never by scoring. See shared/acclaimedSlots.ts.
   */
  voteCount?: number | null
  diversityBoost: number
  /** Quality match, comparable across every candidate in a run. See BaseCandidate. */
  finalScore: number
  /** The blend before preference affinities moved it. See BaseCandidate. */
  baseScore?: number
  /** Diversity-blended ranking score, selected candidates only. See BaseCandidate. */
  selectionScore?: number
  /**
   * The author term's tie and the lift it applied (shared/authorAffinity.ts).
   * Absent when no creator of the show is one the viewer keeps finishing.
   */
  authorMatch?: StoredAuthorMatch
}

// Re-export PipelineConfig as SeriesPipelineConfig for backwards compatibility
export type SeriesPipelineConfig = PipelineConfig

/**
 * Get user's series watch history with engagement weighting
 */
async function getSeriesWatchHistory(
  userId: string,
  limit: number,
  { includeBookmarks = true }: { includeBookmarks?: boolean } = {}
): Promise<WatchedSeriesData[]> {
  const result = await query<{
    series_id: string
    episodes_watched: number
    regular_watched: number
    total_episodes: number | null
    has_favorites: boolean
    any_played: boolean
    last_played_at: Date | null
  }>(
    `SELECT 
       e.series_id,
       COUNT(DISTINCT wh.episode_id) as episodes_watched,
       -- Completion counts PLAYED episodes only. The rows above pass the taste
       -- predicate, which also admits favorited-unplayed episodes; counting
       -- those would read a bookmark as progress (the poster pill counts played).
       COUNT(DISTINCT wh.episode_id) FILTER (WHERE ${REGULAR_EPISODE_SQL} AND ${WATCH_HISTORY_PLAYED_SQL}) as regular_watched,
       ${libraryEpisodeCountSql('e.series_id')} as total_episodes,
       -- The show-level favourite (user_watching_series) as well as episode
       -- flags: nobody favourites episodes, and the show's flag was lost the
       -- moment the viewer started it (F-201). Mirrors taste-profile/builder.ts.
       BOOL_OR(wh.is_favorite)
         OR EXISTS (SELECT 1 FROM user_watching_series uws WHERE uws.user_id = $1 AND uws.series_id = e.series_id)
         as has_favorites,
       BOOL_OR(${WATCH_HISTORY_PLAYED_SQL}) as any_played,
       MAX(wh.last_played_at) as last_played_at
     FROM watch_history wh
     JOIN episodes e ON e.id = wh.episode_id
     JOIN series s ON s.id = e.series_id
     WHERE wh.user_id = $1 AND wh.media_type = 'episode' AND (${WATCH_HISTORY_TASTE_SQL})
     GROUP BY e.series_id
     ORDER BY MAX(wh.last_played_at) DESC NULLS LAST
     LIMIT $2`,
    [userId, limit]
  )

  // Settled favourites over the whole list. The list is cut at the OLD end
  // (newest first), so every title played after a listed one is in it and the
  // "titles played since" count is exact.
  const settled = settledFavoriteIds(
    result.rows.map((row) => ({
      id: row.series_id,
      isFavorite: row.has_favorites === true,
      played: row.any_played === true,
      // A show's episode count is not a rewatch.
      rewatched: false,
      lastPlayedAt: row.last_played_at,
    })),
    Date.now()
  )

  const watched = result.rows.map((row): WatchedSeriesData => {
    const bookmark = row.has_favorites === true && row.any_played !== true
    return {
      seriesId: row.series_id,
      episodesWatched: Number(row.episodes_watched),
      totalEpisodes: row.total_episodes,
      isFavorite: settled.has(row.series_id),
      played: row.any_played === true,
      lastPlayedAt: row.last_played_at,
      // No recency term here, unlike the taste-profile builder -- this is the
      // fallback single-centroid path and has never had one.
      weight: seriesFallbackWeight(
        bookmark ? 'bookmark' : settled.has(row.series_id) ? 'settled' : 'plain',
        seriesCompletionRate(row.regular_watched, row.total_episodes)
      ),
    }
  })

  // Bookmarks are taste input, never evidence: the evidence pool asks for
  // none rather than reading them to throw them away.
  if (!includeBookmarks) return watched

  // Shows favourited on the server and never started have no episode rows, so
  // the query above cannot see them; the builder adds them the same way
  // (getFavoritedSeriesWithoutHistory), including its library exclusions. At
  // most `limit` of them, newest first, as the watched list is bounded.
  const { getUserExcludedLibraries } = await import('../../lib/libraryExclusions.js')
  const excludedLibraryIds = await getUserExcludedLibraries(userId)
  const libraryExclusionClause =
    excludedLibraryIds.length > 0
      ? `AND (s.provider_library_id IS NULL OR s.provider_library_id NOT IN (${excludedLibraryIds
          .map((_, i) => `$${i + 3}`)
          .join(', ')}))`
      : ''
  const bookmarks = await query<{ series_id: string }>(
    `SELECT uws.series_id
       FROM user_watching_series uws
       JOIN series s ON s.id = uws.series_id
      WHERE uws.user_id = $1
        ${libraryExclusionClause}
        AND NOT EXISTS (
          SELECT 1 FROM watch_history wh JOIN episodes e ON e.id = wh.episode_id
           WHERE wh.user_id = uws.user_id AND e.series_id = uws.series_id
             AND (${WATCH_HISTORY_TASTE_SQL})
        )
      ORDER BY uws.added_at DESC NULLS LAST, uws.series_id
      LIMIT $2`,
    [userId, limit, ...excludedLibraryIds]
  )

  return [
    ...watched,
    ...bookmarks.rows.map((row) => ({
      seriesId: row.series_id,
      episodesWatched: 0,
      totalEpisodes: null,
      isFavorite: false,
      played: false,
      lastPlayedAt: null,
      weight: seriesFallbackWeight('bookmark', undefined),
    })),
  ]
}

/**
 * Build taste profile from watched series
 *
 * Uses a hybrid approach:
 * 1. Series-level embeddings for overall taste
 * 2. Episode-level embeddings for specific interests (optional, for more precision)
 */
async function buildSeriesTasteProfile(
  watchedSeries: WatchedSeriesData[]
): Promise<number[] | null> {
  if (watchedSeries.length === 0) {
    return null
  }

  const model = await getActiveEmbeddingModelId()
  if (!model) {
    logger.warn('No embedding model configured for building series taste profile')
    return null
  }

  // Get the embedding table name
  const tableName = await getActiveEmbeddingTableName('series_embeddings')

  // Get series embeddings
  const seriesIds = watchedSeries.map((w) => w.seriesId)
  const result = await query<{ series_id: string; embedding: string }>(
    `SELECT series_id, embedding::text
     FROM ${tableName}
     WHERE series_id = ANY($1) AND model = $2`,
    [seriesIds, model]
  )

  if (result.rows.length === 0) {
    logger.warn('No series embeddings found for watched series')
    return null
  }

  // Map embeddings by series ID
  const embeddingsMap = new Map<string, number[]>()
  for (const row of result.rows) {
    const embedding = row.embedding.replace(/[[\]]/g, '').split(',').map(Number)
    embeddingsMap.set(row.series_id, embedding)
  }

  // Compute weighted average
  const embeddings: number[][] = []
  const weights: number[] = []

  for (const watched of watchedSeries) {
    const embedding = embeddingsMap.get(watched.seriesId)
    if (embedding) {
      embeddings.push(embedding)
      weights.push(watched.weight)
    }
  }

  if (embeddings.length === 0) {
    return null
  }

  return averageEmbeddings(embeddings, weights)
}

interface SeriesCandidateQueryContext {
  model: string
  tableName: string
  /**
   * Which column this query compares against, resolved from the space the
   * viewer's stored profile was built in. See recommender/centering.ts -- the
   * movie mirror of this carries the same field for the same reason.
   */
  embeddingColumn: string
  /**
   * What a caller that passed no viewer scope is limited to: the libraries the
   * operator enabled, no parental ceiling.
   */
  defaultScope: LibraryScope
}

/**
 * Resolves the model/table context shared by every series candidate query.
 * Hoisted out of the per-vector query path so multi-cluster retrieval
 * (getMultiClusterSeriesCandidates) resolves it once, not once per cluster.
 */
async function resolveSeriesCandidateQueryContext(
  space: EmbeddingSpace
): Promise<SeriesCandidateQueryContext | null> {
  const model = await getActiveEmbeddingModelId()
  if (!model) {
    logger.warn('No embedding model configured for series candidate generation')
    return null
  }
  const tableName = await getActiveEmbeddingTableName('series_embeddings')
  const defaultScope = resolveLibraryScope({
    libraries: await loadConfiguredLibraries(),
    userLibraryIds: null,
    maxParentalRating: null,
  })
  return { model, tableName, embeddingColumn: embeddingColumnFor(space), defaultScope }
}

/**
 * Runs the actual pgvector ANN query for a single query vector, drops the
 * excluded ids, and maps to SeriesCandidate[]. This exact `ORDER BY <=> LIMIT`
 * shape is what lets Postgres use the HNSW index on the embedding table -- a
 * query comparing against multiple vectors at once would not use it (see
 * getMultiClusterSeriesCandidates), so multi-centroid retrieval calls this
 * once per cluster instead of trying to fold multiple vectors into one query.
 *
 * `excludeIds` always applies. See the movie mirror: include_watched changes
 * what the pipeline puts in the set, never whether it is enforced.
 */
async function querySeriesCandidatesForVector(
  vectorStr: string,
  limit: number,
  excludeIds: Set<string>,
  scope: LibraryScope | null,
  ctx: SeriesCandidateQueryContext
): Promise<SeriesCandidate[]> {
  const queryLimit = limit + excludeIds.size

  // The viewer's scope: the libraries the media server lets them see and the
  // operator enabled, and their parental rating. This used to be a rating
  // mapping of its own, thresholded at ages (18/14/7) against the media server's
  // rating VALUES (TV-MA is 10 there), so a viewer allowed TV-MA was shown TV-PG
  // and below; it now shares the movie side's table. The operator's library
  // switch was not applied here at all.
  const params: unknown[] = [vectorStr, ctx.model, queryLimit]
  const inScope = libraryScopeSql(scope ?? ctx.defaultScope, 's', binderFor(params))

  const result = await query<{
    series_id: string
    title: string
    year: number | null
    genres: string[]
    network: string | null
    status: string | null
    community_rating: number | null
    similarity: number
  }>(
    `SELECT
       s.id as series_id,
       s.title,
       s.year,
       s.genres,
       s.network,
       s.status,
       s.community_rating,
       1 - (se.${ctx.embeddingColumn} <=> $1::halfvec) as similarity
     FROM series s
     JOIN ${ctx.tableName} se ON se.series_id = s.id AND se.model = $2
     WHERE ${inScope}
     ORDER BY se.${ctx.embeddingColumn} <=> $1::halfvec
     LIMIT $3`,
    params
  )

  const candidates = result.rows.map((row) => ({
    seriesId: row.series_id,
    id: row.series_id, // Alias for shared selection algorithm
    title: row.title,
    year: row.year,
    genres: row.genres || [],
    network: row.network,
    status: row.status,
    similarity: row.similarity,
    // Filled in by scoreSeriesCandidates, which needs the whole pool to set the scale.
    normalizedSimilarity: 0,
    novelty: 0,
    ratingScore: 0,
    diversityBoost: 0,
    finalScore: 0,
  }))

  return withoutExcludedIds(candidates, excludeIds).slice(0, limit)
}

/**
 * Get candidate series based on taste profile
 */
async function getSeriesCandidates(
  tasteProfile: number[],
  excludeIds: Set<string>,
  maxCandidates: number,
  scope: LibraryScope | null,
  space: EmbeddingSpace = 'raw'
): Promise<SeriesCandidate[]> {
  const ctx = await resolveSeriesCandidateQueryContext(space)
  if (!ctx) return []

  const vectorStr = `[${tasteProfile.join(',')}]`
  return querySeriesCandidatesForVector(vectorStr, maxCandidates, excludeIds, scope, ctx)
}

export interface SeriesClusterQueryInput {
  embedding: number[]
  weight: number
}

/**
 * Merge per-cluster candidate result sets, keeping the MAX similarity for any
 * candidate id that appears in more than one cluster's results. Pure -- no DB
 * access -- independently unit-testable. Same MAX-not-average rationale as
 * the movies-side mergeClusterCandidatesByMaxSimilarity
 * (recommender/movies/candidates.ts): a candidate that's a strong match for
 * ANY one of the user's taste facets should score as a strong match.
 */
export function mergeSeriesClusterCandidatesByMaxSimilarity(
  perClusterResults: SeriesCandidate[][]
): SeriesCandidate[] {
  const merged = new Map<string, SeriesCandidate>()

  for (const candidates of perClusterResults) {
    for (const candidate of candidates) {
      const existing = merged.get(candidate.id)
      if (!existing || candidate.similarity > existing.similarity) {
        merged.set(candidate.id, candidate)
      }
    }
  }

  return Array.from(merged.values()).sort((a, b) => b.similarity - a.similarity)
}

/**
 * Multi-centroid candidate retrieval, mirroring
 * recommender/movies/candidates.ts's getMultiClusterCandidates: one indexed
 * ANN query per taste cluster, merged by max similarity. Falls back to the
 * single-vector getSeriesCandidates() when there's only one cluster.
 */
export async function getMultiClusterSeriesCandidates(
  clusters: SeriesClusterQueryInput[],
  excludeIds: Set<string>,
  totalLimit: number,
  scope: LibraryScope | null,
  space: EmbeddingSpace = 'raw'
): Promise<SeriesCandidate[]> {
  if (clusters.length === 0) return []
  if (clusters.length === 1) {
    // `space` passed on, as the movie mirror always did: dropped here, a single
    // centred cluster would be compared against the raw column.
    return getSeriesCandidates(clusters[0].embedding, excludeIds, totalLimit, scope, space)
  }

  const ctx = await resolveSeriesCandidateQueryContext(space)
  if (!ctx) return []

  const { allocateClusterCandidateLimits } = await import('../shared/index.js')
  const perClusterLimits = allocateClusterCandidateLimits(
    clusters.map((c) => c.weight),
    totalLimit
  )

  const perClusterResults = await Promise.all(
    clusters.map((cluster, i) => {
      const vectorStr = `[${cluster.embedding.join(',')}]`
      return querySeriesCandidatesForVector(
        vectorStr,
        perClusterLimits[i],
        excludeIds,
        scope,
        ctx
      )
    })
  )

  return mergeSeriesClusterCandidatesByMaxSimilarity(perClusterResults)
}


/**
 * Score candidates using multiple factors
 * Uses shared scoring functions for consistency with movie recommendations.
 */
interface ScoredSeriesPool {
  candidates: SeriesCandidate[]
  /** See ScoredPool in movies/scoring.ts -- what the blend actually used. */
  weights: BlendWeights
}

async function scoreSeriesCandidates(
  candidates: SeriesCandidate[],
  genreFamiliarity: Map<string, number>,
  config: SeriesPipelineConfig
): Promise<ScoredSeriesPool> {
  // Get ratings for candidates
  const seriesIds = candidates.map((c) => c.seriesId)
  // The unified rating scores; the media server's own rating stays on the
  // candidate for the acclaimed gate and the slot prompt. Series take the
  // audience half only (F-167). Mirrors movies/scoring.ts. The two reads are
  // independent, so they run together.
  const ratingsResult = await query<{
    id: string
    /** NUMERIC: node-pg hands it over as text. */
    community_rating: string | number | null
    quality_rating: number | null
    quality_rating_sources: string[] | null
    imdb_vote_count: number | null
  }>(
    `SELECT id, community_rating, quality_rating::float8 AS quality_rating, quality_rating_sources, imdb_vote_count
       FROM series WHERE id = ANY($1)`,
    [seriesIds]
  )

  const rowsById = new Map(ratingsResult.rows.map((row) => [row.id, row]))
  const ratingsMap = new Map<string, number | null>()
  const votesMap = new Map<string, number | null>()
  for (const row of ratingsResult.rows) {
    // As text, the acclaimed gate never passed a show (F-203).
    ratingsMap.set(row.id, numericOrNull(row.community_rating))
    votesMap.set(row.id, row.imdb_vote_count)
  }

  // Similarity is read against the pool it came from rather than as an absolute
  // cosine, so the configured similarity weight buys the influence it claims.
  // Mirrors movies/scoring.ts.
  const similarityScale = buildSimilarityScale(candidates.map((c) => c.similarity))

  // Pass 1: the three components. Two passes rather than one because the
  // novelty gain is a property of the pool -- it needs every candidate's
  // novelty before any candidate's final score can be computed. Mirrors
  // movies/scoring.ts.
  const scored = candidates.map((candidate) => {
    const row = rowsById.get(candidate.seriesId)
    const scoredRating = scoringRating(row?.quality_rating, row?.quality_rating_sources, row?.community_rating)
    return {
      ...candidate,
      scoredRating,
      ratingScore: calculateRatingScore(scoredRating),
      communityRating: ratingsMap.get(candidate.seriesId) ?? null,
      voteCount: votesMap.get(candidate.seriesId) ?? null,
      // Use shared novelty score calculation (handles missing genres). The genre
      // baseline now comes from the user's whole history rather than the
      // recentWatchLimit slice this used to query for itself.
      novelty: calculateGenreNoveltyScore(candidate.genres, genreFamiliarity),
      // Raw similarity stays untouched for evidence, explanations and storage.
      normalizedSimilarity: normalizeSimilarity(candidate.similarity, similarityScale),
    }
  })

  const weights = effectiveBlendWeights(config, spreadOf(scored.map((c) => c.novelty)))

  // Pass 2: the blend (bounded weighted average, same formula movies use).
  for (const candidate of scored) {
    candidate.finalScore = calculateBaseScore(
      candidate.normalizedSimilarity,
      candidate.novelty,
      candidate.ratingScore,
      weights
    )
  }

  return { candidates: scored, weights }
}

interface SeriesSelectionResult {
  selected: SeriesCandidate[]
  selectedRanks: Map<string, number>
}

/**
 * Apply diversity boost and select final recommendations
 *
 * Uses the shared diversity selection algorithm which:
 * 1. Preserves original base scores (no compounding)
 * 2. Re-evaluates all candidates at each selection step
 * 3. Properly blends base score with diversity
 * 4. Includes network diversity for TV series
 */
async function applySeriesDiversityAndSelect(
  candidates: SeriesCandidate[],
  targetCount: number,
  diversityWeight: number
): Promise<SeriesSelectionResult> {
  if (targetCount <= 0 || candidates.length === 0) {
    return { selected: [], selectedRanks: new Map() }
  }

  // Network diversity is gone as a separate term, and deliberately so: a
  // series' canonical text already carries its network, so two shows on one
  // service sit closer in embedding space and the redundancy penalty picks
  // that up without a second hand-weighted axis to keep in balance. See
  // shared/mmr.ts for why the old genre/network blend had to go.
  const ids = shortlistIds(candidates, targetCount)
  const embeddings = await getSeriesEmbeddings(ids)

  const result = selectWithMmr(
    candidates,
    targetCount,
    diversityWeight,
    similarityFromEmbeddings(embeddings)
  )

  for (const candidate of result.selected) {
    candidate.selectionScore = result.selectionScores.get(candidate.id)
    candidate.diversityBoost = result.variety.get(candidate.id) ?? 0
  }

  return {
    selected: result.selected,
    selectedRanks: result.selectedRanks,
  }
}

/**
 * Create a series recommendation run record
 */
async function createSeriesRecommendationRun(userId: string): Promise<string> {
  // input_counts in the same statement that fixes created_at: see gateCounts.ts.
  const result = await withRunCounts((withCounts) =>
    queryOne<{ id: string }>(
      `INSERT INTO recommendation_runs (user_id, media_type, status${withCounts ? ', input_counts' : ''})
       VALUES ($1, 'series', 'running'${withCounts ? `, ${inputCountsSql('series', '$1')}` : ''})
       RETURNING id`,
      [userId]
    )
  )

  return result!.id
}

/**
 * Store series recommendation candidates
 * OPTIMIZED: Uses unnest() for bulk INSERT instead of N individual queries
 */
async function storeSeriesCandidates(
  runId: string,
  candidates: SeriesCandidate[],
  selected: SeriesCandidate[],
  selectedRanks: Map<string, number>,
  interestPicks?: Map<string, InterestCandidateMatch>,
  twinPicks?: Map<string, StoredTwinPick>,
  acclaimedPicks?: Map<string, StoredAcclaimedPick>
): Promise<void> {
  if (candidates.length === 0) return

  const selectedIds = new Set(selected.map((s) => s.seriesId))

  // Prepare bulk data
  const data = candidates.map((candidate, i) => {
    const isSelected = selectedIds.has(candidate.seriesId)
    const selectedRank = isSelected ? selectedRanks.get(candidate.seriesId) || null : null
    const interestPick = interestPicks?.get(candidate.seriesId)
    const twinPick = twinPicks?.get(candidate.seriesId)
    const acclaimedPick = acclaimedPicks?.get(candidate.seriesId)

    return {
      seriesId: candidate.seriesId,
      rank: i + 1,
      similarity: candidate.similarity,
      // What the blend consumed, as opposed to the raw cosine beside it. See
      // PreparedCandidateRow in ../storage.ts for why both are kept.
      normalizedSimilarity: candidate.normalizedSimilarity,
      novelty: candidate.novelty,
      ratingScore: candidate.ratingScore,
      // The rating that score was computed from (0216); see storage.ts.
      scoredRating: candidate.scoredRating ?? null,
      // null when the selector never ranked this row, so a slot filler and a
      // scored-but-unpicked title stop reporting a measured-looking 0% variety.
      // See measuredDiversity in ../storage.ts for the full reasoning.
      diversityScore: candidate.selectionScore !== undefined ? candidate.diversityBoost : null,
      finalScore: candidate.finalScore,
      // The blend before preference affinities moved it, so the three stored
      // components can account for final_score exactly.
      baseScore: candidate.baseScore ?? null,
      isSelected,
      selectedRank,
      // null for everything that is neither selected nor an interest pick --
      // the overwhelming majority -- so this stays a cheap array to build even
      // though every scored candidate is stored here. COALESCEd to '{}' below
      // because the column is NOT NULL.
      scoreBreakdown:
        candidate.selectionScore !== undefined ||
        interestPick ||
        twinPick ||
        acclaimedPick ||
        candidate.authorMatch
          ? JSON.stringify({
              // The diversity-blended number the selector ranked by. Kept out
              // of final_score so that column stays one comparable scale for
              // every row; present only on selected candidates.
              ...(candidate.selectionScore !== undefined
                ? { selectionScore: candidate.selectionScore }
                : {}),
              ...(interestPick
                ? {
                    interestMatch: {
                      interestId: interestPick.interestId,
                      interestText: interestPick.interestText,
                      ...(interestPick.evidence ? { evidence: interestPick.evidence } : {}),
                    },
                  }
                : {}),
              ...(twinPick
                ? {
                    twinMatch: {
                      donorId: twinPick.donorId,
                      affinity: twinPick.affinity,
                      sharedCount: twinPick.sharedCount,
                      ...twinMatchExtras(twinPick),
                    },
                  }
                : {}),
              ...(acclaimedPick
                ? {
                    acclaimedMatch: {
                      rating: acclaimedPick.rating,
                      voteCount: acclaimedPick.voteCount,
                    },
                  }
                : {}),
              // See ../storage.ts: the director's share of final - base.
              ...(candidate.authorMatch ? { authorMatch: candidate.authorMatch } : {}),
            })
          : null,
    }
  })

  // Bulk INSERT using unnest
  await query(
    `INSERT INTO recommendation_candidates (
       run_id, series_id, rank, similarity_score, normalized_similarity, novelty_score, rating_score,
       scored_rating, diversity_score, final_score, base_score, is_selected, selected_rank, score_breakdown
     )
     SELECT $1, series_id, rank, similarity_score, normalized_similarity, novelty_score, rating_score,
            scored_rating, diversity_score, final_score, base_score, is_selected, selected_rank,
            -- qualified: score_breakdown is also the name of the target
            -- column, and t. leaves nothing resting on scoping rules
            COALESCE(t.score_breakdown, '{}'::jsonb)
     FROM unnest(
       $2::uuid[], $3::int[], $4::real[], $5::real[], $6::real[], $7::real[],
       $8::real[], $9::real[], $10::real[], $11::boolean[], $12::int[], $13::jsonb[], $14::float8[]
     ) AS t(series_id, rank, similarity_score, normalized_similarity, novelty_score, rating_score,
            diversity_score, final_score, base_score, is_selected, selected_rank, score_breakdown,
            scored_rating)`,
    [
      runId,
      data.map((d) => d.seriesId),
      data.map((d) => d.rank),
      data.map((d) => d.similarity),
      data.map((d) => d.normalizedSimilarity),
      data.map((d) => d.novelty),
      data.map((d) => d.ratingScore),
      data.map((d) => d.diversityScore),
      data.map((d) => d.finalScore),
      data.map((d) => d.baseScore),
      data.map((d) => d.isSelected),
      data.map((d) => d.selectedRank),
      data.map((d) => d.scoreBreakdown),
      data.map((d) => d.scoredRating),
    ]
  )
}

/** Finalize a series run. Mirrors finalizeRun in the movie pipeline, including the stored weights. */
async function finalizeSeriesRun(
  runId: string,
  candidateCount: number,
  selectedCount: number,
  durationMs: number,
  status: 'completed' | 'failed',
  error?: string,
  weights?: BlendWeights
): Promise<void> {
  await withRunCounts((withCounts) =>
    query(
      `UPDATE recommendation_runs
       SET status = $2, candidate_count = $3, selected_count = $4,
           duration_ms = $5, error_message = $6, completed_at = NOW(),
           similarity_weight = $7, novelty_weight = $8, rating_weight = $9
           ${withCounts ? `, output_counts = ${outputCountsSql('$1')}` : ''}
       WHERE id = $1`,
      [
        runId,
        status,
        candidateCount,
        selectedCount,
        durationMs,
        error || null,
        weights?.similarityWeight ?? null,
        weights?.noveltyWeight ?? null,
        weights?.ratingWeight ?? null,
      ]
    )
  )
}

export interface GenerateSeriesRecommendationsOptions {
  /**
   * Skip the whole pipeline when no input has moved since the last completed
   * run. Off by default; only the scheduled all-users job opts in. Mirrors
   * GenerateRecommendationsOptions on the movie side.
   */
  skipIfUnchanged?: boolean
  /**
   * The instance-wide taste-twin index, already thresholded. Built once per
   * batch because the acceptance bar comes from the spread of every pair, so a
   * per-user build would recompute the identical matrix for each viewer.
   */
  twinIndex?: TwinIndex
  /** Mirrors GenerateRecommendationsOptions: see the movie side. */
  shouldCancel?: () => boolean
}

/**
 * Build the series taste-twin index once for a whole batch. Returns an empty
 * index rather than undefined on failure, so a broken query costs one attempt
 * instead of one per user.
 */
async function buildBatchSeriesTwinIndex(): Promise<TwinIndex> {
  try {
    const config = await getRecommendationConfig()
    if (config.series.twinMaxSlots <= 0) return new Map()
    return buildTwinIndex(await getTwinPairs('series'), config.series.twinThresholdK)
  } catch (err) {
    logger.warn({ err }, 'Failed to build the series taste twin index, running without twin slots')
    return new Map()
  }
}

/**
 * Generate series recommendations for a user
 *
 * `runId` is null when the activity gate skipped the user — no run row is
 * written, since the API serves the newest completed run.
 */
export async function generateSeriesRecommendationsForUser(
  user: SeriesUser,
  configOverrides: Partial<SeriesPipelineConfig> = {},
  options: GenerateSeriesRecommendationsOptions = {}
): Promise<{ runId: string | null; recommendations: SeriesCandidate[]; skipped?: boolean }> {
  // Load user-specific config (applies user overrides if enabled, falls back to admin defaults)
  const config = await loadConfigForUser(user.id, 'series')
  const cfg = { ...config, ...configOverrides }
  const startTime = Date.now()

  logger.info(
    { userId: user.id, username: user.username },
    '📺 Starting series recommendation generation'
  )

  // 0a. Only a kind this viewer can see — the mirror of the movie pipeline's
  // guard, for the single-user paths that do not come through recipients.ts.
  const scope = user.scope ?? (await getLibraryScopeForUser(user.id))
  if (!scope.hasSeries) {
    logger.info(
      { userId: user.id, username: user.username },
      '⏭️ No series library in scope for this user, skipping series recommendations'
    )
    return { runId: null, recommendations: [], skipped: true }
  }

  // 0. Sync watch history from media server to ensure we have latest data.
  // Ahead of both the activity gate and the run record — see the movie pipeline
  // for why the order matters.
  if (user.providerUserId) {
    logger.info({ userId: user.id }, '🔄 Syncing series watch history before recommendations (full sync)...')
    try {
      // Use full sync to catch any items that may have been missed by delta syncs
      await syncSeriesWatchHistoryForUser(user.id, user.providerUserId, true)
      logger.info({ userId: user.id }, '✅ Series watch history synced')
    } catch (err) {
      logger.warn({ err, userId: user.id }, '⚠️ Series watch history sync failed, continuing with existing data')
    }
  }

  // 0b. Skip entirely when no input has moved since the last completed run.
  if (options.skipIfUnchanged) {
    const decision = await shouldRegenerateRecommendations(user.id, 'series')
    if (!decision.regenerate) {
      logger.info(
        { userId: user.id, username: user.username, lastRunAt: decision.lastRunAt },
        '⏭️ No new activity since last run, keeping existing series recommendations'
      )
      return { runId: null, recommendations: [], skipped: true }
    }
    logger.info(
      {
        userId: user.id,
        reason: decision.reason,
        changedAt: decision.changedAt,
        countChange: decision.countChange,
      },
      `🔎 Regenerating: ${decision.reason}`
    )
  }

  const runId = await createSeriesRecommendationRun(user.id)
  logger.info({ runId }, '📝 Created series recommendation run record')

  try {
    // 1. Get user's series watch history (now from synced data)
    logger.info({ userId: user.id }, '📊 Fetching series watch history...')
    const watchedSeries = await getSeriesWatchHistory(user.id, cfg.recentWatchLimit)
    logger.info(
      { userId: user.id, seriesCount: watchedSeries.length },
      `Found ${watchedSeries.length} watched series`
    )

    if (watchedSeries.length === 0) {
      logger.warn(
        { userId: user.id },
        '⚠️ User has no series watch history - cannot generate recommendations'
      )
      // Not 'completed' — see the note at this function's success path.
      await finalizeSeriesRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'No series watch history for this user'
      )
      return { runId, recommendations: [] }
    }

    // 2. Get or build taste profile using the new persistent system
    logger.info({ userId: user.id }, '🧠 Getting series taste profile...')
    
    // Try to get stored profile first (will rebuild if stale)
    const storedProfile = await getUserTasteProfile(user.id, 'series')
    let tasteProfile: number[] | null = storedProfile?.embedding || null
    // Which space that centroid lives in; the legacy fallback below is raw.
    let profileSpace: EmbeddingSpace = storedProfile?.embeddingSpace ?? 'raw'
    
    // If no stored profile or missing embedding, build using legacy method as fallback
    if (!tasteProfile) {
      logger.info({ userId: user.id }, '📊 No stored profile, building from watch history...')
      tasteProfile = await buildSeriesTasteProfile(watchedSeries)
      
      if (tasteProfile) {
        // Get current embedding model to store with profile
        const { getActiveEmbeddingModelId } = await import('../../lib/ai-provider.js')
        const currentModelId = await getActiveEmbeddingModelId()
        
        // Store in new system with embedding model info
        // The legacy builder reads the raw column, so this centroid is raw.
        profileSpace = 'raw'
        await storeNewTasteProfile(user.id, 'series', tasteProfile, currentModelId || undefined, 'raw')
        // Also detect franchises. 'merge', never the default 'reset': a reset
        // deletes franchises the viewer set by hand, which only the viewer's
        // own "Reset All" may do. A stored profile without a vector also lands
        // here, so its thresholds are the viewer's when it has them.
        await detectAndUpdateFranchises(user.id, 'series', {
          mode: 'merge',
          minFranchiseItems: storedProfile?.minFranchiseItems ?? DEFAULT_MIN_FRANCHISE_ITEMS,
          minFranchiseSize: storedProfile?.minFranchiseSize ?? DEFAULT_MIN_FRANCHISE_SIZE,
        })
        logger.info({ userId: user.id }, '💾 Stored new taste profile and detected franchises')
      }
    } else {
      logger.info({ userId: user.id }, '✅ Using stored series taste profile')
    }

    if (!tasteProfile) {
      logger.warn(
        { userId: user.id },
        '⚠️ Could not build series taste profile - series may be missing embeddings'
      )
      await finalizeSeriesRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'Could not build series taste profile (series may be missing embeddings)'
      )
      return { runId, recommendations: [] }
    }

    // No legacy copy in user_preferences.series_taste_embedding any more:
    // nothing has read it since F-106, and writing it on every run stamped
    // user_preferences.updated_at after the run row was created, so the
    // activity gate's preferences signal fired on the next run of BOTH media
    // types for every viewer with series recommendations (F-156).

    // 2b. Rewrite the Watcher Identity if the profile above moved under it.
    // Mirrors the movie pipeline; see the note there for why it sits at this
    // point rather than beside the explanation pass.
    const synopsisOutcome = await refreshTasteSynopsis(user.id, 'series', {
      shouldCancel: options.shouldCancel,
    })
    if (synopsisOutcome !== 'current') {
      logger.info({ userId: user.id, outcome: synopsisOutcome }, '🪞 Watcher Identity checked')
    }

    // 3. Get user's preferences for including watched content and handling disliked content
    const userPrefs = await queryOne<{ include_watched: boolean; dislike_behavior: string }>(
      `SELECT include_watched, COALESCE(dislike_behavior, 'exclude') as dislike_behavior FROM user_preferences WHERE user_id = $1`,
      [user.id]
    )
    const includeWatched = userPrefs?.include_watched ?? false
    const dislikeBehavior = userPrefs?.dislike_behavior ?? 'exclude'

    // Get disliked series IDs if dislike_behavior is 'exclude'
    const dislikedIds = dislikeBehavior === 'exclude' 
      ? await getDislikedSeriesIds(user.id) 
      : new Set<string>()
    
    if (dislikedIds.size > 0) {
      logger.info(
        { userId: user.id, dislikedCount: dislikedIds.size },
        `📋 Found ${dislikedIds.size} disliked series to exclude`
      )
    }

    // Get ALL watched series IDs for filtering (not just recent ones used for taste profile)
    // This ensures we exclude ALL series the user has watched, not just the recentWatchLimit
    // Also exclude disliked series if dislike_behavior is 'exclude'
    // Two exclusions at two stages -- see the movie mirror for the reasoning.
    // Watched series never reach retrieval; favorites are retrieved, scored and
    // stored (so the detail page keeps their insights panel) and are simply never
    // selected.
    let excludeIds: Set<string>
    const selectionExcludeIds = new Set<string>()
    if (includeWatched) {
      // Only exclude disliked series (not watched ones)
      excludeIds = new Set(dislikedIds)
    } else {
      const { getExpandedWatchedSeriesIds, getExpandedFavoritedSeriesIds } = await import(
        '../watchedExclusion.js'
      )
      excludeIds = await getExpandedWatchedSeriesIds(user.id)
      // Favorites stay taste input and stay scored, but are not offered back as
      // discoveries; see getExpandedFavoritedSeriesIds for why this is not part of
      // "watched".
      const favoritedIds = await getExpandedFavoritedSeriesIds(user.id)
      for (const favoritedId of favoritedIds) {
        selectionExcludeIds.add(favoritedId)
      }
      for (const dislikedId of dislikedIds) {
        excludeIds.add(dislikedId)
      }
      logger.info(
        {
          userId: user.id,
          excludeTotal: excludeIds.size,
          favoritedCount: favoritedIds.size,
          dislikedCount: dislikedIds.size,
        },
        `📋 Excluding ${excludeIds.size} series from retrieval (watched + disliked) and ${selectionExcludeIds.size} from selection only (favorited)`
      )
    }

    // 4. Get candidate series
    logger.info({ userId: user.id }, '🔍 Finding candidate series...')

    // Resolve the space BOTH sides of the coming comparison will be in, and
    // refuse rather than fall back: a centroid from one space against items
    // from another is a cosine between two different origins. Mirrors
    // movies/pipeline.ts.
    const retrievalSpace = resolveEmbeddingSpace(
      profileSpace,
      await isCenteringReady('series')
    )
    if (!retrievalSpace) {
      logger.warn(
        { userId: user.id, profileSpace },
        '⚠️ Series taste profile is mean-centred but the centred column is not usable - rebuild taste profiles'
      )
      await finalizeSeriesRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'Taste profile space does not match available embeddings; run rebuild-taste-profiles'
      )
      return { runId, recommendations: [] }
    }

    // Multi-centroid retrieval: mirrors movies/pipeline.ts. Falls open to the
    // single-centroid path whenever there's only one cluster, no clusters yet
    // (pre-rebuild), or the multi-cluster query itself fails for any reason.
    const tasteClusters = await getUserTasteClusters(user.id, 'series')

    // Mirrors movies/pipeline.ts: compute the stored unified rating for any
    // show not computed yet before this run scores on it. Never throws.
    await ensureQualityRatings('series')

    let candidates: SeriesCandidate[]
    if (tasteClusters.length > 1) {
      try {
        candidates = await getMultiClusterSeriesCandidates(
          tasteClusters.map((c) => ({ embedding: c.embedding, weight: c.weight })),
          excludeIds,
          cfg.maxCandidates,
          scope,
          retrievalSpace
        )
        logger.info(
          { userId: user.id, clusterCount: tasteClusters.length },
          `🧩 Using ${tasteClusters.length} taste clusters for candidate retrieval`
        )
      } catch (err) {
        logger.warn(
          { err, userId: user.id },
          'Multi-cluster candidate retrieval failed, falling back to single-centroid'
        )
        candidates = await getSeriesCandidates(
          tasteProfile,
          excludeIds,
          cfg.maxCandidates,
          scope,
          retrievalSpace
        )
      }
    } else {
      candidates = await getSeriesCandidates(
        tasteProfile,
        excludeIds,
        cfg.maxCandidates,
        scope,
        retrievalSpace
      )
    }

    logger.info(
      { userId: user.id, candidateCount: candidates.length },
      `Found ${candidates.length} candidate series`
    )

    if (candidates.length === 0) {
      logger.warn({ userId: user.id }, '⚠️ No candidate series found')
      await finalizeSeriesRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'No candidate series found (library may need syncing or embedding)'
      )
      return { runId, recommendations: [] }
    }

    // 5. Score candidates
    logger.info({ userId: user.id }, '📈 Scoring and ranking candidates...')
    // Genre familiarity is a per-run constant, resolved once from the user's
    // whole history rather than the recentWatchLimit slice scoring used to
    // query for itself (see genreFamiliarity.ts).
    const genreFamiliarity = buildGenreFamiliarity(
      await getWatchedGenreCounts(user.id, 'series')
    )

    // See the movie pipeline: these are cfg's weights corrected for how much
    // of its range each term actually uses, and they are what the run records.
    const { candidates: scoredCandidates, weights: blendWeights } = await scoreSeriesCandidates(
      candidates,
      genreFamiliarity,
      cfg
    )

    // 5.5 Apply franchise, genre, and custom interest preference adjustments
    logger.info({ userId: user.id }, '🎯 Applying preference adjustments (franchise, genre, custom interests)...')
    let franchiseSignalCount = 0
    let genreSignalCount = 0
    let interestSignalCount = 0

    // Mirrors the movie pipeline: interests matched against each candidate
    // show's genres and TMDb keywords, one query per run. Fails open to
    // all-neutral affinities.
    let interestIndex: InterestMatchIndex | null = null
    try {
      const customInterests = await getUserCustomInterests(user.id)
      if (customInterests.length > 0) {
        interestIndex = await loadInterestMatchIndex(
          'series',
          customInterests.map((interest) => ({
            interestId: interest.id,
            interestText: interest.interestText,
            weight: interest.weight,
            embedding: interest.embedding,
            embeddingModel: interest.embeddingModel,
          })),
          candidates.map((candidate) => candidate.seriesId)
        )
      }
    } catch (err) {
      logger.warn({ err, userId: user.id }, 'Custom interest matching failed, continuing without it')
    }

    // Taste twins, mirroring the movie pipeline. The series taste set is not a
    // copy of the movie one: watch_history holds series per *episode*, and a
    // show favorited on the media server leaves no rows at all, so
    // twinAffinity.ts unions user_watching_series. Fails open to no twins.
    let twins: TwinDonor[] = []
    let donorWatched = new Map<string, Set<string>>()
    if (cfg.twinMaxSlots > 0) {
      try {
        const twinIndex =
          options.twinIndex ?? buildTwinIndex(await getTwinPairs('series'), cfg.twinThresholdK)
        twins = twinIndex.get(user.id) ?? []
        if (twins.length > 0) {
          donorWatched = await getDonorWatchedIds(
            twins.map((twin) => twin.donorId),
            'series'
          )
        }
      } catch (err) {
        logger.warn({ err, userId: user.id }, 'Taste twin lookup failed, continuing without it')
      }
    }

    // Franchise and genre preferences are resolved up front rather than inside
    // the loop. Asking per candidate meant 2-3 sequential round trips for every
    // item in the library, and getGenreAffinity re-issued the byte-identical
    // `WHERE user_id = $1` query every single iteration to get back the same
    // handful of rows. Three queries now, and the loop below is pure CPU.
    //
    // No era dimension here, unlike the movie pipeline. That is a scope
    // decision rather than an omission -- see loadEraAffinities, which no
    // longer accepts a media type. Briefly: 92% of a series library sits in two
    // decades, so the only axis with signal in both directions is 2010s against
    // 2020s, which is the recency knob the per-decade model exists to replace.
    // The author term's two reads ride along, as in the movie pipeline.
    const [candidateFranchises, franchiseAffinities, genreWeights, candidatePeople, authorIndex] =
      await Promise.all([
        getItemFranchises(
          scoredCandidates.map((candidate) => candidate.seriesId),
          'series'
        ),
        getFranchiseAffinityMap(user.id, 'series'),
        getUserGenreWeights(user.id),
        cfg.authorWeight > 0
          ? loadCandidatePeople(scoredCandidates.map((candidate) => candidate.seriesId), 'series')
          : Promise.resolve(new Map<string, string[]>()),
        cfg.authorWeight > 0 ? loadAuthorIndex(user.id, 'series') : Promise.resolve(new Map()),
      ])
    const genreWeightMap = buildGenreWeightMap(genreWeights)
    // era stays 0: applyPreferenceAdjustment normalises by the total of the
    // weights it is handed, so a zero restores franchise/genre/interest to
    // exactly the shares they had before the dimension existed.
    const preferenceWeights: PreferenceDimensionWeights = {
      ...DEFAULT_PREFERENCE_DIMENSION_WEIGHTS,
      era: 0,
    }

    for (const candidate of scoredCandidates) {
      // Franchise affinity: 0 (avoid) - 0.5 (neutral) - 1 (loved)
      const franchiseName = candidateFranchises.get(candidate.seriesId) ?? null
      const franchiseAffinity = franchiseName
        ? franchiseAffinities.get(franchiseName) ?? 0.5
        : 0.5

      // Genre affinity: 0 (avoid) - 0.5 (neutral) - 1 (loved)
      const genreAffinity = genreAffinityFromWeights(genreWeightMap, candidate.genres || [])

      // Custom interest affinity: 0.5 (no match) - 1 (strong match)
      const interestAffinity = interestIndex?.best.get(candidate.seriesId)?.affinity ?? 0.5

      // Nudge the score toward 1 or 0 based on preference affinities, bounded to [0,1]
      //
      // Mirrors the movie pipeline: the pre-nudge value is what the three
      // stored score components blend to, and is kept so the insights panel can
      // show this adjustment rather than leave a gap it cannot account for.
      const originalScore = candidate.finalScore
      candidate.baseScore = originalScore
      candidate.finalScore = applyPreferenceAdjustment(
        originalScore,
        {
          franchise: franchiseAffinity,
          genre: genreAffinity,
          interest: interestAffinity,
          // Neutral, and the weight above is 0, so it contributes nothing twice
          // over. The field is required by PreferenceAffinities because the
          // movie pipeline needs it.
          era: 0.5,
        },
        cfg.preferenceStrength,
        preferenceWeights
      )

      if (franchiseAffinity !== 0.5) {
        franchiseSignalCount++
        logger.debug(
          { title: candidate.title, franchiseName, franchiseAffinity: franchiseAffinity.toFixed(2) },
          'Applied franchise preference'
        )
      }
      if (genreAffinity !== 0.5) {
        genreSignalCount++
      }
      if (interestAffinity !== 0.5) {
        interestSignalCount++
        logger.debug(
          { title: candidate.title, interestAffinity: interestAffinity.toFixed(2) },
          'Applied custom interest preference'
        )
      }
    }

    // The author term, after the nudge -- see the movie pipeline.
    const authorMatches = applyAuthorLifts(scoredCandidates, candidatePeople, authorIndex, cfg.authorWeight)
    for (const candidate of scoredCandidates) {
      const match = authorMatches.get(candidate.id)
      if (match) candidate.authorMatch = match
    }

    // Re-sort after applying preference adjustments
    scoredCandidates.sort((a, b) => b.finalScore - a.finalScore)

    logger.info(
      {
        userId: user.id,
        franchiseSignalCount,
        genreSignalCount,
        interestSignalCount,
        authorWeight: cfg.authorWeight,
        authorPeople: authorIndex.size,
        authorLifted: authorMatches.size,
      },
      `Applied ${franchiseSignalCount} franchise, ${genreSignalCount} genre, ${interestSignalCount} interest preference adjustments`
    )

    // What each scoring term actually contributed to the ordering -- see the
    // matching block in movies/pipeline.ts. `influenceAtTop` is the number to
    // read.
    logger.info(
      {
        userId: user.id,
        mediaType: 'series',
        genresKnown: genreFamiliarity.size,
        weights: {
          similarity: cfg.similarityWeight,
          novelty: cfg.noveltyWeight,
          rating: cfg.ratingWeight,
        },
        // What the blend really used; `influence` is computed from these, or
        // it would describe a blend that did not happen.
        effectiveWeights: {
          similarity: blendWeights.similarityWeight,
          novelty: blendWeights.noveltyWeight,
          rating: blendWeights.ratingWeight,
        },
        ...summarizeScoreComponents(
          scoredCandidates.map((c) => ({ ...c, id: c.seriesId })),
          blendWeights
        ),
      },
      'SCORE-DIAG'
    )

    // 6. Apply diversity and select
    // Use smart diversity adjustment if user hasn't set custom weights
    const { getSmartDiversityWeight } = await import('../../lib/userAlgorithmSettings.js')
    const effectiveDiversityWeight = await getSmartDiversityWeight(user.id, 'series', cfg.diversityWeight)
    
    logger.info(
      { userId: user.id, targetCount: cfg.selectedCount, diversityWeight: effectiveDiversityWeight },
      '🎲 Applying diversity and selecting...'
    )
    // Reserve a bounded few picks for the user's stated interests -- see
    // shared/interestSlots.ts for why the preference multiplier alone can
    // never surface anything. Zero interests means zero slots.
    const reservedInterestSlots = computeReservedInterestSlots(
      cfg.selectedCount,
      interestIndex?.byInterest.length ?? 0,
      cfg.interestMaxSlots
    )

    // Against what interests left behind, so the two can never over-reserve.
    const reservedTwinSlots = computeReservedTwinSlots(
      cfg.selectedCount - reservedInterestSlots,
      twins.length,
      cfg.twinMaxSlots
    )

    // Everything scored is stored; only this narrower list may be picked, so a
    // favorited show keeps its candidate row and its insights panel without
    // spending a recommendation slot.
    const selectableCandidates =
      selectionExcludeIds.size > 0
        ? scoredCandidates.filter((candidate) => !selectionExcludeIds.has(candidate.seriesId))
        : scoredCandidates

    // Third and last claim on the budget, so it can only spend what the other
    // two left. Mirrors movies/pipeline.ts.
    const acclaimedEligible =
      cfg.acclaimedMaxSlots > 0
        ? selectableCandidates.filter((candidate) =>
            isAcclaimed(
              candidate.communityRating,
              candidate.voteCount,
              cfg.acclaimedMinRating,
              cfg.acclaimedMinVotes
            )
          )
        : []

    const reservedAcclaimedSlots = computeReservedAcclaimedSlots(
      cfg.selectedCount - reservedInterestSlots - reservedTwinSlots,
      acclaimedEligible.length,
      cfg.acclaimedMaxSlots
    )

    const { selected } = await applySeriesDiversityAndSelect(
      selectableCandidates,
      cfg.selectedCount - reservedInterestSlots - reservedTwinSlots - reservedAcclaimedSlots,
      effectiveDiversityWeight
    )

    const interestFillers = interestIndex
      ? pickInterestSlotFillers(selected, selectableCandidates, interestIndex, reservedInterestSlots)
      : []

    const interestPicks = new Map<string, InterestCandidateMatch>()
    for (const filler of interestFillers) {
      interestPicks.set(filler.candidate.seriesId, filler.match)
      logger.info(
        { title: filler.candidate.title, interest: filler.match.interestText },
        `⭐ Reserved slot for interest "${filler.match.interestText}": ${filler.candidate.title}`
      )
    }
    if (reservedInterestSlots > interestFillers.length) {
      logger.info(
        { reserved: reservedInterestSlots, filled: interestFillers.length },
        'Some reserved interest slots had no qualifying match and were left unused'
      )
    }

    // After the interest fillers so their picks are already spoken for.
    const twinFillers = pickTwinSlotFillers(
      [...selected, ...interestFillers.map((f) => f.candidate)],
      selectableCandidates,
      twins,
      donorWatched,
      reservedTwinSlots
    )

    // Mirrors the movie pipeline: titles both viewers played, nearest to the
    // pick, rather than the rarest ones the pair was matched on.
    const nearestShared = await findNearestSharedTitles(
      'series',
      user.id,
      twinFillers.map((filler) => ({
        itemId: filler.candidate.seriesId,
        donorId: filler.twin.donorId,
      }))
    )

    const twinPicks = new Map<string, StoredTwinPick>()
    for (const filler of twinFillers) {
      twinPicks.set(filler.candidate.seriesId, {
        donorId: filler.twin.donorId,
        affinity: filler.twin.affinity,
        sharedCount: filler.twin.sharedCount,
        ...storedSharedFields(nearestShared?.get(filler.candidate.seriesId)),
      })
      logger.info(
        {
          title: filler.candidate.title,
          affinity: filler.twin.affinity,
          shared: filler.twin.sharedCount,
        },
        `👥 Reserved slot for a taste twin: ${filler.candidate.title}`
      )
    }
    if (reservedTwinSlots > twinFillers.length) {
      logger.info(
        { reserved: reservedTwinSlots, filled: twinFillers.length },
        'Some reserved twin slots had no qualifying candidate and were left unused'
      )
    }

    // Last, so nothing already spoken for takes a second slot.
    const acclaimedFillers = pickAcclaimedSlotFillers(
      [
        ...selected,
        ...interestFillers.map((f) => f.candidate),
        ...twinFillers.map((f) => f.candidate),
      ],
      acclaimedEligible,
      reservedAcclaimedSlots
    )

    const acclaimedPicks = new Map<string, StoredAcclaimedPick>()
    for (const filler of acclaimedFillers) {
      acclaimedPicks.set(filler.seriesId, {
        rating: filler.communityRating ?? 0,
        voteCount: filler.voteCount ?? 0,
      })
      logger.info(
        { title: filler.title, rating: filler.communityRating, votes: filler.voteCount },
        `🏆 Reserved slot for an acclaimed series: ${filler.title}`
      )
    }
    if (reservedAcclaimedSlots > acclaimedFillers.length) {
      logger.info(
        { reserved: reservedAcclaimedSlots, filled: acclaimedFillers.length },
        'Some reserved acclaimed slots had no qualifying candidate and were left unused'
      )
    }

    const selectedWithSlots = [
      ...selected,
      ...interestFillers.map((f) => f.candidate),
      ...twinFillers.map((f) => f.candidate),
      ...acclaimedFillers,
    ]

    const finalSelected = withoutExcludedIds(
      selectedWithSlots.map((candidate) => ({ ...candidate, id: candidate.seriesId })),
      excludeIds
    )

    if (finalSelected.length < selectedWithSlots.length) {
      logger.info(
        {
          userId: user.id,
          removed: selectedWithSlots.length - finalSelected.length,
        },
        'Filtered excluded series from final recommendations (safety net)'
      )
    }

    // Mirrors the movie pipeline: each twin pick's rank among the shows that
    // could have been picked, against the final list, stored on twinMatch.
    for (const [seriesId, pick] of twinPicks) {
      pick.ownStanding = ownStandingAt(
        selectableCandidates.findIndex((c) => c.seriesId === seriesId),
        selectableCandidates.length,
        finalSelected.length
      )
    }

    const finalSelectedRanks = new Map<string, number>()
    finalSelected.forEach((candidate, index) => {
      finalSelectedRanks.set(candidate.seriesId, index + 1)
    })

    // Log selected series
    logger.info(
      { userId: user.id, selectedCount: finalSelected.length },
      `Selected ${finalSelected.length} series:`
    )
    for (let i = 0; i < Math.min(finalSelected.length, 10); i++) {
      const s = finalSelected[i]
      logger.info(
        { rank: i + 1, title: s.title, year: s.year, score: s.finalScore.toFixed(3) },
        `  ${i + 1}. ${s.title} (${s.year}) - Score: ${s.finalScore.toFixed(3)}`
      )
    }

    // Mirrors the movie pipeline: nothing scores or filters on year, so this
    // reports whether the picks track the user's era anyway. See eraDiagnostics.
    logger.info(
      {
        userId: user.id,
        mediaType: 'series',
        ...summarizeEraFit(
          await getWatchedYears(user.id, 'series'),
          scoredCandidates.map((c) => c.year),
          finalSelected.map((c) => c.year)
        ),
      },
      'ERA-DIAG'
    )

    // 7. Store results
    logger.info({ runId }, '💾 Storing candidates...')
    await storeSeriesCandidates(
      runId,
      scoredCandidates,
      finalSelected,
      finalSelectedRanks,
      interestPicks,
      twinPicks,
      acclaimedPicks
    )

    // 8. Store evidence (similar watched series for each recommendation)
    logger.info({ runId }, '📊 Storing recommendation evidence...')
    // Mirrors the movie pipeline: `watchedSeries` is capped at recentWatchLimit
    // because it builds a centroid, which is far too narrow a field for a
    // nearest-neighbour lookup the explanation is then written from. See
    // shared/evidencePool.ts.
    // Shows they started only: evidence is presented as their watch history,
    // and a bookmark is not one (F-201).
    const evidencePool = (
      await getSeriesWatchHistory(user.id, EVIDENCE_HISTORY_LIMIT, { includeBookmarks: false })
    ).filter((show) => show.played)
    await storeSeriesEvidence(runId, finalSelected, evidencePool)

    // 8b. Optional decision-model verdict on that evidence. Mirrors the movie
    // pipeline's step 6b: before the explanations, outside their gate, off
    // unless configured, never throws. See judgeEvidence.ts.
    await judgeRunEvidence(runId, 'series', { shouldCancel: options.shouldCancel })

    // 9. Generate AI explanations for selected recommendations
    //
    // Gated on the same setting that decides whether anyone will ever read them.
    // Without this the run pays for a text-generation call whose only output is
    // a column nothing renders. Turning the setting back on takes effect from
    // the next run: past runs stay unexplained rather than being backfilled.
    if (!(await getEffectiveAiExplanationSetting(user.id))) {
      logger.info({ runId }, '⏭️ AI explanations disabled for this user, skipping generation')
    } else {
      logger.info({ runId }, '🤖 Generating AI explanations...')
      try {
        // Fetch overviews for selected series
        const seriesOverviews = await getSeriesOverviews(finalSelected.map((s) => s.seriesId))

        // Prepare data for explanation generation
        const seriesForExplanation: SeriesForExplanation[] = finalSelected.map((s) => ({
          seriesId: s.seriesId,
          title: s.title,
          year: s.year,
          genres: s.genres,
          overview: seriesOverviews.get(s.seriesId) || null,
          network: s.network,
          status: s.status,
          similarity: s.similarity,
          normalizedSimilarity: s.normalizedSimilarity,
          // Null when this run gave novelty no weight: the writer must not
          // credit a term the score never read.
          novelty: noveltyForExplanation(s.novelty, blendWeights.noveltyWeight),
          ratingScore: s.ratingScore,
          // Non-null only for reserved interest slots, so the explanation
          // credits what actually put the show here instead of inventing a
          // watch-history justification for it.
          interestText: interestPicks.get(s.seriesId)?.interestText ?? null,
          interestEvidence: interestPicks.get(s.seriesId)?.evidence ?? null,
          // Same idea for a borrowed pick: the reason is a like-minded viewer,
          // not the ranking. A flag, never the donor's identity.
          fromTasteTwin: twinPicks.has(s.seriesId),
          // What the two of them have both watched. This is the actual reason a
          // borrowed pick is in the list, and without it the model explains the
          // film from the similarity evidence -- which is the ranking that did
          // not choose it.
          twinSharedIds: twinPicks.get(s.seriesId)?.sharedIds,
          ownStanding: twinPicks.get(s.seriesId)?.ownStanding,
          fromAcclaimed: acclaimedPicks.has(s.seriesId),
          // A creator the viewer keeps finishing, stated as a fact (F-202).
          authorMatch: s.authorMatch ?? null,
        }))

        // Generate explanations using embedding-based evidence
        // Same seam as the movie side: batched paid calls, so Stop lands here,
        // and unchanged picks reuse their last explanation as they do there.
        const explanations = await generateSeriesExplanations(
          runId,
          user.id,
          seriesForExplanation,
          options.shouldCancel,
          { reuse: true }
        )
        await storeSeriesExplanations(runId, user.id, explanations)
        logger.info({ runId, count: explanations.length }, '✅ AI explanations stored')
      } catch (explanationError) {
        // Don't fail the whole run if explanations fail
        logger.warn(
          { runId, error: explanationError },
          '⚠️ Failed to generate explanations, continuing without'
        )
      }
    }

    const duration = Date.now() - startTime
    // 'completed' is reserved for a run that actually produced picks, because
    // /api/recommendations serves the newest completed run and nothing else.
    // The early returns above finalize as 'failed' with a reason instead, so a
    // transient condition can't blank every user's page while last week's good
    // picks sit one row further down. Mirrors the movie pipeline.
    await finalizeSeriesRun(
      runId,
      scoredCandidates.length,
      finalSelected.length,
      duration,
      'completed',
      undefined,
      blendWeights
    )

    // Housekeeping, after this run is marked completed so the kept prefix
    // definitely includes it.
    await pruneOldRecommendationRuns(user.id, 'series', RECOMMENDATION_RUNS_TO_KEEP)

    logger.info(
      { userId: user.id, username: user.username, selected: finalSelected.length, duration },
      `🎉 Series recommendations complete: ${finalSelected.length} picks in ${duration}ms`
    )

    return { runId, recommendations: finalSelected }
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    logger.error({ userId: user.id, err }, `❌ Series recommendation generation failed: ${error}`)
    await finalizeSeriesRun(runId, 0, 0, Date.now() - startTime, 'failed', error)
    throw err
  }
}

/**
 * Generate series recommendations for all enabled users
 */
/** See generateRecommendationsForAllUsers for why the gate defaults to off. */
export async function generateSeriesRecommendationsForAllUsers(
  jobId?: string,
  options: { skipIfUnchanged?: boolean } = {}
): Promise<{
  success: number
  failed: number
  /** Users left alone because no input had changed since their last run */
  skipped: number
  totalRecommendations: number
  jobId: string
}> {
  const actualJobId = jobId || randomUUID()

  createJobProgress(actualJobId, 'generate-series-recommendations', 2)

  try {
    setJobStep(actualJobId, 0, 'Finding enabled users')
    addLog(actualJobId, 'info', '🔍 Finding enabled users...')

    // Recommendations on, and at least one series library the media server lets
    // them see (recipients.ts).
    const result = { rows: await loadRecommendationRecipients('series') }

    const totalUsers = result.rows.length

    if (totalUsers === 0) {
      addLog(actualJobId, 'warn', '⚠️ No enabled users found')
      completeJob(actualJobId, { success: 0, failed: 0, skipped: 0, totalRecommendations: 0 })
      return { success: 0, failed: 0, skipped: 0, totalRecommendations: 0, jobId: actualJobId }
    }

    addLog(actualJobId, 'info', `👥 Found ${totalUsers} enabled user(s)`)
    setJobStep(actualJobId, 1, 'Generating series recommendations', totalUsers)

    let success = 0
    let failed = 0
    let skipped = 0
    let totalRecommendations = 0

    const twinIndex = await buildBatchSeriesTwinIndex()

    // Cancellation is cooperative -- cancelJob only sets the status and files
    // the job_runs row, so a loop that never asks keeps running to completion.
    // This one is minutes long and every user costs a batch of paid
    // explanation calls, which is how a cancelled run came to keep scoring
    // alongside its own replacement.
    const shouldCancel = () => isJobCancelled(actualJobId)
    let cancelled = false

    for (let i = 0; i < result.rows.length; i++) {
      if (shouldCancel()) {
        cancelled = true
        addLog(actualJobId, 'warn', `⏹️ Cancelled after ${i} of ${totalUsers} user(s)`)
        break
      }

      const user = result.rows[i]

      try {
        addLog(actualJobId, 'info', `📺 Generating series recommendations for ${user.username}...`)

        const recResult = await generateSeriesRecommendationsForUser(
          {
            id: user.id,
            username: user.username,
            providerUserId: user.provider_user_id,
            maxParentalRating: user.max_parental_rating,
            scope: user.scope,
          },
          {},
          // Only the scheduled sweep skips; every manual path means someone
          // asked for the work.
          { skipIfUnchanged: options.skipIfUnchanged ?? false, twinIndex, shouldCancel }
        )

        if (recResult.skipped) {
          skipped++
          addLog(actualJobId, 'info', `⏭️ ${user.username}: no new activity, keeping existing picks`)
        } else {
          success++
          totalRecommendations += recResult.recommendations.length
          addLog(
            actualJobId,
            'info',
            `✅ Generated ${recResult.recommendations.length} series recommendations for ${user.username}`
          )
        }
        updateJobProgress(
          actualJobId,
          i + 1,
          totalUsers,
          `${success}/${totalUsers} users (${totalRecommendations} recommendations, ${skipped} unchanged)`
        )
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Unknown error'
        logger.error({ err, userId: user.id }, 'Failed to generate series recommendations')
        addLog(actualJobId, 'error', `❌ Failed for ${user.username}: ${error}`)
        failed++
        updateJobProgress(
          actualJobId,
          i + 1,
          totalUsers,
          `${success}/${totalUsers} users (${failed} failed)`
        )
      }
    }

    const finalResult = { success, failed, skipped, totalRecommendations, jobId: actualJobId }
    // A cancelled run must not complete over itself: cancelJob has already
    // filed the job_runs row, and completing on top of a terminal status is
    // ignored with a warning.
    if (!cancelled) completeJob(actualJobId, finalResult)
    addLog(
      actualJobId,
      cancelled ? 'warn' : 'info',
      cancelled
        ? `⏹️ Stopped early: ${success} of ${totalUsers} user(s) done, ${totalRecommendations} recommendations kept`
        : `🎉 Complete: ${success} succeeded, ${failed} failed, ${skipped} unchanged, ${totalRecommendations} total recommendations`
    )

    return finalResult
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    failJob(actualJobId, error)
    throw err
  }
}

/**
 * Clear series recommendations for a user
 */
export async function clearUserSeriesRecommendations(userId: string): Promise<void> {
  await query(`DELETE FROM recommendation_runs WHERE user_id = $1 AND media_type = 'series'`, [
    userId,
  ])
  logger.info({ userId }, 'Cleared series recommendations for user')
}

/**
 * Clear all series recommendations
 */
export async function clearAllSeriesRecommendations(): Promise<void> {
  await query(`DELETE FROM recommendation_runs WHERE media_type = 'series'`)
  logger.info('Cleared all series recommendations')
}

/**
 * Clear and rebuild series recommendations for all users (admin function)
 */
export async function clearAndRebuildAllSeriesRecommendations(existingJobId?: string): Promise<{
  cleared: number
  success: number
  failed: number
  jobId: string
}> {
  const jobId = existingJobId || randomUUID()
  createJobProgress(jobId, 'full-reset-series-recommendations', 3)

  try {
    // Step 1: Count existing
    setJobStep(jobId, 0, 'Counting existing series recommendations')
    const countResult = await queryOne<{ count: string }>(
      `SELECT COUNT(*) FROM recommendation_runs WHERE media_type = 'series'`
    )
    const existingCount = parseInt(countResult?.count || '0', 10)
    addLog(jobId, 'info', `📊 Found ${existingCount} existing series recommendation runs`)

    // Step 2: Clear all
    setJobStep(jobId, 1, 'Clearing all series recommendations')
    addLog(jobId, 'info', '🗑️ Clearing all series recommendation data...')
    await clearAllSeriesRecommendations()
    addLog(jobId, 'info', '✅ All series recommendations cleared')

    // Step 3: Regenerate for all users
    setJobStep(jobId, 2, 'Regenerating series recommendations')
    const users = await loadRecommendationRecipients('series')
    addLog(jobId, 'info', `👥 Regenerating for ${users.length} enabled user(s)`)

    let success = 0
    let failed = 0

    const twinIndex = await buildBatchSeriesTwinIndex()

    // Cancellation is cooperative -- cancelJob only sets the status and files
    // the job_runs row, so a loop that never asks keeps running to completion.
    // This one is minutes long and every user costs a batch of paid
    // explanation calls, which is how a cancelled run came to keep scoring
    // alongside its own replacement.
    const shouldCancel = () => isJobCancelled(jobId)
    let cancelled = false

    for (let i = 0; i < users.length; i++) {
      if (shouldCancel()) {
        cancelled = true
        addLog(jobId, 'warn', `⏹️ Cancelled after ${i} of ${users.length} user(s)`)
        break
      }

      const user = users[i]
      updateJobProgress(jobId, i, users.length, user.username)

      try {
        addLog(jobId, 'info', `🧠 Generating for ${user.username}...`)
        await generateSeriesRecommendationsForUser(
          {
            id: user.id,
            username: user.username,
            providerUserId: user.provider_user_id,
            maxParentalRating: user.max_parental_rating,
            scope: user.scope,
          },
          {},
          { twinIndex, shouldCancel }
        )
        success++
        addLog(jobId, 'info', `✅ Done: ${user.username}`)
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Unknown error'
        addLog(jobId, 'error', `❌ ${user.username}: ${error}`)
        failed++
      }
    }

    if (!cancelled) updateJobProgress(jobId, users.length, users.length)
    const finalResult = { cleared: existingCount, success, failed, jobId }
    // A cancelled run must not complete over itself: cancelJob has already
    // filed the job_runs row, and completing on top of a terminal status is
    // ignored with a warning.
    if (!cancelled) completeJob(jobId, finalResult)
    return finalResult
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    addLog(jobId, 'error', `❌ Job failed: ${error}`)
    failJob(jobId, error)
    throw err
  }
}

/**
 * Regenerate series recommendations for a user (user-initiated)
 */
export async function regenerateUserSeriesRecommendations(userId: string): Promise<{
  runId: string
  count: number
}> {
  // Get user info
  const user = await queryOne<{
    id: string
    username: string
    provider_user_id: string
    max_parental_rating: number | null
  }>('SELECT id, username, provider_user_id, max_parental_rating FROM users WHERE id = $1', [
    userId,
  ])

  if (!user) {
    throw new Error('User not found')
  }

  logger.info(
    { userId, username: user.username },
    '🔄 User-initiated series recommendation regeneration'
  )

  // Clear existing series recommendations for this user
  await clearUserSeriesRecommendations(userId)

  // Generate new recommendations
  const result = await generateSeriesRecommendationsForUser({
    id: user.id,
    username: user.username,
    providerUserId: user.provider_user_id,
    maxParentalRating: user.max_parental_rating,
  })

  logger.info(
    { userId, username: user.username, count: result.recommendations.length },
    '✅ Series recommendations regenerated'
  )

  if (!result.runId) {
    // This path never opts into the activity gate, so a null run id means the
    // account cannot see any series library.
    throw new Error('This account has no series library to recommend from')
  }

  return {
    runId: result.runId,
    count: result.recommendations.length,
  }
}
