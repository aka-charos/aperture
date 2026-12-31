// Config
export { getEnv, validateEnv, isProduction, isDevelopment, getDatabaseUrl, type Env } from './config/index.js'

// Lib
export {
  createLogger,
  getLogger,
  createChildLogger,
  type Logger,
  getPool,
  query,
  queryOne,
  transaction,
  closePool,
  healthCheck,
  type QueryResult,
  type Pool,
  type PoolClient,
  // AI Provider Abstraction
  getAIConfig,
  setAIConfig,
  getFunctionConfig,
  setFunctionConfig,
  getEmbeddingInvocation,
  getReasoningEffortFor,
  getReasoningProviderOptions,
  getReasoningProviderOptionsFor,
  getSupportedGenerationParams,
  getGenerationParamsForRole,
  getGenerationParamsFor,
  getReasoningModelFacts,
  getSupportedReasoningEfforts,
  getSupportedServiceTiers,
  getUpstreamOptions,
  withServiceTierFacts,
  getChatModelInstance,
  getWebSearchModelInstance,
  getWebSearchAttempts,
  withWebSearchModel,
  getWebSearchProviderTools,
  // Role-parameterised forms — anything spending grounding quota must use one
  // of these, or the usage meter silently undercounts.
  getGroundingAttempts,
  getGroundingKeySlots,
  withGroundingModel,
  getGroundingProviderTools,
  resolveFallbackKeys,
  resolveFallbackModels,
  resolveCallSpacingMs,
  MAX_CALL_SPACING_SECONDS,
  providerHasRateLimit,
  storableCallSpacingSeconds,
  PROVIDERS_WITHOUT_RATE_LIMIT,
  isFreeTierConfig,
  getTextGenerationModelInstance,
  getAICapabilitiesStatus,
  isAIFunctionConfigured,
  isAnyAIConfigured,
  isFullyConfigured,
  getCurrentEmbeddingDimensions,
  getActiveEmbeddingModelId,
  // Multi-Dimension Embedding Tables
  VALID_EMBEDDING_DIMENSIONS,
  getEmbeddingTableSuffix,
  getActiveEmbeddingTableName,
  // Stored embedding sets (what is held per model, and the cost of switching)
  getEmbeddingSetsReport,
  deleteEmbeddingSet,
  type EmbeddingSetPending,
  type EmbeddingSetSummary,
  type EmbeddingSetsReport,
  // Legacy Embedding Cleanup
  checkLegacyEmbeddingsExist,
  dropLegacyEmbeddingTables,
  testProviderConnection,
  getOpenAIApiKeyLegacy,
  getProvider,
  getModel,
  getDefaultModel,
  validateCapabilityForFeature,
  getEmbeddingDimensions,
  getProvidersForFunction,
  getModelsForFunction,
  getModelsForFunctionWithCustom,
  resolveProviderEndpoint,
  resolveBenchEndpoint,
  forgetProviderApiKey,
  getPricingForModel,
  getPricingForModelAsync,
  PROVIDERS,
  AI_FUNCTIONS,
  isAIFunction,
  // Custom models (the local servers, OpenRouter and Hugging Face)
  getCustomModels,
  addCustomModel,
  deleteCustomModel,
  type ProviderConnectionTest,
  type FlexProbe,
  type ProviderConnectionTestOptions,
  CUSTOM_MODEL_PROVIDERS,
  isCustomModelProvider,
  LOCAL_MODEL_PROVIDERS,
  isLocalModelProvider,
  type CustomModelProvider,
  type LocalModelProvider,
  // Reading a local server's installed models, so nobody retypes a model id
  streamLmStudioChat,
  LmStudioChatError,
  type LmStudioChatResult,
  type LmStudioChatStats,
  probeLmStudioServer,
  loadLmStudioModel,
  type LmStudioServerStatus,
  type LmStudioLoadedInstance,
  type LmStudioLoadOptions,
  type LmStudioLoadResult,
  probeUnslothServer,
  DEFAULT_UNSLOTH_BASE_URL,
  type UnslothServerStatus,
  type UnslothLoadedModel,
  discoverLocalModels,
  lmStudioModelsForRole,
  unslothModelsForRole,
  isDiscoverableProvider,
  type DiscoveredModel,
  type SkippedModel,
  type DiscoveryResult,
  type DiscoverableProvider,
  // Pricing cache
  getPricingData,
  findModelPricing,
  refreshPricingCache,
  getPricingCacheStatus,
  type ProviderType,
  type ProviderConfig,
  type FallbackModel,
  type AIConfig,
  type FunctionStatus,
  type AICapabilitiesStatus,
  type AIFunction,
  type ModelMetadata,
  type ProviderMetadata,
  type ModelCapabilities,
  type FunctionPricing,
  type ValidEmbeddingDimension,
  type LegacyEmbeddingsInfo,
  type CustomModel,
  type WebSearchAttempt,
  type WebSearchCallOutcome,
  type WebSearchUsageTokens,
  // Free-tier quota for the grounding role; enforced limits beat shipped ones
  getFreeTierLimits,
  resolveModelLimits,
  noteObservedLimit,
  clearObservedLimits,
  classifyQuotaError,
  markSlotExhausted,
  isSlotCoolingDown,
  clearSlotCooldown,
  getSlotCooldownUntil,
  getSlotCooldowns,
  keySlotName,
  recordWebSearchCall,
  getWebSearchUsageSummary,
  groundingSearchCount,
  type WebSearchKeySlot,
  type FreeTierLimits,
  type ResolvedLimits,
  type LimitSource,
  type QuotaScope,
  type QuotaErrorInfo,
  type WebSearchCallStatus,
  type WebSearchCallRecord,
  type WebSearchUsageWindow,
  type WebSearchSlotUsage,
  type WebSearchUsageSummary,
  // Inference ledger (per-call usage & cost; OpenRouter bills, Z.AI is priced
  // from its published catalog — see BILLED_COST_PROVIDERS)
  getOpenRouterAccountStatus,
  withInferenceContext,
  getInferenceContext,
  recordInferenceCall,
  getInferenceSummary,
  getRecentInferenceCalls,
  getInferenceSessions,
  METERED_PROVIDERS,
  BILLED_COST_PROVIDERS,
  costIsEstimated,
  type OpenRouterAccountStatus,
  type InferenceContext,
  type InferenceCallStatus,
  type InferenceCallRecord,
  type InferenceTotals,
  type InferenceBreakdownRow,
  type InferenceDailyRow,
  type InferenceSummary,
  type InferenceCallRow,
  type InferenceSessionRow,
  // n8n Webhook Integration
  getN8nConfig,
  setN8nConfig,
  callN8nWebhook,
  N8nWebhookError,
  type N8nWebhookConfig,
  type N8nIntegrationConfig,
  // Tavily Search Integration
  getTavilyConfig,
  setTavilyConfig,
  isTavilyEnabled,
  tavilySearch,
  getTavilyUsage,
  parseTavilyUsage,
  TavilyError,
  DEFAULT_TAVILY_CONFIG,
  type TavilyUsage,
  type TavilyCreditFigures,
  type TavilyConfig,
  type TavilySearchParams,
  type TavilySearchResponse,
  type TavilySearchResultItem,
  type TavilySearchDepth,
  type TavilyTopic,
  type TavilyTimeRange,
  // fastCRW — self-hosted search + scrape
  getCrwConfig,
  setCrwConfig,
  isCrwEnabled,
  crwSearch,
  testCrwConnection,
  readCrwWarnings,
  describeTestOutcome,
  urlDomain,
  CrwError,
  DEFAULT_CRW_CONFIG,
  CRW_SEARCH_ENGINES,
  isCrwSearchEngine,
  sanitizeSearchEngines,
  CRW_PAGE_TIMEOUT_MIN_MS,
  CRW_PAGE_TIMEOUT_MAX_MS,
  MAX_INTERVIEW_RESULTS,
  minimumRequestTimeoutMs,
  effectivePageTimeoutMs,
  type CrwConfig,
  type CrwSearchEngine,
  type CrwSearchParams,
  type CrwSearchResponse,
  type CrwSearchResultItem,
  searchCrwForChat,
  searchCrwForWebPicks,
  prepareChatPages,
  trimPageText,
  CHAT_CRW_MAX_PAGES,
  CHAT_CRW_PAGE_TIMEOUT_MS,
  CHAT_CRW_REQUEST_TIMEOUT_MS,
  CHAT_CRW_PAGE_CHARS,
  type ChatSearchPage,
  // Embedding set identity — the one place `provider:model[~mode]` is built.
  embeddingSetId,
  describeEmbeddingSetId,
  resolveEmbeddingInputType,
  resolveInputTypeDelivery,
  requiresProviderPin,
  isEmbeddingInputType,
  providerSupportsInputType,
  EMBEDDING_INPUT_TYPES,
  type EmbeddingInputType,
  type EmbeddingInvocation,
  // Reasoning effort — the batch roles' scratchpad cap. Per-model vocabulary.
  KNOWN_REASONING_EFFORTS,
  THINKING_LEVELS,
  ROLES_WITH_REASONING_EFFORT,
  roleReadsReasoningEffort,
  analysisLinksEffort,
  isThinkingLevel,
  reasoningEffortsFor,
  orderReasoningEfforts,
  resolveReasoningEffort,
  resolveReasoningOptions,
  type ReasoningMechanism,
  type ReasoningCapableModel,
  // Sampling — temperature and top_p, offered only where the MODEL declares
  // them. See lib/generationParams.ts for why that gate is load-bearing.
  GENERATION_PARAMETERS,
  GENERATION_PARAM_RANGES,
  SUGGESTED_GENERATION_PARAMS,
  ROLES_WITH_GENERATION_PARAMS,
  roleReadsGenerationParams,
  generationParamsFor,
  resolveGenerationParams,
  resolveGenerationDelivery,
  type GenerationParameter,
  type SamplingCapableModel,
  // Service tier — OpenRouter's flex capacity, offered only where the model's
  // endpoints listing names a flex endpoint. See lib/serviceTier.ts.
  SERVICE_TIER_OPTIONS,
  ROLES_WITH_SERVICE_TIER,
  roleReadsServiceTier,
  isServiceTierOption,
  serviceTierOptionsFor,
  summarizeFlex,
  resolveServiceTier,
  resolveServiceTierDelivery,
  storableServiceTier,
  getOpenRouterServiceTierFacts,
  type ServiceTierOption,
  type StoredServiceTier,
  type EndpointTier,
  type ServiceTierFacts,
  type FlexSummary,
} from './lib/index.js'

