/**
 * Recommendation Configuration Handlers
 * 
 * Endpoints:
 * - GET /api/settings/recommendations - Get recommendation config
 * - PATCH /api/settings/recommendations/movies - Update movie rec config
 * - PATCH /api/settings/recommendations/series - Update series rec config
 * - POST /api/settings/recommendations/movies/reset - Reset movie config
 * - POST /api/settings/recommendations/series/reset - Reset series config
 * - GET /api/settings/cost-inputs - Get cost estimation inputs
 * - PATCH /api/settings/cost-inputs/estimates - Update cost estimates
 */
import type { FastifyInstance } from 'fastify'
import {
  getRecommendationConfig,
  getLibraryItemCounts,
  updateMovieRecommendationConfig,
  updateSeriesRecommendationConfig,
  resetMovieRecommendationConfig,
  resetSeriesRecommendationConfig,
  getJobConfig,
  formatSchedule,
  getSystemSetting,
  setSystemSetting,
  type MediaTypeConfig,
  loadRecommendationRecipients,
  MAX_AUTHOR_WEIGHT,
  DEFAULT_AUTHOR_WEIGHT,
  MAX_LIKED_WEIGHT,
  DEFAULT_LIKED_WEIGHT,
} from '@aperture/core'
import { requireAdmin } from '../../../plugins/auth.js'
import {
  recommendationConfigSchema,
  updateRecommendationConfigSchema,
  resetRecommendationConfigSchema,
  costInputsSchema,
} from '../schemas.js'

/**
 * Helper function to validate config updates
 */
function validateConfigUpdates(updates: Partial<MediaTypeConfig>): string | null {
  const weights = ['similarityWeight', 'noveltyWeight', 'ratingWeight', 'diversityWeight'] as const
  for (const key of weights) {
    if (updates[key] !== undefined) {
      if (updates[key]! < 0 || updates[key]! > 1) {
        return `${key} must be between 0 and 1`
      }
    }
  }

  const counts = [
    'maxCandidates',
    'selectedCount',
    'recentWatchLimit',
    'newCandidateThreshold',
    'maxRunAgeDays',
  ] as const
  for (const key of counts) {
    if (updates[key] !== undefined) {
      if (!Number.isInteger(updates[key]) || updates[key]! < 1) {
        return `${key} must be a whole number of at least 1`
      }
    }
  }

  // 0 is meaningful for both of these and nowhere else in this function: it is
  // how each slot feature is switched off, which is why neither is in `counts`.
  const slotCeilings = ['twinMaxSlots', 'interestMaxSlots', 'acclaimedMaxSlots'] as const
  for (const key of slotCeilings) {
    const value = updates[key]
    if (value !== undefined) {
      if (!Number.isInteger(value) || value < 0 || value > 10) {
        return `${key} must be a whole number between 0 and 10`
      }
    }
  }

  // Reserved slots come out of selectedCount, so the two ceilings together
  // cannot exceed the list. The pipeline clamps anyway, but a setting that
  // silently does less than it says is the exact problem these controls exist
  // to avoid -- better to refuse the save than to accept a lie.
  const selected = updates.selectedCount
  if (
    selected !== undefined &&
    updates.twinMaxSlots !== undefined &&
    updates.interestMaxSlots !== undefined &&
    updates.acclaimedMaxSlots !== undefined
  ) {
    if (updates.twinMaxSlots + updates.interestMaxSlots + updates.acclaimedMaxSlots > selected) {
      return 'twinMaxSlots, interestMaxSlots and acclaimedMaxSlots together cannot exceed selectedCount'
    }
  }

  // A floor nothing in the library can reach turns the feature off without
  // saying so, and one at the bottom of the scale makes every title
  // "acclaimed". Bounds are generous because what counts as acclaimed is a
  // property of the library, not a universal constant.
  if (updates.acclaimedMinRating !== undefined) {
    if (
      !Number.isFinite(updates.acclaimedMinRating) ||
      updates.acclaimedMinRating < 5 ||
      updates.acclaimedMinRating > 10
    ) {
      return 'acclaimedMinRating must be between 5 and 10'
    }
  }

  // 0 is meaningful here too: it switches the preference nudge off entirely,
  // which is why this is not folded in with the ratio checks above.
  if (updates.preferenceStrength !== undefined) {
    if (
      !Number.isFinite(updates.preferenceStrength) ||
      updates.preferenceStrength < 0 ||
      updates.preferenceStrength > 1
    ) {
      return 'preferenceStrength must be between 0 and 1'
    }
  }

  // Same shape, and 0 is likewise meaningful: it is the shipped default and the
  // feature's off switch, not a missing value.
  if (updates.eraWeight !== undefined) {
    if (!Number.isFinite(updates.eraWeight) || updates.eraWeight < 0 || updates.eraWeight > 1) {
      return 'eraWeight must be between 0 and 1'
    }
  }

  // 0 switches the author term off. The ceiling is core's MAX_AUTHOR_WEIGHT:
  // past it the term stops being a nudge (shared/authorAffinity.ts).
  if (updates.authorWeight !== undefined) {
    if (
      !Number.isFinite(updates.authorWeight) ||
      updates.authorWeight < 0 ||
      updates.authorWeight > MAX_AUTHOR_WEIGHT
    ) {
      return `authorWeight must be between 0 and ${MAX_AUTHOR_WEIGHT}`
    }
  }

  // The same for the liked-titles term (shared/likedLists.ts). Films only: the
  // page saves the whole object, so shows send it too, and core ignores it there.
  if (updates.likedWeight !== undefined) {
    if (!Number.isFinite(updates.likedWeight) || updates.likedWeight < 0 || updates.likedWeight > MAX_LIKED_WEIGHT) {
      return `likedWeight must be between 0 and ${MAX_LIKED_WEIGHT}`
    }
  }

  // 0 would admit an unvoted rating, which is the one thing this gate
  // exists to exclude.
  if (updates.acclaimedMinVotes !== undefined) {
    if (!Number.isInteger(updates.acclaimedMinVotes) || updates.acclaimedMinVotes < 1) {
      return 'acclaimedMinVotes must be a whole number of at least 1'
    }
  }

  // Bounds match the CHECK constraint in migration 0132; below 1 the bar sits
  // at or under the median and admits half the population, which is the
  // opposite of an outlier test.
  if (updates.twinThresholdK !== undefined) {
    if (
      !Number.isFinite(updates.twinThresholdK) ||
      updates.twinThresholdK < 1 ||
      updates.twinThresholdK > 4
    ) {
      return 'twinThresholdK must be between 1 and 4'
    }
  }

  return null
}

