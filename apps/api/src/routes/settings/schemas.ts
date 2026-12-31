/**
 * Settings OpenAPI Schemas
 *
 * All OpenAPI/Swagger schema definitions for settings endpoints.
 * Admin endpoints are marked with "(admin only)" in descriptions.
 */
import { AI_FUNCTIONS, DEFAULT_AUTHOR_WEIGHT, DEFAULT_LIKED_WEIGHT, MAX_AUTHOR_WEIGHT, MAX_LIKED_WEIGHT } from '@aperture/core'

/**
 * The AI roles, as a JSON-Schema enum. Always spread the shared constant —
 * these enums are validation, so a role missing here is a 400 on the settings
 * card, not a documentation slip.
 */
const aiFunctionEnum = [...AI_FUNCTIONS]

// =============================================================================
// Media Server Schemas
// =============================================================================

export const mediaServerInfoSchema = {
  tags: ['settings'],
  summary: 'Get media server info',
  description: 'Get public media server information for frontend use (play buttons, deep links). Available to all authenticated users. Returns server type, base URL, server name, and a capabilities map describing features that differ between Emby and Jellyfin (e.g. dynamicHomeRows).',
}

export const mediaServerConfigSchema = {
  tags: ['settings'],
  summary: 'Get media server configuration',
  description: 'Get media server configuration details (admin only). API key is not exposed for security, only indicates if one is configured.',
}

export const updateMediaServerConfigSchema = {
  tags: ['settings'],
  summary: 'Update media server configuration',
  description: 'Update media server connection settings including type, URL, and API key (admin only). After updating, use the test endpoint to verify connectivity.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      type: { type: 'string' as const, enum: ['emby', 'jellyfin'], description: 'Server type (Emby or Jellyfin)' },
      baseUrl: { type: 'string' as const, description: 'Server base URL including protocol and port', example: 'http://localhost:8096' },
      publicUrl: { type: 'string' as const, description: 'Optional public URL used for user-facing links (e.g. "Open in Emby"). Empty string clears it so links fall back to the base URL.', example: 'https://emby.example.com' },
      apiKey: { type: 'string' as const, description: 'API key for server access. Generate from server admin settings.' },
      displayName: { type: 'string' as const, description: 'Custom display name for the server, used in UI text. Empty string falls back to the server-reported name.' },
    },
    example: {
      type: 'jellyfin',
      baseUrl: 'http://192.168.1.100:8096',
      apiKey: 'your-api-key-here',
    },
  },
}

export const mediaServerSecuritySchema = {
  tags: ['settings'],
  summary: 'Get security settings',
  description: 'Get media server security settings including passwordless login option (admin only).',
}

export const updateMediaServerSecuritySchema = {
  tags: ['settings'],
  summary: 'Update security settings',
  description: 'Update media server security settings (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      allowPasswordlessLogin: { type: 'boolean' as const, description: 'Allow users without passwords to log in' },
    },
  },
}

export const testMediaServerSchema = {
  tags: ['settings'],
  summary: 'Test media server connection',
  description: 'Test connection to media server with provided or saved credentials (admin only). Use this to verify configuration before saving.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      type: { type: 'string' as const, enum: ['emby', 'jellyfin'], description: 'Server type to test' },
      baseUrl: { type: 'string' as const, description: 'Server URL to test', example: 'http://localhost:8096' },
      apiKey: { type: 'string' as const, description: 'API key to test' },
      useSavedCredentials: { type: 'boolean' as const, description: 'If true, ignores other fields and tests saved credentials', default: false },
    },
  },
}

// =============================================================================
// Library Configuration Schemas
// =============================================================================

export const librariesSchema = {
  tags: ['settings'],
  summary: 'Get library configurations',
  description: 'Get all library configurations with enabled status and item counts (admin only).',
}

export const syncLibrariesSchema = {
  tags: ['settings'],
  summary: 'Sync libraries from media server',
  description: 'Sync library configurations from the media server. Creates new entries for newly discovered libraries (admin only).',
}

export const availableLibrariesSchema = {
  tags: ['settings'],
  summary: 'Get available libraries',
  description: 'Get available libraries directly from media server before syncing (admin only).',
}

export const updateLibrarySchema = {
  tags: ['settings'],
  summary: 'Update library enabled status',
  description: 'Enable or disable a library for recommendations and browsing (admin only).',
  params: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const, minLength: 1, maxLength: 255, description: 'Library ID from the media server' },
    },
    required: ['id'] as string[],
  },
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      isEnabled: { type: 'boolean' as const, description: 'Whether library is enabled' },
    },
    required: ['isEnabled'] as string[],
  },
}

// =============================================================================
// Recommendation Configuration Schemas
// =============================================================================

export const recommendationConfigSchema = {
  tags: ['settings'],
  summary: 'Get recommendation configuration',
  description: 'Get recommendation algorithm configuration for movies and series including weights, pool sizes, and enabled status (admin only).',
}

