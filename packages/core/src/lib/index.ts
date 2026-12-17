export { createLogger, getLogger, createChildLogger, type Logger } from './logger.js'

// n8n Webhook Integration
export {
  getN8nConfig,
  setN8nConfig,
  callN8nWebhook,
  N8nWebhookError,
  type N8nWebhookConfig,
  type N8nIntegrationConfig,
} from './n8n.js'

// Tavily Search Integration
export {
  getTavilyConfig,
  setTavilyConfig,
  isTavilyEnabled,
  tavilySearch,
  getTavilyUsage,
  TavilyError,
  DEFAULT_TAVILY_CONFIG,
  type TavilyConfig,
  type TavilySearchParams,
  type TavilySearchResponse,
  type TavilySearchResultItem,
  type TavilySearchDepth,
  type TavilyTopic,
  type TavilyTimeRange,
} from './tavily.js'
export { parseTavilyUsage, type TavilyUsage, type TavilyCreditFigures } from './tavilyUsage.js'

// fastCRW — self-hosted search + scrape, the retrieval half of title analysis
export {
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
} from './crw.js'
export {
  searchCrwForChat,
  searchCrwForWebPicks,
  prepareChatPages,
  trimPageText,
  CHAT_CRW_MAX_PAGES,
  CHAT_CRW_PAGE_TIMEOUT_MS,
  CHAT_CRW_REQUEST_TIMEOUT_MS,
  CHAT_CRW_PAGE_CHARS,
  type ChatSearchPage,
} from './crwChatSearch.js'

export {
  getPool,
  query,
  queryOne,
  transaction,
  closePool,
  healthCheck,
  type QueryResult,
  type Pool,
  type PoolClient,
} from './db.js'

// AI Provider Abstraction
export {
  // Configuration
  getAIConfig,
  setAIConfig,
  getFunctionConfig,
  setFunctionConfig,
  // Model Factory (returns AI SDK model instances)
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
  type EmbeddingInvocation,
  getChatModelInstance,
  getWebSearchModelInstance,
  getWebSearchAttempts,
  withWebSearchModel,
  getWebSearchProviderTools,
  getGroundingAttempts,
  getGroundingKeySlots,
  withGroundingModel,
  getGroundingProviderTools,
  resolveFallbackKeys,
  resolveFallbackModels,
  resolveCallSpacingMs,
  MAX_CALL_SPACING_SECONDS,
  isFreeTierConfig,
  getTextGenerationModelInstance,
  // Capability Checking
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
  // Legacy Embedding Cleanup
  checkLegacyEmbeddingsExist,
  dropLegacyEmbeddingTables,
  // Connection Testing
  testProviderConnection,
  // Backwards Compatibility
  getOpenAIApiKeyLegacy,
  // Re-exports from capabilities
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
  // Custom models (Ollama & OpenAI-compatible)
  getCustomModels,
  addCustomModel,
  deleteCustomModel,
  // Pricing cache
  getPricingData,
  findModelPricing,
  refreshPricingCache,
  getPricingCacheStatus,
  // OpenRouter account (credits & rolling spend on the configured key)
  getOpenRouterAccountStatus,
  // Types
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
  type ProviderConnectionTest,
  type FlexProbe,
  type ProviderConnectionTestOptions,
  type WebSearchAttempt,
  type WebSearchCallOutcome,
  type WebSearchUsageTokens,
} from './ai-provider.js'
export {
  providerHasRateLimit,
  storableCallSpacingSeconds,
  PROVIDERS_WITHOUT_RATE_LIMIT,
} from './callPacing.js'

// Reading a local inference server's own catalog, so the operator picks an
// installed model from a list instead of retyping its id from LM Studio.
export {
  streamLmStudioChat,
  LmStudioChatError,
  type LmStudioChatResult,
  type LmStudioChatStats,
  type LmStudioChatProgress,
  type LmStudioChatOptions,
} from './lmstudioChat.js'

export {
  probeLmStudioServer,
  loadLmStudioModel,
  type LmStudioServerStatus,
  type LmStudioLoadedInstance,
  type LmStudioLoadOptions,
  type LmStudioLoadResult,
} from './local-model-capabilities.js'

export {
  probeUnslothServer,
  DEFAULT_UNSLOTH_BASE_URL,
  type UnslothServerStatus,
  type UnslothLoadedModel,
} from './unslothServer.js'

export {
  discoverLocalModels,
  lmStudioModelsForRole,
  unslothModelsForRole,
  isDiscoverableProvider,
  type DiscoveredModel,
  type SkippedModel,
  type DiscoveryResult,
  type DiscoverableProvider,
} from './localModelDiscovery.js'