/**
 * Helper function to calculate runs per week from job schedule
 */
function calculateRunsPerWeek(
  scheduleType: string,
  intervalHours?: number | null,
  intervalMinutes?: number | null
): number {
  switch (scheduleType) {
    case 'daily':
      return 7
    case 'weekly':
      return 1
    // Fractional on purpose: the estimator multiplies this by a per-run cost,
    // and rounding a fortnightly job up to weekly would double its projection.
    case 'biweekly':
      return 0.5
    case 'interval': {
      const hourSpan = intervalMinutes
        ? intervalMinutes / 60
        : intervalHours && intervalHours > 0
          ? intervalHours
          : null
      if (hourSpan && hourSpan > 0) {
        return Math.round((24 * 7) / hourSpan)
      }
      return 7
    }
    case 'manual':
      return 0
    default:
      return 1
  }
}

/**
 * Hold maxCandidates at or below the number of rows its ANN query can return.
 *
 * A limit above the table size cannot retrieve more titles -- it only stops the
 * planner using the HNSW index, so it buys an exact sequential scan of every
 * vector and nothing else. The web slider is bounded the same way; this is the
 * guard for anything that isn't the web slider.
 *
 * A count of 0 means the library has not synced yet, and clamping to nothing
 * would be worse than leaving the setting alone.
 */
async function capMaxCandidates(
  updates: Partial<MediaTypeConfig>,
  mediaType: 'movies' | 'series'
): Promise<Partial<MediaTypeConfig>> {
  if (updates.maxCandidates === undefined) return updates
  const counts = await getLibraryItemCounts()
  const ceiling = counts[mediaType]
  if (ceiling <= 0 || updates.maxCandidates <= ceiling) return updates
  return { ...updates, maxCandidates: ceiling }
}