export const updateRecommendationConfigSchema = {
  tags: ['settings'],
  summary: 'Update recommendation configuration',
  description: 'Update recommendation algorithm weights and settings for movies or series (admin only). Weights should sum to 1.0 for best results.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      enabled: { type: 'boolean' as const, description: 'Enable/disable recommendations for this media type' },
      maxCandidates: { type: 'integer' as const, minimum: 10, description: 'Maximum candidates to evaluate. Use a very large number (e.g., 999999999) for unlimited.', example: 500 },
      selectedCount: { type: 'integer' as const, minimum: 1, maximum: 100, description: 'Number of recommendations to select', example: 20 },
      recentWatchLimit: { type: 'integer' as const, minimum: 1, description: 'Number of recent watches to consider for similarity', example: 50 },
      similarityWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for semantic similarity to watched content (0-1)', example: 0.4 },
      noveltyWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for genre novelty: titles in genres the viewer watches less often (0-1). 0 disables it, the movie default', example: 0 },
      ratingWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for critic/community ratings (0-1)', example: 0.2 },
      diversityWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'How hard selection pushes for titles less like the picks already chosen (MMR, 0-1). 0 picks in score order. Used as set, not normalised with the three blend weights', example: 0.2 },
      newCandidateThreshold: { type: 'integer' as const, minimum: 1, description: 'Newly-available titles required before the activity gate treats the catalogue as changed', example: 12 },
      maxRunAgeDays: { type: 'integer' as const, minimum: 1, description: 'Regenerate regardless once the last run is this many days old', example: 35 },
      twinThresholdK: { type: 'number' as const, minimum: 1, maximum: 4, description: 'How closely another viewer must match before their picks are borrowed, as a multiple of the median absolute deviation of all pairs. Higher is stricter', example: 2 },
      twinMaxSlots: { type: 'integer' as const, minimum: 0, maximum: 10, description: 'Ceiling on recommendations drawn from a taste twin; 0 disables the feature. Spends from selectedCount, so this plus interestMaxSlots cannot exceed it', example: 4 },
      interestMaxSlots: { type: 'integer' as const, minimum: 0, maximum: 10, description: "Ceiling on recommendations reserved for the user's stated interests; 0 disables. Spends from the same selectedCount budget as twinMaxSlots", example: 3 },
      acclaimedMaxSlots: { type: 'integer' as const, minimum: 0, maximum: 10, description: 'Ceiling on recommendations reserved for widely-acclaimed titles; 0 disables (the default). Spends from the same selectedCount budget as twinMaxSlots and interestMaxSlots', example: 0 },
      acclaimedMinRating: { type: 'number' as const, minimum: 5, maximum: 10, description: 'Rating a title must reach to qualify for an acclaimed slot', example: 8.3 },
      acclaimedMinVotes: { type: 'integer' as const, minimum: 1, description: 'Votes that rating must be built on. An eligibility gate only -- vote count never enters the quality score', example: 50000 },
      preferenceStrength: { type: 'number' as const, minimum: 0, maximum: 1, description: "Share of a candidate's remaining gap to 1.0 that a maxed franchise/genre/interest signal may close. 0 disables the nudge", example: 0.5 },
      eraWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Strength of the decade-preference dimension against franchise 0.5 / genre 0.5 / interest 0.3. 0 disables it and restores the other three to their exact pre-era shares', example: 0 },
      authorWeight: { type: 'number' as const, minimum: 0, maximum: MAX_AUTHOR_WEIGHT, description: 'Lift added to the match of a title by a director (films) or creator (shows) the viewer keeps finishing, at full strength from three liked titles. 0 disables it', example: DEFAULT_AUTHOR_WEIGHT },
      likedWeight: { type: 'number' as const, minimum: 0, maximum: MAX_LIKED_WEIGHT, description: 'Films only (ignored for shows): lift added to the match of a film among the closest to films the viewer liked. Grows from 50 to 150 liked films. 0 disables it', example: DEFAULT_LIKED_WEIGHT },
    },
    example: {
      similarityWeight: 0.4,
      noveltyWeight: 0.2,
      ratingWeight: 0.2,
      diversityWeight: 0.2,
    },
  },
  // Response schema removed to prevent stripping config object
}

export const resetRecommendationConfigSchema = {
  tags: ['settings'],
  summary: 'Reset recommendation configuration',
  description: 'Reset recommendation algorithm configuration to defaults (admin only).',
}

// =============================================================================
// Cost Inputs Schema
// =============================================================================

export const costInputsSchema = {
  tags: ['settings'],
  summary: 'Get cost estimation inputs',
  description: 'Get data needed for AI cost estimation including content counts, user counts, model info, and job schedules (admin only).',
}

// =============================================================================
// User Settings Schemas
// =============================================================================

export const userSettingsSchema = {
  tags: ['settings'],
  summary: 'Get user settings',
  description: 'Get current user preferences including theme, default tab, and display options.',
}

export const updateUserSettingsSchema = {
  tags: ['settings'],
  summary: 'Update user settings',
  description: 'Update current user preferences. Only provided fields are updated (partial update).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      defaultTab: { type: 'string' as const, description: 'Default tab to show on dashboard', example: 'movies' },
      theme: { type: 'string' as const, enum: ['light', 'dark', 'system'], description: 'UI theme preference' },
      enableAnimations: { type: 'boolean' as const, description: 'Enable UI animations' },
      cardSize: { type: 'string' as const, enum: ['small', 'medium', 'large'], description: 'Poster card size in grid views' },
      showPlotSummaries: { type: 'boolean' as const, description: 'Show plot summaries on cards' },
      enableSpoilerProtection: { type: 'boolean' as const, description: 'Hide spoilers for unwatched content' },
    },
    example: {
      theme: 'dark',
      cardSize: 'medium',
      enableAnimations: true,
    },
  },
}

// =============================================================================
// AI Model Settings Schemas
// =============================================================================

export const embeddingModelSchema = {
  tags: ['settings'],
  summary: 'Get embedding model settings',
  description: 'Get current embedding model configuration and available models (admin only).',
}

export const updateEmbeddingModelSchema = {
  tags: ['settings'],
  summary: 'Update embedding model',
  description: 'Set the embedding model to use for content similarity (admin only). Changing models requires re-embedding all content.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      model: { type: 'string' as const, description: 'Model ID to use' },
    },
    required: ['model'] as string[],
  },
}

