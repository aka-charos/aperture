/**
 * Series OpenAPI Schemas
 * 
 * All OpenAPI/Swagger schema definitions for series endpoints.
 * Imports shared schemas from config/openapi.ts for $ref resolution.
 */

import { schemas as globalSchemas } from '../../config/openapi.js'
import { WATCHER_RESPONSE_SCHEMA } from '../../lib/watcherAudience.js'

// =============================================================================
// Export Component Schemas for Registration
// =============================================================================

// These schemas need to be registered with fastify.addSchema() for $ref to work
export const seriesComponentSchemas = {
  Series: globalSchemas.Series,
  Episode: globalSchemas.Episode,
  Error: globalSchemas.Error,
}

// =============================================================================
// List Series Schema
// =============================================================================

export const listSeriesSchema = {
  tags: ['series'],
  summary: 'List series',
  description: 'Get a paginated list of TV series with filtering and sorting options. By default, only series from enabled libraries are returned unless `showAll=true`.',
  querystring: {
    type: 'object' as const,
    properties: {
      page: { type: 'string' as const, description: 'Page number', default: '1', example: '1' },
      pageSize: { type: 'string' as const, description: 'Items per page (1-100)', default: '50', example: '25' },
      search: { type: 'string' as const, description: 'Search by title (case-insensitive, partial match)', example: 'breaking' },
      genre: { type: 'string' as const, description: 'Filter by genre (exact match)', example: 'Drama' },
      network: { type: 'string' as const, description: 'Filter by network/streaming service', example: 'HBO' },
      status: { type: 'array' as const, items: { type: 'string' as const, enum: ['Continuing', 'Ended'] }, description: 'Filter by series status. Repeat the parameter for several values.' },
      minRtScore: { type: 'string' as const, description: 'Minimum Rotten Tomatoes critic score (0-100)', example: '80' },
      showAll: { type: 'string' as const, enum: ['true', 'false'], description: 'Include series from all libraries, not just enabled ones', default: 'false' },
      hasAwards: { type: 'string' as const, enum: ['true', 'false'], description: 'Only series with awards/nominations', default: 'false' },
      minYear: { type: 'string' as const, description: 'Minimum first air year', example: '2010' },
      maxYear: { type: 'string' as const, description: 'Maximum first air year', example: '2024' },
      contentRating: { type: 'array' as const, items: { type: 'string' as const }, description: 'Filter by content rating. Repeat the parameter for several values.', example: ['TV-MA', 'TV-14'] },
      minSeasons: { type: 'string' as const, description: 'Minimum number of seasons', example: '2' },
      maxSeasons: { type: 'string' as const, description: 'Maximum number of seasons', example: '10' },
      minCommunityRating: { type: 'string' as const, description: 'Minimum community rating (0-10)', example: '8.0' },
      minMetacritic: { type: 'string' as const, description: 'Minimum Metacritic score (0-100)', example: '75' },
      country: { type: 'array' as const, items: { type: 'string' as const }, description: 'Filter by production country, as stored. Repeat the parameter for several values. A value may also be comma-separated.', example: ['United States'] },
      countryMatch: { type: 'string' as const, enum: ['all', 'any'], description: "How to combine multiple countries: 'all' requires every selected country (default), 'any' matches when at least one overlaps.", default: 'all' },
      countryScope: { type: 'string' as const, enum: ['primary', 'any'], description: "Which listed production country counts: 'primary' only the first-listed one, 'any' (default) any co-producer.", default: 'any' },
      watchStatus: { type: 'string' as const, enum: ['any', 'watched', 'unwatched'], description: 'Personal watch state (any episode) for the current user', default: 'any' },
      minWatchers: { type: 'string' as const, description: 'Minimum distinct users with episode watch history for this series', example: '2' },
      maxWatchers: { type: 'string' as const, description: 'Maximum distinct users with episode watch history', example: '10' },
      sortBy: { 
        type: 'string' as const, 
        enum: ['title', 'year', 'rating', 'rtScore', 'metacritic', 'seasons', 'added'],
        description: 'Field to sort by: title (alphabetical), year (first air year), rating (community rating), rtScore (Rotten Tomatoes), metacritic, seasons (season count), added (date added)',
        default: 'title'
      },
      sortOrder: { 
        type: 'string' as const, 
        enum: ['asc', 'desc'],
        description: 'Sort direction: asc (ascending/A-Z/oldest first) or desc (descending/Z-A/newest first)',
        default: 'asc'
      },
    },
  },
}

// =============================================================================
// Get Series Detail Schema
// =============================================================================