export function registerRecommendationHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/settings/recommendations
   */
  fastify.get('/api/settings/recommendations', { preHandler: requireAdmin, schema: recommendationConfigSchema }, async (_request, reply) => {
    try {
      const [config, libraryCounts] = await Promise.all([
        getRecommendationConfig(),
        getLibraryItemCounts(),
      ])
      // The slider's ceiling. Sent live rather than stored, so it follows a
      // sync without the settings page needing to be told one happened.
      // The two lift sliders' ranges are core's, decided here so the bundle holds
      // no copy of them (CLAUDE.md: the web never hardcodes a core threshold).
      return reply.send({
        config,
        libraryCounts,
        authorWeightRange: { max: MAX_AUTHOR_WEIGHT, default: DEFAULT_AUTHOR_WEIGHT },
        likedWeightRange: { max: MAX_LIKED_WEIGHT, default: DEFAULT_LIKED_WEIGHT },
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get recommendation config')
      return reply.status(500).send({ error: 'Failed to get recommendation configuration' })
    }
  })

  /**
   * PATCH /api/settings/recommendations/movies
   */
  fastify.patch<{
    Body: Partial<MediaTypeConfig>
  }>('/api/settings/recommendations/movies', { preHandler: requireAdmin, schema: updateRecommendationConfigSchema }, async (request, reply) => {
    try {
      const updates = request.body
      const validationError = validateConfigUpdates(updates)
      if (validationError) {
        return reply.status(400).send({ error: validationError })
      }

      const capped = await capMaxCandidates(updates, 'movies')
      const config = await updateMovieRecommendationConfig(capped)
      return reply.send({ config, message: 'Movie configuration updated successfully' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to update movie recommendation config')
      return reply.status(500).send({ error: 'Failed to update movie recommendation configuration' })
    }
  })

  /**
   * PATCH /api/settings/recommendations/series
   */
  fastify.patch<{
    Body: Partial<MediaTypeConfig>
  }>('/api/settings/recommendations/series', { preHandler: requireAdmin, schema: updateRecommendationConfigSchema }, async (request, reply) => {
    try {
      const updates = request.body
      const validationError = validateConfigUpdates(updates)
      if (validationError) {
        return reply.status(400).send({ error: validationError })
      }

      const capped = await capMaxCandidates(updates, 'series')
      const config = await updateSeriesRecommendationConfig(capped)
      return reply.send({ config, message: 'Series configuration updated successfully' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to update series recommendation config')
      return reply.status(500).send({ error: 'Failed to update series recommendation configuration' })
    }
  })

  /**
   * POST /api/settings/recommendations/movies/reset
   */
  fastify.post('/api/settings/recommendations/movies/reset', { preHandler: requireAdmin, schema: resetRecommendationConfigSchema }, async (_request, reply) => {
    try {
      const config = await resetMovieRecommendationConfig()
      return reply.send({ config, message: 'Movie configuration reset to defaults' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to reset movie recommendation config')
      return reply.status(500).send({ error: 'Failed to reset movie recommendation configuration' })
    }
  })

  /**
   * POST /api/settings/recommendations/series/reset
   */
  fastify.post('/api/settings/recommendations/series/reset', { preHandler: requireAdmin, schema: resetRecommendationConfigSchema }, async (_request, reply) => {
    try {
      const config = await resetSeriesRecommendationConfig()
      return reply.send({ config, message: 'Series configuration reset to defaults' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to reset series recommendation config')
      return reply.status(500).send({ error: 'Failed to reset series recommendation configuration' })
    }
  })

  /**
   * GET /api/settings/cost-inputs
   */
  fastify.get('/api/settings/cost-inputs', { preHandler: requireAdmin, schema: costInputsSchema }, async (_request, reply) => {
    try {
      const recConfig = await getRecommendationConfig()

      const [
        movieRecsJobConfig,
        seriesRecsJobConfig,
        movieEmbeddingsJobConfig,
        seriesEmbeddingsJobConfig,
        assistantJobConfig,
      ] = await Promise.all([
        getJobConfig('generate-movie-recommendations'),
        getJobConfig('generate-series-recommendations'),
        getJobConfig('generate-movie-embeddings'),
        getJobConfig('generate-series-embeddings'),
        getJobConfig('refresh-assistant-suggestions'),
      ])

      const costEstimationConfigStr = await getSystemSetting('cost_estimation_config')
      const costEstimationConfig = costEstimationConfigStr
        ? JSON.parse(costEstimationConfigStr)
        : {
            weeklyMoviesAdded: 5,
            weeklyShowsAdded: 3,
            weeklyEpisodesAdded: 20,
            weeklyChatMessagesPerUser: 50,
          }

      const { query, getCurrentEmbeddingDimensions, getFunctionConfig, embeddingSetId } =
        await import('@aperture/core')

      const embeddingConfig = await getFunctionConfig('embeddings')
      const dims = await getCurrentEmbeddingDimensions()
      const modelName = embeddingConfig ? embeddingSetId(embeddingConfig) : null

      const movieEmbedTable = dims ? `embeddings_${dims}` : 'embeddings_3072'
      const seriesEmbedTable = dims ? `series_embeddings_${dims}` : 'series_embeddings_3072'
      const episodeEmbedTable = dims ? `episode_embeddings_${dims}` : 'episode_embeddings_3072'
      const modelFilter = modelName ? `AND e.model = '${modelName}'` : ''

      const [enabledUsersResult, itemCountsResult, totalLibraryResult] = await Promise.all([
        // Who each pipeline actually runs for (recipients.ts), not a flag count:
        // recommendations on, and a library of that kind in the viewer's scope.
        Promise.all([
          loadRecommendationRecipients('movies'),
          loadRecommendationRecipients('series'),
          query<{ total_enabled_count: string }>(
            `SELECT COUNT(*) FILTER (WHERE is_enabled = true) as total_enabled_count FROM users`
          ),
        ]).then(([movieRecipients, seriesRecipients, total]) => ({
          rows: [
            {
              movies_enabled_count: String(movieRecipients.length),
              series_enabled_count: String(seriesRecipients.length),
              total_enabled_count: total.rows[0]?.total_enabled_count ?? '0',
            },
          ],
        })),
        query<{
          movie_count: string
          series_count: string
          episode_count: string
        }>(`
          SELECT 
            (SELECT COUNT(*) FROM movies m WHERE NOT EXISTS (SELECT 1 FROM ${movieEmbedTable} e WHERE e.movie_id = m.id ${modelFilter})) as movie_count,
            (SELECT COUNT(*) FROM series s WHERE NOT EXISTS (SELECT 1 FROM ${seriesEmbedTable} e WHERE e.series_id = s.id ${modelFilter})) as series_count,
            (SELECT COUNT(*) FROM episodes ep WHERE NOT EXISTS (SELECT 1 FROM ${episodeEmbedTable} e WHERE e.episode_id = ep.id ${modelFilter})) as episode_count
        `),
        query<{
          total_movies: string
          total_series: string
          total_episodes: string
        }>(`
          SELECT 
            (SELECT COUNT(*) FROM movies) as total_movies,
            (SELECT COUNT(*) FROM series) as total_series,
            (SELECT COUNT(*) FROM episodes) as total_episodes
        `),
      ])

      const moviesEnabledUsers = parseInt(enabledUsersResult.rows[0]?.movies_enabled_count || '0', 10)
      const seriesEnabledUsers = parseInt(enabledUsersResult.rows[0]?.series_enabled_count || '0', 10)
      const totalEnabledUsers = parseInt(enabledUsersResult.rows[0]?.total_enabled_count || '0', 10)

      const pendingMovieEmbeddings = parseInt(itemCountsResult.rows[0]?.movie_count || '0', 10)
      const pendingSeriesEmbeddings = parseInt(itemCountsResult.rows[0]?.series_count || '0', 10)
      const pendingEpisodeEmbeddings = parseInt(itemCountsResult.rows[0]?.episode_count || '0', 10)

      const totalMovies = parseInt(totalLibraryResult.rows[0]?.total_movies || '0', 10)
      const totalSeries = parseInt(totalLibraryResult.rows[0]?.total_series || '0', 10)
      const totalEpisodes = parseInt(totalLibraryResult.rows[0]?.total_episodes || '0', 10)

      const movieRecsRunsPerWeek = movieRecsJobConfig
        ? calculateRunsPerWeek(
            movieRecsJobConfig.scheduleType,
            movieRecsJobConfig.scheduleIntervalHours,
            movieRecsJobConfig.scheduleIntervalMinutes
          )
        : 1
      const seriesRecsRunsPerWeek = seriesRecsJobConfig
        ? calculateRunsPerWeek(
            seriesRecsJobConfig.scheduleType,
            seriesRecsJobConfig.scheduleIntervalHours,
            seriesRecsJobConfig.scheduleIntervalMinutes
          )
        : 1
      const movieEmbeddingsRunsPerWeek = movieEmbeddingsJobConfig
        ? calculateRunsPerWeek(
            movieEmbeddingsJobConfig.scheduleType,
            movieEmbeddingsJobConfig.scheduleIntervalHours,
            movieEmbeddingsJobConfig.scheduleIntervalMinutes
          )
        : 7
      const seriesEmbeddingsRunsPerWeek = seriesEmbeddingsJobConfig
        ? calculateRunsPerWeek(
            seriesEmbeddingsJobConfig.scheduleType,
            seriesEmbeddingsJobConfig.scheduleIntervalHours,
            seriesEmbeddingsJobConfig.scheduleIntervalMinutes
          )
        : 7
      const assistantRunsPerWeek = assistantJobConfig
        ? calculateRunsPerWeek(
            assistantJobConfig.scheduleType,
            assistantJobConfig.scheduleIntervalHours,
            assistantJobConfig.scheduleIntervalMinutes
          )
        : 168

      return reply.send({
        movie: {
          selectedCount: recConfig.movie.selectedCount,
          runsPerWeek: movieRecsRunsPerWeek,
          schedule: movieRecsJobConfig ? formatSchedule(movieRecsJobConfig) : 'Weekly on Sunday at 4:00 AM',
          enabledUsers: moviesEnabledUsers,
          source: {
            selectedCount: 'Settings > AI Config > Algorithm > Movies > Recs Per User',
            schedule: 'Jobs > generate-movie-recommendations',
          },
        },
        series: {
          selectedCount: recConfig.series.selectedCount,
          runsPerWeek: seriesRecsRunsPerWeek,
          schedule: seriesRecsJobConfig ? formatSchedule(seriesRecsJobConfig) : 'Weekly on Sunday at 4:00 AM',
          enabledUsers: seriesEnabledUsers,
          source: {
            selectedCount: 'Settings > AI Config > Algorithm > Series > Recs Per User',
            schedule: 'Jobs > generate-series-recommendations',
          },
        },
        embeddings: {
          movie: {
            runsPerWeek: movieEmbeddingsRunsPerWeek,
            schedule: movieEmbeddingsJobConfig ? formatSchedule(movieEmbeddingsJobConfig) : 'Daily at 3:00 AM',
            pendingItems: pendingMovieEmbeddings,
            source: { schedule: 'Jobs > generate-movie-embeddings' },
          },
          series: {
            runsPerWeek: seriesEmbeddingsRunsPerWeek,
            schedule: seriesEmbeddingsJobConfig ? formatSchedule(seriesEmbeddingsJobConfig) : 'Daily at 3:00 AM',
            pendingItems: pendingSeriesEmbeddings,
            pendingEpisodes: pendingEpisodeEmbeddings,
            source: { schedule: 'Jobs > generate-series-embeddings' },
          },
        },
        assistant: {
          runsPerWeek: assistantRunsPerWeek,
          schedule: assistantJobConfig ? formatSchedule(assistantJobConfig) : 'Every hour',
          enabledUsers: totalEnabledUsers,
          source: { schedule: 'Jobs > refresh-assistant-suggestions' },
        },
        library: { totalMovies, totalSeries, totalEpisodes },
        userEstimates: costEstimationConfig,
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get cost inputs')
      return reply.status(500).send({ error: 'Failed to get cost estimation inputs' })
    }
  })

  /**
   * PATCH /api/settings/cost-inputs/estimates
   */
  fastify.patch<{
    Body: {
      weeklyMoviesAdded?: number
      weeklyShowsAdded?: number
      weeklyEpisodesAdded?: number
      weeklyChatMessagesPerUser?: number
    }
  }>('/api/settings/cost-inputs/estimates', { preHandler: requireAdmin, schema: { tags: ['settings'] } }, async (request, reply) => {
    try {
      const { weeklyMoviesAdded, weeklyShowsAdded, weeklyEpisodesAdded, weeklyChatMessagesPerUser } = request.body

      const existingConfigStr = await getSystemSetting('cost_estimation_config')
      const existingConfig = existingConfigStr
        ? JSON.parse(existingConfigStr)
        : {
            weeklyMoviesAdded: 5,
            weeklyShowsAdded: 3,
            weeklyEpisodesAdded: 20,
            weeklyChatMessagesPerUser: 50,
          }

      const newConfig = {
        weeklyMoviesAdded: weeklyMoviesAdded ?? existingConfig.weeklyMoviesAdded,
        weeklyShowsAdded: weeklyShowsAdded ?? existingConfig.weeklyShowsAdded,
        weeklyEpisodesAdded: weeklyEpisodesAdded ?? existingConfig.weeklyEpisodesAdded,
        weeklyChatMessagesPerUser: weeklyChatMessagesPerUser ?? existingConfig.weeklyChatMessagesPerUser,
      }

      await setSystemSetting(
        'cost_estimation_config',
        JSON.stringify(newConfig),
        'User-configurable cost estimation preferences'
      )

      return reply.send({ config: newConfig })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to update cost estimation config')
      return reply.status(500).send({ error: 'Failed to update cost estimation preferences' })
    }
  })
}
