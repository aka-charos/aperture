/**
 * Multi-Provider AI Configuration Handlers
 * 
 * This is the largest handler file covering all AI configuration endpoints.
 * 
 * Endpoints:
 * - GET /api/settings/ai - Get full AI configuration
 * - PUT /api/settings/ai - Update full AI configuration
 * - GET /api/settings/ai/capabilities - Get AI capabilities status (admin)
 * - GET /api/settings/ai/features - Get AI features (user accessible)
 * - GET /api/settings/ai/credentials - Get AI provider credentials status
 * - GET /api/settings/ai/credentials/:provider - Get specific provider credentials
 * - PUT /api/settings/ai/credentials/:provider - Save provider credentials
 * - GET /api/settings/ai/providers - Get available providers
 * - GET /api/settings/ai/models - Get available models for provider
 * - POST /api/settings/ai/custom-models - Add custom model
 * - DELETE /api/settings/ai/custom-models - Delete custom model
 * - GET /api/settings/ai/web-search/usage - Web Search free-tier usage meter
 * - GET /api/settings/ai/pricing - Get AI pricing
 * - GET /api/settings/ai/pricing/status - Get pricing cache status
 * - POST /api/settings/ai/pricing/refresh - Refresh pricing cache
 * - GET /api/settings/ai/embeddings/sets - List embedding sets
 * - DELETE /api/settings/ai/embeddings/sets/:model - Delete embedding set
 * - POST /api/settings/ai/embeddings/clear - Clear all embeddings
 * - GET /api/settings/ai/embeddings/episodes - Episode embedding setting + stored count
 * - PATCH /api/settings/ai/embeddings/episodes - Toggle episode embedding generation
 * - POST /api/settings/ai/embeddings/episodes/clear - Delete every episode embedding
 * - GET /api/settings/ai/embeddings/legacy - Check legacy embeddings
 * - DELETE /api/settings/ai/embeddings/legacy - Drop legacy embeddings
 * - POST /api/settings/ai/test - Test AI provider
 * - PATCH /api/settings/ai/:function - Update function config
 */
import type { FastifyInstance } from 'fastify'
import {
  ANALYSIS_PROMPT_VERSION,
  BENCH_PROMPT_VARIANTS,
  libraryVariantFor,
  getAIConfig,
  setAIConfig,
  getFunctionConfig,
  setFunctionConfig,
  getAICapabilitiesStatus,
  VALID_EMBEDDING_DIMENSIONS,
  getEmbeddingSetsReport,
  deleteEmbeddingSet,
  checkLegacyEmbeddingsExist,
  dropLegacyEmbeddingTables,
  testProviderConnection,
  PROVIDERS,
  getProvidersForFunction,
  getModelsForFunctionWithCustom,
  getPricingForModelAsync,
  refreshPricingCache,
  getPricingCacheStatus,
  addCustomModel,
  deleteCustomModel,
  CUSTOM_MODEL_PROVIDERS,
  isCustomModelProvider,
  discoverLocalModels,
  isDiscoverableProvider,
  probeLmStudioServer,
  loadLmStudioModel,
  probeUnslothServer,
  forgetProviderApiKey,
  getSystemSetting,
  setSystemSetting,
  getEpisodeEmbeddingsEnabled,
  setEpisodeEmbeddingsEnabled,
  getWebSearchUsageSummary,
  getGroundingKeySlots,
  resolveFallbackKeys,
  isFreeTierConfig,
  MAX_CALL_SPACING_SECONDS,
  storableCallSpacingSeconds,
  AI_FUNCTIONS,
  isAIFunction,
  embeddingSetId,
  isEmbeddingInputType,
  providerSupportsInputType,
  resolveInputTypeDelivery,
  requiresProviderPin,
  getSupportedReasoningEfforts,
  roleReadsReasoningEffort,
  getSupportedGenerationParams,
  roleReadsGenerationParams,
  GENERATION_PARAM_RANGES,
  getSupportedServiceTiers,
  withServiceTierFacts,
  getUpstreamOptions,
  upstreamPinProblem,
  roleReadsServiceTier,
  resolveServiceTier,
  isServiceTierOption,
  SERVICE_TIER_OPTIONS,
  getModel,
  EMBEDDING_INPUT_TYPES,
  type AIFunction,
  type EmbeddingInputType,
  type ProviderType,
  type StoredServiceTier,
} from '@aperture/core'
import { query } from '../../../lib/db.js'
import { requireAdmin, requireAuth } from '../../../plugins/auth.js'
import { isGroundingRole, sharedCredentialUpdate } from '../../../lib/providerCredentials.js'
import {
  publicAIConfig,
  publicRoleConfig,
  resolveFallbackKeyEntries,
  type FallbackKeyEntry,
} from '../../../lib/secretExposure.js'
import {
  resolveTestCredentials,
  storedApiKeyFor,
  storedBaseUrlFor,
} from '../../../lib/storedAiKey.js'
import {
  aiConfigSchema,
  aiCapabilitiesSchema,
  aiFeaturesSchema,
  aiCredentialsSchema,
  updateAiCredentialSchema,
  forgetAiCredentialKeySchema,
  aiProvidersSchema,
  aiModelsSchema,
  discoverAiModelsSchema,
  lmStudioStatusSchema,
  lmStudioLoadSchema,
  unslothStatusSchema,
  testAiProviderSchema,
  addCustomModelSchema,
  deleteCustomModelSchema,
  embeddingSetsSchema,
  deleteEmbeddingSetSchema,
  clearAllEmbeddingsSchema,
  episodeEmbeddingsSettingSchema,
  updateEpisodeEmbeddingsSettingSchema,
  clearEpisodeEmbeddingsSchema,
  legacyEmbeddingsSchema,
  deleteLegacyEmbeddingsSchema,
  aiPricingSchema,
  aiPricingStatusSchema,
  refreshAiPricingSchema,
} from '../schemas.js'

/**
 * The local servers with a status probe of their own.
 *
 * At module scope rather than inside the handler registration so that
 * `localServerProvider` below can read it: which providers own a probe is the
 * one fact that decides whether a request may name a different one, and a
 * second hand-written list of them is exactly the drift this file just had.
 */
const LOCAL_SERVER_PROBES = [
  { provider: 'lmstudio', name: 'LM Studio', probe: probeLmStudioServer, schema: lmStudioStatusSchema },
  { provider: 'unsloth', name: 'Unsloth Studio', probe: probeUnslothServer, schema: unslothStatusSchema },
] as const

/**
 * Which provider's saved address and key a local-server route should read.
 *
 * ONE COPY, because this is precisely the rule that drifted. The status and
 * load routes each hardcoded their own server's provider while
 * `/models/discover` passed the real one, so a card on `openai-compatible` —
 * which owns no probe and borrows LM Studio's — had its key looked up under a
 * provider it was never stored against: nothing came back, the request went
 * out with no Authorization header, and the server answered 401, which the
 * card then reported as needing a token the operator had already saved.
 *
 * `own` is the server this route actually talks to, and it wins in every
 * doubtful case. A provider that owns a probe of its own may only be named AT
 * that probe: a body saying 'unsloth' to /lmstudio/status would otherwise read
 * the Unsloth key and send it to an LM Studio address. A provider that owns
 * none is honoured anywhere, which is the whole point of the field. Anything
 * unrecognised, or absent, reads as `own` — what every route assumed before
 * the field existed, so an older client behaves exactly as it did.
 */
function localServerProvider(named: string | undefined, own: ProviderType): ProviderType {
  const value = named ?? ''
  if (!isDiscoverableProvider(value)) return own
  const ownsAnotherProbe = value !== own && LOCAL_SERVER_PROBES.some((s) => s.provider === value)
  return ownsAnotherProbe ? own : value
}