export const textGenerationModelSchema = {
  tags: ['settings'],
  summary: 'Get text generation model settings',
  description: 'Get current text generation model configuration and available models (admin only).',
}

export const updateTextGenerationModelSchema = {
  tags: ['settings'],
  summary: 'Update text generation model',
  description: 'Set the text generation model to use for explanations and descriptions (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      model: { type: 'string' as const },
    },
    required: ['model'] as string[],
  },
}

export const chatAssistantModelSchema = {
  tags: ['settings'],
  summary: 'Get chat assistant model settings',
  description: 'Get current chat assistant model configuration and available models (admin only).',
}

export const updateChatAssistantModelSchema = {
  tags: ['settings'],
  summary: 'Update chat assistant model',
  description: 'Set the chat assistant model to use for AI conversations (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      model: { type: 'string' as const },
    },
    required: ['model'] as string[],
  },
}

// =============================================================================
// Top Picks Configuration Schemas
// =============================================================================

export const topPicksConfigSchema = {
  tags: ['settings'],
  summary: 'Get Top Picks configuration',
  description: 'Get Top Picks feature configuration including schedules and item counts for movies and series (admin only).',
}

export const updateTopPicksConfigSchema = {
  tags: ['settings'],
  summary: 'Update Top Picks configuration',
  description: 'Update Top Picks feature settings for movies and/or series (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true, // Allow all properties - handler validates what it needs
    properties: {
      isEnabled: { type: 'boolean' as const, description: 'Enable/disable Top Picks feature' },
      // Popularity sources
      moviesPopularitySource: { type: 'string' as const, description: 'Source for movie popularity data' },
      seriesPopularitySource: { type: 'string' as const, description: 'Source for series popularity data' },
      moviesHybridExternalSource: { type: 'string' as const, description: 'External source for hybrid mode (movies)' },
      seriesHybridExternalSource: { type: 'string' as const, description: 'External source for hybrid mode (series)' },
      // Time windows and thresholds
      moviesTimeWindowDays: { type: 'integer' as const, minimum: 1, description: 'Time window in days for movie popularity' },
      seriesTimeWindowDays: { type: 'integer' as const, minimum: 1, description: 'Time window in days for series popularity' },
      moviesMinUniqueViewers: { type: 'integer' as const, minimum: 1, description: 'Minimum unique viewers for movies' },
      seriesMinUniqueViewers: { type: 'integer' as const, minimum: 1, description: 'Minimum unique viewers for series' },
      // List size
      moviesUseAllMatches: { type: 'boolean' as const, description: 'Use all matching movies instead of limiting count' },
      seriesUseAllMatches: { type: 'boolean' as const, description: 'Use all matching series instead of limiting count' },
      moviesCount: { type: 'integer' as const, minimum: 1, description: 'Number of movies to show' },
      seriesCount: { type: 'integer' as const, minimum: 1, description: 'Number of series to show' },
      // Algorithm weights (0-1)
      uniqueViewersWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for unique viewers (0-1)' },
      playCountWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for play count (0-1)' },
      completionWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for completion rate (0-1)' },
      hybridLocalWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for local data in hybrid mode (0-1)' },
      hybridExternalWeight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Weight for external data in hybrid mode (0-1)' },
      // Output configuration
      moviesLibraryEnabled: { type: 'boolean' as const },
      moviesCollectionEnabled: { type: 'boolean' as const },
      moviesPlaylistEnabled: { type: 'boolean' as const },
      seriesLibraryEnabled: { type: 'boolean' as const },
      seriesCollectionEnabled: { type: 'boolean' as const },
      seriesPlaylistEnabled: { type: 'boolean' as const },
      moviesLibraryName: { type: 'string' as const },
      seriesLibraryName: { type: 'string' as const },
      moviesCollectionName: { type: 'string' as const },
      seriesCollectionName: { type: 'string' as const },
      moviesUseSymlinks: { type: 'boolean' as const },
      seriesUseSymlinks: { type: 'boolean' as const },
      // MDBList configuration
      mdblistMoviesListId: { type: ['integer', 'null'] as const },
      mdblistSeriesListId: { type: ['integer', 'null'] as const },
      mdblistMoviesListName: { type: ['string', 'null'] as const },
      mdblistSeriesListName: { type: ['string', 'null'] as const },
      mdblistMoviesSort: { type: 'string' as const },
      mdblistSeriesSort: { type: 'string' as const },
      // Auto-request configuration
      moviesAutoRequestEnabled: { type: 'boolean' as const },
      moviesAutoRequestLimit: { type: 'integer' as const, minimum: 1 },
      seriesAutoRequestEnabled: { type: 'boolean' as const },
      seriesAutoRequestLimit: { type: 'integer' as const, minimum: 1 },
      autoRequestCron: { type: 'string' as const },
      // Language filters
      moviesLanguages: { type: 'array' as const, items: { type: 'string' as const } },
      seriesLanguages: { type: 'array' as const, items: { type: 'string' as const } },
      moviesIncludeUnknownLanguage: { type: 'boolean' as const },
      seriesIncludeUnknownLanguage: { type: 'boolean' as const },
      // Schedule
      refreshCron: { type: 'string' as const },
    },
  },
}

// =============================================================================
// AI Output Format Schemas
// =============================================================================

export const aiRecsOutputConfigSchema = {
  tags: ['settings'],
  summary: 'Get AI recommendations output configuration',
  description: 'Get configuration for how AI recommendations are output (poster images, STRM files, etc.) (admin only).',
}