// Migrations
export { runMigrations, getMigrationStatus, type MigrationResult } from './migrations.js'
export { forgetOffsiteRecovery } from './analysis/offsite.js'

// Media Server Providers
export {
  EmbyProvider,
  JellyfinProvider,
  createMediaServerProvider,
  getMediaServerProvider,
  InvalidCredentialsError,
  detectMediaServerType,
  classifyMediaServer,
  describeDetection,
  getMediaServerCapabilities,
  type DetectedMediaServer,
  type MediaServerCapabilities,
  type MediaServerProvider,
  type MediaServerType,
  type AuthResult,
  type MediaServerUser,
  type Library,
  type PaginationOptions,
  type PaginatedResult,
  type Movie,
  type Series,
  type Episode,
  type WatchedItem,
  type WatchedEpisode,
  type PlaylistCreateResult,
  type CollectionCreateResult,
  type LibraryCreateResult,
  type MediaSource,
  type UserData,
} from './media/index.js'

// Recommender
export {
  // Movie embeddings
  buildCanonicalText,
  embedMovies,
  storeEmbeddings,
  getMoviesNeedingEmbeddings,
  markEmbeddingsCurrent,
  CANONICAL_TEXT_VERSION,
  generateMissingEmbeddings,
  getMovieEmbedding,
  averageEmbeddings,
  // Series embeddings
  buildSeriesCanonicalText,
  buildEpisodeCanonicalText,
  embedSeries,
  embedEpisodes,
  storeSeriesEmbeddings,
  storeEpisodeEmbeddings,
  getSeriesNeedingEmbeddings,
  markSeriesEmbeddingsCurrent,
  getEpisodesWithoutEmbeddings,
  generateMissingSeriesEmbeddings,
  getSeriesEmbedding,
  getEpisodeEmbedding,
  getSeriesEpisodeEmbeddings,
  // Recommendations
  generateRecommendationsForUser,
  generateRecommendationsForAllUsers,
  clearUserRecommendations,
  clearAllRecommendations,
  clearAndRebuildAllRecommendations,
  regenerateUserRecommendations,
  // Explanations-only rerun (both media types)
  refreshExplanations,
  refreshAllExplanations,
  refreshExplanationsForRun,
  refreshExplanationForPick,
  type PickExplanationRefresh,
  type ExplanationMediaType,
  type ExplanationRefreshOptions,
  type ExplanationRefreshResult,
  // Movie sync
  syncMovies,
  syncWatchHistoryForUser,
  syncWatchHistoryForAllUsers,
  // Series sync
  syncSeries,
  syncSeriesWatchHistoryForUser,
  syncSeriesWatchHistoryForAllUsers,
  // Series recommendations
  generateSeriesRecommendationsForUser,
  generateSeriesRecommendationsForAllUsers,
  regenerateUserSeriesRecommendations,
  clearUserSeriesRecommendations,
  clearAllSeriesRecommendations,
  clearAndRebuildAllSeriesRecommendations,
  type SeriesUser,
  type SeriesCandidate,
  type SeriesPipelineConfig,
} from './recommender/index.js'

// STRM Writer
export {
  writeStrmFilesForUser,
  ensureUserLibrary,
  refreshUserLibrary,
  updateUserLibraryPermissions,
  processStrmForAllUsers,
  // Series STRM
  writeSeriesStrmFilesForUser,
  ensureUserSeriesLibrary,
  refreshUserSeriesLibrary,
  updateUserSeriesLibraryPermissions,
  processSeriesStrmForAllUsers,
  // Types for library creation transparency
  type UserLibraryResult,
  type ProcessStrmResult,
  cleanupUserLibraries,
  reconcileStaleStrmLibraries,
  type StrmLibraryMediaType,
  // Legacy library output switch (Emby home rows replace it)
  isLegacyLibraryOutputEnabled,
  setLegacyLibraryOutputEnabled,
  assertLegacyLibraryOutputEnabled,
  countGeneratedLibraries,
  removeGeneratedLibraries,
  LegacyLibraryOutputDisabledError,
  LibraryNameTakenError,
  LEGACY_LIBRARY_OUTPUT_OFF_MESSAGE,
  LEGACY_LIBRARY_JOBS,
  REMOVE_LEGACY_LIBRARIES_JOB,
  legacyJobBlockedReason,
  type LegacyJobBlockedReason,
  type GeneratedLibraryCounts,
  type RemoveGeneratedLibrariesResult,
} from './strm/index.js'

// Channels
export {
  generateChannelRecommendations,
  parseChannelMediaTypes,
  buildChannelItems,
  buildChannelPlan,
  type ChannelBuild,
  type ChannelWebSearchOutcome,
  DEFAULT_MIN_ITEMS,
  DEFAULT_MAX_ITEMS,
  MAX_LIST_ITEMS,
  resolveListSize,
  listSizeProblem,
  assembleChannelList,
  type ListSize,
  type ListSizeProblem,
  getChannelWebSearchSources,
  CHANNEL_CRW_BUDGET_MS,
  type ChannelWebSearchSources,
  CHANNEL_WEB_QUERIES,
  parseSearchQueries,
  fallbackSearchQueries,
  sharedThemeKeywords,
  type ChannelMediaType,
  type ChannelRecommendation,
  updateChannelPlaylist,
  createSharedPlaylist,
  processAllChannels,
  updateChannelCollection,
  deleteChannelCollection,
  syncChannelDescription,
  generateChannelPickReasons,
  type ChannelPickReasonInput,
  writeChannelStrm,
  generateAIPreferences,
  generateAIPlaylistName,
  generateAIPlaylistDescription,
} from './channels/index.js'

// Job Progress
export {
  createJobProgress,
  createQueuedJobProgress,
  startQueuedJob,
  setJobStep,
  updateJobProgress,
  addLog,
  completeJob,
  failJob,
  cancelJob,
  isJobCancelled,
  getJobProgress,
  getAllJobProgress,
  subscribeToJob,
  subscribeToAllJobs,
  withProgress,
  getJobRunHistory,
  getLastJobRuns,
  type JobProgress,
  type LogEntry,
  type JobRunRecord,
} from './jobs/index.js'

// Job Config
export {
  getJobConfig,
  getAllJobConfigs,
  setJobConfig,
  scheduleToCron,
  formatSchedule,
  JOB_SCHEDULE_DEFAULTS,
  resolveScheduleDays,
  normalizeScheduleDays,
  isBiweeklyRunDue,
  isScheduledRunDue,
  getLastCompletedRunStarts,
  BIWEEKLY_MIN_DAYS,
  nextScheduledRun,
  schedulerTimeZone,
  DEFAULT_SCHEDULER_TIME_ZONE,
  type JobConfig,
  type ScheduleType,
} from './jobs/index.js'

// Library Config
export {
  getLibraryConfigs,
  getEnabledLibraryConfigs,
  getEnabledLibraryIds,
  getEnabledTvLibraryIds,
  upsertLibraryConfig,
  setLibraryEnabled,
  syncLibraryConfigsFromProvider,
  type LibraryConfig,
} from './lib/libraryConfig.js'

// Recommendation Config
export {
  getRecommendationConfig,
  getMovieRecommendationConfig,
  getSeriesRecommendationConfig,
  updateRecommendationConfig,
  updateMovieRecommendationConfig,
  updateSeriesRecommendationConfig,
  resetRecommendationConfig,
  resetMovieRecommendationConfig,
  resetSeriesRecommendationConfig,
  getLibraryItemCounts,
  clampMaxCandidatesToLibrary,
  clampedMaxCandidates,
  type LibraryItemCounts,
  type RecommendationConfig,
  type MediaTypeConfig,
  type LegacyRecommendationConfig,
} from './lib/recommendationConfig.js'

// Database Purge
export {
  purgeMovieDatabase,
  getMovieDatabaseStats,
  type PurgeResult,
  type DatabaseStats,
} from './lib/purge.js'

// AI error descriptions -- compact enough to log, unlike the raw APICallError
export { describeAiError, type AiErrorDescription } from './lib/aiErrors.js'
export { numericOrNull } from './lib/numeric.js'

// JSON a model wrote by hand: strict parse, then one retry with `\'` repaired
export { parseModelJson, repairModelJsonEscapes } from './lib/modelJson.js'
// Short interactive AI text (sparkle buttons, preview notes, the assistant's suggested replies).
export { generateShortText, getShortTextWriter, type ShortTextWriter } from './lib/shortText.js'

export {
  WATCH_DATE_BANDS,
  availableWatchDateBands,
  resolveWatchDate,
  isWatchDateBand,
  type WatchDateBand,
} from './lib/watchDateBands.js'

// Taste Synopsis
export {
  streamTasteSynopsis,
  getTasteSynopsis,
  type TasteSynopsis,
} from './lib/tasteSynopsis.js'