export {
  CUSTOM_MODEL_PROVIDERS,
  isCustomModelProvider,
  LOCAL_MODEL_PROVIDERS,
  isLocalModelProvider,
  type CustomModelProvider,
  type LocalModelProvider,
} from './ai-capabilities/customModels.js'

// Free-tier quota for the grounding role. Limits Google has ENFORCED always
// win; the shipped free-tier table only fills gaps, and only when the operator
// says the key is a free-tier one — see webSearchQuota.ts for why.
export {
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
  type WebSearchKeySlot,
  type FreeTierLimits,
  type ResolvedLimits,
  type LimitSource,
  type QuotaScope,
  type QuotaErrorInfo,
} from './webSearchQuota.js'

export {
  recordWebSearchCall,
  getWebSearchUsageSummary,
  type WebSearchCallStatus,
  type WebSearchCallRecord,
  type WebSearchUsageWindow,
  type WebSearchSlotUsage,
  type WebSearchUsageSummary,
} from './webSearchUsage.js'

export { groundingSearchCount } from './groundingSearches.js'

export {
  withInferenceContext,
  getInferenceContext,
  type InferenceContext,
} from './inferenceContext.js'

export {
  recordInferenceCall,
  getInferenceSummary,
  getRecentInferenceCalls,
  getInferenceSessions,
  METERED_PROVIDERS,
  BILLED_COST_PROVIDERS,
  costIsEstimated,
  type InferenceCallStatus,
  type InferenceCallRecord,
  type InferenceTotals,
  type InferenceBreakdownRow,
  type InferenceDailyRow,
  type InferenceSummary,
  type InferenceCallRow,
  type InferenceSessionRow,
} from './inferenceUsage.js'

export { type OpenRouterAccountStatus } from './openrouter-usage.js'

// Stored embedding sets — what this instance holds per model, and what it
// would still cost to switch to each one.
export {
  getEmbeddingSetsReport,
  deleteEmbeddingSet,
  type EmbeddingSetPending,
  type EmbeddingSetSummary,
  type EmbeddingSetsReport,
} from './embeddingSets.js'

// Embedding set identity — the one place `provider:model[~mode]` is built.
export {
  embeddingSetId,
  describeEmbeddingSetId,
  resolveEmbeddingInputType,
  resolveInputTypeDelivery,
  requiresProviderPin,
  isEmbeddingInputType,
  googleTaskTypeFor,
  providerSupportsInputType,
  EMBEDDING_INPUT_TYPES,
  EMBEDDING_MODE_SEPARATOR,
  EMBEDDING_PIN_SEPARATOR,
  UNKNOWN_EMBEDDING_SET,
  PROVIDERS_SUPPORTING_INPUT_TYPE,
  type EmbeddingInputType,
  type EmbeddingIdentityConfig,
} from './embeddingIdentity.js'

// Reasoning effort — how hard a role's model is asked to think, for the batch
// roles where the scratchpad is billed from the prose's own allowance. The
// vocabulary is per MODEL and lives in the catalog, not in a union here.
export {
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
  type ReasoningDelivery,
  type ReasoningProviderOptions,
} from './reasoningEffort.js'

// Sampling — how a role's model draws its next token, for the roles that read
// it. Which of the two knobs exists is a per-MODEL catalogue fact, not a
// property of this app: 87 of 439 OpenRouter models refuse `temperature`.
export {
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
  type GenerationParamsDelivery,
} from './generationParams.js'

// Service tier — OpenRouter's flex capacity, cheaper and slower, offered only
// where the model's endpoints listing names a flex endpoint. The bulk catalogue
// carries no tier information; see serviceTier.ts for where the answer lives.
export {
  SERVICE_TIER_OPTIONS,
  ROLES_WITH_SERVICE_TIER,
  APP_SENT_PARAMETERS,
  roleReadsServiceTier,
  isServiceTierOption,
  endpointTier,
  parseEndpointsResponse,
  flexEndpoints,
  serviceTierOptionsFor,
  summarizeFlex,
  resolveServiceTier,
  resolveServiceTierDelivery,
  storableServiceTier,
  normalizeServedTier,
  type ServiceTierOption,
  type StoredServiceTier,
  type EndpointTier,
  type TierEndpoint,
  type ServiceTierFacts,
  type FlexSummary,
  type ServiceTierDelivery,
} from './serviceTier.js'
export { getOpenRouterServiceTierFacts } from './openrouter-capabilities.js'