export const updateAiRecsOutputConfigSchema = {
  tags: ['settings'],
  summary: 'Update AI recommendations output configuration',
  description: 'Update how AI recommendations are output (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      format: { type: 'string' as const, enum: ['poster', 'strm', 'both', 'none'] },
      strmPath: { type: 'string' as const },
      posterFormat: { type: 'string' as const, enum: ['png', 'jpg', 'webp'] },
      posterQuality: { type: 'integer' as const, minimum: 1, maximum: 100 },
    },
  },
}

export const aiExplanationConfigSchema = {
  tags: ['settings'],
  summary: 'Get AI explanation configuration',
  description: 'Get system-wide AI explanation settings (admin only).',
}

export const updateAiExplanationConfigSchema = {
  tags: ['settings'],
  summary: 'Update AI explanation configuration',
  description: 'Update system-wide AI explanation settings (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      enabled: { type: 'boolean' as const },
      allowUserOverride: { type: 'boolean' as const },
      defaultEnabled: { type: 'boolean' as const },
    },
  },
}

// =============================================================================
// User AI Explanation Preference Schemas
// =============================================================================

export const userAiExplanationSchema = {
  tags: ['settings'],
  summary: 'Get user AI explanation preference',
  description: 'Get current user AI explanation preference and effective setting.',
}

export const updateUserAiExplanationSchema = {
  tags: ['settings'],
  summary: 'Update user AI explanation preference',
  description: 'Update current user AI explanation preference (if override is allowed).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      enabled: { type: 'boolean' as const },
    },
    required: ['enabled'] as string[],
  },
}

// =============================================================================
// Watching Library Schemas
// =============================================================================

export const watchingLibraryConfigSchema = {
  tags: ['settings'],
  summary: 'Get watching library configuration',
  description: 'Get configuration for the "Shows You Watch" library feature (admin only).',
}

export const updateWatchingLibraryConfigSchema = {
  tags: ['settings'],
  summary: 'Update Shows You Watch feature',
  description: 'Enable or disable the "Shows You Watch" list and media server favorites sync (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      enabled: { type: 'boolean' as const },
    },
  },
}

// =============================================================================
// User Preference Schemas
// =============================================================================

export const includeWatchedSchema = {
  tags: ['settings'],
  summary: 'Get include watched preference',
  description: 'Get whether to include already-watched content in recommendations.',
}

export const updateIncludeWatchedSchema = {
  tags: ['settings'],
  summary: 'Update include watched preference',
  description: 'Set whether to include already-watched content in recommendations.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      movies: { type: 'boolean' as const },
      series: { type: 'boolean' as const },
    },
  },
}

export const dislikeBehaviorSchema = {
  tags: ['settings'],
  summary: 'Get dislike behavior preference',
  description: 'Get how disliked content affects recommendations.',
}

export const updateDislikeBehaviorSchema = {
  tags: ['settings'],
  summary: 'Update dislike behavior preference',
  description: 'Set what happens to titles rated 1-3. "exclude" keeps them out of recommendations. "penalize" allows them like any other title: despite its name, it does not change their score.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    required: ['dislikeBehavior'],
    properties: {
      dislikeBehavior: {
        type: 'string' as const,
        enum: ['exclude', 'penalize'],
        description: 'exclude: never recommended. penalize: allowed like any other title, score unchanged.',
      },
    },
    example: {
      dislikeBehavior: 'exclude',
    },
  },
}

export const similarityPrefsSchema = {
  tags: ['settings'],
  summary: 'Get similarity graph preferences',
  description: 'Get user preferences for similarity graph display.',
}

export const updateSimilarityPrefsSchema = {
  tags: ['settings'],
  summary: 'Update similarity graph preferences',
  description: 'Update user preferences for similarity graph display.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      minSimilarity: { type: 'number' as const, minimum: 0, maximum: 1 },
      maxResults: { type: 'integer' as const, minimum: 1, maximum: 100 },
      includeWatched: { type: 'boolean' as const },
    },
  },
}

// =============================================================================
// Library Title Templates Schemas
// =============================================================================

export const libraryTitleConfigSchema = {
  tags: ['settings'],
  summary: 'Get library title templates',
  description: 'Get templates for generating recommendation library names (admin only).',
}

export const updateLibraryTitleConfigSchema = {
  tags: ['settings'],
  summary: 'Update library title templates',
  description: 'Update templates for generating recommendation library names (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      movieTemplate: { type: 'string' as const },
      seriesTemplate: { type: 'string' as const },
    },
  },
}

// =============================================================================
// STRM Library Schemas
// =============================================================================

export const strmLibrariesSchema = {
  tags: ['settings'],
  summary: 'Get STRM libraries',
  description: 'Get all STRM libraries created by Aperture for recommendations (admin only).',
}

export const legacyLibraryOutputSchema = {
  tags: ['settings'],
  summary: 'Get the legacy library output switch',
  description:
    'Whether Aperture writes per-viewer AI Picks and shared Top Picks libraries as STRM files or symlinks, and how many such libraries are recorded (admin only).',
}

export const updateLegacyLibraryOutputSchema = {
  tags: ['settings'],
  summary: 'Switch legacy library output on or off',
  description:
    'Off stops every STRM/symlink write and library creation at once. Libraries already in the media server stay until the remove-legacy-libraries job runs, except that the library jobs still remove one whose owner may no longer open everything it holds, and take the Top Picks libraries away from such accounts (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['enabled'] as string[],
    properties: {
      enabled: { type: 'boolean' as const },
    },
  },
}

// =============================================================================
// OpenAI Legacy Schemas
// =============================================================================