// Series Taste Synopsis
export {
  streamSeriesTasteSynopsis,
  getSeriesTasteSynopsis,
  type SeriesTasteSynopsis,
} from './lib/tasteSeriesSynopsis.js'

// Automatic Watcher Identity refresh (both pipelines call this per run)
export {
  refreshTasteSynopsis,
  synopsisNeedsRefresh,
  type SynopsisMediaType,
  type SynopsisRefreshOutcome,
  type SynopsisFreshnessInput,
} from './lib/tasteSynopsisRefresh.js'

// Locales (UI + AI)
export {
  DEFAULT_LOCALE,
  APP_LOCALE_OPTIONS,
  RTL_LOCALE_CODES,
  isRtlLocale,
  isValidAppLocale,
  normalizeAppLocale,
  appLocaleToTmdbLanguage,
  getLocaleInstructionName,
  buildAiLanguageInstruction,
  type AppLocaleCode,
} from './lib/locales.js'
export {
  AI_LANGUAGE_FOLLOWS_APP,
  aiLanguageFollowsApp,
  aiLanguageAfterAppChange,
  resolveUiLanguage,
  resolveAiLanguage,
  languagePreferenceRefusal,
  type LanguageDefaults,
} from './lib/languagePreference.js'

// User Settings
export {
  getUserSettings,
  updateUserSettings,
  getDefaultLibraryNamePrefix,
  getUserAiExplanationSettings,
  setUserAiExplanationOverride,
  setUserAiExplanationPreference,
  getEffectiveAiExplanationSetting,
  getUserUiPreferences,
  updateUserUiPreferences,
  resolveEffectiveUiLanguage,
  resolveEffectiveAiLanguage,
  resolveEffectiveHidePosterRating,
  addBrowseFilterPreset,
  updateBrowseFilterPreset,
  deleteBrowseFilterPreset,
  type UserSettings,
  type UserAiExplanationSettings,
  type UserUiPreferences,
  type ViewMode,
  type PageViewModes,
  type SortField,
  type SortOrder,
  type BrowseSortPreference,
  type BrowseFilterPreset,
} from './lib/userSettings.js'

// Library Exclusions
export {
  getUserExcludedLibraries,
  setUserExcludedLibraries,
  getUserAccessibleLibraries,
  isLibraryExcluded,
  getApertureLibraryIds,
  toggleLibraryExclusion,
  type AccessibleLibrary,
} from './lib/libraryExclusions.js'

// Library scope: what one viewer may be shown
export {
  resolveLibraryScope,
  scopeHas,
  libraryIdsFromFolderAccess,
  libraryScopeSql,
  binderFor,
  loadConfiguredLibraries,
  getLibraryScopeForUser,
  getHouseholdLibraryScope,
  saveUserLibraryAccess,
  scopedAnnQuery,
  SCOPED_ANN_EF_SEARCH,
  scopedAnnSettings,
  type LibraryScope,
  type LibraryKind,
  type ConfiguredLibrary,
  type BindParam,
} from './lib/libraryScope.js'
export {
  loadRecommendationRecipients,
  RECOMMENDATION_RECIPIENT_SQL,
  type RecommendationRecipient,
} from './recommender/recipients.js'

// System Settings
export {
  getSystemSetting,
  setSystemSetting,
  getAllSystemSettings,
  // Setup wizard progress
  getSetupProgress,
  setSetupCurrentStep,
  markSetupStepCompleted,
  resetSetupProgress,
  isSetupComplete,
  markSetupComplete,
  type SetupStepId,
  type SetupProgress,
  getEmbeddingModel,
  setEmbeddingModel,
  EMBEDDING_MODELS,
  getTextGenerationModel,
  setTextGenerationModel,
  TEXT_GENERATION_MODELS,
  getChatAssistantModel,
  setChatAssistantModel,
  CHAT_ASSISTANT_MODELS,
  getMediaServerConfig,
  getMediaServerApiKey,
  setMediaServerConfig,
  testMediaServerConnection,
  isMediaServerConfigured,
  getMediaServerTypes,
  getAiRecsOutputConfig,
  setAiRecsOutputConfig,
  getOutputPathConfig,
  setOutputPathConfig,
  detectPathMappings,
  getAiExplanationConfig,
  setAiExplanationConfig,
  getEpisodeEmbeddingsEnabled,
  setEpisodeEmbeddingsEnabled,
  getSystemLanguageDefaults,
  setSystemLanguageDefaults,
  type SystemLanguageDefaults,
  getWatchingLibraryConfig,
  setWatchingLibraryConfig,
  getPosterDisplayConfig,
  setPosterDisplayConfig,
  DEFAULT_APP_NAME,
  APP_NAME_MAX_LENGTH,
  normalizeAppName,
  getAppName,
  setAppName,
  type ThemeColors,
  DEFAULT_THEME_COLORS,
  normalizeThemeColors,
  getThemeColors,
  setThemeColors,
  getLibraryTitleConfig,
  setLibraryTitleConfig,
  getOpenAIApiKey,
  setOpenAIApiKey,
  hasOpenAIApiKey,
  testOpenAIConnection,
  // TMDb settings
  getTMDbConfig,
  getTMDbApiKey,
  setTMDbConfig,
  testTMDbConnection,
  // OMDb settings
  getOMDbConfig,
  getOMDbApiKey,
  setOMDbConfig,
  testOMDbConnection,
  isOMDbPaidTier,
  // Studio logos settings
  getStreamingDiscoveryEnabled,
  setStreamingDiscoveryEnabled,
  getStreamingDiscoveryProviderStrips,
  setStreamingDiscoveryProviderStrips,
  // Channel/collection web-search expansion (scheduled)
  getChannelsWebExpandOnSchedule,
  setChannelsWebExpandOnSchedule,
  getGenreStripMovieIds,
  setGenreStripMovieIds,
  getGenreStripSeriesIds,
  setGenreStripSeriesIds,
  getGenreStripMovieRows,
  setGenreStripMovieRows,
  getGenreStripSeriesRows,
  setGenreStripSeriesRows,
  GENRE_STRIP_MAX_ROWS,
  GENRE_STRIP_MAX_GENRES_PER_ROW,
  GENRE_STRIP_MAX_EXCLUDE_GENRES_PER_ROW,
  GENRE_STRIP_DEFAULT_ROW_LIMIT,
  GENRE_STRIP_MIN_ROW_LIMIT,
  GENRE_STRIP_MAX_ROW_LIMIT,
  GENRE_STRIP_MAX_ROW_LABEL_LENGTH,
  validateGenreStripRows,
  clampGenreStripRowLimit,
  sanitizeGenreStripRowLabel,
  sanitizeGenreStripOriginCountry,
  sanitizeGenreStripYear,
  type GenreStripRowConfig,
  type SystemSetting,
  type EmbeddingModel,
  type TextGenerationModel,
  type TextGenerationModelInfo,
  type MediaServerConfig,
  type AiRecsOutputConfig,
  type OutputPathConfig,
  type AiExplanationConfig,
  type WatchingLibraryConfig,
  type PosterDisplayConfig,
  type LibraryTitleConfig,
  type ChatAssistantModel,
  type ChatAssistantModelInfo,
  type TMDbConfig,
  type OMDbConfig,
  // LLDAP settings
  getLldapConfig,
  setLldapConfig,
  getLldapAdminPassword,
  isLldapConfigured,
  type LldapConfig,
} from './settings/systemSettings.js'

export { validateServerUrl, InvalidServerUrlError } from './settings/validateServerUrl.js'

// Bitwarden Secrets Manager (credentials read from the operator's project)
export {
  refreshBitwardenSecrets,
  getBitwardenSecretsStatus,
  getBitwardenSecretNames,
  type SecretsStatus,
} from './secrets/bitwarden.js'
export {
  getSecretBindings,
  isCredentialLinked,
  bindSecret,
  unbindSecret,
  type SecretBinding,
  type BindSecretResult,
  type UnbindSecretResult,
} from './secrets/bindings.js'
export { BINDABLE_SECRETS, type BindableSecretId } from './secrets/rules.js'

// Top Picks
export {
  getTopPicksConfig,
  updateTopPicksConfig,
  updateTopPicksLastRefreshed,
  resetTopPicksConfig,
  getTopMovies,
  getTopSeries,
  getTopPicks,
  getTopPicksPreviewCounts,
  writeTopPicksMovies,
  writeTopPicksSeries,
  writeAllTopPicks,
  grantTopPicksAccessToAllUsers,
  getTopPicksLibraries,
  refreshTopPicks,
  getTopMoviesPreview,
  getTopSeriesPreview,
  runAutoRequestJob,
  type TopPicksConfig,
  type PopularMovie,
  type PopularSeries,
  type RefreshTopPicksResult,
  type TopPicksPreviewParams,
  type TopPicksPreviewResult,
  type PopularitySource,
  type HybridExternalSource,
  type PreviewItem,
  type PreviewResult,
} from './topPicks/index.js'

// Shows You Watch (DB list + media server favorites sync)
export {
  getUpcomingEpisodes,
  getUpcomingEpisodeForSeries,
  type UpcomingEpisode,
  reconcileWatchingFavoritesForUser,
  favoriteWatchingSeriesOnMediaServer,
  unfavoriteWatchingSeriesOnMediaServer,
  processWatchingFavoritesForAllUsers,
  type ReconcileWatchingFavoritesResult,
  getWatchStatusForUser,
  movieFinishedSql,
  seriesFinishedSql,
  type WatchStatusForUser,
  type SeriesWatchProgress,
  getHouseholdReach,
  type HouseholdReach,
} from './watching/index.js'