export function registerAiConfigHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/settings/ai
   */
  fastify.get('/api/settings/ai', { preHandler: requireAdmin, schema: aiConfigSchema }, async (_request, reply) => {
    try {
      const config = await getAIConfig()
      const capabilities = await getAICapabilitiesStatus()
      // The alternative prompts the Title Analysis writer could be pointed at,
      // DECIDED here: a variant is only offerable while its base is the current
      // prompt version (core `libraryVariantFor`), and the bundle must not hold
      // a copy of that rule or of the version number it turns on.
      const promptVariants = BENCH_PROMPT_VARIANTS.filter(
        (variant) => libraryVariantFor(variant.id) != null
      ).map((variant) => ({ id: variant.id, label: variant.label, note: variant.note }))
      // Keys never leave the server: the card is told whether one is saved and
      // a four-character hint per spare key (lib/secretExposure.ts).
      return reply.send({
        config: publicAIConfig(config, resolveFallbackKeys),
        capabilities,
        promptVariants,
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI config')
      return reply.status(500).send({ error: 'Failed to get AI configuration' })
    }
  })

  /**
   * PUT /api/settings/ai
   */
  fastify.put<{
    Body: {
      embeddings?: { provider: ProviderType; model: string; apiKey?: string; baseUrl?: string }
      chat?: { provider: ProviderType; model: string; apiKey?: string; baseUrl?: string }
      textGeneration?: { provider: ProviderType; model: string; apiKey?: string; baseUrl?: string }
      exploration?: { provider: ProviderType; model: string; apiKey?: string; baseUrl?: string }
      webSearch?: {
        provider: ProviderType
        model: string
        apiKey?: string
        baseUrl?: string
        fallbackApiKeys?: string[]
      }
      // `fallbackApiKeys` because this role can be switched to Gemini's
      // built-in search, and then it spends the same per-day grounding quota
      // Web Search does. Unused when it points at a local or OpenRouter model.
      titleAnalysis?: {
        provider: ProviderType
        model: string
        apiKey?: string
        baseUrl?: string
        fallbackApiKeys?: string[]
      }
      analysisLinks?: { provider: ProviderType; model: string; apiKey?: string; baseUrl?: string }
    }
  }>('/api/settings/ai', { preHandler: requireAdmin, schema: { tags: ['settings'] } }, async (request, reply) => {
    try {
      const currentConfig = await getAIConfig()
      const updates = request.body

      const newConfig = {
        embeddings: updates.embeddings
          ? { ...currentConfig.embeddings, ...updates.embeddings }
          : currentConfig.embeddings,
        chat: updates.chat ? { ...currentConfig.chat, ...updates.chat } : currentConfig.chat,
        textGeneration: updates.textGeneration
          ? { ...currentConfig.textGeneration, ...updates.textGeneration }
          : currentConfig.textGeneration,
        exploration: updates.exploration
          ? { ...currentConfig.exploration, ...updates.exploration }
          : currentConfig.exploration,
        webSearch: updates.webSearch
          ? { ...currentConfig.webSearch, ...updates.webSearch }
          : currentConfig.webSearch,
        titleAnalysis: updates.titleAnalysis
          ? { ...currentConfig.titleAnalysis, ...updates.titleAnalysis }
          : currentConfig.titleAnalysis,
        // Rebuilt like the others, or a save through this route would drop it.
        analysisLinks: updates.analysisLinks
          ? { ...currentConfig.analysisLinks, ...updates.analysisLinks }
          : (currentConfig.analysisLinks ?? null),
      }

      await setAIConfig(newConfig)
      const capabilities = await getAICapabilitiesStatus()
      return reply.send({ config: publicAIConfig(newConfig, resolveFallbackKeys), capabilities })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to update AI config')
      return reply.status(500).send({ error: 'Failed to update AI configuration' })
    }
  })

  /**
   * GET /api/settings/ai/capabilities
   */
  fastify.get('/api/settings/ai/capabilities', { preHandler: requireAdmin, schema: aiCapabilitiesSchema }, async (_request, reply) => {
    try {
      const capabilities = await getAICapabilitiesStatus()
      return reply.send(capabilities)
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI capabilities')
      return reply.status(500).send({ error: 'Failed to get AI capabilities' })
    }
  })

  /**
   * GET /api/settings/ai/features
   */
  fastify.get('/api/settings/ai/features', { preHandler: requireAuth, schema: aiFeaturesSchema }, async (_request, reply) => {
    try {
      const capabilities = await getAICapabilitiesStatus()
      
      return reply.send({
        embeddings: {
          configured: capabilities.embeddings.configured,
          supportsEmbeddings: capabilities.embeddings.capabilities?.supportsEmbeddings ?? false,
        },
        chat: {
          configured: capabilities.chat.configured,
          // Exposed so capability warnings can name the model
          provider: capabilities.chat.provider,
          model: capabilities.chat.model,
          supportsToolCalling: capabilities.chat.capabilities?.supportsToolCalling ?? false,
          supportsStreaming: capabilities.chat.capabilities?.supportsToolStreaming ?? false,
        },
        textGeneration: {
          configured: capabilities.textGeneration.configured,
        },
        exploration: {
          configured: capabilities.exploration.configured,
        },
        features: {
          semanticSearch: capabilities.embeddings.configured,
          chatWithTools: capabilities.chat.configured && (capabilities.chat.capabilities?.supportsToolCalling ?? false),
          basicChat: capabilities.chat.configured,
          recommendations: capabilities.embeddings.configured && capabilities.textGeneration.configured,
          explanations: capabilities.textGeneration.configured,
          exploration: capabilities.exploration.configured && capabilities.embeddings.configured,
        },
        isFullyConfigured: capabilities.isFullyConfigured,
        isAnyConfigured: capabilities.isAnyConfigured,
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI features')
      return reply.status(500).send({ error: 'Failed to get AI features' })
    }
  })

  /**
   * GET /api/settings/ai/credentials
   */
  fastify.get('/api/settings/ai/credentials', { preHandler: requireAdmin, schema: aiCredentialsSchema }, async (_request, reply) => {
    try {
      const credentialsJson = await getSystemSetting('ai_provider_credentials')
      const credentials = credentialsJson ? JSON.parse(credentialsJson) : {}
      
      const maskedCredentials: Record<string, { hasApiKey: boolean; baseUrl?: string }> = {}
      for (const [provider, creds] of Object.entries(credentials)) {
        const c = creds as { apiKey?: string; baseUrl?: string }
        maskedCredentials[provider] = {
          hasApiKey: !!c.apiKey,
          baseUrl: c.baseUrl,
        }
      }
      
      return reply.send({ credentials: maskedCredentials })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI credentials')
      return reply.status(500).send({ error: 'Failed to get AI credentials' })
    }
  })

  /**
   * GET /api/settings/ai/credentials/:provider
   */
  fastify.get<{ Params: { provider: string } }>('/api/settings/ai/credentials/:provider', { preHandler: requireAdmin, schema: { tags: ['settings'] } }, async (request, reply) => {
    try {
      const { provider } = request.params
      const credentialsJson = await getSystemSetting('ai_provider_credentials')
      const credentials = credentialsJson ? JSON.parse(credentialsJson) : {}
      const providerCreds = credentials[provider] || {}

      // Whether a key is saved, never the key: the card shows a placeholder and
      // its actions ask the server to use the saved one (lib/storedAiKey.ts).
      return reply.send({
        provider,
        hasApiKey: !!providerCreds.apiKey,
        baseUrl: providerCreds.baseUrl || '',
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get provider credentials')
      return reply.status(500).send({ error: 'Failed to get provider credentials' })
    }
  })

  /**
   * PUT /api/settings/ai/credentials/:provider
   */
  fastify.put<{ 
    Params: { provider: string }
    Body: { apiKey?: string; baseUrl?: string }
  }>('/api/settings/ai/credentials/:provider', { preHandler: requireAdmin, schema: updateAiCredentialSchema }, async (request, reply) => {
    try {
      const { provider } = request.params
      const { apiKey, baseUrl } = request.body
      
      const credentialsJson = await getSystemSetting('ai_provider_credentials')
      const credentials = credentialsJson ? JSON.parse(credentialsJson) : {}
      
      credentials[provider] = {
        ...(credentials[provider] || {}),
        ...(apiKey !== undefined && { apiKey }),
        ...(baseUrl !== undefined && { baseUrl }),
      }
      
      if (!credentials[provider].apiKey && !credentials[provider].baseUrl) {
        delete credentials[provider]
      }
      
      await setSystemSetting('ai_provider_credentials', JSON.stringify(credentials), 'Stored credentials for AI providers')
      
      return reply.send({ success: true, provider })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to save provider credentials')
      return reply.status(500).send({ error: 'Failed to save provider credentials' })
    }
  })

  /**
   * DELETE /api/settings/ai/credentials/:provider/api-key
   *
   * The way back to no key. An empty key field means "keep the saved one",
   * which is right for a provider that cannot work without one and is a trap
   * for one where the key is optional (Unsloth Studio): a revoked key, once
   * saved, would be sent on every request, and Unsloth answers a real but bad
   * key with 401 even where keyless access would have admitted the call.
   */
  fastify.delete<{ Params: { provider: string } }>(
    '/api/settings/ai/credentials/:provider/api-key',
    { preHandler: requireAdmin, schema: forgetAiCredentialKeySchema },
    async (request, reply) => {
      try {
        const { provider } = request.params
        const info = PROVIDERS.find((p) => p.id === provider)
        if (!info) {
          return reply.status(400).send({ error: `Unknown provider: ${provider}` })
        }
        // Only where a key is optional, the rule the card's button is drawn
        // under: removing a required key would break every role on it, and the
        // grounding roles' spare keys would be left behind a missing primary.
        if (info.requiresApiKey) {
          return reply
            .status(400)
            .send({ error: `${info.name} needs an API key; replace it on the role's card instead of removing it` })
        }
        const removed = await forgetProviderApiKey(provider as ProviderType)
        return reply.send({ success: true, provider, removed })
      } catch (err) {
        fastify.log.error({ err }, 'Failed to remove a provider API key')
        return reply.status(500).send({ error: 'Failed to remove the API key' })
      }
    }
  )

  /**
   * GET /api/settings/ai/providers
   */
  fastify.get<{
    Querystring: { function?: string }
  }>('/api/settings/ai/providers', { preHandler: requireAdmin, schema: aiProvidersSchema }, async (request, reply) => {
    try {
      const fn = request.query.function as AIFunction | undefined

      if (fn) {
        const providers = await getProvidersForFunction(fn)
        return reply.send({ providers })
      }

      return reply.send({ providers: PROVIDERS })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI providers')
      return reply.status(500).send({ error: 'Failed to get AI providers' })
    }
  })

  /**
   * GET /api/settings/ai/models
   */
  fastify.get<{
    Querystring: { provider: string; function: string }
  }>('/api/settings/ai/models', { preHandler: requireAdmin, schema: aiModelsSchema }, async (request, reply) => {
    try {
      const { provider, function: fn } = request.query

      if (!provider || !fn) {
        return reply.status(400).send({ error: 'provider and function are required' })
      }

      // The settings card is the one picker that draws a tier control, so it is
      // the one caller that pays for the flex lookups (see withServiceTierFacts).
      const models = await withServiceTierFacts(
        provider,
        fn as AIFunction,
        await getModelsForFunctionWithCustom(provider as ProviderType, fn as AIFunction)
      )
      return reply.send({ models })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI models')
      return reply.status(500).send({ error: 'Failed to get AI models' })
    }
  })

  /**
   * POST /api/settings/ai/models/discover
   *
   * Ask a local inference server which models it has. LM Studio's own catalog
   * carries a type and, since 0.3.16, per-model tool support, so the answer can
   * be narrowed to the models that can actually hold the role being configured
   * — instead of making someone copy an id like
   * `text-embedding-nomic-embed-text-v1.5` by hand and find out it was wrong
   * only when the model tests as unreachable.
   *
   * `reachable: false` is a distinct answer from an empty list. "Nothing
   * installed" and "wrong address" look identical in a dropdown and mean
   * opposite things, so the two are never collapsed.
   */
  fastify.post<{
    Body: { provider: string; function: string; baseUrl?: string; apiKey?: string }
  }>(
    '/api/settings/ai/models/discover',
    { preHandler: requireAdmin, schema: discoverAiModelsSchema },
    async (request, reply) => {
      try {
        const { provider, function: fn, baseUrl, apiKey } = request.body

        if (!provider || !fn) {
          return reply.status(400).send({ error: 'provider and function are required' })
        }
        if (!isAIFunction(fn)) {
          return reply.status(400).send({ error: `Invalid function. Must be one of: ${AI_FUNCTIONS.join(', ')}` })
        }
        if (!isDiscoverableProvider(provider)) {
          return reply.status(400).send({ error: `${provider} does not publish an installed-model list` })
        }

        // Fall back to what is saved, so the button also works on a card the
        // operator has not touched this visit. The browser never holds a saved
        // key, so the saved one is used here — but only for the address it was
        // saved for (lib/storedAiKey.ts).
        const url = baseUrl || (await storedBaseUrlFor(fn, provider as ProviderType))
        const key = apiKey || (await storedApiKeyFor(fn, provider as ProviderType, baseUrl))

        let reason: string | undefined
        const result = await discoverLocalModels(provider, fn, url, key, {
          onUnreachable: (why) => {
            reason = why
          },
        })
        if (!result) {
          return reply.send({ reachable: false, models: [], skipped: [], ...(reason && { error: reason }) })
        }

        return reply.send({ reachable: true, ...result })
      } catch (err) {
        fastify.log.error({ err }, 'Failed to discover local AI models')
        return reply.status(500).send({ error: 'Failed to discover models' })
      }
    }
  )

  /**
   * POST /api/settings/ai/lmstudio/status
   * POST /api/settings/ai/unsloth/status
   *
   * The connectivity half of testing a local server, with no model involved.
   * A single pass/fail that needs a model selected cannot tell "the server is
   * unreachable" from "this model failed", and those have different fixes —
   * especially from a container, where the usual faults are an unresolvable
   * host or a closed port rather than anything about a model. Unsloth's also
   * reports the context window a loaded model runs at, which it fixes at load
   * and no request can raise.
   *
   * One handler for both servers: only the probe, the schema and the name in
   * the log differ.
   */
  for (const server of LOCAL_SERVER_PROBES) {
    fastify.post<{ Body: { baseUrl?: string; apiKey?: string; function?: string; provider?: string } }>(
      `/api/settings/ai/${server.provider}/status`,
      { preHandler: requireAdmin, schema: server.schema },
      async (request, reply) => {
        try {
          const { baseUrl, apiKey } = request.body ?? {}
          // The card names its role; an older client that does not is read as
          // Text Generation, which is what this route assumed before.
          const fn: AIFunction = isAIFunction(request.body?.function ?? '')
            ? (request.body!.function as AIFunction)
            : 'textGeneration'
          // THE PROVIDER IS PART OF THE KEY'S ADDRESS, not decoration. A card
          // that owns no probe of its own borrows one — `openai-compatible`
          // borrows LM Studio's — and its key is saved under ITS provider, not
          // under the server being probed. See `localServerProvider`, which
          // both local-server routes share so the rule cannot drift again.
          const provider = localServerProvider(request.body?.provider, server.provider)
          const url = baseUrl || (await storedBaseUrlFor(fn, provider))
          // The key stays OPTIONAL throughout: a local server commonly has no
          // token at all, and the probe simply omits the header when there is
          // none. Nothing here may turn a missing key into a failure.
          const key = apiKey || (await storedApiKeyFor(fn, provider, baseUrl))
          return reply.send(await server.probe(url, key))
        } catch (err) {
          fastify.log.error({ err }, `Failed to probe ${server.name}`)
          return reply.status(500).send({ error: `Failed to reach ${server.name}` })
        }
      }
    )
  }

  /**
   * POST /api/settings/ai/lmstudio/load
   *
   * Explicitly load a model, with the configuration it should run under.
   * Deliberately has no unload twin — see loadLmStudioModel.
   */
  fastify.post<{
    Body: {
      model: string
      baseUrl?: string
      apiKey?: string
      function?: string
      provider?: string
      contextLength?: number
      flashAttention?: boolean
      evalBatchSize?: number
      numExperts?: number
      offloadKvCacheToGpu?: boolean
    }
  }>(
    '/api/settings/ai/lmstudio/load',
    { preHandler: requireAdmin, schema: lmStudioLoadSchema },
    async (request, reply) => {
      try {
        // `provider` is destructured out rather than left to `...options`,
        // which sweeps up every field it is not given a name — it would reach
        // LM Studio's load endpoint as an unknown setting.
        const { model, baseUrl, apiKey, function: role, provider: named, ...options } = request.body
        if (!model) return reply.status(400).send({ error: 'model is required' })
        const fn: AIFunction = isAIFunction(role ?? '') ? (role as AIFunction) : 'textGeneration'
        // Same resolution as the status routes: the saved key and address are
        // read under the provider the card is on, not under a hardcoded one.
        // 'lmstudio' is the server this endpoint talks to, so it is what an
        // absent or inapplicable provider falls back to. This route also had
        // no address fallback at all, so a request naming no baseUrl silently
        // went to the shipped default rather than to the server the role is
        // configured against.
        const provider = localServerProvider(named, 'lmstudio')
        const url = baseUrl || (await storedBaseUrlFor(fn, provider))
        const key = apiKey || (await storedApiKeyFor(fn, provider, baseUrl))
        return reply.send(await loadLmStudioModel(model, url, key, options))
      } catch (err) {
        fastify.log.error({ err }, 'Failed to load an LM Studio model')
        return reply.status(500).send({ error: 'Failed to load the model' })
      }
    }
  )

  /**
   * POST /api/settings/ai/custom-models
   */
  fastify.post<{
    Body: { provider: string; function: string; modelId: string; embeddingDimensions?: number }
  }>('/api/settings/ai/custom-models', { preHandler: requireAdmin, schema: addCustomModelSchema }, async (request, reply) => {
    try {
      const { provider, function: fn, modelId, embeddingDimensions } = request.body

      if (!provider || !fn || !modelId) {
        return reply.status(400).send({ error: 'provider, function, and modelId are required' })
      }

      if (!isCustomModelProvider(provider)) {
        return reply.status(400).send({ error: `Custom models are only supported for these providers: ${CUSTOM_MODEL_PROVIDERS.join(', ')}` })
      }

      if (fn === 'embeddings') {
        if (!embeddingDimensions) {
          return reply.status(400).send({ error: 'embeddingDimensions is required for embedding models' })
        }
        if (!VALID_EMBEDDING_DIMENSIONS.includes(embeddingDimensions as typeof VALID_EMBEDDING_DIMENSIONS[number])) {
          return reply.status(400).send({ 
            error: `Invalid embedding dimensions. Supported: ${VALID_EMBEDDING_DIMENSIONS.join(', ')}` 
          })
        }
      }

      const customModel = await addCustomModel(
        provider,
        fn as AIFunction,
        modelId,
        fn === 'embeddings' ? embeddingDimensions : undefined
      )

      return reply.send({ success: true, model: customModel })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to add custom model')
      return reply.status(500).send({ error: 'Failed to add custom model' })
    }
  })

  /**
   * DELETE /api/settings/ai/custom-models
   */
  fastify.delete<{
    Body: { provider: string; function: string; modelId: string }
  }>('/api/settings/ai/custom-models', { preHandler: requireAdmin, schema: deleteCustomModelSchema }, async (request, reply) => {
    try {
      const { provider, function: fn, modelId } = request.body

      if (!provider || !fn || !modelId) {
        return reply.status(400).send({ error: 'provider, function, and modelId are required' })
      }

      if (!isCustomModelProvider(provider)) {
        return reply.status(400).send({ error: `Custom models are only supported for these providers: ${CUSTOM_MODEL_PROVIDERS.join(', ')}` })
      }

      const deleted = await deleteCustomModel(
        provider,
        fn as AIFunction,
        modelId
      )

      if (!deleted) {
        return reply.status(404).send({ error: 'Custom model not found' })
      }

      return reply.send({ success: true })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to delete custom model')
      return reply.status(500).send({ error: 'Failed to delete custom model' })
    }
  })

  /**
   * GET /api/settings/ai/web-search/usage?role=webSearch|titleAnalysis
   *
   * Free-tier meter for a role that spends Google grounding quota: requests in
   * the last minute and since midnight US/Pacific, per API key, against limits
   * learned from Google's own 429s. Never 500s on a missing table — the summary
   * degrades to zeroes so the settings page still renders.
   *
   * Two roles can qualify: `webSearch` always, and `titleAnalysis` when it is
   * set to Gemini's built-in search. They hold different keys and therefore
   * different quota, so a combined response could not say which ran out.
   * Anything unrecognised falls back to `webSearch` rather than erroring — a
   * meter is not worth a 400.
   */
  fastify.get<{ Querystring: { role?: string } }>('/api/settings/ai/web-search/usage', { preHandler: requireAdmin, schema: { tags: ['settings'] } }, async (request, reply) => {
    try {
      const role: AIFunction = request.query.role === 'titleAnalysis' ? 'titleAnalysis' : 'webSearch'
      const config = await getFunctionConfig(role)
      const slots = await getGroundingKeySlots(role)
      // The free-tier ceilings are an assumption about the operator's Google
      // project, so they are only applied when the operator has made it. What
      // Google has actually enforced is shown either way.
      const usage = await getWebSearchUsageSummary(role, config?.model ?? null, slots, {
        freeTier: isFreeTierConfig(config),
      })
      return reply.send({
        configured: Boolean(config),
        provider: config?.provider ?? null,
        /** How many spare keys are configured; 0 means one 429 stops the role. */
        fallbackKeyCount: config ? resolveFallbackKeys(config).length : 0,
        ...usage,
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get grounding usage')
      return reply.status(500).send({ error: 'Failed to get Web Search usage' })
    }
  })

  /**
   * GET /api/settings/ai/pricing
   */
  fastify.get('/api/settings/ai/pricing', { preHandler: requireAdmin, schema: aiPricingSchema }, async (_request, reply) => {
    try {
      const aiConfig = await getAIConfig()

      // Every role, priced the same way, so the estimator's summary cannot
      // quietly omit a model that is spending money — which is what a
      // hand-written list of roles did to `titleAnalysis`, the one role that
      // runs across the whole library.
      const priced = await Promise.all(
        AI_FUNCTIONS.map(async (fn) => {
          const roleConfig = aiConfig[fn]
          return [
            fn,
            roleConfig ? await getPricingForModelAsync(roleConfig.provider, roleConfig.model, fn) : null,
          ] as const
        })
      )

      return reply.send(Object.fromEntries(priced))
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get AI pricing')
      return reply.status(500).send({ error: 'Failed to get AI pricing' })
    }
  })

  /**
   * GET /api/settings/ai/pricing/status
   */
  fastify.get('/api/settings/ai/pricing/status', { preHandler: requireAdmin, schema: aiPricingStatusSchema }, async (_request, reply) => {
    try {
      const status = await getPricingCacheStatus()
      return reply.send(status)
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get pricing cache status')
      return reply.status(500).send({ error: 'Failed to get pricing cache status' })
    }
  })

  /**
   * POST /api/settings/ai/pricing/refresh
   */
  fastify.post('/api/settings/ai/pricing/refresh', { preHandler: requireAdmin, schema: refreshAiPricingSchema }, async (_request, reply) => {
    try {
      await refreshPricingCache()
      const status = await getPricingCacheStatus()
      return reply.send({ success: true, status })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to refresh pricing cache')
      return reply.status(500).send({ error: 'Failed to refresh pricing cache' })
    }
  })

  /**
   * GET /api/settings/ai/embeddings/sets
   *
   * Every stored set, not just the inactive ones, and each with the work the
   * embedding job would still have for it. Switching the embeddings model
   * starts a new set beside the old one and never deletes anything, so the
   * question an admin actually has at the dropdown is "have I already paid for
   * this one?" — which a bare row count cannot answer, since a fully populated
   * set still needs rebuilding when CANONICAL_TEXT_VERSION moves.
   *
   * `currentModel`/`totalSets` are kept for compatibility with anything still
   * reading the old shape.
   */
  fastify.get('/api/settings/ai/embeddings/sets', { preHandler: requireAdmin, schema: embeddingSetsSchema }, async (_request, reply) => {
    try {
      const report = await getEmbeddingSetsReport()

      return reply.send({
        ...report,
        currentModel: report.activeModel,
        totalSets: report.sets.length,
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to get embedding sets')
      return reply.status(500).send({ error: 'Failed to get embedding sets' })
    }
  })

  /**
   * DELETE /api/settings/ai/embeddings/sets/:model
   *
   * Refuses the active set: deleting the vectors the instance is currently
   * querying would empty recommendations, the similarity graph and semantic
   * search all at once, with a full re-embed as the only way back.
   *
   * `dimensions` is optional and scopes the delete to one table family. The
   * listing is keyed on (model, dimension) because a custom model whose
   * configured dimensions were edited after embedding owns rows in two tables;
   * without the scope, deleting one row from the panel would take both.
   */
  fastify.delete<{ Params: { model: string }; Querystring: { dimensions?: number } }>('/api/settings/ai/embeddings/sets/:model', { preHandler: requireAdmin, schema: deleteEmbeddingSetSchema }, async (request, reply) => {
    const { model } = request.params
    // Already decoded once by the router; a second decode breaks names with a %.
    const decodedModel = model
    const { dimensions } = request.query

    try {
      const aiConfig = await getAIConfig()
      // Through the shared helper, or the guard misses: with a mode selected
      // the active set id carries a suffix, so a hand-built provider:model
      // string never equals it and the active vectors become deletable.
      const currentModel = aiConfig.embeddings ? embeddingSetId(aiConfig.embeddings) : null

      if (decodedModel === currentModel) {
        return reply.status(400).send({ error: 'Cannot delete the active embedding set. Switch to a different model first.' })
      }

      const deleted = await deleteEmbeddingSet(decodedModel, dimensions)

      fastify.log.info({ model: decodedModel, dimensions, totalDeleted: deleted.total }, 'Deleted embedding set')
      return reply.send({
        success: true,
        message: `Deleted embedding set for ${decodedModel}`,
        deleted: {
          movies: deleted.movies,
          series: deleted.series,
          episodes: deleted.episodes,
        },
      })
    } catch (err) {
      fastify.log.error({ err, model: decodedModel }, 'Failed to delete embedding set')
      return reply.status(500).send({ error: 'Failed to delete embedding set' })
    }
  })

  /**
   * POST /api/settings/ai/embeddings/clear
   */
  fastify.post('/api/settings/ai/embeddings/clear', { preHandler: requireAdmin, schema: clearAllEmbeddingsSchema }, async (_request, reply) => {
    try {
      for (const dim of VALID_EMBEDDING_DIMENSIONS) {
        await query(`TRUNCATE embeddings_${dim}`)
        await query(`TRUNCATE series_embeddings_${dim}`)
        await query(`TRUNCATE episode_embeddings_${dim}`)
      }
      
      fastify.log.info('All embeddings cleared from dimension tables')
      return reply.send({ success: true, message: 'All embeddings cleared' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to clear embeddings')
      return reply.status(500).send({ error: 'Failed to clear embeddings' })
    }
  })

  /**
   * GET /api/settings/ai/embeddings/episodes
   *
   * Reports the setting alongside what is actually stored, because the two
   * answer different questions: turning generation off does not delete
   * anything, so an operator needs to see the row count to know whether there
   * is still space to reclaim.
   */
  fastify.get('/api/settings/ai/embeddings/episodes', { preHandler: requireAdmin, schema: episodeEmbeddingsSettingSchema }, async (_request, reply) => {
    try {
      const enabled = await getEpisodeEmbeddingsEnabled()

      // Count across every dimension, not just the active one: a dimension
      // switch leaves the old rows behind, and they are what is taking up room.
      const unions = VALID_EMBEDDING_DIMENSIONS.map(
        (d) => `SELECT COUNT(*)::int AS count FROM episode_embeddings_${d}`
      ).join(' UNION ALL ')
      const counts = await query<{ count: number }>(unions)
      const storedCount = counts.rows.reduce((sum, row) => sum + row.count, 0)

      const total = await query<{ count: number }>('SELECT COUNT(*)::int AS count FROM episodes')

      return reply.send({
        enabled,
        storedCount,
        episodeCount: total.rows[0]?.count ?? 0,
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to read episode embedding settings')
      return reply.status(500).send({ error: 'Failed to read episode embedding settings' })
    }
  })

  /**
   * PATCH /api/settings/ai/embeddings/episodes
   */
  fastify.patch<{ Body: { enabled: boolean } }>('/api/settings/ai/embeddings/episodes', { preHandler: requireAdmin, schema: updateEpisodeEmbeddingsSettingSchema }, async (request, reply) => {
    try {
      const enabled = await setEpisodeEmbeddingsEnabled(request.body.enabled === true)
      fastify.log.info({ enabled }, 'Episode embeddings setting updated')
      return reply.send({ success: true, enabled })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to update episode embedding settings')
      return reply.status(500).send({ error: 'Failed to update episode embedding settings' })
    }
  })

  /**
   * POST /api/settings/ai/embeddings/episodes/clear
   *
   * Separate from the setting on purpose: disabling generation is reversible
   * and free, deleting the rows costs a re-embed of every episode to undo. An
   * operator should be able to do the first without being talked into the
   * second.
   */
  fastify.post('/api/settings/ai/embeddings/episodes/clear', { preHandler: requireAdmin, schema: clearEpisodeEmbeddingsSchema }, async (_request, reply) => {
    try {
      let deleted = 0
      for (const dim of VALID_EMBEDDING_DIMENSIONS) {
        const result = await query(`DELETE FROM episode_embeddings_${dim}`)
        deleted += result.rowCount || 0
      }
      fastify.log.info({ deleted }, 'Episode embeddings cleared')
      return reply.send({ success: true, deleted })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to clear episode embeddings')
      return reply.status(500).send({ error: 'Failed to clear episode embeddings' })
    }
  })

  /**
   * GET /api/settings/ai/embeddings/legacy
   */
  fastify.get('/api/settings/ai/embeddings/legacy', { preHandler: requireAdmin, schema: legacyEmbeddingsSchema }, async (_request, reply) => {
    try {
      const legacyInfo = await checkLegacyEmbeddingsExist()
      return reply.send(legacyInfo)
    } catch (err) {
      fastify.log.error({ err }, 'Failed to check legacy embeddings')
      return reply.status(500).send({ error: 'Failed to check legacy embeddings' })
    }
  })

  /**
   * DELETE /api/settings/ai/embeddings/legacy
   */
  fastify.delete('/api/settings/ai/embeddings/legacy', { preHandler: requireAdmin, schema: deleteLegacyEmbeddingsSchema }, async (_request, reply) => {
    try {
      const legacyInfo = await checkLegacyEmbeddingsExist()
      if (!legacyInfo.exists) {
        return reply.status(404).send({ error: 'No legacy embedding tables found' })
      }
      
      await dropLegacyEmbeddingTables()
      
      fastify.log.info({ tables: legacyInfo.tables }, 'Legacy embedding tables dropped')
      return reply.send({ 
        success: true, 
        message: 'Legacy embedding tables dropped',
        droppedTables: legacyInfo.tables,
        totalRowsDeleted: legacyInfo.totalRows
      })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to drop legacy embeddings')
      return reply.status(500).send({ error: 'Failed to drop legacy embeddings' })
    }
  })

  /**
   * POST /api/settings/ai/test
   */
  fastify.post<{
    Body: {
      function: string
      provider: string
      model: string
      apiKey?: string
      baseUrl?: string
      /**
       * Test the saved spare key at this position instead of the primary. The
       * browser never holds saved keys, so it names the slot it is testing.
       */
      fallbackKeyIndex?: number
      /** Ask for the flex report too (see core's `serviceTierReport`). */
      reportServiceTier?: boolean
      /** The card's upstream pin, so Test answers from that endpoint. */
      providerOnly?: string | null
    }
  }>('/api/settings/ai/test', { preHandler: requireAdmin, schema: testAiProviderSchema }, async (request, reply) => {
    try {
      const { function: fn, provider, model, apiKey, baseUrl, fallbackKeyIndex, reportServiceTier, providerOnly } =
        request.body

      if (!fn || !provider || !model) {
        return reply.status(400).send({ error: 'function, provider, and model are required' })
      }
      if (!isAIFunction(fn)) {
        return reply.status(400).send({ error: `Invalid function. Must be one of: ${AI_FUNCTIONS.join(', ')}` })
      }

      const resolved = await resolveTestCredentials(fn, provider as ProviderType, {
        apiKey,
        baseUrl,
        fallbackKeyIndex,
      })
      if ('error' in resolved) return reply.send({ success: false, error: resolved.error })
      const { apiKey: testApiKey, baseUrl: testBaseUrl } = resolved

      const result = await testProviderConnection(
        {
          provider: provider as ProviderType,
          model,
          apiKey: testApiKey,
          baseUrl: testBaseUrl,
          ...(typeof providerOnly === 'string' && providerOnly.trim() ? { providerOnly: providerOnly.trim() } : {}),
        },
        fn as AIFunction,
        { serviceTierReport: reportServiceTier === true }
      )

      return reply.send(result)
    } catch (err) {
      fastify.log.error({ err }, 'Failed to test AI provider')
      return reply.status(500).send({ error: 'Failed to test AI provider' })
    }
  })

  /**
   * PATCH /api/settings/ai/:function
   */
  fastify.patch<{
    Params: { function: string }
    Body: {
      provider: string
      model: string
      apiKey?: string
      baseUrl?: string
      /** New keys as strings; a saved key the card kept as `{ keep: <its position> }`. */
      fallbackApiKeys?: FallbackKeyEntry[]
      freeTier?: boolean
      fallbackModels?: { provider: string; model: string }[]
      callSpacingSeconds?: number
      embeddingInputType?: string | null
      embeddingProviderOnly?: string | null
      reasoningEffort?: string | null
      temperature?: number | null
      topP?: number | null
      serviceTier?: string | null
      /** One OpenRouter upstream for a language role; null or '' clears it. */
      providerOnly?: string | null
      analysisPromptVariant?: string | null
    }
  }>('/api/settings/ai/:function', { preHandler: requireAdmin, schema: { tags: ['settings'] } }, async (request, reply) => {
    try {
      const fn = request.params.function
      const {
        provider,
        model,
        apiKey,
        baseUrl,
        fallbackApiKeys,
        freeTier,
        fallbackModels,
        callSpacingSeconds,
        embeddingInputType,
        embeddingProviderOnly,
        reasoningEffort,
        temperature,
        topP,
        serviceTier,
        providerOnly,
        analysisPromptVariant,
      } = request.body

      if (!isAIFunction(fn)) {
        return reply.status(400).send({ error: `Invalid function. Must be one of: ${AI_FUNCTIONS.join(', ')}` })
      }

      // `ai_provider_credentials` is keyed by PROVIDER and shared by every role
      // on it, which is exactly wrong for a role that can spend Google grounding
      // quota: publishing its key there would let another role borrow it,
      // silently putting that spend back on the free-tier quota a separate role
      // exists to protect. Its key stays on the role, like its fallbacks do.
      //
      // `titleAnalysis` is included because it can be switched to Gemini's
      // built-in search (see core `analysis/mode.ts`). It costs nothing when it
      // is pointed at a local model — there is no key to protect — and the
      // alternative is a setting whose safety depends on another setting.
      const grounding = isGroundingRole(fn)

      // What may be published to the shared per-provider store is one rule, and
      // it lives in `lib/providerCredentials.ts` — the key is withheld from a
      // grounding role, the base URL never is. See that module for why the two
      // are different questions, and what withholding the address cost.
      const shared = sharedCredentialUpdate(fn, { apiKey, baseUrl })

      if (shared) {
        const credentialsJson = await getSystemSetting('ai_provider_credentials')
        const credentials = credentialsJson ? JSON.parse(credentialsJson) : {}

        credentials[provider] = { ...(credentials[provider] || {}), ...shared }

        await setSystemSetting('ai_provider_credentials', JSON.stringify(credentials), 'Stored credentials for AI providers')
      }

      const existing = await getFunctionConfig(fn)

      // A non-grounding role's primary key survives a keyless save because
      // withResolvedCredentials finds it again in the shared store. A grounding
      // role's does not go there at all, so an omitted key has to be carried
      // over here or saving a model change would wipe the credential.
      const nextApiKey = apiKey ?? (grounding ? existing?.apiKey : undefined)

      // Fallback keys live only here, so an omitted field means "leave alone"
      // and only an explicit empty array clears them. The card never holds a
      // saved key, so it keeps one by naming its position (`{ keep: n }`) —
      // honoured only while the role stays on the provider the key was saved
      // for, since a Google key kept across a switch would be sent to the new
      // provider.
      const nextFallbackKeys =
        fallbackApiKeys === undefined
          ? (existing?.fallbackApiKeys ??
            (existing?.fallbackApiKey ? [existing.fallbackApiKey] : undefined))
          : resolveFallbackKeyEntries(
              Array.isArray(fallbackApiKeys) ? fallbackApiKeys : [],
              existing && existing.provider === provider ? resolveFallbackKeys(existing) : []
            )

      // Same rule as the keys, for the same reason: the flag lives only here,
      // so an omitted field means "leave alone". Unlike the keys it is stored
      // only when it is `false` — absent already reads as free tier, and
      // writing the default would just make every role's config noisier.
      const nextFreeTier = freeTier === undefined ? existing?.freeTier : freeTier

      // Same rule again for the two fields the Title Analysis card adds. They
      // live only here — there is no shared store for "which spare model" or
      // "how fast may this role call" — so an omitted field is "leave alone"
      // and an empty array is the only way to clear the list.
      //
      // Validated rather than trusted: an unknown provider id would be stored,
      // reach `createProviderInstance`, and throw on the first title of a
      // library pass. A blank model id is dropped for the same reason
      // `resolveFallbackModels` drops it — a fallback that cannot resolve is
      // worse than no fallback, because it is only discovered at the moment
      // the primary has already failed.
      const nextFallbackModels =
        fallbackModels === undefined
          ? existing?.fallbackModels
          : fallbackModels
              .filter((m) => PROVIDERS.some((p) => p.id === m?.provider) && m?.model?.trim())
              .map((m) => ({ provider: m.provider as ProviderType, model: m.model.trim() }))

      // Clamped, not rejected: this arrives from a number field, and a bad
      // value costs pacing rather than correctness. 0 is meaningful — it is how
      // the card says "pacing off" — so it survives the clamp untouched.
      const nextSpacing =
        callSpacingSeconds === undefined
          ? existing?.callSpacingSeconds
          : Math.min(
              Math.max(Math.round(callSpacingSeconds) || 0, 0),
              MAX_CALL_SPACING_SECONDS
            )

      // The embedding mode. REJECTED rather than clamped or ignored, because
      // it is the one field here that changes which vectors a value describes:
      // storing a mode the provider cannot send would leave the set identity
      // claiming a space nothing was embedded in, and no later measurement can
      // detect that. `null` is how the card clears it.
      //
      // Same "omitted means leave alone" rule as the fields above.
      let nextInputType: EmbeddingInputType | undefined
      if (embeddingInputType === undefined) {
        nextInputType = existing?.embeddingInputType
      } else if (embeddingInputType === null || embeddingInputType === '') {
        nextInputType = undefined
      } else if (!isEmbeddingInputType(embeddingInputType)) {
        return reply.status(400).send({
          error: `Invalid embedding input type. Must be one of: ${EMBEDDING_INPUT_TYPES.join(', ')}`,
        })
      } else if (!providerSupportsInputType(provider)) {
        return reply.status(400).send({
          error: `Provider ${provider} cannot send an embedding input type. Remove it or choose a provider that supports one.`,
        })
      } else if (
        resolveInputTypeDelivery({
          inputType: embeddingInputType,
          mechanism: getModel(provider, model, 'embeddings')?.inputTypeMechanism,
          prefixes: getModel(provider, model, 'embeddings')?.inputTypePrefixes,
        }).mechanism === 'none'
      ) {
        // The provider could carry a mode, but THIS model has no way to deliver
        // this one — a prefix-conditioned model asked for a mode with no
        // verified prefix. Refused rather than stored, because the set identity
        // would then name a space the vectors were never embedded in, and no
        // later measurement can detect that.
        return reply.status(400).send({
          error: `Model ${model} has no verified way to apply the "${embeddingInputType}" mode. Leave it unset or choose a mode this model supports.`,
        })
      } else {
        nextInputType = embeddingInputType
      }

      // A mode belongs to the embeddings role alone; carrying one on another
      // role would be stored, never read, and read later as meaningful.
      if (fn !== 'embeddings') nextInputType = undefined

      // Same omitted-means-leave-alone rule; null or '' clears the pin.
      let nextProviderOnly: string | undefined
      if (embeddingProviderOnly === undefined) {
        nextProviderOnly = existing?.embeddingProviderOnly
      } else if (embeddingProviderOnly === null || embeddingProviderOnly.trim() === '') {
        nextProviderOnly = undefined
      } else {
        nextProviderOnly = embeddingProviderOnly.trim()
      }
      if (fn !== 'embeddings' || provider !== 'openrouter') nextProviderOnly = undefined

      // How hard this role's model is asked to think. REJECTED rather than
      // ignored, on the same principle as the embedding mode above: the failure
      // this guards is not a bad request but a control that appears to work. An
      // effort stored where nothing sends it leaves the settings page describing
      // a configuration no request carries, and the only visible trace is a bill
      // that did not change.
      //
      // Validated against THIS MODEL'S OWN vocabulary, never a fixed list. The
      // words are the model's, not this app's — OpenRouter publishes 21 distinct
      // vocabularies over seven words and no model accepts all seven, so a
      // hardcoded enum would reject "xhigh" on a model that takes it and accept
      // "minimal" on one that answers 400. The same call backs the dropdown, so
      // what is offered and what is accepted are one list by construction.
      //
      // Same "omitted means leave alone" rule; `null` or '' clears it.
      let nextReasoningEffort: string | undefined
      if (reasoningEffort === undefined) {
        nextReasoningEffort = existing?.reasoningEffort
      } else if (reasoningEffort === null || reasoningEffort === '') {
        nextReasoningEffort = undefined
      } else if (!roleReadsReasoningEffort(fn)) {
        return reply.status(400).send({
          error: `The ${fn} role does not apply a reasoning effort. It is read by the batch writing roles, where a scratchpad is billed from the same allowance as the answer.`,
        })
      } else {
        const supported = await getSupportedReasoningEfforts(provider, model, fn)
        if (supported.length === 0) {
          return reply.status(400).send({
            error: `${model} does not take a reasoning effort. Leave it unset, or choose a model that does.`,
          })
        }
        if (!supported.includes(reasoningEffort)) {
          return reply.status(400).send({
            error: `${model} has no "${reasoningEffort}" level. It accepts: ${supported.join(', ')}.`,
          })
        }
        nextReasoningEffort = reasoningEffort
      }

      // Which prompt the analysis writer sends. Same three rules as the effort
      // above — omitted leaves it alone, null or '' clears it, and a role that
      // does not read it may not store one.
      //
      // Validated through the same function the writer resolves it with, so the
      // offered list, the saved value and the prompt that gets built cannot
      // disagree: a variant is usable only while its base IS the current prompt
      // version, because the writer stores that version number beside the prose
      // and a mismatch files one version's questions under another's number.
      let nextPromptVariant: string | undefined
      if (analysisPromptVariant === undefined) {
        nextPromptVariant = existing?.analysisPromptVariant
      } else if (analysisPromptVariant === null || analysisPromptVariant === '') {
        nextPromptVariant = undefined
      } else if (fn !== 'titleAnalysis') {
        return reply.status(400).send({
          error: `The ${fn} role does not write title analyses, so it has no prompt to vary.`,
        })
      } else if (libraryVariantFor(analysisPromptVariant) == null) {
        const usable = BENCH_PROMPT_VARIANTS.filter((v) => libraryVariantFor(v.id) != null)
          .map((v) => v.id)
          .join(', ')
        return reply.status(400).send({
          error: `"${analysisPromptVariant}" is not a prompt variant this build can write with at version ${ANALYSIS_PROMPT_VERSION}.${usable ? ` It accepts: ${usable}.` : ''}`,
        })
      } else {
        nextPromptVariant = analysisPromptVariant
      }

      // Sampling. Same three rules as the effort above, and the same reason for
      // each: omitted means leave alone, `null` clears, and a role that does not
      // READ these may not store them — a number stored where nothing sends it
      // leaves the card describing a configuration no request carries.
      //
      // Validated against THIS MODEL'S OWN declaration rather than a fixed list,
      // because "every chat model takes temperature" is measurably false: 87 of
      // 439 live OpenRouter models refuse it, Claude Sonnet 5 and the whole
      // GPT-5.6 family among them. The same call backs the card's fields, so
      // what is offered and what is accepted are one answer by construction.
      const sampling: { temperature?: number; topP?: number } = {
        temperature: existing?.temperature,
        topP: existing?.topP,
      }
      const declaredParams =
        temperature !== undefined || topP !== undefined
          ? await getSupportedGenerationParams(provider, model, fn)
          : []

      for (const [field, raw, wire] of [
        ['temperature', temperature, 'temperature'],
        ['topP', topP, 'top_p'],
      ] as const) {
        if (raw === undefined) continue
        if (raw === null) {
          sampling[field] = undefined
          continue
        }
        if (!roleReadsGenerationParams(fn)) {
          return reply.status(400).send({
            error: `The ${fn} role does not apply sampling settings. Nothing on that path reads them, so a value stored here would change no request.`,
          })
        }
        if (!declaredParams.includes(wire)) {
          return reply.status(400).send({
            error: `${model} does not accept ${wire}. Leave it unset, or choose a model whose catalogue entry declares it.`,
          })
        }
        const { min, max } = GENERATION_PARAM_RANGES[wire]
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) {
          return reply.status(400).send({
            error: `${wire} must be a number between ${min} and ${max}.`,
          })
        }
        sampling[field] = raw
      }

      // OpenRouter's capacity tier. Same three rules as the controls above —
      // omitted leaves it alone, null/'' (or `default`, which is the absence of
      // a tier rather than a tier) clears it, and a role or provider that does
      // not apply it may not store it.
      //
      // Validated against THIS MODEL'S endpoints listing, the same call that
      // stamps the card's control, because flex is a property of the model's
      // upstreams and most models have none. Unlike a missing effort word, a
      // flex request to a model without flex does not fail — OpenRouter routes
      // it at the standard rate — so storing it would be a setting that saves,
      // displays "Flex" and quietly bills full price.
      let nextServiceTier: StoredServiceTier | undefined
      if (serviceTier === undefined) {
        nextServiceTier = resolveServiceTier(existing)
      } else if (serviceTier === null || serviceTier === '' || serviceTier === 'default') {
        nextServiceTier = undefined
      } else if (!isServiceTierOption(serviceTier)) {
        return reply.status(400).send({
          error: `Service tier must be one of: ${SERVICE_TIER_OPTIONS.join(', ')}.`,
        })
      } else if (!roleReadsServiceTier(fn)) {
        return reply.status(400).send({
          error: `The ${fn} role does not apply a service tier.`,
        })
      } else if (provider !== 'openrouter') {
        return reply.status(400).send({
          error: 'Only OpenRouter offers a flex service tier. Leave it on Default, or choose an OpenRouter model.',
        })
      } else {
        const tiers = await getSupportedServiceTiers(provider, model, fn)
        if (tiers == null) {
          // Unknown is not "no": say so rather than refusing a model that may
          // well have flex, and rather than storing something unconfirmed.
          return reply.status(503).send({
            error: `Could not reach OpenRouter to confirm that ${model} has a flex endpoint. Try again in a moment.`,
          })
        }
        if (!tiers.includes(serviceTier)) {
          return reply.status(400).send({
            error: `${model} has no flex endpoint on OpenRouter. Leave it on Default, or choose a model that offers flex.`,
          })
        }
        nextServiceTier = 'flex'
      }

      // The upstream pin (core lib/upstreamPin.ts). Omitted = leave alone; null
      // or '' clears it. Checked against THIS model's endpoints listing, since a
      // tag the model lacks answers every call "No allowed providers are
      // available"; an unread listing accepts it (it fails loudly, never bills).
      // Kept when only the model changed and the new model still lists it,
      // refused when it does not, so a model switch cannot leave a dead pin.
      let nextUpstreamPin: string | undefined
      if (providerOnly === undefined) {
        nextUpstreamPin = existing?.providerOnly
      } else if (providerOnly !== null && typeof providerOnly !== 'string') {
        return reply.status(400).send({ error: 'providerOnly must be a string or null' })
      } else {
        nextUpstreamPin = providerOnly?.trim() || undefined
      }
      if (provider !== 'openrouter' || !roleReadsServiceTier(fn)) nextUpstreamPin = undefined
      // Checked only when this save changes what the pin applies to — the pin,
      // the model, the provider or the tier. The card sends the pin on every
      // save, so checking a stored pin whose endpoint has since vanished would
      // refuse an unrelated change (an effort, a key) until the pin is cleared.
      const pinInPlay =
        nextUpstreamPin !== existing?.providerOnly?.trim() ||
        model !== existing?.model ||
        provider !== existing?.provider ||
        nextServiceTier !== resolveServiceTier(existing)
      if (nextUpstreamPin && pinInPlay) {
        const problem = upstreamPinProblem(
          nextUpstreamPin,
          model,
          await getUpstreamOptions(provider, model, fn),
          nextServiceTier === 'flex'
        )
        if (problem) return reply.status(400).send({ error: problem })
      }

      // A tier belongs to OpenRouter's language roles alone. Moving a role to
      // another provider drops it here, rather than storing a value nothing
      // can send and the request builder would warn about on every call.
      if (provider !== 'openrouter' || !roleReadsServiceTier(fn)) nextServiceTier = undefined

      // A role that changed model since the effort was stored keeps the value
      // but stops sending it — the request builder re-checks per call and warns.
      // Clearing it here would silently discard a choice on a save that never
      // mentioned it, and OpenRouter's catalog moves under stored settings.

      // The combination that silently produces a MIXTURE of two spaces:
      // a mode delivered as a request parameter, with routing left to
      // OpenRouter. Refused rather than stored, because the resulting set
      // cannot be repaired by anything short of re-embedding it, and nothing
      // downstream can tell it apart from a good one.
      const delivery = resolveInputTypeDelivery({
        inputType: nextInputType,
        mechanism: getModel(provider, model, 'embeddings')?.inputTypeMechanism,
        prefixes: getModel(provider, model, 'embeddings')?.inputTypePrefixes,
      })
      if (
        requiresProviderPin({
          provider,
          mechanism: delivery.mechanism,
          pin: nextProviderOnly,
        })
      ) {
        return reply.status(400).send({
          error:
            `"${nextInputType}" reaches ${model} as a request parameter, and OpenRouter routes ` +
            'each call to whichever upstream it likes — they do not all honour it, so the ' +
            'library would end up a mixture of two spaces. Pin an upstream (google-vertex or ' +
            'google-ai-studio) or leave the mode unset.',
        })
      }

      await setFunctionConfig(fn, {
        provider: provider as ProviderType,
        model,
        apiKey: nextApiKey,
        baseUrl,
        fallbackApiKeys: nextFallbackKeys?.length ? nextFallbackKeys : undefined,
        freeTier: nextFreeTier === false ? false : undefined,
        fallbackModels: nextFallbackModels?.length ? nextFallbackModels : undefined,
        // Stored only when it is doing something, like `freeTier` above:
        // writing the default into every role's config would just make the blob
        // noisier without saying anything.
        // Never kept for a provider with no rate limit (LM Studio, Ollama): the
        // card does not offer it there, so a value would be invisible.
        callSpacingSeconds: storableCallSpacingSeconds(provider, nextSpacing),
        embeddingInputType: nextInputType,
        embeddingProviderOnly: nextProviderOnly,
        reasoningEffort: nextReasoningEffort,
        temperature: sampling.temperature,
        topP: sampling.topP,
        serviceTier: nextServiceTier,
        providerOnly: nextUpstreamPin,
        analysisPromptVariant: nextPromptVariant,
      })

      const config = await getFunctionConfig(fn)
      return reply.send({ config: publicRoleConfig(config, resolveFallbackKeys) })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to update AI function config')
      return reply.status(500).send({ error: 'Failed to update AI function configuration' })
    }
  })
}