export const openaiConfigSchema = {
  tags: ['settings'],
  summary: 'Get OpenAI configuration (legacy)',
  description: 'Get OpenAI API key configuration status. Use /api/settings/ai for multi-provider config (admin only).',
}

export const updateOpenaiConfigSchema = {
  tags: ['settings'],
  summary: 'Update OpenAI configuration (legacy)',
  description: 'Update OpenAI API key. Use /api/settings/ai for multi-provider config (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      apiKey: { type: 'string' as const },
    },
    required: ['apiKey'] as string[],
  },
}

export const testOpenaiSchema = {
  tags: ['settings'],
  summary: 'Test OpenAI connection (legacy)',
  description: 'Test OpenAI API connection (admin only).',
}

// =============================================================================
// Multi-Provider AI Configuration Schemas
// =============================================================================

export const aiConfigSchema = {
  tags: ['settings'],
  summary: 'Get AI configuration',
  description: 'Get multi-provider AI configuration including enabled providers and model assignments (admin only).',
}

export const aiCapabilitiesSchema = {
  tags: ['settings'],
  summary: 'Get AI capabilities status',
  description: 'Get status of AI capabilities based on current configuration (admin only).',
}

export const aiFeaturesSchema = {
  tags: ['settings'],
  summary: 'Get AI features for current user',
  description: 'Get which AI features are enabled for the current user based on system config and permissions.',
}

export const aiCredentialsSchema = {
  tags: ['settings'],
  summary: 'Get AI provider credentials status',
  description: 'Get which AI providers have credentials configured. Does not expose actual keys (admin only).',
}

/** Removing a saved key, for a provider where a key is optional. */
export const forgetAiCredentialKeySchema = {
  tags: ['settings'],
  summary: "Remove a provider's saved API key",
  description:
    "Remove the saved API key for a provider from the shared store and from every role using it, leaving its base URL (admin only).",
  params: {
    type: 'object' as const,
    properties: { provider: { type: 'string' as const } },
    required: ['provider'] as string[],
  },
}

export const updateAiCredentialSchema = {
  tags: ['settings'],
  summary: 'Update AI provider credentials',
  description: 'Set API key and/or base URL for an AI provider (admin only).',
  params: {
    type: 'object' as const,
    properties: {
      provider: { type: 'string' as const, description: 'Provider ID' },
    },
    required: ['provider'] as string[],
  },
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      apiKey: { type: 'string' as const },
      baseUrl: { type: 'string' as const },
    },
  },
}

export const aiProvidersSchema = {
  tags: ['settings'],
  summary: 'Get available AI providers',
  description: 'Get list of available AI providers for a specific function (admin only).',
  querystring: {
    type: 'object' as const,
    properties: {
      function: { type: 'string' as const, enum: aiFunctionEnum },
    },
    // function is optional - if not provided, returns all providers
  },
}

export const aiModelsSchema = {
  tags: ['settings'],
  summary: 'Get available AI models',
  description: 'Get list of available AI models for a provider and function (admin only).',
  querystring: {
    type: 'object' as const,
    properties: {
      provider: { type: 'string' as const },
      function: { type: 'string' as const, enum: aiFunctionEnum },
    },
    required: ['provider', 'function'] as string[],
  },
}

/**
 * Reading a local inference server's own catalog.
 *
 * A POST for what is really a read, and for the same reason `/ai/test` is one:
 * the credentials arrive from the form as typed, before anything is saved —
 * detecting models is the step that comes BEFORE saving a provider, so
 * requiring them to be stored first would put the button behind the problem it
 * exists to solve — and an API key must not travel in a URL, where it would be
 * written to every access log on the way. Saved values fill in when the form
 * has none.
 */
export const discoverAiModelsSchema = {
  tags: ['settings'],
  summary: 'Discover models installed on a local AI server',
  description:
    'Read the installed models from a local inference server (LM Studio, Unsloth Studio) and keep the ones that can hold the given role (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      provider: { type: 'string' as const },
      function: { type: 'string' as const, enum: aiFunctionEnum },
      baseUrl: { type: 'string' as const, description: 'Base URL as typed, before saving' },
      apiKey: { type: 'string' as const, description: 'API key as typed, before saving' },
    },
    required: ['provider', 'function'] as string[],
  },
}

/**
 * Reaching the local server itself, with no model involved.
 *
 * Separate from the model test on purpose: "LM Studio is unreachable" and "this
 * model failed" are different problems with different fixes, and one pass/fail
 * that needs a model selected can only ever report the second.
 */
export const lmStudioStatusSchema = {
  tags: ['settings'],
  summary: 'Check an LM Studio server and report what it holds',
  description:
    "Reach a local LM Studio server, report which REST API answered, how many models it has by type, and which are loaded (admin only).",
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      baseUrl: { type: 'string' as const, description: 'Base URL as typed, before saving' },
      apiKey: {
        type: 'string' as const,
        description: 'API key as typed, before saving. Optional - many local servers have none',
      },
      function: { type: 'string' as const, description: 'The role whose saved address and key to fall back to' },
      provider: {
        type: 'string' as const,
        description:
          "Which provider the card is on, so the saved key is looked up where it was stored. A provider that owns another probe, or is unrecognised, is read as this route's own server",
      },
    },
  },
}