// Social layer: admin-managed connections and peer recommendations
export {
  avatarUrlFor,
  createUserConnection,
  removeUserConnection,
  listAllConnections,
  listVisibleConnections,
  getVisibleConnection,
  getVisibleConnectionIds,
  isVisibleConnection,
  SocialUserNotFoundError,
  assessRecipients,
  recommendItemToUsers,
  listInbox,
  countInbox,
  dismissRecommendation,
  listSent,
  countSent,
  displayNameSql,
  visibleConnectionsSql,
  type ConnectedUser,
  type ConnectionEnd,
  type ConnectionPair,
  type SocialMediaType,
  type SocialItemRef,
  type SocialRecommendationItem,
  type RecommendationGroup,
  type RecipientAssessment,
  type RecommendOutcome,
  type SentRecommendationItem,
  type SentGroup,
  type SentStatus,
  type SkipReason,
} from './social/index.js'

// Trakt Integration
export {
  getTraktConfig,
  setTraktConfig,
  getAuthorizationUrl,
  exchangeCodeForTokens,
  refreshTokens,
  getTraktUser,
  getTraktRatings,
  storeUserTraktTokens,
  getUserTraktTokens,
  disconnectTrakt,
  syncTraktRatings,
  isTraktConfigured,
  getUserTraktStatus,
  pushRatingToTrakt,
  removeRatingFromTrakt,
  type TraktConfig,
  type TraktTokens,
  type TraktUser,
  type TraktRating,
  type TraktSyncResult,
} from './trakt/index.js'

// Uploads
export {
  initUploads,
  uploadImage,
  getEffectiveImage,
  getEntityImages,
  deleteUserImage,
  deleteDefaultImage,
  getImageBuffer,
  getAbsolutePath,
  getUploadsDir,
  RECOMMENDED_DIMENSIONS,
  pushImageToMediaServer,
  deleteImageFromMediaServer,
  syncEntityImageToMediaServer,
  syncAllEntityImagesToMediaServer,
  syncLibraryTypeImage,
  type EntityType,
  type MediaImage,
  type UploadImageOptions,
  type ImageDimensions,
  type ImageSyncResult,
  type LibraryType,
} from './uploads/index.js'

// TMDb Integration
export {
  // Client utilities
  tmdbRequest,
  getImageUrl,
  findMovieByImdbId,
  findTVByImdbId,
  findTVByTvdbId,
  // Movie functions
  getMovieDetails,
  getMovieVideos,
  pickBestYoutubeTrailer,
  getMovieKeywords,
  getMovieCredits,
  getMovieEnrichmentData,
  getMovieEnrichmentByImdbId,
  getMovieEnrichmentByTmdbId,
  getMovieGenresList,
  getTVGenresList,
  getLocalizedGenreNames,
  getTmdbConfigurationCountries,
  // Series functions
  getTVDetails,
  getTVVideos,
  getTVKeywords,
  getTVCredits,
  getTVExternalIds,
  getSeriesEnrichmentData,
  getSeriesEnrichmentByImdbId,
  getSeriesEnrichmentByTmdbId,
  getSeriesEnrichmentByTvdbId,
  // Collection functions
  getCollectionDetails,
  getCollectionData,
  getCollectionsData,
  collectionDetailsToCollectionData,
  upsertCollectionCache,
  getCachedCollectionDataBatch,
  fetchCollectionDataAndCache,
  getCollectionDataCached,
  COLLECTION_CACHE_MAX_AGE_MS,
  classifyCollectionPart,
  type CollectionPartStatus,
  type ClassifiedCollectionPart,
  type SeerrMediaStatusLike,
  // Constants
  TMDB_IMAGE_BASE_URL,
  TMDB_API_BASE_URL,
  // Types
  type TMDbKeyword,
  type TMDbGenre,
  type TmdbConfigurationCountry,
  type TMDbCrewMember,
  type TMDbCastMember,
  type TMDbCollection,
  type TMDbCollectionDetails,
  type TMDbCollectionPart,
  type TMDbMovieDetails,
  type TMDbVideo,
  type TMDbVideosResponse,
  type TMDbMovieKeywordsResponse,
  type TMDbMovieCreditsResponse,
  type TMDbTVDetails,
  type TMDbTVKeywordsResponse,
  type TMDbTVCreditsResponse,
  type MovieEnrichmentData,
  type SeriesEnrichmentData,
  type CollectionData,
  type TMDbImageSize,
  // Person
  normalizePersonNameKey,
  searchPersonByName,
  getPersonCombinedCredits,
  resolveTmdbPersonProfileImageUrl,
  resolveTmdbPersonId,
  getCachedOrFetchCombinedCredits,
  getCachedOrFetchPersonDetails,
  forgetPersonDetails,
  isPersonRefreshing,
  settlePersonRefresh,
  loadPersonCacheStates,
  PERSON_VIEW_RECHECK_MS,
  PERSON_DATA_MAX_AGE_MS,
  personDataDue,
  type PersonCacheMode,
  type PersonCacheOptions,
  type PersonCacheState,
  readTmdbPersonDetails,
  tmdbDate,
  type TmdbPersonDetails,
  type TmdbPersonSearchResult,
  type TmdbCombinedCreditsResponse,
  type TmdbCombinedCreditEntry,
  type ResolveTmdbPersonProfileResult,
} from './tmdb/index.js'

// OMDb Integration
export {
  // Client
  omdbRequest,
  // Failure classification
  OmdbRequestError,
  classifyOmdbFailure,
  isGlobalOmdbFailure,
  isRetryableOmdbFailure,
  type OmdbFailureKind,
  // Ratings functions
  extractRatingsData,
  getRatingsData,
  getRatingsDataBatch,
  getOMDbData,
  // Constants
  OMDB_API_BASE_URL,
  // Types
  type OMDbRating,
  type OMDbMovieResponse,
  type RatingsData,
} from './omdb/index.js'

// Enrichment
export {
  enrichMetadata,
  getEnrichmentStats,
  clearEnrichmentData,
  getEnrichmentVersionStatus,
  // Run tracking (for crash recovery)
  detectInterruptedEnrichmentRuns,
  getLastEnrichmentRun,
  getIncompleteEnrichmentRun,
  clearInterruptedEnrichmentRun,
} from './enrichment/index.js'

// Studio Logo Enrichment
export {
  enrichStudioLogos,
  getStudioLogoStats,
  populateStudiosFromMedia,
  getStudioByName,
  resolveStudioLogo,
  getStudioLogos,
  studioLogoColumns,
  type StudioLogoRow,
} from './enrichment/studioLogos.js'
export { unlistedStudioLogo } from './enrichment/studioLogoMatch.js'
export type { StudioLogo, StudioLogoKind } from './enrichment/studioLogoMatch.js'

// Backup
export {
  getBackupConfig,
  setBackupConfig,
  updateLastBackupInfo,
  createBackup,
  restoreBackup,
  listBackups,
  deleteBackup,
  pruneOldBackups,
  validateBackup,
  getBackupPath,
  formatBytes,
  cancelBackupProcess,
  checkDatabaseClientCompatibility,
  isDatabaseRestoring,
  isRestoreInProgress,
  restoreInTransaction,
  uploadedBackupFilename,
  UPLOAD_TYPE_ERROR,
  BACKUP_UPLOAD_MAX_BYTES,
  backupUploadTooLargeMessage,
  BackupUploadTooLargeError,
  writeBackupUpload,
  type BackupConfig,
  type BackupInfo,
  type BackupResult,
  type RestoreResult,
  type DatabaseClientCompatibility,
  type DatabaseClientStatus,
} from './backup/index.js'

// Maintenance
export {
  scanMissingPosters,
  repairPosters,
  repairPostersAsync,
  type MissingPosterItem,
  type RepairResult,
  type ScanResult,
  type RepairProgress,
  cleanupExpiredAuthState,
  type AuthCleanupResult,
} from './maintenance/index.js'

// API Error Handling
export {
  // Types
  type ErrorType,
  type ErrorSeverity,
  type ApiErrorDefinition,
  type ParsedApiError,
  type ApiErrorRecord,
  // Handler functions
  parseApiError,
  toApiErrorRecord,
  shouldAutoRetry,
  getRetryDelay,
  // Database functions
  logApiError,
  getActiveApiErrors,
  getActiveErrorsByProvider,
  getLatestErrorByProvider,
  dismissApiError,
  dismissErrorsByProvider,
  dismissResolvedErrors,
  cleanupOldErrors,
  hasRecentSimilarError,
  getErrorSummary,
  // Error constants
  OPENAI_ERRORS,
  OPENAI_ERROR_PATTERNS,
  TMDB_ERRORS,
  TMDB_HTTP_TO_STATUS,
  TRAKT_ERRORS,
  MDBLIST_ERRORS,
  OMDB_ERRORS,
  OMDB_ERROR_MESSAGES,
  LLDAP_ERRORS,
} from './errors/index.js'

// Similarity
export {
  getSimilarMovies,
  getSimilarSeries,
  getRelatedTitles,
  ORDERED_SEARCH_LIMIT,
  getSimilarWithDepth,
  getGraphForSource,
  semanticSearch,
  buildGraphFromSemanticSearch,
  computeConnectionReasons,
  getPrimaryConnectionType,
  validateConnection,
  getValidationCacheStats,
  CONNECTION_COLORS,
  clampGraphCount,
  MAX_GRAPH_DEPTH,
  MAX_GRAPH_LIMIT,
  type SimilarityItem,
  type SimilarityConnection,
  type SimilarityResult,
  type GraphNode,
  type GraphEdge,
  type GraphData,
  type GraphSource,
  type SimilarityOptions,
  type SimilarityPreferences,
  type SemanticSearchOptions,
  type SemanticSearchResult,
  type ConnectionType,
  type ConnectionReason,
  type ConnectionValidation,
} from './similarity/index.js'

