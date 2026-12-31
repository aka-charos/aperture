import { createChildLogger } from '../lib/logger.js'
import { defaultMediaTypeConfig, getRecommendationConfig } from '../lib/recommendationConfig.js'
import { getEffectiveAlgorithmConfig } from '../lib/userAlgorithmSettings.js'
import { FALLBACK_CONFIG, type PipelineConfig } from './types.js'

const logger = createChildLogger('recommender-config')

/**
 * FALLBACK_CONFIG with one media type's admin blend defaults, for a config
 * read that threw. Movies and series differ there (movie novelty is 0, F-205).
 */
function fallbackFor(mediaType: 'movie' | 'series'): PipelineConfig {
  const defaults = defaultMediaTypeConfig(mediaType)
  return {
    ...FALLBACK_CONFIG,
    similarityWeight: defaults.similarityWeight,
    noveltyWeight: defaults.noveltyWeight,
    ratingWeight: defaults.ratingWeight,
    diversityWeight: defaults.diversityWeight,
  }
}

/**
 * Get movie configuration from database (with fallback)
 * 
 * @deprecated Use loadConfigForUser for user-specific config
 */
export async function loadConfig(): Promise<PipelineConfig> {
  try {
    const dbConfig = await getRecommendationConfig()
    return {
      maxCandidates: dbConfig.movie.maxCandidates,
      selectedCount: dbConfig.movie.selectedCount,
      similarityWeight: dbConfig.movie.similarityWeight,
      noveltyWeight: dbConfig.movie.noveltyWeight,
      ratingWeight: dbConfig.movie.ratingWeight,
      diversityWeight: dbConfig.movie.diversityWeight,
      recentWatchLimit: dbConfig.movie.recentWatchLimit,
      twinThresholdK: dbConfig.movie.twinThresholdK,
      twinMaxSlots: dbConfig.movie.twinMaxSlots,
      interestMaxSlots: dbConfig.movie.interestMaxSlots,
      acclaimedMaxSlots: dbConfig.movie.acclaimedMaxSlots,
      acclaimedMinRating: dbConfig.movie.acclaimedMinRating,
      acclaimedMinVotes: dbConfig.movie.acclaimedMinVotes,
      preferenceStrength: dbConfig.movie.preferenceStrength,
      eraWeight: dbConfig.movie.eraWeight,
      authorWeight: dbConfig.movie.authorWeight,
      likedWeight: dbConfig.movie.likedWeight,
    }
  } catch (err) {
    logger.warn({ err }, 'Failed to load movie recommendation config from DB, using fallback')
    return fallbackFor('movie')
  }
}

/**
 * Get series configuration from database (with fallback)
 * 
 * @deprecated Use loadConfigForUser for user-specific config
 */
export async function loadSeriesConfig(): Promise<PipelineConfig> {
  try {
    const dbConfig = await getRecommendationConfig()
    return {
      maxCandidates: dbConfig.series.maxCandidates,
      selectedCount: dbConfig.series.selectedCount,
      similarityWeight: dbConfig.series.similarityWeight,
      noveltyWeight: dbConfig.series.noveltyWeight,
      ratingWeight: dbConfig.series.ratingWeight,
      diversityWeight: dbConfig.series.diversityWeight,
      recentWatchLimit: dbConfig.series.recentWatchLimit,
      twinThresholdK: dbConfig.series.twinThresholdK,
      twinMaxSlots: dbConfig.series.twinMaxSlots,
      interestMaxSlots: dbConfig.series.interestMaxSlots,
      acclaimedMaxSlots: dbConfig.series.acclaimedMaxSlots,
      acclaimedMinRating: dbConfig.series.acclaimedMinRating,
      acclaimedMinVotes: dbConfig.series.acclaimedMinVotes,
      preferenceStrength: dbConfig.series.preferenceStrength,
      // Deliberately NOT dbConfig.series.eraWeight. The era dimension is
      // movies-only (see loadEraAffinities and F-113), and the column survives
      // only so a rolled-back image still finds it. Reading it here would let a
      // stray UPDATE reach a pipeline that no longer has the dimension wired,
      // which is the kind of half-connected state this file exists to avoid.
      eraWeight: 0,
      authorWeight: dbConfig.series.authorWeight,
      likedWeight: 0, // Films only (F-236)
    }
  } catch (err) {
    logger.warn({ err }, 'Failed to load series recommendation config from DB, using fallback')
    return {
      ...fallbackFor('series'),
      selectedCount: 20, // Same fallback as movies; the configured value lives in recommendation_config
      recentWatchLimit: 100, // More episodes for taste profile
    }
  }
}

/**
 * Get configuration for a specific user
 * 
 * This is the preferred method - it automatically:
 * 1. Loads admin-configured defaults
 * 2. Applies user-specific overrides if enabled
 * 3. Falls back gracefully on errors
 * 
 * @param userId - The user ID to load config for
 * @param mediaType - 'movie' or 'series'
 */
export async function loadConfigForUser(
  userId: string,
  mediaType: 'movie' | 'series'
): Promise<PipelineConfig> {
  try {
    const config = await getEffectiveAlgorithmConfig(userId, mediaType)
    logger.debug({ userId, mediaType }, 'Loaded user-specific algorithm config')
    return config
  } catch (err) {
    logger.warn({ err, userId, mediaType }, 'Failed to load user config, falling back to defaults')
    // Fall back to basic load functions
    return mediaType === 'movie' ? loadConfig() : loadSeriesConfig()
  }
}