/** The same check for Unsloth Studio. See probeUnslothServer. */
export const unslothStatusSchema = {
  tags: ['settings'],
  summary: 'Check an Unsloth Studio server and report what it holds',
  description:
    'Reach an Unsloth Studio server, report its version, how many models it has downloaded, and which are loaded with what context window (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      baseUrl: { type: 'string' as const, description: 'Base URL as typed, before saving' },
      apiKey: {
        type: 'string' as const,
        description: 'API key as typed, before saving. Optional - many local servers have none',
      },
      function: { type: 'string' as const, description: 'The role whose saved address and key to fall back to' },
      provider: {
        type: 'string' as const,
        description:
          'Which provider the card is on, so the saved key is looked up where it was stored. A provider that owns another probe, or is unrecognised, is read as this route\'s own server',
      },
    },
  },
}

/**
 * Loading is an explicit, operator-initiated action. See loadLmStudioModel for
 * why it is not something that happens on every call — and why there is no
 * matching unload route.
 */
export const lmStudioLoadSchema = {
  tags: ['settings'],
  summary: 'Load a model into LM Studio',
  description:
    'Ask LM Studio to load a model into memory, optionally with a context length and performance options (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      model: { type: 'string' as const },
      baseUrl: { type: 'string' as const },
      apiKey: { type: 'string' as const },
      function: { type: 'string' as const, description: 'The role whose saved address and key to fall back to' },
      provider: {
        type: 'string' as const,
        description:
          "Which provider the card is on, so the saved key is looked up where it was stored. A provider that owns another probe, or is unrecognised, is read as this route's own server",
      },
      contextLength: { type: 'integer' as const, minimum: 1 },
      flashAttention: { type: 'boolean' as const },
      evalBatchSize: { type: 'integer' as const, minimum: 1 },
      numExperts: { type: 'integer' as const, minimum: 1 },
      offloadKvCacheToGpu: { type: 'boolean' as const },
    },
    required: ['model'] as string[],
  },
}

export const testAiProviderSchema = {
  tags: ['settings'],
  summary: 'Test AI provider connection',
  description: 'Test connection to an AI provider using provided or saved credentials (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      provider: { type: 'string' as const, description: 'Provider ID' },
      apiKey: { type: 'string' as const, description: 'API key to test (optional, uses saved if not provided)' },
      baseUrl: { type: 'string' as const, description: 'Base URL (optional)' },
    },
    required: ['provider'] as string[],
  },
}

export const addCustomModelSchema = {
  tags: ['settings'],
  summary: 'Add custom AI model',
  description: 'Add a custom AI model definition (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      provider: { type: 'string' as const },
      modelId: { type: 'string' as const },
      displayName: { type: 'string' as const },
      function: { type: 'string' as const, enum: aiFunctionEnum },
      contextWindow: { type: 'integer' as const },
      inputPrice: { type: 'number' as const },
      outputPrice: { type: 'number' as const },
    },
    required: ['provider', 'modelId', 'function'] as string[],
  },
}

/**
 * BODY, not params. This declared `params` with `provider` and `modelId`
 * required, while the route is `/api/settings/ai/custom-models` and carries no
 * path parameters at all — so Fastify validated an empty object against a
 * schema demanding two properties and answered 400 to every request. Deleting a
 * custom model had never worked from the settings page.
 *
 * Nothing typed could catch it: a schema is data, `params` is a valid key, and
 * the handler reads `request.body` regardless. The setup route's copy was
 * correct the whole time, which is how the two drifted without anyone noticing
 * — the same list, in two places, disagreeing.
 */
export const deleteCustomModelSchema = {
  tags: ['settings'],
  summary: 'Delete custom AI model',
  description: 'Delete a custom AI model definition (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      provider: { type: 'string' as const },
      function: { type: 'string' as const, enum: aiFunctionEnum },
      modelId: { type: 'string' as const },
    },
    required: ['provider', 'function', 'modelId'] as string[],
  },
}

// =============================================================================
// AI Pricing Schemas
// =============================================================================

export const aiPricingSchema = {
  tags: ['settings'],
  summary: 'Get AI model pricing',
  description: 'Get pricing information for AI models (admin only).',
}

export const aiPricingStatusSchema = {
  tags: ['settings'],
  summary: 'Get AI pricing cache status',
  description: 'Get the status of the AI pricing cache (admin only).',
}

export const refreshAiPricingSchema = {
  tags: ['settings'],
  summary: 'Refresh AI pricing cache',
  description: 'Refresh the AI pricing cache from external sources (admin only).',
}

// =============================================================================
// Embedding Management Schemas
// =============================================================================

export const embeddingSetsSchema = {
  tags: ['settings'],
  summary: 'Get embedding sets',
  description:
    'Every stored embedding set with its row counts, which one is active, and how much work ' +
    'the embedding job would still have for each (admin only). Embeddings are keyed by model, ' +
    'so switching the embeddings model leaves the previous set intact and switching back reuses ' +
    'it; the pending counts are what say whether a set is ready or needs generating.',
}

export const deleteEmbeddingSetSchema = {
  tags: ['settings'],
  summary: 'Delete embedding set',
  description:
    'Delete embeddings for a specific model (admin only). Refuses the active set. Pass ' +
    '`dimensions` to scope the delete to one dimension table; omitted, it removes the model ' +
    'from every dimension.',
  params: {
    type: 'object' as const,
    properties: {
      model: { type: 'string' as const, description: 'Model name to delete embeddings for' },
    },
    required: ['model'] as string[],
  },
  // Declared so Fastify coerces it to a number — an undeclared query param
  // arrives as a string and would never match a dimension.
  querystring: {
    type: 'object' as const,
    properties: {
      dimensions: {
        type: 'integer' as const,
        description: 'Restrict the delete to this embedding dimension',
      },
    },
  },
}

export const clearAllEmbeddingsSchema = {
  tags: ['settings'],
  summary: 'Clear all embeddings',
  description: 'Delete all embeddings for all models (admin only). Use with caution.',
}