// MDBList Integration
export {
  // Configuration
  getMDBListConfig,
  getMDBListApiKey,
  setMDBListConfig,
  isMDBListSupporterTier,
  isMDBListConfigured,
  testMDBListConnection,
  // Lists API
  getTopLists,
  searchLists,
  getListInfo,
  getListItems,
  getListItemCounts,
  getMyLists,
  // Media Info API
  getMediaInfoByImdb,
  getMediaInfoByTmdb,
  getMediaInfoByTvdb,
  getMediaInfoBatch,
  // Helpers
  extractEnrichmentData,
  // Enrichment Job
  enrichMDBListMetadata,
  getMDBListEnrichmentStats,
  clearMDBListEnrichmentData,
  enrichSingleItem,
  // Types
  type MDBListConfig,
  type MDBListUserInfo,
  type MDBListMediaInfo,
  type MDBListItem,
  type MDBListListInfo,
  type MDBListSearchResult,
  type ListItemCounts,
  type MDBListEnrichmentData,
  type MDBListRating,
  type MDBListStream,
  type MDBListWatchProvider,
  type MDBListKeyword,
  // Constants
  MDBLIST_API_BASE_URL,
  MDBLIST_BATCH_SIZE,
  MDBLIST_SORT_OPTIONS,
  // Types
  type MDBListSortOption,
} from './mdblist/index.js'

// LLDAP Integration
export {
  authenticateLldap,
  fetchLldapUserEmails,
  fetchLldapDirectory,
  testLldapConnection,
  syncLldapEmails,
  directoryUsernameKey,
  lldapEmailState,
  LLDAP_REQUEST_TIMEOUT_MS,
  type LldapDirectoryUser,
  type LldapEmailState,
  type SyncLldapEmailsResult,
} from './lldap/index.js'

// Outgoing email (SMTP)
export * from './email/index.js'

// Newsletters (admin-written email to send groups)
export * from './newsletter/index.js'

// Graph Playlists
export {
  // AI generation
  generateGraphPlaylistName,
  generateGraphPlaylistDescription,
  // Playlist operations
  createGraphPlaylist,
  getGraphPlaylists,
  getGraphPlaylist,
  deleteGraphPlaylist,
  getGraphPlaylistItems,
  // Types
  type GraphPlaylist,
  type CreateGraphPlaylistInput,
  type PlaylistChatContext,
} from './graphPlaylists/index.js'

// User Favorites
export {
  setFavoritesForUser,
  getFavoriteStatusForUser,
  getFavoriteStatusesForUser,
  type SetFavoritesResult,
  type FavoriteStatusesResult,
} from './favorites/index.js'

// Seerr Integration
export {
  // Configuration
  getSeerrConfig,
  setSeerrConfig,
  isSeerrConfigured,
  testSeerrConnection,
  // Search & Media Info
  searchContent as seerrSearchContent,
  getMovieDetails as getSeerrMovieDetails,
  getTVDetails as getSeerrTVDetails,
  getMediaStatus as getSeerrMediaStatus,
  getTitleRequests as getSeerrTitleRequests,
  listAllSeerrUsers,
  matchApertureProfileToSeerrUser,
  resolveSeerrUserMatch,
  resolveSeerrUserIdForProfile,
  seerrUserExists,
  // Request Management
  createRequest as createSeerrRequest,
  updateRequestStatus as updateSeerrRequestStatus,
  // Issues
  createIssue as createSeerrIssue,
  listIssues as listSeerrIssues,
  getIssue as getSeerrIssue,
  createIssueComment as createSeerrIssueComment,
  getRequest as getSeerrRequest,
  getRequestStatus as getSeerrRequestStatus,
  lookupRequestStatus as lookupSeerrRequestStatus,
  deleteRequest as deleteSeerrRequest,
  // Batch Operations
  batchGetMediaStatus as batchGetSeerrMediaStatus,
  listRadarrServers,
  getRadarrServerDetails,
  listSonarrServers,
  getSonarrServerDetails,
  // Types
  type SeerrConfig,
  type SeerrCallResult,
  type SeerrActAs,
  type SeerrLiveRequestStatus,
  type SeerrRequestLookup,
  type SeerrIssue,
  type SeerrIssueComment,
  type SeerrIssueListResponse,
  type SeerrIssueTypeCode,
  type SeerrIssueStatusCode,
  type SeerrCreateIssueBody,
  type SeerrUser,
  type ApertureUserProfileForSeerr,
  type SeerrMediaInfo,
  type SeerrSearchResult,
  type SeerrSearchItem,
  type SeerrMovieDetails,
  type SeerrTVDetails,
  type SeerrSeason,
  type SeerrMediaStatus,
  type SeerrRequestStatus,
  type SeerrRequestBody,
  type SeerrRequestResponse,
  type SeerrMediaRequest,
  type SeerrCreateRequestOptions,
  type SeerrRadarrServerSummary,
  type SeerrSonarrServerSummary,
  type SeerrRadarrServerDetailsResponse,
  type SeerrSonarrServerDetailsResponse,
  type SeerrServiceProfile,
  type SeerrRootFolder,
  type SeerrLanguageProfile,
  getMediaStatusLabel,
  getRequestStatusLabel,
  SEERR_MEDIA_STATUS,
  SEERR_REQUEST_STATUS,
  // Sending requests, and settling one whose answer was lost
  withSeerrRequestLock,
  isSeerrRequestInFlight,
  settleUnconfirmedRequestsFor,
  recordSeerrAnswer,
  settleListedRequests,
  UNCONFIRMED_REQUEST_MESSAGE,
  type SeerrSubmission,
} from './seerr/index.js'

// Discovery (Missing Content Suggestions)
export {
  // Pipeline
  generateDiscoveryForUser,
  generateDiscoveryForAllUsers,
  regenerateUserDiscovery,
  getDiscoveryEnabledUsers,
  // Sources
  fetchFilteredCandidates,
  fetchGenreStripDiscoverCandidates,
  hasDiscoverySources,
  // Filter
  filterCandidates,
  getCandidateExclusionTmdbIds,
  // Configuration
  getDiscoveryConfig,
  setDiscoveryConfig,
  sanitizeDiscoveryConfig,
  DISCOVERY_CONFIG_BOUNDS,
  // Reconciliation
  reconcileDiscoveryRequests,
  resolveRequestStatus,
  restoreKeepsStatusStamp,
  planLiveRecord,
  recordLiveRequestStatus,
  type RecordedRequestStatus,
  // Requests list
  REQUEST_STATUS_GROUPS,
  REQUEST_SORTS,
  isRequestStatusGroup,
  isRequestSort,
  statusGroupKey,
  pageNeedsReread,
  type RequestStatusGroup,
  type StatusMove,
  type RequestSort,
  // Candidate embeddings
  getCandidateEmbeddings,
  buildCandidateCanonicalText,
  clearOrphanedCandidateEmbeddings,
  // Scorer
  scoreCandidates,
  popularityScoresBySource,
  tasteSimilarityRanks,
  SOURCE_TERM_WEIGHT,
  // Genre strip ordering
  orderGenreStripRowsByTaste,
  genreStripRowAffinity,
  // Blend diagnostics
  getDiscoveryBlendDiagnostics,
  configuredBlendShares,
  realisedBlendShares,
  // Storage
  createDiscoveryRun,
  updateDiscoveryRunStats,
  finalizeDiscoveryRun,
  getLatestDiscoveryRun,
  storeDiscoveryCandidates,
  getDiscoveryCandidates,
  getDiscoveryCandidateCount,
  clearDiscoveryCandidates,
  createDiscoveryRequest,
  updateDiscoveryRequestStatus,
  getDiscoveryRequests,
  countDiscoveryRequests,
  hasExistingRequest,
  // Types
  type MediaType,
  type DiscoverySource,
  type DiscoveryRunStatus,
  type DiscoveryRequestStatus,
  type DiscoveryRequestSource,
  type DiscoveryCandidate,
  type DiscoveryRun,
  type DiscoveryRequest,
  type DiscoveryUser,
  type DiscoveryConfig,
  type DiscoveryFilterOptions,
  type RawCandidate,
  type ScoredCandidate,
  type DiscoveryPipelineResult,
  type DynamicFetchFilters,
  type GenreStripDiscoverFilters,
  DEFAULT_DISCOVERY_CONFIG,
  // Browse people list
  listPeopleForBrowse,
  type PersonBrowseRow,
  type ListPeopleBrowseOptions,
  type ListPeopleBrowseResult,
  // Person TMDb credits gap + portrait push helper
  getPersonCreditsGap,
  flattenCombinedCredits,
  flattenCombinedCreditsWithRoles,
  creditsRoleKindFromEntry,
  formatCreditsGapGroupLabel,
  findPersonMediaServerItemIdForName,
  type PersonCreditsGapOptions,
  type PersonCreditsGapRow,
  type PersonCreditsGapResult,
  type PersonCreditsGapGroup,
  type CreditsRoleKind,
  // TMDb credits by title, and whether TMDb's person is the library's
  tmdbCreditsByTitle,
  tmdbPersonAgreesWithLibrary,
  tmdbTitleKey,
  type TmdbTitleCredit,
  type TmdbCreditMedia,
  type LibraryTitleRef,
  // Whether a title credits a person by name, in any role
  creditedNameSql,
  CREDITED_NAME_COLUMNS,
  // Media server person metadata (bio, birth/death, birthplace)
  getPersonMediaServerDetails,
  personMediaServerDetailsDue,
  type PersonMediaServerDetails,
} from './discover/index.js'