export const getSeriesSchema = {
  tags: ['series'],
  summary: 'Get series by ID',
  description: 'Retrieve a single series with full metadata including cast, crew, ratings, seasons, and enrichment data from TMDb, OMDb, and MDBList. Returns 404 if series not found.',
  params: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const, format: 'uuid', description: 'Unique series identifier (UUID)', example: '789e4567-e89b-12d3-a456-426614174002' },
    },
    required: ['id'] as string[],
  },
  querystring: {
    type: 'object' as const,
    properties: {
      lang: {
        type: 'string' as const,
        // No length or pattern limit on purpose: an unrecognised value falls
        // back to the viewer's interface language, and refusing it here would
        // fail the whole detail page over an optional caption.
        description:
          'The language the page is displayed in. When a machine translation of the synopsis into it exists, it is returned as localized_synopsis. An unrecognised value falls back to the viewer\'s interface language.',
      },
      preview: {
        type: 'boolean' as const,
        description:
          'true for a preview card (a name in a title analysis): skips refreshing the TMDb season totals first, so a glance never spends a TMDb request. The answer is otherwise the same.',
      },
    },
  },
}

// =============================================================================
// Watch Stats Schema
// =============================================================================

export const watchStatsSchema = {
  tags: ['series'],
  summary: 'Get series watch statistics',
  description: 'Get comprehensive watch statistics for a series including viewer counts, episode plays, completion rates, and ratings across all users.',
  params: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const, format: 'uuid', description: 'Series ID' },
    },
    required: ['id'] as string[],
  },
  // A fixed list, because a field not named here is not sent: nothing in this
  // response may give away how many accounts exist (watchStatsPayload.test.ts).
  response: {
    200: {
      type: 'object' as const,
      properties: {
        currentlyWatching: { type: 'number' as const },
        totalViewers: { type: 'number' as const },
        completedViewers: { type: 'number' as const },
        totalEpisodes: { type: 'number' as const },
        totalEpisodePlays: { type: 'number' as const },
        favoritedEpisodes: { type: 'number' as const },
        firstWatched: {},
        lastWatched: {},
        averageUserRating: { type: ['number', 'null'] as ('number' | 'null')[] },
        totalRatings: { type: 'number' as const },
        averageProgress: { type: 'number' as const },
        householdReach: { type: 'string' as const },
        watchers: { type: 'array' as const, items: WATCHER_RESPONSE_SCHEMA },
        watcherAudience: { type: 'string' as const },
      },
    },
  },
}

// =============================================================================
// Episodes Schema
// =============================================================================

export const episodesSchema = {
  tags: ['series'],
  summary: 'Get series episodes',
  description: 'Get all episodes for a series, grouped by season. Includes episode details like title, overview, ratings, air dates, and watch progress.',
  params: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const, format: 'uuid', description: 'Series ID to get episodes for', example: '789e4567-e89b-12d3-a456-426614174002' },
    },
    required: ['id'] as string[],
  },
}

// =============================================================================
// Genres Schema
// =============================================================================

export const genresSchema = {
  tags: ['series'],
  summary: 'List series genres',
  description: 'Get all unique genres from the series library.',
}

// =============================================================================
// Networks Schema
// =============================================================================

export const networksSchema = {
  tags: ['series'],
  summary: 'List networks',
  description:
    'Get all unique networks/streaming services from the series library, each with its series count, sorted by count (most series first).',
}

// =============================================================================
// Keywords Schema
// =============================================================================

export const keywordsSchema = {
  tags: ['series'],
  summary: 'List series keywords',
  description: 'Get the top 100 keywords from series metadata (sourced from TMDb enrichment). Keywords with only one series are excluded.',
}

// =============================================================================
// Content Ratings Schema
// =============================================================================

export const contentRatingsSchema = {
  tags: ['series'],
  summary: 'List content ratings',
  description: 'Get all unique content ratings (TV-G, TV-PG, TV-14, TV-MA, etc.) with series counts. Sorted by restrictiveness.',
}

// =============================================================================
// Filter Ranges Schema
// =============================================================================

export const filterRangesSchema = {
  tags: ['series'],
  summary: 'Get filter ranges',
  description: 'Get min/max values for year, seasons, and rating filters. Useful for building filter UI sliders and range inputs.',
}

export const countriesSchema = {
  tags: ['series'],
  summary: 'List production countries',
  description: 'Distinct production countries from series metadata with title counts.',
}

// =============================================================================
// Similar Series Schema
// =============================================================================

export const similarSeriesSchema = {
  tags: ['similarity'],
  summary: 'Get similar series',
  description: 'Find series similar to the specified series using AI-powered semantic similarity based on embeddings. Results are ranked by similarity score (0-1, higher is more similar). Requires embeddings to be generated.',
  params: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const, format: 'uuid', description: 'Source series ID to find similar series for', example: '789e4567-e89b-12d3-a456-426614174002' },
    },
    required: ['id'] as string[],
  },
  querystring: {
    type: 'object' as const,
    properties: {
      limit: { type: 'string' as const, description: 'Maximum results to return (1-50)', default: '10', example: '20' },
    },
  },
}