export const episodeEmbeddingsSettingSchema = {
  tags: ['settings'],
  summary: 'Get episode embedding settings',
  description:
    'Whether episode embeddings are generated, and how many rows exist for the active ' +
    'model (admin only). Episode vectors power episode-level semantic search in the assistant.',
}

export const updateEpisodeEmbeddingsSettingSchema = {
  tags: ['settings'],
  summary: 'Update episode embedding settings',
  description:
    'Enable or disable generation of per-episode embeddings (admin only). Turning it off ' +
    'stops future generation and removes the assistant\'s episode search tool; existing rows ' +
    'are left alone until they are cleared explicitly.',
  body: {
    type: 'object' as const,
    properties: {
      enabled: { type: 'boolean' as const, description: 'Generate embeddings for episodes' },
    },
    required: ['enabled'] as string[],
  },
}

export const clearEpisodeEmbeddingsSchema = {
  tags: ['settings'],
  summary: 'Clear episode embeddings',
  description:
    'Delete every episode embedding across all dimensions (admin only). Reclaims the largest ' +
    'embedding table; episode search stops working until they are generated again.',
}

export const legacyEmbeddingsSchema = {
  tags: ['settings'],
  summary: 'Check legacy embeddings',
  description: 'Check if legacy embedding tables exist from older versions (admin only).',
}

export const deleteLegacyEmbeddingsSchema = {
  tags: ['settings'],
  summary: 'Delete legacy embeddings',
  description: 'Delete legacy embedding tables from older versions (admin only).',
}

// =============================================================================
// Integration Schemas (TMDb, OMDb, Studio Logos)
// =============================================================================

export const tmdbConfigSchema = {
  tags: ['settings'],
  summary: 'Get TMDb configuration',
  description: 'Get TMDb API configuration status (admin only).',
}

export const updateTmdbConfigSchema = {
  tags: ['settings'],
  summary: 'Update TMDb configuration',
  description: 'Update TMDb API key (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      apiKey: { type: 'string' as const, description: 'TMDb API key (v3)' },
    },
  },
}

export const testTmdbSchema = {
  tags: ['settings'],
  summary: 'Test TMDb connection',
  description: 'Test TMDb API connection with provided or saved key (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      apiKey: { type: 'string' as const, description: 'API key to test (optional)' },
    },
  },
}

export const omdbConfigSchema = {
  tags: ['settings'],
  summary: 'Get OMDb configuration',
  description: 'Get OMDb API configuration status (admin only).',
}

export const updateOmdbConfigSchema = {
  tags: ['settings'],
  summary: 'Update OMDb configuration',
  description: 'Update OMDb API key (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      apiKey: { type: 'string' as const, description: 'OMDb API key' },
    },
  },
}

export const testOmdbSchema = {
  tags: ['settings'],
  summary: 'Test OMDb connection',
  description: 'Test OMDb API connection with provided or saved key (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      apiKey: { type: 'string' as const, description: 'API key to test (optional)' },
    },
  },
}

export const lldapConfigSchema = {
  tags: ['settings'],
  summary: 'Get LLDAP configuration',
  description: 'Get LLDAP email-import configuration status (admin only).',
}

export const updateLldapConfigSchema = {
  tags: ['settings'],
  summary: 'Update LLDAP configuration',
  description: 'Update LLDAP server URL and admin credentials used to look up user emails (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      url: { type: 'string' as const, description: 'LLDAP server base URL' },
      adminUsername: { type: 'string' as const, description: 'LLDAP admin account username' },
      adminPassword: { type: 'string' as const, description: 'LLDAP admin account password' },
      enabled: { type: 'boolean' as const },
    },
  },
}

export const testLldapSchema = {
  tags: ['settings'],
  summary: 'Test LLDAP connection',
  description: 'Test LLDAP login and a bulk user query with provided or saved credentials (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      url: { type: 'string' as const, description: 'Server URL to test (optional, defaults to saved)' },
      adminUsername: { type: 'string' as const, description: 'Admin username to test (optional, defaults to saved)' },
      adminPassword: { type: 'string' as const, description: 'Admin password to test (optional, defaults to saved)' },
    },
  },
}

export const studioLogosConfigSchema = {
  tags: ['settings'],
  summary: 'Get studio logo statistics',
  description:
    'How many studios and networks have a logo, and how many of those come from the media server rather than TMDb (admin only).',
}

// =============================================================================
// Taste Profile Schemas
// =============================================================================

export const tasteProfileSchema = {
  tags: ['settings'],
  summary: 'Get taste profile',
  description: 'Get user taste profile including liked and disliked items. Admins can query other users.',
  querystring: {
    type: 'object' as const,
    properties: {
      userId: { type: 'string' as const, format: 'uuid', description: 'User ID (admin can query other users)' },
    },
  },
}

export const rebuildTasteProfileSchema = {
  tags: ['settings'],
  summary: 'Rebuild taste profile',
  description: 'Force-rebuild franchise and genre weights from watch history.',
  body: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      mediaType: { type: 'string' as const, enum: ['movie', 'series'] },
      mode: { type: 'string' as const, enum: ['reset', 'merge'] },
    },
    required: ['mediaType'] as string[],
  },
}

export const updateTasteProfileSettingsSchema = {
  tags: ['settings'],
  summary: 'Update taste profile settings',
  description: 'Update auto-refresh, lock state, and franchise detection thresholds for a taste profile.',
  body: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      mediaType: { type: 'string' as const, enum: ['movie', 'series'] },
      isLocked: { type: 'boolean' as const },
      refreshIntervalDays: { type: 'integer' as const },
      minFranchiseItems: { type: 'integer' as const },
      minFranchiseSize: { type: 'integer' as const },
    },
    required: ['mediaType'] as string[],
  },
}