// JustWatch streaming charts (Discovery expansion)
export {
  fetchPopularTitles,
  fetchSearchTitles,
  fetchProviders,
  normalizeJwNode,
  parsePopularEdges,
  parseSearchEdges,
  parseProvidersResponse,
  attachLibraryMatch,
  attachTmdbPosterPaths,
  sortStreamingRowsForDiscovery,
  getCachedPayload,
  setCachedPayload,
  buildCacheKey,
  streamingCacheTtlMs,
  loadCachedOrFetch,
  type JustWatchStreamingRow,
  type JustWatchProviderOption,
  type JwTitleNode,
  PARTNER_PROVIDER_TERMS_US,
  type PartnerProviderTerm,
} from './justwatch/index.js'

// Gap analysis (movie collection completeness vs library)
export {
  runLibraryGapAnalysis,
  getLatestCompletedGapRun,
  getActiveRunningGapRun,
  getFailedGapRun,
  closeInterruptedGapRuns,
  getDistinctMovieCollectionIds,
  getLibraryMovieTmdbIdSet,
  getMovieTmdbIdsWithActiveDiscoveryRequest,
  isReleasedReleaseDate,
  listGapResults,
  getGapCollectionSummaries,
  getGapCollectionParts,
  type GapAnalysisRun,
  type GapAnalysisRunStatus,
  type GapAnalysisResultRow,
  type GapResult,
  type GapCollectionSummary,
  type GapCollectionPart,
  type SeerrStatus as GapSeerrStatus,
  type ListGapResultsOptions,
  type GapResultsSortBy,
  type GapResultsSortDir,
} from './gap-analysis/index.js'

// Gap analysis (aired TV seasons vs the episodes the library holds)
export {
  runSeriesGapAnalysis,
  getLatestCompletedSeriesGapRun,
  getActiveSeriesGapRun,
  getFailedSeriesGapRun,
  closeInterruptedSeriesGapRuns,
  getSeriesGapPrerequisites,
  countEpisodesChangedSince,
  getActiveSeriesRequests,
  listSeriesGapShows,
  type SeriesGapRun,
  type SeriesGapScanResult,
} from './gap-analysis/series.js'
export {
  readRequestedSeasons,
  seasonsStillToRequest,
  type SeriesGapShow,
  type SeriesGapSeason,
  type SeasonStanding,
} from './gap-analysis/seriesRules.js'

// Taste Profile System
export {
  // Profile retrieval and storage
  getUserTasteProfile,
  getStoredProfile,
  getUserTasteData,
  storeTasteProfile,
  updateProfileSettings,
  invalidateProfile,
  isProfileStale,
  // The stored taste centroid Discovery scores against (one row, F-206)
  getStoredTasteCentroid,
  storeTasteCentroid,
  type StoredTasteCentroid,
  // Franchise preferences
  getUserFranchisePreferences,
  setFranchisePreference,
  setFranchisePreferences,
  bulkUpdateFranchisePreferences,
  getFranchiseAffinity,
  getFranchiseAffinityMap,
  // Genre weights
  getUserGenreWeights,
  setGenreWeight,
  setGenreWeights,
  bulkUpdateGenreWeights,
  getGenreAffinity,
  buildGenreWeightMap,
  genreAffinityFromWeights,
  // Custom interests
  getUserCustomInterests,
  addCustomInterest,
  removeCustomInterest,
  updateCustomInterestEmbedding,
  // Delete functions
  deleteFranchisePreference,
  deleteGenreWeight,
  // Types
  type TasteProfile,
  type FranchisePreference,
  type GenreWeight,
  type CustomInterest,
  type UserTasteData,
  type ProfileBuildOptions,
  type ProfileUpdateResult,
  type WatchedItem as TasteProfileWatchedItem,
  REFRESH_INTERVAL_OPTIONS,
  DEFAULT_REFRESH_INTERVAL_DAYS,
  MIN_FRANCHISE_ITEMS_OPTIONS,
  DEFAULT_MIN_FRANCHISE_ITEMS,
  MIN_FRANCHISE_SIZE_OPTIONS,
  DEFAULT_MIN_FRANCHISE_SIZE,
} from './taste-profile/index.js'

export {
  // Franchise detection
  detectFranchiseFromTitle,
  detectAndUpdateFranchises,
  getItemFranchise,
  getItemFranchises,
  // Genre detection
  detectAndUpdateGenres,
} from './taste-profile/franchise.js'

export {
  // Profile building
  buildTasteProfile,
  calculateEngagementWeight,
  type TasteProfileBuild,
} from './taste-profile/builder.js'

export {
  // What a favourite flag means: bookmark, unsettled watch, settled favourite (F-201)
  favoriteStanding,
  titlesPlayedAfter,
  BOOKMARK_WEIGHT,
  FAVORITE_BONUS,
  FAVORITE_SETTLED_TITLES,
  FAVORITE_SETTLED_DAYS,
  type FavoriteStanding,
  type FavoriteFacts,
} from './taste-profile/favoriteStanding.js'

export {
  // The author term: a director/creator the viewer keeps finishing (F-202)
  DEFAULT_AUTHOR_WEIGHT,
  MAX_AUTHOR_WEIGHT,
  AUTHOR_FULL_AT,
  readAuthorMatch,
  type StoredAuthorMatch,
} from './recommender/shared/authorAffinity.js'
export {
  // The liked-titles term: films high on the lists of films the viewer liked (F-236)
  DEFAULT_LIKED_WEIGHT,
  MAX_LIKED_WEIGHT,
  readLikedMatch,
  type StoredLikedMatch,
} from './recommender/shared/likedLists.js'
export { loadLikedTitleRows } from './recommender/likedListsLoad.js'
export {
  // The titles an author tie names, resolved on read (insights route)
  loadAuthorTitleRows,
  type TitleRow,
} from './recommender/authorRecord.js'

export {
  // Admin-wide profile rebuild (jobs executor)
  rebuildAllTasteProfiles,
  type RebuildAllTasteProfilesResult,
} from './taste-profile/rebuildAll.js'

export {
  // Offline evaluation of the retrieval half (jobs executor). A floor check and
  // a neighbour dump, never a tuning target -- see evaluation/metrics.ts.
  runEvaluation,
  DEFAULT_RELEVANCE_WEIGHTS,
  SKEPTICAL_RELEVANCE_WEIGHTS,
  type EmbeddingSetRef,
  type EvaluationOptions,
  type EvaluationReport,
  type EvaluationVariant,
  // Seed titles for the neighbour dump. The default (most-watched) is exactly
  // where two embedding spaces agree, so choosing them is what makes the
  // primary instrument able to answer a comparison at all.
  EVALUATION_SEED_SETTING,
  getEvaluationSeedTitles,
  parseSeedTitles,
  setEvaluationSeedTitles,
  suggestSeedTitles,
  resolveSeedIds,
  type SeedSuggestion,
  // Archived results. The job log is trimmed from the middle, which is exactly
  // where a two-set comparison lives, so the figures are kept in a table and
  // exported as CSV rather than read back out of a console.
  evaluationMetricsCsv,
  evaluationNeighboursCsv,
  listEvaluationRuns,
  saveEvaluationReport,
  type EvaluationRunSummary,
} from './evaluation/index.js'

export {
  shouldRegenerateRecommendations,
  pruneOldRecommendationRuns,
  DEFAULT_GATE_THRESHOLDS,
  RECOMMENDATION_RUNS_TO_KEEP,
  type GateThresholds,
  type RegenerationDecision,
} from './recommender/activityGate.js'

// The watch-history predicates. Exported because the question "what counts as
// watched" is asked far more often in the HTTP layer than in core -- every
// count, filter and badge the API serves asks it -- and answering it inline
// there is what let a favorited-but-unplayed title read as watched in about
// fifteen places. Pinned by recommender/watchHistoryCallSites.test.ts, which
// scans apps/api as well as core.
export {
  WATCH_HISTORY_PLAYED_SQL,
  WATCH_HISTORY_TASTE_SQL,
  WATCH_HISTORY_EXCLUDABLE_SQL,
} from './recommender/watchedExclusion.js'

// The centroid math (taste-profile/tasteCentroid.ts) is not barrel-exported:
// it is consumed solely within packages/core, matching the precedent of
// recommender/shared/scoring.ts's calculateBaseScore/applyPreferenceAdjustment.

// Custom-interest match types only, same reasoning as the centroid math above --
// the slot math itself (computeReservedInterestSlots, pickInterestSlotFillers)
// is consumed solely by the two recommendation pipelines inside core.
export {
  type InterestMatch,
  type InterestCandidateMatch,
  type InterestMatchIndex,
} from './recommender/shared/interestSlots.js'

// The bounds of the novelty response curve, exported for exactly one reason:
// the insights route hands them to the client so it can draw a discovery bar
// on the range the score can actually occupy. The curve floors at
// NOVELTY_ALIEN_FLOOR, so a bar drawn on 0-100 sits half full at its minimum
// and looks like a measurement rather than the bottom of a band. The web app
// never imports @aperture/core, and duplicating the numbers there would let
// them drift the moment the curve is retuned.
// blendWeightShares rides along for the same reason: the panel has to state
// the multipliers it used, and the equal-thirds fallback for a zero total is a
// branch of calculateBaseScore, not a UI decision. The rating score curve and
// its inverse ride along so the panel can say which rating a stored Quality
// score was computed from (apps/api lib/qualityBasis.ts).
export {
  NOVELTY_ALIEN_FLOOR,
  NOVELTY_PEAK,
  blendWeightShares,
  noveltyCounted,
  calculateRatingScore,
  ratingFromScore,
} from './recommender/shared/scoring.js'