/**
 * The whole batch is checked before anything is saved: the handler wrote one
 * entry at a time and refused a bad value only when it reached it, after the
 * earlier entries were stored, and a score that was not a number passed its
 * range check and was stored as NaN, which recommendation scoring then reads.
 */
export const updateFranchisePreferencesSchema = {
  tags: ['settings'],
  summary: 'Set franchise preferences',
  description: 'Set the score of one or more franchises by hand. Every entry needs all three fields; one bad or incomplete entry refuses the whole request, and a valid batch is saved all or none.',
  body: {
    type: 'object' as const,
    required: ['franchises'] as string[],
    properties: {
      franchises: {
        type: 'array' as const,
        maxItems: 500,
        items: {
          type: 'object' as const,
          required: ['franchiseName', 'mediaType', 'preferenceScore'] as string[],
          properties: {
            franchiseName: { type: 'string' as const, minLength: 1, maxLength: 300 },
            mediaType: { type: 'string' as const, enum: ['movie', 'series', 'both'] },
            preferenceScore: { type: 'number' as const, minimum: -1, maximum: 1 },
          },
        },
      },
    },
  },
}

/** As for franchises: the whole batch is checked before any weight is saved. */
export const updateGenreWeightsSchema = {
  tags: ['settings'],
  summary: 'Set genre weights',
  description: 'Set the weight of one or more genres by hand. Every entry needs both fields; one bad or incomplete entry refuses the whole request, and a valid batch is saved all or none.',
  body: {
    type: 'object' as const,
    required: ['genres'] as string[],
    properties: {
      genres: {
        type: 'array' as const,
        maxItems: 500,
        items: {
          type: 'object' as const,
          required: ['genre', 'weight'] as string[],
          properties: {
            genre: { type: 'string' as const, minLength: 1, maxLength: 200 },
            weight: { type: 'number' as const, minimum: 0, maximum: 2 },
          },
        },
      },
    },
  },
}

export const deleteFranchisePreferenceSchema = {
  tags: ['settings'],
  summary: 'Delete franchise preference',
  description: 'Remove a franchise from the taste profile weights.',
  params: {
    type: 'object' as const,
    properties: {
      franchiseName: { type: 'string' as const },
    },
    required: ['franchiseName'] as string[],
  },
  querystring: {
    type: 'object' as const,
    properties: {
      mediaType: { type: 'string' as const, enum: ['movie', 'series', 'both'] },
    },
    required: ['mediaType'] as string[],
  },
}

// =============================================================================
// Custom Interest Schemas
// =============================================================================

export const addCustomInterestSchema = {
  tags: ['settings'],
  summary: 'Add custom interest',
  description: 'Add a custom interest description for recommendation personalization.',
  body: {
    type: 'object' as const,
    additionalProperties: true,
    properties: {
      // Must stay `interestText`: that is what the client posts and what the
      // handler reads. This said `description` (a field nothing sends and
      // nothing reads) and marked it required, so Fastify rejected every add
      // with a 400 before the handler ever ran.
      interestText: {
        type: 'string' as const,
        minLength: 1,
        maxLength: 500,
        description: 'Interest text, e.g. "Time travel stories"',
      },
      weight: { type: 'number' as const, minimum: 0, maximum: 1, description: 'Interest weight' },
    },
    required: ['interestText'] as string[],
  },
}

export const deleteCustomInterestSchema = {
  tags: ['settings'],
  summary: 'Delete custom interest',
  description: 'Delete a custom interest.',
  params: {
    type: 'object' as const,
    properties: {
      id: { type: 'string' as const, format: 'uuid' },
    },
    required: ['id'] as string[],
  },
}

/** Matches packages/core APP_LOCALE_OPTIONS */
const SUPPORTED_LOCALE_CODES = [
  'en',
  'es',
  'de',
  'fr',
  'it',
  'pt',
  'nl',
  'ru',
  'ja',
  'zh',
  'ko',
  'hi',
  'ar',
  'el',
] as const

export const supportedLocalesSchema = {
  tags: ['settings'],
  summary: 'List supported UI/AI locales',
  description: 'Public list of BCP-47 locale codes and labels for language pickers.',
}

export const getLanguageDefaultsSchema = {
  tags: ['settings'],
  summary: 'Get system language defaults',
  description:
    'Instance-wide default UI and AI output languages (authenticated users).',
}

export const updateLanguageDefaultsSchema = {
  tags: ['settings'],
  summary: 'Update system language settings',
  description:
    'Set the allowlists of UI and AI languages users may choose from, and the default for each (admin only).',
  body: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      defaultUiLanguage: {
        type: 'string' as const,
        enum: [...SUPPORTED_LOCALE_CODES],
        description: 'Default UI locale (BCP-47)',
      },
      defaultAiLanguage: {
        type: 'string' as const,
        enum: [...SUPPORTED_LOCALE_CODES],
        description: 'Default AI synopsis/explanation locale',
      },
      enabledUiLanguages: {
        type: 'array' as const,
        items: { type: 'string' as const, enum: [...SUPPORTED_LOCALE_CODES] },
        minItems: 1,
        uniqueItems: true,
        description: 'UI locales users may choose from (BCP-47)',
      },
      enabledAiLanguages: {
        type: 'array' as const,
        items: { type: 'string' as const, enum: [...SUPPORTED_LOCALE_CODES] },
        minItems: 1,
        uniqueItems: true,
        description: 'AI output locales users may choose from (BCP-47)',
      },
    },
  },
}