// Same reasoning one more time: storeEvidence keeps the three nearest watched
// titles with no distance floor, so "the best available" and "a good match"
// arrive identical and the panel used to call both of them the reason. The
// threshold that separates them is a raw cosine measured on a real library and
// belongs beside the query that produced it, not in the web bundle.
export {
  EVIDENCE_CAUSAL_MIN_COSINE,
  EVIDENCE_THRESHOLD_EMBEDDING_SET,
  EVIDENCE_JUDGMENT_MIN_YES,
  hasCausalEvidence,
  evidenceSupportsCause,
  type EvidenceVerdictRow,
} from './recommender/evidenceStrength.js'

// Where a taste-twin pick stood on its own score, stored on twinMatch. The
// insights routes read it to decide the banner's copy server-side.
export {
  readOwnStanding,
  storedOwnTasteLeads,
  twinLeadsWithOwnTaste,
  twinStandingBand,
  type OwnStanding,
  type TwinStandingBand,
} from './recommender/shared/explanationPrompt.js'

// Whether a title's own genres/keywords say an interest the viewer typed. The
// insights routes check an older interest pick on read with it.
export {
  matchInterestEvidence,
  readInterestEvidence,
  type InterestEvidence,
  type InterestTitleFacts,
} from './recommender/shared/interestEvidence.js'

// What a taste-twin pick shows beside it: titles both viewers watched, nearest
// to the pick, stored with their similarities. The API mirrors the order
// marker in its pure lib/scoreBreakdown.ts.
export {
  TWIN_SHARED_ORDER_NEAREST,
  SERIES_SHARED_MIN_COMPLETION,
  findNearestSharedTitles,
  type NearSharedTitle,
  type TwinPickRef,
} from './recommender/twinNearShared.js'

// One OpenRouter upstream per language role (ProviderConfig.providerOnly).
export { resolveUpstreamPin, upstreamPinProblem, type UpstreamOption } from './lib/upstreamPin.js'

// The optional decision model that can judge that evidence instead of the
// cosine bar. Off by default; every failure falls back to the bar above.
export {
  getDecisionModelConfig,
  setDecisionModelConfig,
  checkDecisionModelReadiness,
  listDecisionModels,
  decisionRequestsToday,
  heldOutDecisionModels,
  type DecisionModelCatalog,
  type DecisionModelOption,
  type DecisionModelReadiness,
} from './lib/decisionModel.js'
export {
  DEFAULT_DECISION_MODEL_CONFIG,
  DECISION_MODEL_SOURCES,
  DECISION_TIMEOUT_MIN_MS,
  DECISION_TIMEOUT_MAX_MS,
  DECISION_CONCURRENCY_MIN,
  DECISION_CONCURRENCY_MAX,
  DECISION_PER_MINUTE_MAX,
  DECISION_PER_DAY_MAX,
  isDecisionModelSource,
  sanitizeDecisionModelConfig,
  systemOneUrl,
  sourceWeedingState,
  sourceWeedingStatus,
  sourceWeedingLogLine,
  type DecisionModelConfig,
  type DecisionModelSource,
  type SourceWeedingState,
  type SourceWeedingStatus,
} from './lib/decisionModelRules.js'
export {
  judgeRunEvidence,
  testEvidenceJudge,
  getEvidenceJudgmentStats,
  clearEvidenceJudgments,
  type EvidenceJudgmentOutcome,
  type EvidenceJudgeTestResult,
  type EvidenceJudgmentStats,
} from './recommender/judgeEvidence.js'
// Labelling live evidence: the pairs the three judges disagree on, judged blind.
export {
  getLabellingQueue,
  setEvidenceLabel,
  isLabellingFilter,
  LABELLING_FILTERS,
  type LabellingFilter,
  type LabellingItem,
  type LabellingQueue,
} from './recommender/evidenceLabels.js'
export {
  isEvidenceLabel,
  isLabellingMediaType,
  EVIDENCE_LABELS,
  type EvidenceLabel,
  type LabellingMediaType,
} from './recommender/evidenceLabelling.js'
// Checking the written explanations with the decision model (shadow only),
// and the operator's accept/reject labels that measure the checks.
export {
  checkRecommendationExplanations,
  getExplanationQueue,
  setExplanationLabel,
  isExplanationFilter,
  ExplanationNotFoundError,
  CHECK_EXPLANATIONS_JOB,
  EXPLANATION_FILTERS,
  type ExplanationFilter,
  type ExplanationItem,
  type ExplanationQueue,
  type ExplanationCheckRunResult,
} from './recommender/explanationChecks.js'
export {
  isExplanationLabel,
  EXPLANATION_CHECKS,
  EXPLANATION_LABELS,
  type ExplanationCheckId,
  type ExplanationLabel,
} from './recommender/explanationCheck.js'
// The labelled-pair benchmark: model vs threshold, on this library, read-only.
export { runEvidenceBenchmark, type EvidenceBenchmarkResult } from './recommender/evidenceBenchmark.js'
export {
  BENCHMARK_PAIRS,
  scoreBenchmark,
  type BenchmarkPair,
  type BenchmarkPairResult,
  type BenchmarkScore,
  type BenchmarkLabel,
} from './recommender/evidenceBenchmarkPairs.js'

// And because that cosine only means something relative to the model that
// produced it, the boot check that notices the two have parted company.
export {
  checkEvidenceThresholdProvenance,
  compareEvidenceThresholdSet,
  type EvidenceThresholdProvenance,
} from './recommender/evidenceThresholdProvenance.js'

// Mean-centred embeddings. The job needs the refresh; nothing outside core
// needs to reason about spaces, which is the point of storing the centred
// vectors rather than subtracting a mean at each call site.
export {
  isCenteringReady,
  refreshCenteredEmbeddings,
  type EmbeddingSpace,
} from './recommender/centering.js'

// User Algorithm Settings
export {
  getUserAlgorithmSettings,
  setUserAlgorithmSettings,
  resetUserAlgorithmSettings,
  getEffectiveAlgorithmConfig,
  normalizeWeights,
  getAdminDefaultConfig,
  type UserAlgorithmSettings,
  type UserAlgorithmWeights,
} from './lib/userAlgorithmSettings.js'

// User Sync
export {
  syncUsersFromMediaServer,
  type SyncUsersResult,
} from './users/sync.js'

// Account drift (media server, LLDAP and Aperture compared)
export {
  buildAccountDrift,
  DRIFT_FINDINGS,
  DRIFT_FINDING_SEVERITY,
  type DriftApertureAccount,
  type DriftFinding,
  type DriftFindingId,
  type DriftInput,
  type DriftLldapAccount,
  type DriftMediaServerAccount,
  type DriftRow,
  type DriftRowStatus,
  type DriftSeverity,
  type DriftSummary,
} from './users/accountDrift.js'
export { loadAccountDriftReport, type AccountDriftReport, type DriftSource } from './users/accountDriftReport.js'
export {
  accountsGoneFromMediaServer,
  type GoneDecision,
  type GoneRefusal,
  type LinkedAccount,
} from './users/providerPresence.js'

// API Keys
export {
  createApiKey,
  validateApiKey,
  listApiKeys,
  listAllApiKeys,
  getApiKey,
  revokeApiKey,
  deleteApiKey,
  updateApiKey,
  deleteAllUserApiKeys,
  isApiKeyExpired,
  isApiKeyRevoked,
  getApiKeyStatus,
  EXPIRATION_OPTIONS,
  type ApiKey,
  type ApiKeyWithUser,
  type CreateApiKeyResult,
} from './apiKeys.js'

// What an API key may do with its account. A scope only ever narrows.
export {
  API_KEY_SCOPES,
  DEFAULT_API_KEY_SCOPES,
  LEGACY_API_KEY_SCOPES,
  describeApiKeyScopes,
  isApiKeyScope,
  keyAllowsAdmin,
  keyAllowsWrite,
  normalizeApiKeyScopes,
  type ApiKeyScope,
} from './apiKeyScopes.js'

// Permission audit trail: what changed, who changed it, when.
export {
  AUDITED_USER_PERMISSIONS,
  PERMISSION_AUDIT_COLUMNS,
  SYSTEM_ACTORS,
  auditUserPermissions,
  diffApiKeyScopes,
  diffUserPermissions,
  getPermissionHistory,
  readUserPermissions,
  recordPermissionChanges,
  type AuditedUserPermission,
  type PermissionActor,
  type PermissionChange,
  type PermissionChangeRecord,
  type PermissionSubject,
  type UserPermissionSnapshot,
} from './permissionAudit.js'

// i18n Overrides
export {
  getOverridesForLocale,
  getOverridesTreeForLocale,
  mergeFileAndDbOverrides,
  listAllOverrides,
  upsertOverride,
  bulkUpsertOverrides,
  isValidOverrideKey,
  type I18nOverrideRow,
  type BulkOverrideInput,
  type BulkOverrideResult,
} from './i18nOverrides.js'

// Per-title analysis from retrieved sources (title-scoped, cached forever —
// see ./analysis; retrieval is the self-hosted fastCRW client in ./lib/crw.ts)
export {
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_STALE_BELOW,
  BENCH_PROMPT_VARIANTS,
  BENCH_PROMPT_VERSIONS,
  libraryVariantFor,
  DRAFT_PROMPT_VERSION,
  buildAnalysisPrompt,
  buildAnalysisQuery,
  RETRIEVAL_TERM,
  parseAnalysisResponse,
  parseParagraphMap,
  selectMappedParagraphs,
  splitAnalysisParagraphs,
  buildAnalysisSegments,
  linkAnalysisSegments,
  loadAnalysisTitlePeople,
  analysisLinkedPeople,
  type AnalysisLinkedPeople,
  type AnalysisTitlePeople,
  type LinkedAnalysis,
  type LinkedAnalysisSegment,
  type PersonLink,
  loadAnalysisMentions,
  linkAnalysisMentions,
  mentionsRoleLabel,
  type MentionsRole,
  DEFAULT_MAX_MENTION_TITLES_PER_RUN,
  type AnalysisLink,
  type StripItem,
  type VisibleMention,
  type MentionsJobOptions,
  type MentionsJobResult,
  GROUNDING_QUESTIONS,
  GROUNDING_SEGMENT_CHARS,
  formatAnalysisGrounding,
  loadAnalysisGrounding,
  selectAnalysisGrounding,
  startComparison,
  replayComparison,
  getComparisonRun,
  listComparisonRuns,
  deleteComparisonRun,
  cancelComparison,
  isComparisonRunning,
  MAX_COMPARISON_MODELS,
  startManualComparison,
  exportManualComparison,
  importManualComparison,
  MANUAL_PROVIDER,
  MANUAL_AWAITING,
  MAX_MANUAL_LABELS,
  renderComparisonReport,
  decideAnalysisFloor,
  budgetSources,
  isListingDomain,
  NamesakeSourcesError,
  analyseTitle,
  getStoredAnalysis,
  isAnalysisStale,
  loadAnalysisSubject,
  countPendingAnalysis,
  selectPendingTitles,
  generateTitleAnalyses,
  getAnalysisStatus,
  getRetrievalMode,
  setRetrievalMode,
  isRetrievalMode,
  checkModeReadiness,
  DEFAULT_MAX_TITLES_PER_RUN,
  DEFAULT_RETRIEVAL_MODE,
  type RetrievalMode,
  type ModeReadiness,
  type AnalysisQuestionId,
  type AnalysisSource,
  type AnalysisSubject,
  type ParagraphMap,
  type ParagraphMapEntry,
  type AnalysisSegment,
  type AnalysisGroundingPart,
  type ComparisonModelRequest,
  type StartManualComparisonOptions,
  type ManualImportSummary,
  type ManualExportLine,
  startOffsiteBatch,
  stopOffsiteBatch,
  listOffsiteBatches,
  getOffsiteBatch,
  exportOffsiteBatch,
  closeOffsiteBatch,
  deleteOffsiteBatch,
  importOffsiteResults,
  OFFSITE_BATCH_DEFAULT_SIZE,
  OFFSITE_BATCH_MAX_SIZE,
  OFFSITE_RESERVATION_DAYS,
  OFFSITE_FORMAT,
  OFFSITE_RUNNER_FILE_NAME,
  OFFSITE_RUNNER_SCRIPT,
  type OffsiteBatchSummary,
  type OffsiteBatchView,
  type OffsiteBatchItem,
  type OffsiteImportSummary,
  type OffsiteImportOutcome,
  type ComparisonRunSummary,
  type ComparisonRunView,
  type ComparisonReport,
  type SourceGrade,
  type DeclineReason,
  type RetrievedSource,
  type StoredAnalysis,
  type PendingTitle,
  type AnalysisJobOptions,
  type AnalysisJobResult,
  MIN_SOURCES_AFTER_JUDGMENT,
  MIN_SUBSTANTIVE_AFTER_JUDGMENT,
  SOURCE_DROP_AT_OR_BELOW,
  testSourceFilter,
  getSourceWeedingStatus,
} from './analysis/index.js'

// Synopsis translation (./translation) — overview and plot_full machine-
// translated into the enabled UI languages by a model at any OpenAI-compatible
// endpoint, by default bilibili's free Index-Translate. Library METADATA; the
// UI's own strings are ./i18nOverrides.js, a different thing.
export * from './translation/index.js'

// Ratings refresh (./ratings) — kept apart from ./enrichment because metadata
// does not move and ratings do; one predicate governing both is what froze
// every rating on the install date.
export {
  RATING_SOURCE_IDS,
  DEFAULT_RATINGS_REFRESH_CONFIG,
  IMDB_RATINGS_URL,
  getRatingsRefreshConfig,
  setRatingsRefreshConfig,
  hasEnabledRatingSource,
  isRatingSourceId,
  parseRatingsLine,
  refreshImdbRatings,
  refreshRatings,
  refreshQualityRatingsSafely,
  displayRatingAtLeastSql,
  displayRatingSql,
  storedQualityRating,
  unifiedRatingShares,
  type UnifiedRating,
  type UnifiedRatingSource,
  type RatingSourceId,
  type RatingsRefreshConfig,
  type ImdbRatingRow,
  type ImdbRefreshOptions,
  type ImdbRefreshResult,
  type RatingsRefreshOptions,
  type RatingsRefreshResult,
} from './ratings/index.js'

export {
  canonicalCountry,
  countryCode,
  normalizeCountries,
  canonicalCountryNames,
} from './countries/canonical.js'

// Managed rows on Emby home screens (./homeSections) — API-only, backed by
// `aperture:` tags on the original library items. The mappers drop those tags on
// the way back in (./media/managedTags), or they would be embedded as themes.
export {
  MIN_EMBY_VERSION,
  isEmbyVersionSupported,
  parseServerVersion,
  HOME_SECTION_SORTS,
  MAX_SECTION_POSITION,
  MAX_ROW_NAME_LENGTH,
  MIN_RECOMMENDATIONS_LIMIT,
  MAX_RECOMMENDATIONS_LIMIT,
  DEFAULT_HOME_SECTIONS_CONFIG,
  isHomeSectionSort,
  sanitizeHomeSectionsUpdate,
  getHomeSectionsConfig,
  updateHomeSectionsConfig,
  getHomeSectionsServerStatus,
  syncHomeSections,
  isPlaylistHomeSectionAvailable,
  setChannelOnHomeScreen,
  setChatPlaylistOnHomeScreen,
  PLACEMENT_FEATURES,
  PLACEMENT_MODES,
  FALLBACK_MODES,
  isPlacementFeature,
  listSharedHomeRows,
  getUserHomeScreen,
  saveUserRowSwitch,
  VIEWER_SWITCHABLE_FEATURES,
  isSwitchableFeature,
  saveUserPlacement,
  resetUserPlacement,
  showPlaylistRowNow,
  hidePlaylistRowNow,
  applyViewerRowsNow,
  refreshViewerRowsSoon,
  type HomeSectionSort,
  type HomeSectionsConfig,
  type HomeSectionsConfigUpdate,
  type HomeSectionsServerStatus,
  type HomeSectionsSupportReason,
  type HomeSectionsSyncResult,
  type HomeScreenToggle,
  type InstantOutcome,
  type PlacementFeature,
  type SharedHomeRows,
  type UserHomeScreen,
  type SaveRowSwitchResult,
  type SaveUserPlacementResult,
} from './homeSections/index.js'
export { MANAGED_TAG_PREFIX, isManagedTag, withoutManagedTags } from './media/managedTags.js'

export {
  DEFAULT_CURATED_SITES,
  MAX_CURATED_SITES,
  sanitizeCuratedSites,
} from './analysis/curatedSearch.js'

// Onboarding (./onboarding): the welcome tour, the getting-started checklist
// and the first-visit hints a person has seen; whether the tour starts by
// itself is decided here, never in the bundle.
export * from './onboarding/index.js'

// Trails (./trails): the credits index Next from here reads — titles linked
// through the named things they share (people, franchises, companies,
// uncommon keywords). Separate from the similarity graph.
export {
  getTrail,
  getTrailStart,
  warmTrailsIndex,
  MAX_TRAIL_TITLES,
  LINK_ROLES,
  parseTitleRef,
  formatTitleRef,
  type TrailTitle,
  type TrailEntity,
  type TrailLink,
  type EntityKind as TrailEntityKind,
  type LinkRole as TrailLinkRole,
  type TitleRef as TrailTitleRef,
} from './trails/index.js'

// Next from here (./nextFromHere): what to watch after a title, from how
// close it feels (embedding neighbours) and who made it (the Trails credits),
// with credits weighed by the viewer's own record rather than by rarity.
export {
  getNextFromHere,
  getNextSummary,
  getNextSummarySizeLimits,
  setNextSummarySize,
  getUseModelOrder,
  listOrderFor,
  setUseModelOrder,
  modelOrderCoverage,
  clearModelOrders,
  orderNextFromHere,
  exportOrderBatches,
  importOrderBatch,
  picksFileName,
  DEFAULT_MAX_NEXT_ORDERS_PER_RUN,
  walkNext,
  NEXT_CLOSE_ITEMS,
  NEXT_MAX_AVOID,
  NEXT_PEOPLE_ROWS,
  NEXT_STARTS_OFFERED,
  NEXT_WALK_STEPS,
  type NextCriticItem,
  type NextFromHere,
  type NextItem,
  type NextMapLink,
  type NextPeopleRow,
  type NextRowMember,
  type NextSeenItem,
  type NextReason,
  type NextTrailLink,
  type NextWalkStep,
  type ExportedBatch,
  type ImportedBatch,
  type ModelOrderCoverage,
  type NextOrdersResult,
  type OrderBatchKey,
} from './nextFromHere/index.js'

// The name to show for a Seerr user (issues panel and issue notifications)
export { seerrDisplayName } from './seerr/displayName.js'

// Notifications (email and the Android app)
export * from './notifications/index.js'

// How much of a cast is stored, and how much counts as top-billed
export { MAX_STORED_ACTORS, TOP_BILLED_ACTORS, topBilledActorsSql } from './media/castLimits.js'
export {
  summarizeMediaFiles,
  folderOf,
  fileNameOf,
  commonFolder,
  type MediaFile,
  type MediaFilesSummary,
  type SubtitleTrack,
  type SubtitleLanguage,
} from './media/mediaFiles.js'

// Season recaps (YouTube, found through fastCRW): see ./recaps/CLAUDE.md
export * from './recaps/index.js'
