/**
 * AI Provider Abstraction Layer
 *
 * Provides a unified interface for AI operations across different providers.
 * Supports per-function provider selection (embeddings, chat, text generation).
 */

import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createOllama } from 'ai-sdk-ollama'
import { createGoogleGenerativeAI, google } from '@ai-sdk/google'
import { createGroq } from '@ai-sdk/groq'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { createHuggingFace } from '@ai-sdk/huggingface'
import type { LanguageModel, EmbeddingModel, JSONValue, ToolSet } from 'ai'
import {
  embeddingSetId,
  googleTaskTypeFor,
  providerSupportsInputType,
  resolveEmbeddingInputType,
  resolveInputTypeDelivery,
  requiresProviderPin,
  type EmbeddingInputType,
} from './embeddingIdentity.js'
import {
  isGlmReasoningModel,
  orderReasoningEfforts,
  reasoningEffortsFor,
  resolveReasoningEffort,
  resolveReasoningOptions,
  roleReadsReasoningEffort,
  weakestEffortAtOrAbove,
  type ReasoningCapableModel,
} from './reasoningEffort.js'
import {
  generationParamsFor,
  resolveGenerationDelivery,
  resolveGenerationParams,
} from './generationParams.js'
import type { GenerationParameter } from './generationParams.js'
import {
  normalizeServedTier,
  resolveServiceTier,
  resolveServiceTierDelivery,
  roleReadsServiceTier,
  serviceTierOptionsFor,
  storableServiceTier,
  summarizeFlex,
  type EndpointTier,
  type FlexSummary,
  type ServiceTierOption,
  type StoredServiceTier,
} from './serviceTier.js'
import {
  resolveUpstreamPin,
  upstreamOptionsFor,
  upstreamPinBody,
  type UpstreamOption,
} from './upstreamPin.js'
import { getSystemSetting, setSystemSetting } from '../settings/systemSettings.js'
import { createChildLogger } from './logger.js'
import {
  MAX_CALL_SPACING_SECONDS,
  resolveSpacingMs,
  spacingMsForAttempt,
  storableCallSpacingSeconds,
} from './callPacing.js'
import {
  getModel,
  validateCapabilityForFeature,
  getEmbeddingDimensions,
  getModelsForFunction,
  isAIFunction,
  AI_FUNCTIONS,
  type AIFunction,
  type ModelCapabilities,
  type ModelMetadata,
} from './ai-capabilities.js'
import {
  getOpenRouterModelCapabilities,
  getOpenRouterModelInfo,
  getOpenRouterServiceTierFacts,
} from './openrouter-capabilities.js'
import {
  createOpenRouterUsageFetch,
  fetchOpenRouterKeyStatus,
  type OpenRouterAccountStatus,
} from './openrouter-usage.js'
import { createZaiUsageFetch } from './zai-usage.js'
import { withInferenceContext } from './inferenceContext.js'
import {
  getOllamaModelCapabilities,
  getLmStudioModelCapabilities,
  lmStudioInferenceBaseUrl,
} from './local-model-capabilities.js'
import { unslothInferenceBaseUrl } from './unslothServer.js'
import { benchEndpointFrom, type BenchEndpoint } from './benchEndpoint.js'
import { describeAiError } from './aiErrors.js'
import {
  chatTestAbortMessage,
  chatToolTestFailure,
  CHAT_TEST_DEADLINE_MS,
  CHAT_TEST_INPUT_SCHEMA,
  CHAT_TEST_MAX_OUTPUT_TOKENS,
  CHAT_TEST_PROMPT,
  CHAT_TEST_STALL_MS,
  CHAT_TEST_TOOL,
} from './chatToolTest.js'
import { startStreamStallGuard } from './streamStall.js'
import {
  isCustomModelProvider,
  type CustomModelProvider,
} from './ai-capabilities/customModels.js'
import { formatContextWindow } from './ai-capabilities/contextWindow.js'
import {
  classifyQuotaError,
  clearSlotCooldown,
  isSlotCoolingDown,
  keySlotName,
  markSlotExhausted,
  type WebSearchKeySlot,
} from './webSearchQuota.js'
import { recordWebSearchCall } from './webSearchUsage.js'

const logger = createChildLogger('ai-provider')

// ============================================================================
// Types
// ============================================================================

export type ProviderType =
  | 'openai'
  | 'anthropic'
  | 'ollama'
  | 'lmstudio'
  | 'unsloth'
  | 'openai-compatible'
  | 'groq'
  | 'google'
  | 'deepseek'
  | 'openrouter'
  | 'huggingface'
  | 'zai'

export interface ProviderConfig {
  provider: ProviderType
  model: string
  apiKey?: string
  baseUrl?: string
  /**
   * Spare API keys, tried in order when `apiKey` runs out of quota. Read by the
   * `webSearch` role, because Gemini's free tier is the thing that runs out —
   * a second key is what turns ~20 grounded requests a day into ~40. They stay
   * on the role rather than in the shared per-provider credential store: a spare
   * key is a property of this role, not of the provider, and lending one out
   * would put the spend back on the quota it was added to escape.
   */
  fallbackApiKeys?: string[]
  /**
   * @deprecated Superseded by {@link fallbackApiKeys}. Still read so config
   * stored before the list existed keeps working; never written.
   */
  fallbackApiKey?: string
  /**
   * Whether this role's Google keys are on the free tier. Purely a statement
   * about what the usage meter may assume: with it on, the shipped free-tier
   * ceilings supply a denominator; with it off, only limits Google has actually
   * enforced against this account are shown, and the meter reports bare counts
   * until one arrives.
   *
   * Nothing throttles on it either way — the key rotation and cooldowns are
   * driven by real 429s, not by a prediction.
   *
   * Absent means "not stated", which {@link isFreeTierConfig} reads as free:
   * that is what a self-hosted operator with an AI Studio key almost always
   * has, and it is the reading that shows a ceiling rather than hiding one.
   */
  freeTier?: boolean
  /**
   * Models to try, in order, when the one above cannot be reached.
   *
   * WHY A MODEL LIST AND NOT ANOTHER KEY. `fallbackApiKeys` answers "this
   * account is out of quota"; this answers "this model is gone". Measured live:
   * `nvidia/nemotron-3.5-lightning:free` had exactly ONE upstream endpoint and
   * its provider deranked it, so every call returned 404 with an empty body and
   * `isRetryable: false`. No key, no backoff and no amount of waiting fixes
   * that — a `:free` variant on OpenRouter usually has a single endpoint and
   * therefore no route of its own, which makes "the model I chose has been
   * withdrawn" an ordinary Tuesday rather than an exotic failure.
   *
   * Entries carry their own provider, so a cloud role can fall back to a local
   * server and survive the provider being down rather than just the model. No
   * key is stored here: credentials are resolved per provider from the shared
   * store at call time, exactly as the primary's are.
   */
  fallbackModels?: FallbackModel[]
  /**
   * Minimum seconds between calls on this role's provider. 0 or absent = off.
   *
   * FOR FREE-TIER CREDENTIALS, whose limits are per MINUTE as well as per day.
   * A batch job calls as fast as each item finishes and then spends its budget
   * collecting 429s; the SDK's backoff cannot help, because it reacts in
   * hundreds of milliseconds to a window measured in minutes. See
   * ./callPacing.ts for why this is a reservation rather than a timestamp.
   *
   * DELIBERATELY NOT FOLDED INTO {@link freeTier}. That flag's absence reads as
   * "free tier" — the right default for a meter, which only chooses a
   * denominator — but the wrong one for something that delays work: every
   * existing role would start pacing itself without anyone asking, including
   * local models that have no rate limit to respect. A knob that slows a job
   * down has to be switched on explicitly.
   */
  callSpacingSeconds?: number
  /**
   * Which retrieval space the `embeddings` role embeds into. Absent = send
   * nothing, which is the provider's default and where every vector written
   * before this field existed lives.
   *
   * WHY IT MATTERS. Measured on OpenRouter with one canonical film document:
   * for `google/gemini-embedding-001` the default, `search_query` and
   * `search_document` all return the *byte-identical* vector, while
   * `semantic_similarity` returns a different one — cosine 0.867 against the
   * default, max coordinate difference 0.053. That is a different space, not
   * rounding or nondeterminism. For `google/gemini-embedding-2` the mapping
   * inverts: default *is* `semantic_similarity` (byte-identical), and the two
   * retrieval modes are the distinct ones.
   *
   * This library's task is symmetric — film document against film document,
   * and a taste centroid built by summing film vectors — which is what
   * `semantic_similarity` is for. The default space is the asymmetric
   * query→document one.
   *
   * A change here is a DIFFERENT SET OF VECTORS, not a tweak: it rides in the
   * stored set identity via `embeddingSetId`, so switching it starts a new set
   * beside the old one rather than overwriting it, exactly as changing the
   * model does. It reaches the wire only on providers that can carry it (see
   * `providerSupportsInputType`); selecting one elsewhere is refused at the
   * settings route rather than stored, because an identity naming a mode the
   * vectors were never embedded in is a confident number that means nothing.
   */
  embeddingInputType?: EmbeddingInputType
  /**
   * Pin OpenRouter routing for the `embeddings` role to one upstream, with
   * fallbacks off. Absent = OpenRouter picks per request.
   *
   * REQUIRED whenever a mode is delivered as a request parameter, and refused
   * at the settings route otherwise. OpenRouter serves one model from several
   * upstreams that need not treat an undocumented field alike: measured on
   * `gemini-embedding-001`, `google-vertex` honours `input_type` (cosine 0.841
   * from unmoded) while `google-ai-studio` drops it and returns the unmoded
   * vector — each deterministic alone, a coin flip together. Unpinned, a
   * library pass writes a blend of two populations into one set.
   *
   * It is part of the set identity for exactly that reason, so re-pinning
   * starts a new set rather than contaminating one. Only when the mode is a
   * parameter: both upstreams agree when no mode is sent, which is what keeps
   * every already-stored row's id unchanged.
   *
   * Takes the BASE slug — `google-vertex`, `google-ai-studio` — not the
   * region-scoped tag the endpoints API reports (`google-vertex/us-central1`).
   * A tag 404s with "No allowed providers are available", listing the real ones.
   */
  embeddingProviderOnly?: string
  /**
   * How hard this role's model is asked to think. Absent = send nothing, which
   * is the provider's default and what every role built before this field
   * existed was already getting.
   *
   * FOR THE BATCH WRITING ROLES, where a scratchpad is billed from the same
   * output allowance as the prose and the visible symptom is a truncation --
   * see ./reasoningEffort.ts for the measurements. Deliberately not defaulted:
   * which effort suits a given model is unmeasured, and a default would change
   * every existing role's requests on deploy.
   *
   * A plain string, not a union: the accepted words are a property of the
   * MODEL, not of this app. OpenRouter publishes 21 distinct vocabularies over
   * seven words and no model takes all seven, so what is valid here can only be
   * answered with the model in hand — see `reasoningEffort.ts`. The settings
   * route refuses anything the chosen model does not list, rather than storing
   * a word that would be dropped at the request builder.
   */
  reasoningEffort?: string
  /**
   * How the model samples, for the roles that read it. Absent = send nothing,
   * which is the provider's default and what every role built before these
   * fields existed was already getting.
   *
   * Two numbers rather than one blob because they are two independent knobs an
   * operator sets separately, and storing them as an object would make "cleared"
   * and "never set" the same shape. Whether the chosen MODEL accepts either is a
   * live catalogue question answered per call — see ./generationParams.ts, where
   * 87 of 439 OpenRouter models turn out to refuse `temperature` outright.
   *
   * Deliberately NOT a ceiling on output length: `max_tokens` truncates rather
   * than shortens, and `findResponseProblem` rejects a truncated analysis and
   * throws rather than storing it, so that knob already exists in one honest
   * place (`analysisMaxOutputTokens`) and must not grow a second.
   */
  temperature?: number
  topP?: number
  /**
   * Which OpenRouter capacity tier this role's model is asked for. Absent = the
   * default tier, which is what every role built before this field existed was
   * already getting — so `default` is never stored, only its absence.
   *
   * `flex` is cheaper (half price on OpenAI's) and slower, and has NO fallback:
   * OpenRouter confines a flex request to flex endpoints and surfaces a capacity
   * error rather than quietly charging the standard rate. Which models offer it
   * is read from each model's endpoints listing — the bulk catalogue does not
   * say — see ./serviceTier.ts.
   *
   * Applied to the model INSTANCE, not to a call, so every call the role makes
   * carries it — and to the role's own model only: a title-analysis fallback
   * model is constructed without it, because flex's capacity refusal is a
   * likely reason the primary failed in the first place.
   */
  serviceTier?: StoredServiceTier
  /**
   * The ONE OpenRouter upstream a language role's model is served by — an
   * endpoint tag from the model's endpoints listing (`wafer/nvfp4`) — sent as
   * `provider: { only: [tag], allow_fallbacks: false }`. Absent = OpenRouter
   * routes per request, which is what every role got before this existed.
   *
   * Like the tier: on the model instance, so every call carries it, and the
   * role's primary model only (see ./upstreamPin.ts). Not the embeddings pin
   * (`embeddingProviderOnly`), which is part of a set's identity.
   */
  providerOnly?: string
  /**
   * Which prompt the Title Analysis writer sends: a variant id, or absent for
   * the current version's own questions and rules.
   *
   * ON THE ROLE RATHER THAN THE PROVIDER, although it is stored here. The
   * prompt is built ONCE per title and reused across every fallback model, so
   * only the primary config's value is ever read - a second value on a fallback
   * provider would describe a prompt no request carries.
   *
   * A variant exists for models that cannot hold the current version's rules;
   * see core `analysis/promptVariants.ts` for what one is and what it is not.
   * The id is resolved through `libraryVariantFor` at the write, so a build that
   * no longer carries it, or a version bump that leaves it behind, falls back
   * to the version's own prompt instead of failing the run.
   */
  analysisPromptVariant?: string
}

/**
 * A model to fall back to, with the provider it lives on.
 *
 * No credentials: they come from the shared per-provider store when the attempt
 * is built. Storing a key per fallback would make a spare model a second place
 * to keep a credential, and the one thing this file has learned repeatedly is
 * that two homes for one value drift.
 */
export interface FallbackModel {
  provider: ProviderType
  model: string
}

/**
 * Whether to apply the shipped free-tier ceilings to this role's meter.
 *
 * Only an explicit `false` opts out, so config stored before the flag existed
 * keeps the free-tier reading it was implicitly getting.
 */
export function isFreeTierConfig(config: Pick<ProviderConfig, 'freeTier'> | null | undefined): boolean {
  return config?.freeTier !== false
}

/**
 * Every spare key on a role, oldest shape first. Trimmed and de-blanked here so
 * callers never have to: a pasted key carrying a newline reaches Google as a
 * different string while looking perfect in the settings field.
 */
export function resolveFallbackKeys(config: ProviderConfig): string[] {
  const fromList = config.fallbackApiKeys ?? []
  const legacy = config.fallbackApiKey ? [config.fallbackApiKey] : []
  return [...fromList, ...legacy].map((k) => k.trim()).filter((k) => k.length > 0)
}

/**
 * The fallback models on a role, cleaned. Blank ids and entries repeating the
 * primary are dropped: a fallback identical to the model that just failed is a
 * second doomed request, and it is an easy thing to save by accident.
 */
export function resolveFallbackModels(config: ProviderConfig): FallbackModel[] {
  const seen = new Set<string>([`${config.provider}:${config.model}`])
  const out: FallbackModel[] = []
  for (const entry of config.fallbackModels ?? []) {
    const model = (entry?.model ?? '').trim()
    if (!model || !entry?.provider) continue
    const key = `${entry.provider}:${model}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ provider: entry.provider, model })
  }
  return out
}

/**
 * Spacing in milliseconds, or 0 when the operator has not asked for pacing — or
 * when the role's provider has no rate limit to space against (LM Studio,
 * Ollama), whatever an earlier configuration left stored.
 */
export function resolveCallSpacingMs(
  config: Pick<ProviderConfig, 'provider' | 'callSpacingSeconds'> | null | undefined
): number {
  return resolveSpacingMs(config?.provider, config?.callSpacingSeconds)
}

export { MAX_CALL_SPACING_SECONDS }

export interface AIConfig {
  embeddings: ProviderConfig | null
  chat: ProviderConfig | null
  textGeneration: ProviderConfig | null
  exploration: ProviderConfig | null
  webSearch: ProviderConfig | null
  titleAnalysis: ProviderConfig | null
  /** Absent on a config saved before the role existed, which reads as unset. */
  analysisLinks?: ProviderConfig | null
  migratedAt?: string
  migratedFrom?: string
}

export interface FunctionStatus {
  configured: boolean
  provider: ProviderType | null
  model: string | null
  capabilities: ModelCapabilities | null
}

export interface AICapabilitiesStatus {
  embeddings: FunctionStatus
  chat: FunctionStatus
  textGeneration: FunctionStatus
  exploration: FunctionStatus
  features: {
    semanticSearch: boolean
    chatWithTools: boolean
    recommendations: boolean
    explanations: boolean
    exploration: boolean
  }
  limitations: string[]
  isFullyConfigured: boolean
  isAnyConfigured: boolean
}

// ============================================================================
// Configuration Management
// ============================================================================

/**
 * Get the AI configuration from database
 */
export async function getAIConfig(): Promise<AIConfig> {
  // Try new config first
  const configJson = await getSystemSetting('ai_config')
  if (configJson) {
    try {
      return JSON.parse(configJson) as AIConfig
    } catch (e) {
      logger.error({ error: e }, 'Failed to parse ai_config')
    }
  }

  // Fallback: migrate from legacy settings
  const legacyKey = await getSystemSetting('openai_api_key')
  if (legacyKey) {
    logger.info('Migrating from legacy OpenAI configuration')
    const migratedConfig = await migrateFromLegacyOpenAI()
    return migratedConfig
  }

  // No config at all - return unconfigured state
  return {
    embeddings: null,
    chat: null,
    textGeneration: null,
    exploration: null,
    webSearch: null,
    titleAnalysis: null,
    analysisLinks: null,
  }
}

/**
 * Save AI configuration to database
 */
export async function setAIConfig(config: AIConfig): Promise<void> {
  await setSystemSetting(
    'ai_config',
    JSON.stringify(withStorableServiceTiers(config)),
    'Per-function AI provider configuration (embeddings, chat, textGeneration, exploration)'
  )
  logger.info('AI configuration updated')

  // Clear cached providers
  cachedProviders.clear()
}

/**
 * The config with every role's service tier and pacing reduced to what that role
 * may hold — see `storableServiceTier` and `storableCallSpacingSeconds`. A copy;
 * the caller's object is left alone.
 */
function withStorableServiceTiers(config: AIConfig): AIConfig {
  const out: AIConfig = { ...config }
  for (const fn of AI_FUNCTIONS) {
    const role = out[fn]
    if (!role) continue
    let next: ProviderConfig = role
    if (role.serviceTier !== undefined) {
      const tier = storableServiceTier(fn, role.provider, role.serviceTier)
      if (tier !== role.serviceTier) {
        const { serviceTier: _dropped, ...rest } = next
        next = tier ? { ...rest, serviceTier: tier } : rest
      }
    }
    // A pin belongs to OpenRouter's language roles alone (./upstreamPin.ts).
    if (next.providerOnly !== undefined) {
      const pin = resolveUpstreamPin(next, roleReadsServiceTier(fn))
      if (pin !== next.providerOnly) {
        const { providerOnly: _dropped, ...rest } = next
        next = pin ? { ...rest, providerOnly: pin } : rest
      }
    }
    // Pacing against a provider with no rate limit is dropped, not kept dormant:
    // the card hides the control there, so a value left behind would be a delay
    // nobody could see or clear — and one that returns when the role is pointed
    // back at a hosted model.
    if (next.callSpacingSeconds !== undefined) {
      const seconds = storableCallSpacingSeconds(next.provider, next.callSpacingSeconds)
      if (seconds !== next.callSpacingSeconds) {
        const { callSpacingSeconds: _dropped, ...rest } = next
        next = seconds !== undefined ? { ...rest, callSpacingSeconds: seconds } : rest
      }
    }
    out[fn] = next
  }
  return out
}

/**
 * Get configuration for a specific AI function
 */
export async function getFunctionConfig(fn: AIFunction): Promise<ProviderConfig | null> {
  const config = await getAIConfig()
  return config[fn] ?? null
}

/**
 * Set configuration for a specific AI function
 */
export async function setFunctionConfig(fn: AIFunction, providerConfig: ProviderConfig): Promise<void> {
  const config = await getAIConfig()
  config[fn] = providerConfig
  await setAIConfig(config)
}

/**
 * Migrate from legacy OpenAI-only configuration
 */
async function migrateFromLegacyOpenAI(): Promise<AIConfig> {
  const apiKey = await getSystemSetting('openai_api_key')
  const embeddingModel = (await getSystemSetting('embedding_model')) ?? 'text-embedding-3-large'
  const textGenModel = (await getSystemSetting('text_generation_model')) ?? 'gpt-4.1-mini'
  const chatModel = (await getSystemSetting('chat_assistant_model')) ?? 'gpt-4.1-nano'

  const config: AIConfig = {
    embeddings: apiKey
      ? {
          provider: 'openai',
          model: embeddingModel,
          apiKey,
        }
      : null,
    chat: apiKey
      ? {
          provider: 'openai',
          model: chatModel,
          apiKey,
        }
      : null,
    textGeneration: apiKey
      ? {
          provider: 'openai',
          model: textGenModel,
          apiKey,
        }
      : null,
    exploration: apiKey
      ? {
          provider: 'openai',
          model: 'gpt-4.1-mini', // Good default for JSON generation
          apiKey,
        }
      : null,
    // Optional roles — configured separately in Settings > AI. Both hold their
    // own Google keys, so neither can be migrated from an OpenAI-only setup.
    webSearch: null,
    titleAnalysis: null,
    analysisLinks: null,
    migratedAt: new Date().toISOString(),
    migratedFrom: 'openai_single_provider',
  }

  // Save migrated config
  await setAIConfig(config)

  return config
}

// ============================================================================
// Provider Factory
// ============================================================================

// Cache providers to avoid recreating them on every call
const cachedProviders = new Map<string, unknown>()

function getCacheKey(providerConfig: ProviderConfig, role?: AIFunction): string {
  return `${providerConfig.provider}:${providerConfig.apiKey ?? ''}:${providerConfig.baseUrl ?? ''}:${role ?? ''}`
}

/**
 * How long a local model may take before the connection is treated as wedged.
 *
 * **This was five minutes and that number broke real work.** Measured on a
 * 26B model at ~12 tokens/sec: a title analysis with a 69,000-character prompt
 * spent 36 seconds on prompt processing and then generated 3,136 tokens before
 * the fetch aborted at exactly 300s, mid-sentence. The role's configured
 * ceiling was 32,000 tokens, which at that rate needs about 45 minutes — the
 * request could not have succeeded at any prompt size. LM Studio logged it as
 * "Client disconnected", which reads as the server's fault rather than ours.
 *
 * Five minutes is a plausible ceiling for a cloud API and a wrong one for a
 * large model on someone's own GPU, which is the entire point of these two
 * providers. The value now has to clear the slowest legitimate generation
 * rather than the fastest.
 *
 * It stays a backstop, not a budget: nothing waits this long on a healthy
 * call, and its only job is to stop a genuinely dead connection from holding a
 * job forever. A wall-clock cap cannot tell "slow" from "hung" — only a
 * streaming response can, because a stalled stream is visible between chunks —
 * so the number is deliberately far above any real generation instead of
 * tuned close to one.
 *
 * **RAISING THIS IS NOT SUFFICIENT ON ITS OWN, AND THAT IS MEASURED.** Node's
 * fetch enforces its own `headersTimeout`, default 300s, which no AbortSignal
 * can extend. Probed on Node v24.18.0 against a server that withholds its
 * response: both a delayed-headers and a delayed-body case failed at 306.5s
 * with `UND_ERR_HEADERS_TIMEOUT`, with no signal passed at all. A
 * **non-streaming** call — `generateText`, which is what `analysis/generate.ts`
 * uses — gets no response headers until the model has finished, so any local
 * generation over five minutes still dies there regardless of this constant.
 *
 * The real fix for those paths is to stream: an SSE response sends headers at
 * once and chunks continuously, so neither of Node's timeouts is ever reached.
 * Until that lands, this raise only helps calls whose headers arrive promptly.
 */
const LOCAL_INFERENCE_TIMEOUT_MS = 60 * 60 * 1000

/**
 * A fetch with the patience local inference needs.
 *
 * The caller's own signal is kept alongside the timeout rather than replaced by
 * it: the SDK passes an abort signal for a cancelled generation, and overwriting
 * it means a user who closes the chat leaves the model grinding away with
 * nothing left to read the answer.
 */
const localInferenceFetch: typeof fetch = (url, options) => {
  const timeout = AbortSignal.timeout(LOCAL_INFERENCE_TIMEOUT_MS)
  const caller = options?.signal
  return fetch(url, {
    ...options,
    signal:
      caller && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([caller, timeout])
        : timeout,
  })
}

/**
 * Z.AI's international endpoint. The mainland platform is a DIFFERENT service
 * at https://open.bigmodel.cn/api/paas/v4 — separate account, separate key,
 * and a catalog that includes embedding models this one does not — so the base
 * URL is offered as an editable field rather than baked in here.
 *
 * The trailing path matters: @ai-sdk/openai-compatible appends /chat/completions
 * to it verbatim, so a URL ending at the host answers 404 and reads as a dead
 * key rather than a wrong address.
 */
const ZAI_BASE_URL = 'https://api.z.ai/api/paas/v4'

/**
 * An OpenRouter provider, the one way one is built.
 *
 * Shared by the cached factory below and the connection test's flex probe,
 * which needs its own instance (it wraps the fetch to read the response's served
 * tier) and must otherwise be the production request — a probe that builds its
 * request differently would prove something about itself, not about the path
 * every role call takes.
 */
function createOpenRouterProvider(
  apiKey: string | undefined,
  role: AIFunction | undefined,
  fetchImpl: typeof fetch = createOpenRouterUsageFetch(role)
): ReturnType<typeof createOpenRouter> {
  return createOpenRouter({
    apiKey,
    // Every response carries a `usage` object with the credits actually
    // spent; this fetch reads it and writes the ledger the spend dashboard
    // is built on. See lib/openrouter-usage.ts.
    fetch: fetchImpl,
    // Attribution on openrouter.ai's own activity page, so a shared key's
    // spend can be traced back to this app.
    headers: {
      'HTTP-Referer': 'https://github.com/dgruhin-hrizn/aperture',
      'X-Title': 'Aperture',
    },
    // Documented as always-on now, and accepted-and-ignored when it is.
    // Stated explicitly so the dependency is visible at the call site.
    extraBody: { usage: { include: true } },
  })
}

/**
 * Create a provider instance based on configuration.
 *
 * `role` is only an attribution label: OpenRouter instances get a fetch that
 * writes every call to the inference ledger, and the HTTP layer has no other way
 * to learn which AI function made the request. It is part of the cache key so
 * two roles sharing one key still get their own (correctly labelled) instance.
 */
function createProviderInstance(providerConfig: ProviderConfig, role?: AIFunction): unknown {
  const cacheKey = getCacheKey(providerConfig, role)
  const cached = cachedProviders.get(cacheKey)
  if (cached) return cached

  let instance: unknown

  switch (providerConfig.provider) {
    case 'openai':
      instance = createOpenAI({
        apiKey: providerConfig.apiKey,
        baseURL: providerConfig.baseUrl,
      })
      break

    case 'anthropic':
      instance = createAnthropic({
        apiKey: providerConfig.apiKey,
      })
      break

    case 'ollama':
      instance = createOllama({
        baseURL: providerConfig.baseUrl ?? 'http://localhost:11434',
        fetch: localInferenceFetch,
      })
      break

    // Inference goes over LM Studio's OPENAI-COMPATIBLE endpoints, not its
    // native `/api/v1/chat`, and that is a capability decision rather than a
    // convenience one. LM Studio's own endpoint comparison marks `/api/v1/chat`
    // ❌ for **custom tools** (its tools are MCP servers) and ❌ for
    // **including assistant messages in the request**. This app's assistant is
    // twelve local function tools driven over multiple steps that resend the
    // accumulated tool results each time (see the step-budget rule), so the
    // native endpoint cannot run it — and there is no native embeddings
    // endpoint under /api/v1 at all.
    //
    // The catalog is a different question and is read from the native API,
    // which is the only place tool support and model type are published. See
    // local-model-capabilities.ts.
    //
    // It is a provider of its own rather than a preset of the one below because
    // the difference is knowing WHICH server is at the other end: only a named
    // LM Studio can offer to read its catalog, report per-model tool support, or
    // explain itself in the setup wizard. "OpenAI-Compatible" has to assume the
    // operator already knows all of that. There is no @ai-sdk/lmstudio package;
    // openai-compatible is what LM Studio's own docs point at.
    case 'lmstudio':
      instance = createOpenAICompatible({
        name: 'lmstudio',
        // Normalised, because discovery tolerates a missing /v1 and inference
        // cannot — see lmStudioInferenceBaseUrl.
        baseURL: lmStudioInferenceBaseUrl(providerConfig.baseUrl),
        // Optional in LM Studio and off by default, but it can be told to
        // require one. Sending a key it did not ask for is harmless.
        apiKey: providerConfig.apiKey,
        fetch: localInferenceFetch,
      })
      break

    // Unsloth Studio speaks the OpenAI wire format under /v1, backed by
    // llama-server, so it takes the same provider LM Studio does, for the same
    // reason it is named rather than an "OpenAI-Compatible" preset: only a named
    // Unsloth can read its model list and say what it needs (unslothServer.ts).
    // Nothing here sends `enable_tools`, Unsloth's opt-in for its own server-
    // side Python, terminal and web search — the assistant's tools are this
    // app's, and those must never run on the operator's machine on its behalf.
    case 'unsloth':
      instance = createOpenAICompatible({
        name: 'unsloth',
        baseURL: unslothInferenceBaseUrl(providerConfig.baseUrl),
        // Optional: Unsloth's keyless access covers localhost and private
        // addresses, and a Tailscale or public address needs `sk-unsloth-…`.
        apiKey: providerConfig.apiKey,
        // A local generation; a reload after Unsloth's idle unload is minutes.
        fetch: localInferenceFetch,
      })
      break

    case 'openai-compatible':
      instance = createOpenAICompatible({
        name: 'openai-compatible',
        baseURL: providerConfig.baseUrl ?? 'http://localhost:1234/v1',
        apiKey: providerConfig.apiKey,
      })
      break

    case 'groq':
      instance = createGroq({
        apiKey: providerConfig.apiKey,
      })
      break

    case 'google':
      instance = createGoogleGenerativeAI({
        apiKey: providerConfig.apiKey,
      })
      break

    case 'deepseek':
      instance = createDeepSeek({
        apiKey: providerConfig.apiKey,
      })
      break

      case 'openrouter':
        instance = createOpenRouterProvider(providerConfig.apiKey, role)
        break

      // Z.AI speaks the OpenAI wire format at its own base URL, so there is no
      // dedicated package to install and none is wanted: the community
      // `zhipu-ai-provider` is pinned to @ai-sdk/provider@3 (spec v3) on its
      // current line, which `ai@5` refuses with UnsupportedModelVersionError —
      // the same major-skew trap F-098 records for @ai-sdk/openai-compatible
      // itself. What it would have added over this is an embeddings model, and
      // Z.AI does not serve one (see zai.json).
      //
      // `name` is load-bearing beyond the label: OpenAICompatibleChatLanguageModel
      // derives its providerOptions namespace from it (`config.provider.split(".")[0]`),
      // so this is what makes `providerOptions.zai` reach the request and is why
      // MECHANISM_PROVIDER can name `zai` for the reasoning-effort mechanism.
      //
      // The base URL is editable rather than fixed because Z.AI is two
      // platforms: api.z.ai (international) and open.bigmodel.cn (mainland),
      // separate accounts with separate keys and a differing model catalog.
      case 'zai':
        instance = createOpenAICompatible({
          name: 'zai',
          baseURL: providerConfig.baseUrl ?? ZAI_BASE_URL,
          apiKey: providerConfig.apiKey,
          // Z.AI reports token counts but not money, so this writes the counts
          // and prices them from the published catalog. See lib/zai-usage.ts
          // for why an estimate is worth recording and how it can be wrong.
          fetch: createZaiUsageFetch(role),
        })
        break

      case 'huggingface':
        instance = createHuggingFace({
          apiKey: providerConfig.apiKey,
        })
        break

      default:
        throw new Error(`Unknown provider: ${providerConfig.provider}`)
  }

  cachedProviders.set(cacheKey, instance)
  return instance
}

// ============================================================================
// Credential Resolution
// ============================================================================

/**
 * Remove a provider's saved API key everywhere one is stored: the shared
 * per-provider store and every role's own copy. Returns how many places held
 * one.
 *
 * Needed once a key became optional (Unsloth Studio): an empty key field means
 * "keep the saved one", which is right while a provider cannot work without a
 * key and leaves no way back to keyless access once one is saved. And it has to
 * be every copy, because `resolveApiKeyForProvider` lends a role's own key to
 * the others, so clearing the shared store alone would leave the key in use.
 */
export async function forgetProviderApiKey(provider: ProviderType): Promise<number> {
  let removed = 0

  const credsJson = await getSystemSetting('ai_provider_credentials')
  // Read as `resolveApiKeyForProvider` reads it: a row that does not parse is
  // skipped, not thrown. Nothing can borrow a key from a store nobody can read,
  // so the roles' own copies below are what is still in use, and a throw here
  // would leave exactly those behind.
  let creds: Record<string, { apiKey?: string; baseUrl?: string }> | null = null
  if (credsJson) {
    try {
      creds = JSON.parse(credsJson) as Record<string, { apiKey?: string; baseUrl?: string }>
    } catch (e) {
      logger.warn({ error: e }, 'Failed to parse ai_provider_credentials; clearing role keys only')
    }
  }
  if (creds) {
    const entry = creds[provider]
    if (entry?.apiKey) {
      removed++
      const { apiKey: _removed, ...rest } = entry
      if (rest.baseUrl) creds[provider] = rest
      else delete creds[provider]
      await setSystemSetting('ai_provider_credentials', JSON.stringify(creds), 'Stored credentials for AI providers')
    }
  }

  const config = await getAIConfig()
  let changed = false
  for (const fn of AI_FUNCTIONS) {
    const role = config[fn]
    if (role?.provider === provider && role.apiKey) {
      const { apiKey: _removed, ...rest } = role
      config[fn] = rest
      removed++
      changed = true
    }
  }
  if (changed) await setAIConfig(config)
  // The cached instances were built with the key.
  cachedProviders.clear()

  return removed
}

/**
 * Resolve an API key for a provider from the shared per-provider credential
 * store, falling back to any other configured function that already uses the
 * same provider. Lets optional roles (e.g. Web Search) reuse a key entered for
 * another role instead of requiring it to be re-entered — and re-persisted —
 * per role. Returns undefined if nothing is found (caller decides what to do).
 */
async function resolveApiKeyForProvider(provider: ProviderType): Promise<string | undefined> {
  // 1) Shared per-provider credential store (written by the settings UI)
  const credsJson = await getSystemSetting('ai_provider_credentials')
  if (credsJson) {
    try {
      const creds = JSON.parse(credsJson) as Record<string, { apiKey?: string }>
      if (creds[provider]?.apiKey) return creds[provider].apiKey
    } catch (e) {
      logger.warn({ error: e }, 'Failed to parse ai_provider_credentials')
    }
  }

  // 2) Any other configured function already using this provider.
  //
  // Neither role that can spend Google grounding quota is a donor here. Their
  // keys exist to hold free-tier quota the operator chose to keep separate, and
  // lending one out would put that spend back on the same Google project —
  // silently, and in the one place where the whole design is about keeping
  // quotas apart. They still *borrow* (see withResolvedCredentials); they just
  // never lend. `titleAnalysis` qualifies because it can be switched to
  // Gemini's built-in search (core `analysis/mode.ts`).
  const config = await getAIConfig()
  for (const fn of [
    'chat',
    'embeddings',
    'textGeneration',
    'exploration',
    'analysisLinks',
  ] as AIFunction[]) {
    const fnConfig = config[fn]
    if (fnConfig?.provider === provider && fnConfig.apiKey) return fnConfig.apiKey
  }

  return undefined
}

/**
 * Resolve a provider's base URL from the shared credential store or any
 * configured function already using it. Mirrors resolveApiKeyForProvider —
 * needed when probing local servers without a function config in hand.
 */
async function resolveBaseUrlForProvider(provider: ProviderType): Promise<string | undefined> {
  const credsJson = await getSystemSetting('ai_provider_credentials')
  if (credsJson) {
    try {
      const creds = JSON.parse(credsJson) as Record<string, { baseUrl?: string }>
      if (creds[provider]?.baseUrl) return creds[provider].baseUrl
    } catch (e) {
      logger.warn({ error: e }, 'Failed to parse ai_provider_credentials')
    }
  }

  const config = await getAIConfig()
  // Unlike the API key above, a base URL carries no quota, so every role is a
  // valid donor.
  for (const fn of [
    'chat',
    'embeddings',
    'textGeneration',
    'exploration',
    'webSearch',
    'titleAnalysis',
    'analysisLinks',
  ] as AIFunction[]) {
    const fnConfig = config[fn]
    if (fnConfig?.provider === provider && fnConfig.baseUrl) return fnConfig.baseUrl
  }

  return undefined
}

/**
 * OpenRouter's own account view for whichever key this instance is using:
 * credits left and rolling spend. The key never leaves this module — callers get
 * the numbers, not the credential. Null when OpenRouter isn't configured at all
 * or the lookup failed.
 */
export async function getOpenRouterAccountStatus(): Promise<OpenRouterAccountStatus | null> {
  const apiKey = await resolveApiKeyForProvider('openrouter')
  return fetchOpenRouterKeyStatus(apiKey)
}

/**
 * Return a provider config guaranteed to carry an API key when one is available
 * anywhere in the configuration. No-op when the config already has its own key.
 */
async function withResolvedCredentials(config: ProviderConfig): Promise<ProviderConfig> {
  if (config.apiKey) return config
  const apiKey = await resolveApiKeyForProvider(config.provider)
  return apiKey ? { ...config, apiKey } : config
}

// ============================================================================
// Model Factory Functions
// ============================================================================

/**
 * Get an embedding model instance for the configured provider.
 *
 * Credentials go through `withResolvedCredentials` for the same reason every
 * other model factory here does, and this was the one that did not. The
 * settings UI writes keys to the shared per-provider store
 * (`ai_provider_credentials`), so a role's own `apiKey` is frequently absent —
 * and `createProviderInstance` reads that field directly. The result was a
 * provider reporting "API key is missing" while the settings page displayed the
 * key correctly, because both statements were true about different places.
 *
 * It stayed latent because it only bites when the role config carries no inline
 * copy, which is exactly what happens when the embeddings model is changed: the
 * role gets rewritten and the key lives in the shared store from then on. So
 * the failure arrives attached to a model switch and looks like the new model's
 * fault.
 */
/**
 * The AI SDK's per-call provider options. Spelled out rather than imported:
 * `ai` exports the shape's leaf type but not the alias itself.
 */
export type EmbeddingProviderOptions = Record<string, Record<string, JSONValue>>

export interface EmbeddingInvocation {
  /**
   * The raw model. Prefer {@link EmbeddingInvocation.embedOne} /
   * {@link EmbeddingInvocation.embedBatch} — this is exposed for tests and for
   * the rare caller that genuinely needs the handle, and using it directly
   * bypasses {@link EmbeddingInvocation.prepareText}.
   */
  model: EmbeddingModel<string>
  /**
   * Carries Google's native `taskType`; `undefined` for every other provider,
   * where the mode is baked into the model instance or into the text instead.
   */
  providerOptions?: EmbeddingProviderOptions
  /**
   * The value to write into (and match against) the row's `model` column.
   * Bundled with the model deliberately — see the function comment.
   */
  setId: string
  /** The mode actually in force, for logging. */
  inputType?: EmbeddingInputType
  /** How that mode reaches the model, for logging. */
  inputTypeMechanism: 'parameter' | 'textPrefix' | 'none'
  /**
   * The literal string put in `input_type`, which is NOT always the mode's
   * canonical name — Google's upstreams want their own upper-case enum.
   *
   * Exposed purely so it can be LOGGED. A wrong value here is what killed a
   * library embed run on its first batch, and the job log named the canonical
   * mode, the mechanism and the set id while saying nothing about the one
   * string that was actually wrong. Undefined for a text-prefix or unmoded
   * model, which send no field at all.
   */
  inputTypeWire?: string
  /** The pinned OpenRouter upstream, if any. */
  providerOnly?: string
  /**
   * Applies this model's task prefix. Identity when the model takes its mode as
   * a parameter, or takes none at all.
   */
  prepareText(text: string): string
  /** Embed one value in this space, prefix applied. */
  embedOne(text: string): Promise<number[]>
  /** Embed a batch in this space, prefix applied to every value. The signal ends it early. */
  embedBatch(texts: string[], abortSignal?: AbortSignal): Promise<number[][]>
}

/**
 * Everything needed to produce a vector AND to file it correctly: the model,
 * the per-call provider options, and the set identity those two imply.
 *
 * WHY ONE BUNDLE RATHER THAN A MODEL GETTER. The two halves cannot be allowed
 * to disagree. A vector embedded in the semantic-similarity space and stored
 * under the default space's identity is not detectably wrong from anywhere: it
 * has the right dimension, a unit norm, and a plausible cosine against its
 * neighbours. It simply answers a different question than the rows beside it,
 * and the recommender averages the two into a centroid that means nothing —
 * the same failure mode `resolveEmbeddingSpace` refuses outright for centred
 * vs raw vectors, and for the same reason.
 *
 * The previous shape invited exactly that. `embedMovies` fetched the model,
 * then `storeEmbeddings` separately re-read the config to build the identity
 * string — two `getFunctionConfig` calls, so an admin saving the settings card
 * mid-pass would have half a batch filed under the wrong set. Handing both out
 * together closes it, and makes a new call site that forgets the mode a
 * compile error rather than a silent mixture.
 */
export async function getEmbeddingInvocation(): Promise<EmbeddingInvocation> {
  const config = await getFunctionConfig('embeddings')

  if (!config) {
    throw new Error(
      'Embedding provider is not configured. Please configure it in Settings > AI.'
    )
  }

  const resolved = await withResolvedCredentials(config)
  const provider = createProviderInstance(resolved, 'embeddings')
  const modelId = resolved.model

  // The mode is dropped for a provider that has nowhere to put it, so the set
  // identity keeps describing what was actually sent. The settings route
  // refuses the combination, so reaching this is a config written before that
  // guard existed (or by hand); a warning is the right volume for something
  // that degrades to the default space rather than failing.
  const requested = resolveEmbeddingInputType(config)
  const inputType = providerSupportsInputType(resolved.provider) ? requested : undefined

  if (requested && !inputType) {
    logger.warn(
      { provider: resolved.provider, requested },
      'Embedding input type ignored: provider cannot carry one'
    )
  }

  // HOW the mode is delivered is a property of the model, not the provider.
  //
  // gemini-embedding-2 dropped `task_type` and moved task conditioning into the
  // prompt, so it ignores `input_type` outright — measured, its
  // `semantic_similarity` output is byte-identical to sending nothing, while
  // the documented text prefix moves the vector to cosine 0.811 from bare text.
  // Reading that byte-identity as "its default is already semantic" is the
  // mistake this branch exists to make impossible.
  //
  // Exactly one path is taken. A `textPrefix` model is sent no parameter: a
  // field it ignores is noise in the request, and worse, reads to the next
  // maintainer as though the mode were being delivered that way.
  const metadata = getModel(resolved.provider, modelId, 'embeddings')
  const {
    mechanism,
    prefix: textPrefix,
    parameterValue,
  } = resolveInputTypeDelivery({
    inputType,
    mechanism: metadata?.inputTypeMechanism,
    prefixes: metadata?.inputTypePrefixes,
    values: metadata?.inputTypeValues,
  })

  // A `textPrefix` model asked for a mode it has no verified prefix for cannot
  // deliver it. Refused at the settings route; reaching here means a config
  // written before that guard, and the safe direction is the unconditioned
  // space every other row of that set would be in.
  if (inputType && mechanism === 'none') {
    logger.warn(
      { provider: resolved.provider, model: modelId, requested: inputType },
      'No verified way to deliver this mode on this model; embedding unconditioned'
    )
  }

  // Pinned routing. Only meaningful on OpenRouter, and only load-bearing for a
  // parameter mode -- but sent whenever configured, because an operator who
  // pinned an upstream meant it.
  const providerOnly =
    resolved.provider === 'openrouter' ? config.embeddingProviderOnly?.trim() : undefined

  // Built from the SAME raw fields every reader passes, and from no local
  // knowledge at all. `embeddingSetId` applies the provider rules itself, so
  // the writer cannot pre-filter its way to an id no reader would reproduce --
  // which is exactly what a mechanism argument here used to do.
  const setId = embeddingSetId({
    provider: resolved.provider,
    model: modelId,
    embeddingInputType: config.embeddingInputType,
    embeddingProviderOnly: config.embeddingProviderOnly,
  })

  // Refused at the settings route, so reaching this means a config written
  // before that guard. Loud, because the result is a set that cannot be
  // repaired by anything short of re-embedding it.
  if (requiresProviderPin({ provider: resolved.provider, mechanism, pin: providerOnly })) {
    logger.error(
      { provider: resolved.provider, model: modelId, mode: inputType },
      'Embedding mode is a request parameter with no pinned upstream: this set will be a MIXTURE of two spaces'
    )
  }

  const prepareText = (text: string): string =>
    textPrefix ? `${textPrefix}${text}` : text

  // Only a `parameter` model is sent the field. Two values, deliberately not
  // one: `parameterMode` is OUR canonical name and is what the set identity and
  // the Google native path speak; `parameterWire` is the literal string the
  // upstream accepts, which for gemini-embedding-001 through OpenRouter is
  // Google's own upper-case enum. Collapsing them sends `semantic_similarity`
  // to a Vertex batch endpoint, which answers 400 rather than ignoring it.
  const parameterMode = mechanism === 'parameter' ? inputType : undefined
  const parameterWire = mechanism === 'parameter' ? parameterValue : undefined

  const model = ((): EmbeddingModel<string> => {
    switch (resolved.provider) {
      case 'openai':
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (provider as any).embedding(modelId)

      case 'ollama':
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (provider as any).embedding(modelId)

      // LM Studio is served by the same openai-compatible provider, so it
      // exposes the same method. Omitting it here would not degrade embeddings,
      // it would throw on the first batch — the switch has no working default.
      // `unsloth` is absent on purpose and falls to that default: its
      // /v1/embeddings may answer from a model other than the one named, which
      // would store one space's vectors under another's set id (unsloth.json).
      case 'google':
      case 'lmstudio':
      case 'openai-compatible':
      case 'huggingface':
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (provider as any).textEmbeddingModel(modelId)

      case 'openrouter':
        // `extraBody` is spread verbatim into the outgoing /embeddings JSON by
        // @openrouter/ai-sdk-provider, which is what makes OpenAI-shaped extras
        // like `input_type` reachable at all. Omitted entirely when there is no
        // parameter mode, so the request stays byte-identical to what shipped
        // before this existed.
        return (provider as any).textEmbeddingModel( // eslint-disable-line @typescript-eslint/no-explicit-any
          modelId,
          parameterWire || providerOnly
            ? {
                extraBody: {
                  ...(parameterWire ? { input_type: parameterWire } : {}),
                  ...(providerOnly
                    ? { provider: { only: [providerOnly], allow_fallbacks: false } }
                    : {}),
                },
              }
            : undefined
        )

      default:
        throw new Error(`Provider ${resolved.provider} does not support embeddings`)
    }
  })()

  // Google takes its native taskType per call rather than at construction, so
  // this one rides in providerOptions. The AI SDK validates the enum, which is
  // why googleTaskTypeFor returns Google's spelling rather than ours.
  const googleTask =
    resolved.provider === 'google' ? googleTaskTypeFor(parameterMode) : undefined
  const providerOptions = googleTask ? { google: { taskType: googleTask } } : undefined

  const { embed, embedMany } = await import('ai')

  return {
    model,
    providerOptions,
    setId,
    inputType,
    inputTypeMechanism: mechanism,
    inputTypeWire: parameterWire,
    providerOnly,
    prepareText,
    async embedOne(text: string): Promise<number[]> {
      const { embedding } = await embed({
        model,
        value: prepareText(text),
        providerOptions,
      })
      return embedding
    },
    async embedBatch(texts: string[], abortSignal?: AbortSignal): Promise<number[][]> {
      const { embeddings } = await embedMany({
        model,
        values: texts.map(prepareText),
        providerOptions,
        ...(abortSignal ? { abortSignal } : {}),
      })
      return embeddings
    },
  }
}


/**
 * What this provider+model declares about reasoning, or null for "takes none".
 *
 * The two providers are asked differently on purpose. OpenRouter publishes
 * `reasoning.supported_efforts` per model in a catalog this app already caches
 * daily, so the answer is LIVE — which matters, because its chat models are all
 * user-entered and no static file could know what an operator typed in. Native
 * Google has no such endpoint, so its models declare `reasoningMechanism` in
 * `google.json` and the SDK's own enum fixes the words.
 *
 * A model the catalog does not list returns null and therefore gets no control,
 * which is the safe direction: the failure of guessing wrong is a 400 on a batch
 * job an operator just reconfigured.
 */
export async function getReasoningModelFacts(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<ReasoningCapableModel | null> {
  if (provider === 'openrouter') {
    const info = await getOpenRouterModelInfo(modelId)
    // An empty list is not the same as a missing one only in that both mean
    // "no control"; collapsing them here keeps every caller from having to care.
    if (!info?.supportedEfforts?.length) return null
    return { reasoningMechanism: 'effort', supportedEfforts: info.supportedEfforts }
  }

  const model = getModel(provider, modelId, fn)
  if (model?.reasoningMechanism) return model

  return inferredReasoningFacts(provider, modelId)
}

/**
 * Reasoning facts for a model the catalog does not list.
 *
 * Only Z.AI has any, and only because it is the one provider where a missing
 * mechanism costs money rather than merely a missing control — see
 * `isGlmReasoningModel` for the full argument. Every other provider returns null
 * here, which is `ReasoningMechanism`'s rule that absent is a positive fact.
 *
 * Shared by `getReasoningModelFacts` (what the request builder and the save
 * validator ask) and `getModelsForFunctionWithCustom` (what the picker offers),
 * so a custom model cannot be offered a control the sender would then refuse.
 */
function inferredReasoningFacts(
  provider: string,
  modelId: string
): ReasoningCapableModel | null {
  if (provider === 'zai' && isGlmReasoningModel(modelId)) {
    return { reasoningMechanism: 'reasoningEffort' }
  }
  return null
}

/**
 * The effort words this role's chosen model accepts, weakest first.
 *
 * Empty means offer no control. Shared by the settings route's validation and
 * the models endpoint that feeds the dropdown, so the list an operator is shown
 * and the list they are allowed to save cannot drift apart.
 */
export async function getSupportedReasoningEfforts(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<readonly string[]> {
  return orderReasoningEfforts(reasoningEffortsFor(await getReasoningModelFacts(provider, modelId, fn)))
}

/**
 * The reasoning effort configured for a role, or undefined for "send nothing".
 *
 * Separate from {@link getReasoningProviderOptionsFor} because the two answer
 * different questions and one caller needs only the first: the title-analysis
 * writer walks a list of model ATTEMPTS that each carry their own provider and
 * model id, so it reads the effort once and resolves it per attempt.
 */
export async function getReasoningEffortFor(fn: AIFunction): Promise<string | undefined> {
  return resolveReasoningEffort(await getFunctionConfig(fn))
}

/**
 * The `providerOptions` capping reasoning for one specific provider+model.
 *
 * Undefined means send nothing, and the call must then omit the key entirely
 * rather than passing undefined through.
 *
 * The warn is the only place an operator learns a saved effort is not reaching
 * the model. The settings route refuses every combination that lands here, so
 * arriving means a config written before that guard existed — or, far more
 * likely, a role whose MODEL was changed afterwards to one with a different
 * vocabulary. That second case is why this is resolved per call instead of
 * validated once at save: OpenRouter's catalog moves under a stored setting.
 */
export async function getReasoningProviderOptionsFor(
  provider: string,
  modelId: string,
  fn: AIFunction,
  effort: string | undefined
): Promise<Record<string, Record<string, JSONValue>> | undefined> {
  if (!effort) return undefined

  const model = await getReasoningModelFacts(provider, modelId, fn)
  const { providerOptions, undeliverable } = resolveReasoningOptions({ provider, model, effort })

  if (undeliverable) {
    logger.warn(
      {
        role: fn,
        provider,
        model: modelId,
        effort,
        undeliverable,
        supported: reasoningEffortsFor(model),
      },
      undeliverable === 'effort'
        ? 'Reasoning effort ignored: this model does not offer that level'
        : undeliverable === 'provider'
          ? 'Reasoning effort ignored: that mechanism belongs to another provider'
          : 'Reasoning effort ignored: this model takes no reasoning effort'
    )
    return undefined
  }

  return providerOptions as Record<string, Record<string, JSONValue>> | undefined
}

/**
 * The `providerOptions` capping this role's reasoning, resolved against the
 * role's own configured provider and model.
 */
export async function getReasoningProviderOptions(
  fn: AIFunction
): Promise<Record<string, Record<string, JSONValue>> | undefined> {
  const config = await getFunctionConfig(fn)
  if (!config) return undefined
  return getReasoningProviderOptionsFor(
    config.provider,
    config.model,
    fn,
    resolveReasoningEffort(config)
  )
}

/**
 * The reasoning cap for SHORT interactive text on one provider+model: the
 * weakest effort the model offers at or above `SHORT_TEXT_REASONING_FLOOR`
 * (`low`), whatever the role is configured with.
 *
 * Deliberately not {@link getReasoningProviderOptions}. The role's effort is
 * chosen for batch prose, and sending it here is what starved these calls — see
 * the floor's docstring. `effort` comes back beside the options so a caller can
 * log what was actually asked for; both are undefined for a model that publishes
 * no effort vocabulary, which is then sent nothing.
 */
export async function getShortTextReasoningFor(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<ChosenReasoning> {
  return getChosenReasoningFor(provider, modelId, fn, (offered) => weakestEffortAtOrAbove(offered))
}

/** An effort picked from a model's own list, and the options that send it. */
export interface ChosenReasoning {
  effort?: string
  providerOptions?: Record<string, Record<string, JSONValue>>
}

/**
 * The reasoning options for an effort `choose` picks from what this model
 * offers (weakest first). Both undefined when it picks nothing or the model
 * publishes no vocabulary, and the call is then sent nothing.
 *
 * `choose` should return a word from the list it is given: a word the model
 * does not offer would be undeliverable and is sent as nothing.
 */
export async function getChosenReasoningFor(
  provider: string,
  modelId: string,
  fn: AIFunction,
  choose: (offered: readonly string[]) => string | undefined
): Promise<ChosenReasoning> {
  const model = await getReasoningModelFacts(provider, modelId, fn)
  const effort = choose(orderReasoningEfforts(reasoningEffortsFor(model)))
  if (!effort) return {}

  // Chosen from the model's own list, so this cannot be undeliverable for the
  // effort; `provider` stays possible in principle (a catalog entry naming
  // another provider's mechanism), and then nothing is sent.
  const { providerOptions } = resolveReasoningOptions({ provider, model, effort })
  if (!providerOptions) return {}
  return {
    effort,
    providerOptions: providerOptions as Record<string, Record<string, JSONValue>>,
  }
}

/**
 * The parameters this role's chosen model accepts, for the picker and the save
 * route. Empty means offer no sampling control.
 *
 * Shared by both so the fields an operator is shown and the values they are
 * allowed to save cannot drift — `getSupportedReasoningEfforts`' rule, one
 * capability over.
 */
export async function getSupportedGenerationParams(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<readonly GenerationParameter[]> {
  return generationParamsFor(await getSamplingModelFacts(provider, modelId, fn))
}

/**
 * What a model declares about sampling.
 *
 * OpenRouter only, and that is the whole design rather than a gap: its
 * catalogue is the one source that says per model whether `temperature` is
 * accepted, and every other provider returns null here, which reads as "no
 * control". See ./generationParams.ts for why an unverified provider is not
 * given one on the strength of the field usually working.
 *
 * The custom path matters most: OpenRouter's chat models are all user-entered,
 * so this lookup is how a hand-typed `deepseek/deepseek-v4.1-flash` gets a
 * control at all.
 */
async function getSamplingModelFacts(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<{ supportedParameters?: readonly string[] } | null> {
  if (provider === 'openrouter') {
    const info = await getOpenRouterModelInfo(modelId)
    if (!info?.supportedParameters?.length) return null
    return { supportedParameters: info.supportedParameters }
  }
  return getModel(provider, modelId, fn) ?? null
}

/**
 * The sampling values configured for a role, or an empty object.
 *
 * Separate from {@link getGenerationParamsFor} for the reason the reasoning
 * pair is split: the title-analysis writer walks a list of model ATTEMPTS that
 * each carry their own provider and model id, so it reads the role's values
 * once and resolves deliverability per attempt rather than per database read.
 */
export async function getGenerationParamsForRole(
  fn: AIFunction
): Promise<{ temperature?: number; topP?: number }> {
  return resolveGenerationParams(await getFunctionConfig(fn))
}

/**
 * The sampling options to spread into a call, for one specific provider+model.
 *
 * An empty object means send nothing, and the call must then omit both keys
 * rather than passing undefined through — `streamText({ temperature: undefined })`
 * is not the same request as omitting it on every provider.
 *
 * The warn is the only place an operator learns a saved value is not reaching
 * the model, and OpenRouter makes that necessary rather than merely tidy: it
 * DROPS a parameter an upstream does not support instead of erroring, so
 * without this the setting is visible, saved, and observably inert — which
 * looks exactly like sampling having no effect on that model's writing.
 */
export async function getGenerationParamsFor(
  provider: string,
  modelId: string,
  fn: AIFunction,
  params: { temperature?: number; topP?: number }
): Promise<{ temperature?: number; topP?: number }> {
  if (params.temperature == null && params.topP == null) return {}

  const model = await getSamplingModelFacts(provider, modelId, fn)
  const delivery = resolveGenerationDelivery({ model, params })

  if (delivery.undeliverable.length > 0) {
    logger.warn(
      {
        role: fn,
        provider,
        model: modelId,
        undeliverable: delivery.undeliverable,
        supported: generationParamsFor(model),
      },
      'Sampling settings ignored: this model does not accept them'
    )
  }

  return delivery.params
}

/**
 * The tiers this role's chosen model can be asked for, for the save route.
 *
 * `null` means UNKNOWN — OpenRouter's endpoints listing could not be read — and
 * an empty list means the role, the provider or the model offers no choice.
 * Kept apart because the save route answers them differently: "try again" for
 * the first, "this model has no flex tier" for the second.
 */
export async function getSupportedServiceTiers(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<readonly ServiceTierOption[] | null> {
  if (provider !== 'openrouter' || !roleReadsServiceTier(fn)) return []
  const facts = await getOpenRouterServiceTierFacts(modelId)
  return facts == null ? null : serviceTierOptionsFor(facts)
}

/**
 * The upstreams this role's chosen model can be pinned to, for the save route.
 * Null = unknown (the endpoints listing could not be read); an empty list = the
 * role, the provider or the model offers none.
 */
export async function getUpstreamOptions(
  provider: string,
  modelId: string,
  fn: AIFunction
): Promise<UpstreamOption[] | null> {
  if (provider !== 'openrouter' || !roleReadsServiceTier(fn)) return []
  return upstreamOptionsFor(await getOpenRouterServiceTierFacts(modelId))
}

/**
 * The model-level settings a role's language model is built with. Today that is
 * only OpenRouter's service tier; an empty object means build it exactly as
 * before this existed.
 *
 * Model-level rather than a call option, which is what gives the tier complete
 * coverage: `@openrouter/ai-sdk-provider` merges a model's `extraBody` into
 * every request body that instance builds, streamed or not, below anything a
 * call adds. Every role builds its model in one getter, so no call site can be
 * the one that forgot — the trap `ROLES_WITH_GENERATION_PARAMS` is one role
 * long to avoid.
 *
 * The warn is the only place an operator learns a saved tier is not reaching
 * the model. The save route refuses flex for a model without it, so arriving
 * there means the model lost its flex endpoint since — or the role's model was
 * changed afterwards, which is why this is resolved per construction rather
 * than trusted from the save.
 */
async function getServiceTierModelSettings(
  config: ProviderConfig,
  fn: AIFunction
): Promise<LanguageModelSettings> {
  const tierSettings = await serviceTierSettings(config, fn)
  // The upstream pin rides in the same body (./upstreamPin.ts), sent whatever
  // the listing says: the operator named an endpoint, and a request routed
  // anywhere else would be one they did not choose.
  const pin = resolveUpstreamPin(config, roleReadsServiceTier(fn))
  if (!pin) return tierSettings
  return { extraBody: { ...(tierSettings.extraBody ?? {}), ...upstreamPinBody(pin) } }
}

/** What a role's language model is built with: OpenRouter body fields, or nothing. */
type LanguageModelSettings = {
  extraBody?: { service_tier?: StoredServiceTier; provider?: { only: string[]; allow_fallbacks: false } }
}

async function serviceTierSettings(
  config: ProviderConfig,
  fn: AIFunction
): Promise<{ extraBody?: { service_tier: StoredServiceTier } }> {
  const tier = roleReadsServiceTier(fn) ? resolveServiceTier(config) : undefined
  if (!tier) return {}

  const facts =
    config.provider === 'openrouter' ? await getOpenRouterServiceTierFacts(config.model) : null
  const delivery = resolveServiceTierDelivery({ provider: config.provider, tier, facts })

  if (delivery.undeliverable) {
    logger.warn(
      { role: fn, provider: config.provider, model: config.model, tier, undeliverable: delivery.undeliverable },
      delivery.undeliverable === 'model'
        ? 'Service tier ignored: this model has no flex endpoint on OpenRouter, so it runs at the standard rate'
        : 'Service tier ignored: only OpenRouter takes a service tier'
    )
    return {}
  }

  if (delivery.unverified) {
    logger.info(
      { role: fn, model: config.model, tier },
      'Service tier sent unverified: the endpoints listing could not be read (a model without flex routes at the standard rate)'
    )
  }

  return delivery.extraBody ? { extraBody: delivery.extraBody } : {}
}

/**
 * Build a language model from a provider instance, passing model-level settings
 * only when there are any — so a role with no tier calls the factory exactly as
 * it always has, with one argument.
 */
function instantiateLanguageModel(
  instance: unknown,
  modelId: string,
  settings: { extraBody?: Record<string, unknown> }
): LanguageModel {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const factory = instance as any
  return (settings.extraBody ? factory(modelId, settings) : factory(modelId)) as LanguageModel
}

/**
 * Get a chat model instance (with tool calling) for the configured provider
 */
export async function getChatModelInstance(): Promise<LanguageModel> {
  const config = await getFunctionConfig('chat')

  if (!config) {
    throw new Error(
      'Chat provider is not configured. Please configure it in Settings > AI.'
    )
  }

  // Validate tool calling support
  const validation = validateCapabilityForFeature('chat', config.provider, config.model)
  if (!validation.supported) {
    logger.warn({ provider: config.provider, model: config.model, reason: validation.reason },
      'Chat model may not support tool calling')
  }

  // Borrow a key from the shared store / another role on the same provider
  // when this role has no key of its own (mirrors getWebSearchModelInstance).
  const resolved = await withResolvedCredentials(config)
  const provider = createProviderInstance(resolved, 'chat')

  // All providers use similar API for language models
  return instantiateLanguageModel(provider, resolved.model, await getServiceTierModelSettings(config, 'chat'))
}

/** One usable grounding key, already turned into a model instance. */
export interface WebSearchAttempt {
  /** Which role's credentials this is — quota and cooldowns are per role. */
  role: AIFunction
  slot: WebSearchKeySlot
  provider: ProviderType
  modelId: string
  model: LanguageModel
}

/**
 * Human name for a grounding role, for error messages the operator reads.
 *
 * `webSearch` is the only grounding role today. The machinery below stays
 * role-parameterised anyway, because a self-hosted retrieval source is planned
 * as a third grounding option for discovery — and collapsing it to one role now
 * would only have to be undone.
 */
function roleLabel(role: AIFunction): string {
  return role === 'webSearch' ? 'Web Search' : role
}

/**
 * Slot names for a role's configured keys, for the usage panel.
 *
 * Deliberately derived from {@link getGroundingAttempts} rather than counted
 * from the config: the attempts builder dedupes keys, so counting the config
 * would show the panel a slot that never runs. Two functions computing the same
 * list independently is exactly how they drift. Provider instances are cached,
 * so the extra work is a map lookup.
 */
export async function getGroundingKeySlots(role: AIFunction): Promise<WebSearchKeySlot[]> {
  try {
    const attempts = await getGroundingAttempts(role)
    // Slots are assigned by position at creation, so N surviving keys always
    // carry slots 0..N-1 — rebuilding from the count restores configured order,
    // which getGroundingAttempts perturbs by sorting parked keys last.
    return attempts.map((_, i) => keySlotName(i))
  } catch {
    return []
  }
}

/**
 * Every API key configured for a grounding role, as ready-to-use models, in the
 * order they should be tried: keys currently parked by a 429 go last (but are
 * never dropped — trying a parked key beats doing nothing at all).
 *
 * Grounding is Google-only. If the role has no key of its own, fall back to the
 * shared credential store (then any other role on the same provider) so
 * grounding doesn't fail outright with a missing-key error.
 */
export async function getGroundingAttempts(role: AIFunction): Promise<WebSearchAttempt[]> {
  const config = await getFunctionConfig(role)

  if (!config) {
    throw new Error(
      `${roleLabel(role)} provider is not configured. Please configure it in Settings > AI.`
    )
  }

  const ownKey = config.apiKey?.trim()
  const resolved = await withResolvedCredentials(config)
  if (!resolved.apiKey) {
    logger.warn(
      { role, provider: resolved.provider },
      'Grounding role has no API key and none could be resolved for its provider'
    )
  } else if (!ownKey && role === 'titleAnalysis') {
    // Borrowing works, but it puts this role back on the very quota that giving
    // it its own credentials exists to keep it off — and on a free tier that
    // means a batch of analyses can starve the assistant's discovery.
    logger.warn(
      { role, provider: resolved.provider },
      'Title Analysis has no key of its own and is borrowing another role’s — it will compete for the same grounding quota'
    )
  }

  const attempts: WebSearchAttempt[] = []
  const seenKeys = new Set<string>()

  const addSlot = (apiKey: string | undefined) => {
    // A fallback that repeats an earlier key is not a fallback: same Google
    // project, same quota. Skip it instead of doubling the wasted requests.
    // Slot names are assigned from the attempt's position AFTER deduping, so a
    // duplicated key does not leave a gap in the sequence.
    const dedupeKey = apiKey ?? ''
    if (seenKeys.has(dedupeKey)) return
    seenKeys.add(dedupeKey)

    const instance = createProviderInstance({ ...resolved, apiKey }, role)
    attempts.push({
      role,
      slot: keySlotName(attempts.length),
      provider: resolved.provider,
      modelId: resolved.model,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: (instance as any)(resolved.model) as LanguageModel,
    })
  }

  addSlot(resolved.apiKey)
  for (const key of resolveFallbackKeys(config)) addSlot(key)

  const ready = attempts.filter((a) => !isSlotCoolingDown(role, a.slot))
  const parked = attempts.filter((a) => isSlotCoolingDown(role, a.slot))
  return [...ready, ...parked]
}

/** {@link getGroundingAttempts} for the Web Search role. */
export async function getWebSearchAttempts(): Promise<WebSearchAttempt[]> {
  return getGroundingAttempts('webSearch')
}

/**
 * Get a language model instance for the Web Search role (grounding-capable,
 * Google only for now). Used by the discovery pipeline to gather web-sourced
 * candidates in an ISOLATED call — separate from the chat assistant, so
 * grounding never mixes with the library tools (which the Gemini API rejects).
 *
 * Returns the best key available right now. Callers that can afford a retry
 * should prefer {@link withWebSearchModel}, which also switches keys mid-call
 * when the first one 429s and records the call against the usage meter.
 */
export async function getWebSearchModelInstance(): Promise<LanguageModel> {
  const attempts = await getWebSearchAttempts()
  if (attempts.length === 0) {
    throw new Error(
      'Web Search provider is not configured. Please configure it in Settings > AI.'
    )
  }
  return attempts[0].model
}

/** Token counts as the AI SDK reports them on a generation result. */
export interface WebSearchUsageTokens {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

/** What a {@link withWebSearchModel} callback hands back: the value, and what it cost. */
export interface WebSearchCallOutcome<T> {
  value: T
  usage?: WebSearchUsageTokens
}

/**
 * How a {@link withGroundingModel} callback reports the Google searches its
 * request ran (`groundingSearchCount`): call it as soon as the response is in.
 * A REPORT, not a return value, so the count survives a failure that comes
 * AFTER the searching — channel web expansion grounds in pass 1 and can then
 * throw in pass 2, and those searches were billed either way. Last call wins,
 * so a callback that retries inside one attempt reports the final request's
 * count (its own retries meter themselves). Never called: the row stores
 * "not recorded".
 */
export type NoteSearches = (count: number) => void

/**
 * Run a Web Search generation, moving to the fallback API key if the first one
 * comes back `429 RESOURCE_EXHAUSTED`, and logging every attempt to the usage
 * meter so the admin panel can show how much of the free tier is gone.
 *
 * Only quota failures move to the next key. A 400 or a safety refusal will fail
 * the same way on any key, and burning the spare key's quota to confirm that
 * helps nobody — those rethrow immediately, exactly as they did before.
 *
 * Throws when every key is exhausted (the last quota error), or when there is no
 * key at all, so existing fail-open callers keep failing open unchanged.
 */
export async function withGroundingModel<T>(
  role: AIFunction,
  run: (model: LanguageModel, attempt: WebSearchAttempt, noteSearches: NoteSearches) => Promise<WebSearchCallOutcome<T>>
): Promise<T> {
  const attempts = await getGroundingAttempts(role)
  if (attempts.length === 0) {
    throw new Error(
      `${roleLabel(role)} provider is not configured. Please configure it in Settings > AI.`
    )
  }

  let lastQuotaError: unknown
  for (const attempt of attempts) {
    let searchQueries: number | undefined
    const noteSearches: NoteSearches = (count) => {
      searchQueries = count
    }
    try {
      const outcome = await run(attempt.model, attempt, noteSearches)
      clearSlotCooldown(role, attempt.slot)
      await recordWebSearchCall({
        role,
        provider: attempt.provider,
        model: attempt.modelId,
        slot: attempt.slot,
        status: 'ok',
        ...outcome.usage,
        searchQueries,
      })
      return outcome.value
    } catch (err) {
      const quota = classifyQuotaError(err)
      await recordWebSearchCall({
        role,
        provider: attempt.provider,
        model: attempt.modelId,
        slot: attempt.slot,
        status: quota.isQuota ? 'rate_limited' : 'error',
        // Searches a request ran before failing were still billed.
        searchQueries,
      })

      if (!quota.isQuota) throw err

      markSlotExhausted(role, attempt.slot, quota, attempt.modelId)
      lastQuotaError = err
      logger.warn(
        {
          role,
          slot: attempt.slot,
          scope: quota.scope,
          remaining: attempts.length - attempts.indexOf(attempt) - 1,
        },
        'Grounding key is out of quota; trying the next key'
      )
    }
  }

  throw lastQuotaError
}

/** {@link withGroundingModel} for the Web Search role. */
export async function withWebSearchModel<T>(
  run: (model: LanguageModel, attempt: WebSearchAttempt, noteSearches: NoteSearches) => Promise<WebSearchCallOutcome<T>>
): Promise<T> {
  return withGroundingModel('webSearch', run)
}

/**
 * Provider-native grounding tools for the Web Search role. In AI SDK v5,
 * Google Search grounding is a provider-defined tool merged into the `tools`
 * passed to generateText. Grounding is the always-on purpose of this role, so
 * (unlike the old chat toggle) no flag is needed — configuring the role enables
 * it. The google_search tool carries no credentials; the configured provider
 * instance supplies the API key at request time.
 */
export async function getGroundingProviderTools(role: AIFunction): Promise<ToolSet> {
  const config = await getFunctionConfig(role)

  if (config?.provider === 'google') {
    return { google_search: google.tools.googleSearch({}) }
  }

  return {}
}

/** {@link getGroundingProviderTools} for the Web Search role. */
export async function getWebSearchProviderTools(): Promise<ToolSet> {
  return getGroundingProviderTools('webSearch')
}

/**
 * Get a text generation model instance for the configured provider
 */
export async function getTextGenerationModelInstance(): Promise<LanguageModel> {
  const config = await getFunctionConfig('textGeneration')

  if (!config) {
    throw new Error(
      'Text generation provider is not configured. Please configure it in Settings > AI.'
    )
  }

  // Borrow a key from the shared store / another role on the same provider
  // when this role has no key of its own (mirrors getWebSearchModelInstance).
  const resolved = await withResolvedCredentials(config)
  const provider = createProviderInstance(resolved, 'textGeneration')

  // All providers use similar API for language models
  return instantiateLanguageModel(
    provider,
    resolved.model,
    await getServiceTierModelSettings(config, 'textGeneration')
  )
}

/**
 * One model the analysis writer may try, with everything it needs to log and
 * pace the attempt.
 *
 * The model id travels alongside the instance because `title_analysis.model`
 * records which model produced each row — worth having when comparing output
 * after swapping a model, which is the expected way to tune this.
 */
export interface ModelAttempt {
  model: LanguageModel
  modelId: string
  provider: ProviderType
  /**
   * Milliseconds this provider's calls must be spaced by. Carried per attempt
   * because the gate is keyed on the PROVIDER: falling back from one OpenRouter
   * free model to another still shares an account limit, while falling back to
   * a local server shares nothing and must not wait.
   */
  spacingMs: number
  /** False for the primary. Only useful for saying so in a log line. */
  isFallback: boolean
  /**
   * The OpenRouter tier this attempt's model was built with, for the same log
   * line. Absent means the default tier — every fallback, and the bench.
   */
  serviceTier?: StoredServiceTier
  /**
   * Where this attempt resolved to, carried so a caller can reach the same
   * server WITHOUT the AI SDK. Only LM Studio needs that — its native chat
   * endpoint reports reasoning, load progress and timing that the
   * OpenAI-compatible surface does not — and resolving credentials a second
   * time elsewhere is how the two copies come to disagree about which server
   * this attempt actually means.
   */
  baseUrl?: string
  apiKey?: string
}

/**
 * Every model the Title Analysis role may use, primary first.
 *
 * Instantiated up front rather than lazily, deliberately: a fallback whose
 * provider has no credentials is a configuration mistake, and finding that out
 * at the moment the primary dies — halfway through a library pass — is the
 * worst possible time. Constructing them here surfaces it on the first title.
 *
 * Credentials for a fallback come from the shared per-provider store, the same
 * lookup a primary uses when its own key is blank. A base URL is resolved too,
 * which the primary path does not need to do: a local fallback is precisely the
 * case where the role's own `baseUrl` belongs to a different provider entirely.
 */
export async function getTitleAnalysisModelAttempts(): Promise<ModelAttempt[]> {
  const config = await getFunctionConfig('titleAnalysis')

  if (!config) {
    throw new Error(
      'Title Analysis provider is not configured. Please configure it in Settings > AI.'
    )
  }

  const build = (
    providerConfig: ProviderConfig,
    isFallback: boolean,
    settings: LanguageModelSettings = {}
  ): ModelAttempt => {
    const instance = createProviderInstance(providerConfig, 'titleAnalysis')
    return {
      model: instantiateLanguageModel(instance, providerConfig.model, settings),
      modelId: providerConfig.model,
      provider: providerConfig.provider,
      // The stored number was set against the role's own provider's account, so
      // it applies to an attempt on THAT provider and to no other (see
      // `spacingMsForAttempt`). It used to be handed to every attempt, which
      // delayed a local fallback by a free-tier OpenRouter's pacing.
      spacingMs: spacingMsForAttempt(
        config.provider,
        config.callSpacingSeconds,
        providerConfig.provider
      ),
      isFallback,
      ...(settings.extraBody?.service_tier && { serviceTier: settings.extraBody.service_tier }),
      ...(providerConfig.baseUrl != null && { baseUrl: providerConfig.baseUrl }),
      ...(providerConfig.apiKey != null && { apiKey: providerConfig.apiKey }),
    }
  }

  // The tier is the PRIMARY's alone. It was chosen for, and validated against,
  // that one model; and a fallback exists for the moment the primary failed,
  // which on flex is quite likely a flex capacity refusal — so the spare that
  // catches it runs on standard capacity rather than repeating the refusal.
  const attempts: ModelAttempt[] = [
    build(
      await withResolvedCredentials(config),
      false,
      await getServiceTierModelSettings(config, 'titleAnalysis')
    ),
  ]

  for (const fallback of resolveFallbackModels(config)) {
    const sameProvider = fallback.provider === config.provider
    const resolved: ProviderConfig = {
      provider: fallback.provider,
      model: fallback.model,
      // A fallback on the role's own provider reuses the role's key, which for
      // a grounding role is the only place it is kept. A different provider has
      // to be looked up, since nothing about this role knows its credentials.
      apiKey: sameProvider
        ? (config.apiKey ?? (await resolveApiKeyForProvider(fallback.provider)))
        : await resolveApiKeyForProvider(fallback.provider),
      baseUrl: sameProvider
        ? config.baseUrl
        : await resolveBaseUrlForProvider(fallback.provider),
    }
    try {
      attempts.push(build(resolved, true))
    } catch (err) {
      // A fallback that cannot even be constructed must not take the primary
      // down with it — the whole point of this list is to make failures
      // survivable, and it would be perverse for it to create one.
      logger.warn(
        { err, provider: fallback.provider, model: fallback.model },
        'Skipping an unusable Title Analysis fallback model'
      )
    }
  }

  return attempts
}

/**
 * Where a provider lives, for a caller that has no function config in hand.
 *
 * A LOCAL provider is only reachable at the address the operator configured,
 * and that address lives in the shared credential store or on whichever role
 * already uses it — never at a default. Probing without it hits
 * `localhost:1234`, which inside a container is the container, so a perfectly
 * healthy LM Studio on the host reports as unreachable. That shipped.
 *
 * Exported because the two resolvers below it are private and there must not be
 * a second copy of this rule. It never lends a grounding role's key; the bench,
 * which runs Title Analysis's own work, goes through `resolveBenchEndpoint`.
 */
export async function resolveProviderEndpoint(
  provider: ProviderType
): Promise<{ baseUrl?: string; apiKey?: string }> {
  return {
    baseUrl: await resolveBaseUrlForProvider(provider),
    apiKey: await resolveApiKeyForProvider(provider),
  }
}

/**
 * Where the analysis bench reaches a provider, for both listing its models and
 * running one. The rule is `benchEndpointFrom`; this only loads what it reads.
 */
export async function resolveBenchEndpoint(
  provider: ProviderType,
  roleConfig?: ProviderConfig | null
): Promise<BenchEndpoint> {
  const role = roleConfig === undefined ? await getFunctionConfig('titleAnalysis') : roleConfig
  return benchEndpointFrom(provider, role, await resolveProviderEndpoint(provider))
}

/**
 * One attempt against a provider and model the CALLER chose.
 *
 * `getTitleAnalysisModelAttempts` answers "what will the role use", which is
 * the right question for generation and the wrong one for a bench: comparing
 * models means running one the role is not configured with, on a provider that
 * may hold no role at all. Credentials come from the shared per-provider store,
 * the same lookup a cross-provider fallback already uses.
 *
 * Pacing is read from the role's config when the provider matches it, because
 * the limit belongs to the ACCOUNT rather than to the model — a bench firing
 * six models at one OpenRouter key must respect the same spacing a library pass
 * does, or it trips the limit the setting exists to avoid.
 *
 * Throws when the provider cannot be instantiated, which the caller reports
 * against that one model rather than failing the whole run.
 */
export async function buildTitleAnalysisAttemptFor(
  provider: ProviderType,
  model: string
): Promise<ModelAttempt> {
  const roleConfig = await getFunctionConfig('titleAnalysis')
  const endpoint = await resolveBenchEndpoint(provider, roleConfig)

  const resolved: ProviderConfig = {
    provider,
    model,
    apiKey: endpoint.apiKey,
    baseUrl: endpoint.baseUrl,
  }

  const instance = createProviderInstance(resolved, 'titleAnalysis')
  return {
    // No service tier, even when this is the role's own model on flex. A tier
    // changes price, latency and availability, never the writing the bench
    // exists to compare — while flex's capacity refusal would show up in the
    // report as the model failing.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    model: (instance as any)(model) as LanguageModel,
    modelId: model,
    provider,
    spacingMs: spacingMsForAttempt(roleConfig?.provider, roleConfig?.callSpacingSeconds, provider),
    isFallback: false,
    ...(resolved.baseUrl != null && { baseUrl: resolved.baseUrl }),
    ...(resolved.apiKey != null && { apiKey: resolved.apiKey }),
  }
}

/**
 * Get an exploration model instance for the configured provider
 * Used for semantic graph generation from conceptual inputs
 */
export async function getExplorationModelInstance(): Promise<LanguageModel> {
  const config = await getFunctionConfig('exploration')

  if (!config) {
    throw new Error(
      'Exploration provider is not configured. Please configure it in Settings > AI.'
    )
  }

  // Borrow a key from the shared store / another role on the same provider
  // when this role has no key of its own (mirrors getWebSearchModelInstance).
  const resolved = await withResolvedCredentials(config)
  const provider = createProviderInstance(resolved, 'exploration')

  // All providers use similar API for language models
  return instantiateLanguageModel(
    provider,
    resolved.model,
    await getServiceTierModelSettings(config, 'exploration')
  )
}

/**
 * A language model for a role config the caller has already read, so a caller
 * that decides between roles reads the config once. Builds it the way the
 * role getters above do (credentials borrowed, service tier attached).
 */
export async function getRoleLanguageModel(
  config: ProviderConfig,
  role: AIFunction
): Promise<LanguageModel> {
  const resolved = await withResolvedCredentials(config)
  const provider = createProviderInstance(resolved, role)
  return instantiateLanguageModel(
    provider,
    resolved.model,
    await getServiceTierModelSettings(config, role)
  )
}

// ============================================================================
// Capability Checking
// ============================================================================

/**
 * Capabilities assumed for a user-added custom model when nothing better is
 * known: the model was added for a specific function, so assume it can do
 * what that function needs (a chat model is assumed to tool-call, etc.).
 */
export function assumedCustomModelCapabilities(fn: AIFunction): ModelCapabilities {
  return {
    supportsToolCalling: fn === 'chat',
    supportsToolStreaming: fn === 'chat',
    supportsObjectGeneration: fn !== 'embeddings',
    supportsEmbeddings: fn === 'embeddings',
  }
}

/**
 * The local servers whose per-model capabilities are read off the server at its
 * base URL, and how. ONE TABLE, read by `liveModelCapabilities` to probe and by
 * `probesLocalServer` to decide whether the address must be resolved first:
 * two hand-written lists of the same providers is how a probe ends up running
 * with no address, against the shipped default, which inside a container is the
 * container itself.
 *
 * Unsloth Studio is local and deliberately absent: it publishes no per-model
 * capabilities, so resolving its address would be a settings read for a probe
 * that never runs.
 *
 * `openai-compatible` might BE LM Studio (it has shipped LM Studio's port as
 * its default base URL since before the named provider existed), so it keeps
 * the probe for anyone who wired it up that way. It fails harmlessly against
 * any other server.
 */
const LOCAL_CAPABILITY_PROBES: Record<
  string,
  (modelId: string, baseUrl?: string, apiKey?: string) => Promise<ModelCapabilities | null>
> = {
  ollama: (modelId, baseUrl) => getOllamaModelCapabilities(modelId, baseUrl),
  lmstudio: (modelId, baseUrl, apiKey) => getLmStudioModelCapabilities(modelId, baseUrl, apiKey),
  'openai-compatible': (modelId, baseUrl, apiKey) => getLmStudioModelCapabilities(modelId, baseUrl, apiKey),
}

/** Whether a provider's capabilities are probed at its base URL, which callers must resolve first. */
function probesLocalServer(providerId: string): boolean {
  return Object.hasOwn(LOCAL_CAPABILITY_PROBES, providerId)
}

/**
 * Live per-model capability sources, by provider:
 * - OpenRouter: public model catalog (supported parameters per model)
 * - the local servers in `LOCAL_CAPABILITY_PROBES`
 * Returns null when the source is unavailable or doesn't know the model.
 */
async function liveModelCapabilities(
  providerId: string,
  modelId: string,
  fn: AIFunction,
  baseUrl?: string,
  apiKey?: string
): Promise<ModelCapabilities | null> {
  // The OpenRouter catalog only describes language models, so never let it
  // answer for embeddings — the custom-model assumption handles those
  if (providerId === 'openrouter' && fn !== 'embeddings') {
    return getOpenRouterModelCapabilities(modelId)
  }
  return probesLocalServer(providerId) ? LOCAL_CAPABILITY_PROBES[providerId](modelId, baseUrl, apiKey) : null
}

/**
 * Resolve a model's capabilities from the best available source:
 * 1. the built-in registry,
 * 2. the provider's live catalog or a local-server probe (real data,
 *    not guesses),
 * 3. the custom-model assumption the settings UI already uses.
 * Returns null only for an unknown model on a registry-only provider.
 */
export async function resolveModelCapabilities(
  providerId: string,
  modelId: string,
  fn: AIFunction,
  baseUrl?: string,
  apiKey?: string
): Promise<ModelCapabilities | null> {
  const builtIn = getModel(providerId, modelId, fn)
  if (builtIn) return builtIn.capabilities

  const live = await liveModelCapabilities(providerId, modelId, fn, baseUrl, apiKey)
  if (live) return live

  if (isCustomModelProvider(providerId)) {
    return assumedCustomModelCapabilities(fn)
  }

  return null
}

/**
 * Get full capabilities status for all AI functions
 */
export async function getAICapabilitiesStatus(): Promise<AICapabilitiesStatus> {
  const config = await getAIConfig()

  const getFunctionStatus = async (fn: AIFunction): Promise<FunctionStatus> => {
    const fnConfig = config[fn]
    if (!fnConfig) {
      return {
        configured: false,
        provider: null,
        model: null,
        capabilities: null,
      }
    }

    // Local-server probes need a base URL; it may live in the shared
    // credential store rather than on this function's config
    const baseUrl =
      fnConfig.baseUrl ??
      (probesLocalServer(fnConfig.provider)
        ? await resolveBaseUrlForProvider(fnConfig.provider)
        : undefined)

    return {
      configured: true,
      provider: fnConfig.provider,
      model: fnConfig.model,
      capabilities: await resolveModelCapabilities(
        fnConfig.provider,
        fnConfig.model,
        fn,
        baseUrl,
        fnConfig.apiKey
      ),
    }
  }

  const [embeddings, chat, textGeneration, exploration] = await Promise.all([
    getFunctionStatus('embeddings'),
    getFunctionStatus('chat'),
    getFunctionStatus('textGeneration'),
    getFunctionStatus('exploration'),
  ])

  // Determine feature availability
  const features = {
    semanticSearch: embeddings.configured && (embeddings.capabilities?.supportsEmbeddings ?? false),
    chatWithTools: chat.configured && (chat.capabilities?.supportsToolCalling ?? false),
    recommendations: embeddings.configured && textGeneration.configured,
    explanations: textGeneration.configured,
    exploration: exploration.configured && embeddings.configured,
  }

  // Build limitations list
  const limitations: string[] = []
  if (!embeddings.configured) {
    limitations.push('Embeddings not configured - semantic search and recommendations unavailable')
  }
  if (!chat.configured) {
    limitations.push('Chat not configured - AI assistant unavailable')
  } else if (!chat.capabilities?.supportsToolCalling) {
    limitations.push('Chat model does not support tool calling - assistant will work but cannot access your library')
  }
  if (!textGeneration.configured) {
    limitations.push('Text generation not configured - explanations and synopses unavailable')
  }
  if (!exploration.configured) {
    limitations.push('Exploration not configured - Explore page graph generation may not work optimally')
  }

  return {
    embeddings,
    chat,
    textGeneration,
    exploration,
    features,
    limitations,
    isFullyConfigured: embeddings.configured && chat.configured && textGeneration.configured && exploration.configured,
    isAnyConfigured: embeddings.configured || chat.configured || textGeneration.configured || exploration.configured,
  }
}

/**
 * Check if a specific AI function is configured and available
 */
export async function isAIFunctionConfigured(fn: AIFunction): Promise<boolean> {
  const config = await getFunctionConfig(fn)
  return config !== null
}

/**
 * Check if any AI provider is configured
 */
export async function isAnyAIConfigured(): Promise<boolean> {
  const config = await getAIConfig()
  return config.embeddings !== null || config.chat !== null || config.textGeneration !== null
}

/**
 * Check if all AI functions are configured
 */
export async function isFullyConfigured(): Promise<boolean> {
  const config = await getAIConfig()
  return config.embeddings !== null && config.chat !== null && config.textGeneration !== null
}

/**
 * Get the embedding dimensions for the current embedding provider
 */
export async function getCurrentEmbeddingDimensions(): Promise<number | undefined> {
  const config = await getFunctionConfig('embeddings')
  if (!config) return undefined

  // First try built-in models
  const builtInDimensions = getEmbeddingDimensions(config.provider, config.model)
  if (builtInDimensions) return builtInDimensions

  // Check custom models from database
  const customModels = await getCustomModels(config.provider, 'embeddings')
  const customModel = customModels.find(m => m.modelId === config.model)
  if (customModel?.embeddingDimensions) {
    return customModel.embeddingDimensions
  }

  return undefined
}

/**
 * Get the active embedding model ID (in format "provider:model")
 * Used by queries to filter embeddings by the currently configured model
 */
export async function getActiveEmbeddingModelId(): Promise<string | null> {
  const config = await getFunctionConfig('embeddings')
  if (!config) return null
  return embeddingSetId(config)
}

// ============================================================================
// Multi-Dimension Embedding Table Helpers
// ============================================================================

/**
 * Valid embedding dimensions supported by the system.
 * Each dimension has a corresponding table (e.g., embeddings_768, embeddings_3072)
 *
 * Adding an entry here REQUIRES a migration creating all three of
 * `embeddings_<n>`, `series_embeddings_<n>` and `episode_embeddings_<n>` first
 * (0157 is the worked example, and lists the columns later migrations added).
 * `listStoredSets` in embeddingSets.ts UNIONs across every entry with no
 * existence guard, so a width with no tables does not degrade the Embeddings
 * panel -- it fails every load of it.
 *
 * `apps/web/src/components/AIFunctionCard.tsx` keeps a hand copy of this list,
 * because the web bundle never imports core.
 */
export const VALID_EMBEDDING_DIMENSIONS = [
  256, 384, 512, 768, 1024, 1536, 2560, 3072, 4096,
] as const

export type ValidEmbeddingDimension = (typeof VALID_EMBEDDING_DIMENSIONS)[number]

/**
 * Get the table suffix for a given embedding dimension
 * @throws Error if dimension is not supported
 */
export function getEmbeddingTableSuffix(dimensions: number): string {
  if (!VALID_EMBEDDING_DIMENSIONS.includes(dimensions as ValidEmbeddingDimension)) {
    throw new Error(
      `Unsupported embedding dimension: ${dimensions}. ` +
        `Supported dimensions: ${VALID_EMBEDDING_DIMENSIONS.join(', ')}`
    )
  }
  return `_${dimensions}`
}

/**
 * Get the full table name for the current embedding model's dimension
 * @param baseTable - Base table name ('embeddings', 'series_embeddings', 'episode_embeddings')
 * @returns Full table name like 'embeddings_768' or 'series_embeddings_3072'
 * @throws Error if no embedding model is configured or dimensions are unknown
 */
export async function getActiveEmbeddingTableName(
  baseTable: 'embeddings' | 'series_embeddings' | 'episode_embeddings'
): Promise<string> {
  const dims = await getCurrentEmbeddingDimensions()
  if (!dims) {
    throw new Error('No embedding model configured or dimensions unknown')
  }
  return `${baseTable}${getEmbeddingTableSuffix(dims)}`
}

// ============================================================================
// Legacy Embedding Table Helpers
// ============================================================================

export interface LegacyEmbeddingsInfo {
  exists: boolean
  tables: Array<{
    name: string
    rowCount: number
  }>
  totalRows: number
}

const LEGACY_TABLE_NAMES = ['embeddings_legacy', 'series_embeddings_legacy', 'episode_embeddings_legacy']

/**
 * Check if legacy embedding tables exist (from before multi-dimension migration)
 */
export async function checkLegacyEmbeddingsExist(): Promise<LegacyEmbeddingsInfo> {
  const { query } = await import('./db.js')

  const tablesInfo: Array<{ name: string; rowCount: number }> = []

  for (const tableName of LEGACY_TABLE_NAMES) {
    // Check if table exists
    const existsResult = await query<{ exists: boolean }>(
      `SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = $1
      )`,
      [tableName]
    )

    if (existsResult.rows[0]?.exists) {
      // Get row count
      const countResult = await query<{ count: string }>(
        `SELECT COUNT(*) as count FROM ${tableName}`
      )
      tablesInfo.push({
        name: tableName,
        rowCount: parseInt(countResult.rows[0]?.count || '0', 10),
      })
    }
  }

  return {
    exists: tablesInfo.length > 0,
    tables: tablesInfo,
    totalRows: tablesInfo.reduce((sum, t) => sum + t.rowCount, 0),
  }
}

/**
 * Drop all legacy embedding tables
 * @throws Error if drop fails
 */
export async function dropLegacyEmbeddingTables(): Promise<void> {
  const { query } = await import('./db.js')

  for (const tableName of LEGACY_TABLE_NAMES) {
    await query(`DROP TABLE IF EXISTS ${tableName} CASCADE`)
    logger.info({ table: tableName }, 'Dropped legacy embedding table')
  }
}

// ============================================================================
// Connection Testing
// ============================================================================

/**
 * Test connection to a provider
 */
export interface ProviderConnectionTest {
  success: boolean
  error?: string
  /**
   * The width of the vector an embedding model actually returned.
   *
   * Measured rather than asked for, because a local server publishes no
   * dimension anywhere — LM Studio's catalog does not carry one — and the
   * operator is otherwise made to guess a number that decides which
   * `embeddings_<n>` table every read goes to. Getting it wrong points the
   * library at an empty table and nothing errors.
   *
   * Absent for a language role, and absent when the test failed.
   */
  embeddingDimensions?: number
  /**
   * Whether that width has an `embeddings_<n>` table to live in. A model can
   * connect perfectly and still be unusable here, and that is worth saying at
   * the test rather than as a 400 two clicks later.
   */
  embeddingDimensionsSupported?: boolean
  /**
   * The reasoning-effort words this model accepts, weakest first — the same
   * list the card's dropdown and the save route use. Present only for a role
   * that applies an effort; empty means the model offers none.
   */
  reasoningEfforts?: readonly string[]
  /**
   * Whether this model can be asked for OpenRouter's flex tier, read FRESH from
   * its endpoints listing, plus — when it can — what a real flex request got.
   * Present only when the caller asked for it (`serviceTierReport`), for
   * OpenRouter on a role that applies a tier.
   */
  flexTier?: FlexSummary & { probe?: FlexProbe }
}

/**
 * What one real `service_tier: "flex"` request came back with.
 *
 * Sent because the listing alone does not answer the question an operator is
 * asking. Flex never falls back to standard capacity, so a listed flex endpoint
 * that is refusing work right now means every flex call fails right now; and a
 * provider may shed a tier request to its default tier and bill accordingly.
 * Only the response's own `service_tier` field says which happened.
 */
export interface FlexProbe {
  /**
   * Whether the request body really carried `service_tier: "flex"`, read off
   * the wire. This is the check on THIS APP: the field reaches OpenRouter only
   * because `@openrouter/ai-sdk-provider` merges a model's `extraBody` into the
   * body, and a dependency upgrade that stopped doing so would leave every
   * flex role silently on standard pricing.
   */
  sent: boolean
  /** The tier the response says served it; null when it said nothing. */
  servedTier: EndpointTier | null
  /** Why the request failed — usually a flex capacity refusal. */
  error?: string
}

export interface ProviderConnectionTestOptions {
  /**
   * Also report OpenRouter's flex tier: a FRESH read of the model's endpoints
   * listing and, when it lists flex, one real flex request (see {@link FlexProbe}).
   *
   * Opt-in because the probe is a second billable call, and only a caller that
   * shows the answer should pay for it — the settings card's own Test and its
   * add-model dialog. The setup wizard draws no tier control, and a card testing
   * its spare keys one by one would otherwise probe flex once per key.
   */
  serviceTierReport?: boolean
}

export async function testProviderConnection(
  providerConfig: ProviderConfig,
  fn: AIFunction,
  options: ProviderConnectionTestOptions = {}
): Promise<ProviderConnectionTest> {
  // A test is a real billable request, so it lands in the ledger like any other.
  // Labelling it keeps a burst of "Test" clicks from looking like mystery spend.
  return withInferenceContext({ feature: 'settings.testConnection' }, () =>
    runProviderConnectionTest(providerConfig, fn, options)
  )
}

async function runProviderConnectionTest(
  providerConfig: ProviderConfig,
  fn: AIFunction,
  options: ProviderConnectionTestOptions
): Promise<ProviderConnectionTest> {
  try {
    const provider = createProviderInstance(providerConfig, fn)

    if (fn === 'embeddings') {
      // Test embedding
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const model = (provider as any).embedding?.(providerConfig.model) ??
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (provider as any).textEmbeddingModel?.(providerConfig.model)

      if (!model) {
        return { success: false, error: 'Provider does not support embeddings' }
      }

      // Import embed from ai package
      const { embed } = await import('ai')
      const { embedding } = await embed({
        model,
        value: 'test',
      })

      // The answer already carries the one number nobody can look up, so read
      // it rather than throwing it away and asking the operator to guess.
      const dimensions = Array.isArray(embedding) ? embedding.length : undefined
      return {
        success: true,
        ...(dimensions != null && {
          embeddingDimensions: dimensions,
          embeddingDimensionsSupported: VALID_EMBEDDING_DIMENSIONS.includes(
            dimensions as ValidEmbeddingDimension
          ),
        }),
      }
    } else {
      // Test chat/text generation
      // The card's pin too, so Test answers from the endpoint the role will use.
      const pin = resolveUpstreamPin(providerConfig, roleReadsServiceTier(fn))
      const model = instantiateLanguageModel(
        provider,
        providerConfig.model,
        pin ? { extraBody: upstreamPinBody(pin) } : {}
      )

      if (fn === 'chat') {
        // The assistant runs on tool calls, so its role is tested on one
        // (lib/chatToolTest.ts): a prose answer is not a pass.
        await checkChatToolCall(model)
      } else {
        const { generateText } = await import('ai')
        await generateText({
          model,
          prompt: 'Say "ok" and nothing else.',
          maxOutputTokens: 20,
        })
      }

      // The model answered; now say what it can be configured with. A model is
      // usually tested at the moment it is added, which is exactly when an
      // operator wants to know whether the effort and tier controls will appear.
      return { success: true, ...(await describeLanguageModelOptions(providerConfig, fn, options)) }
    }

    return { success: true }
  } catch (error) {
    // `error.message` alone is close to useless here. The AI SDK's JSON handler
    // throws the single string "Invalid JSON response" for two unrelated
    // faults — a body that is not JSON at all (wrong path, a proxy's 404 page)
    // and a body that is JSON but does not match the provider's schema — and
    // the one field separating them, the response body, is sitting on the
    // APICallError being discarded. This is a test button: the whole reason
    // someone pressed it is to find out what is wrong.
    const described = describeAiError(error)
    logger.error(
      { ...described, provider: providerConfig.provider, model: providerConfig.model },
      'Provider connection test failed'
    )

    return { success: false, error: describeTestFailure(described) }
  }
}

/**
 * Ask the model for one streamed tool call, the way the chat asks, and throw
 * with the reason when no valid call comes back (`chatToolTestFailure`).
 * The tool has no `execute`, so nothing runs and the stream ends after the
 * one step. A provider error is rethrown as itself, so the button shows the
 * provider's own words.
 *
 * Bounded by a stall guard (lib/streamStall.ts): silence past
 * CHAT_TEST_STALL_MS or a whole run past CHAT_TEST_DEADLINE_MS ends the test
 * with its own message. Racing `guard.aborted` is what ends the wait; the
 * abort alone does not. `limits` exists for the tests.
 */
export async function checkChatToolCall(
  model: LanguageModel,
  limits: { stallMs?: number; deadlineMs?: number } = {}
): Promise<void> {
  const { streamText, tool } = await import('ai')
  const stallMs = limits.stallMs ?? CHAT_TEST_STALL_MS
  const deadlineMs = limits.deadlineMs ?? CHAT_TEST_DEADLINE_MS
  const guard = startStreamStallGuard({ stallMs, deadlineMs, checkMs: Math.min(1000, stallMs) })
  try {
    // A provider error arrives as a stream part, not a throw: without this it
    // would read as "answered in text" and hide the provider's own words.
    let streamError: unknown
    const result = streamText({
      model,
      prompt: CHAT_TEST_PROMPT,
      tools: {
        [CHAT_TEST_TOOL]: tool({
          description: 'Connection test. Call it with status "ok".',
          inputSchema: CHAT_TEST_INPUT_SCHEMA,
        }),
      },
      toolChoice: 'auto',
      maxOutputTokens: CHAT_TEST_MAX_OUTPUT_TOKENS,
      maxRetries: 0,
      abortSignal: guard.signal,
      // Any part counts as life, reasoning included.
      onChunk: () => guard.activity(),
      onError: ({ error }) => {
        streamError ??= error
      },
    })
    const ended = await Promise.race([
      result.consumeStream().then(() => null),
      guard.aborted,
    ])
    const abandoned = ended ?? guard.reason()
    if (abandoned) {
      throw new Error(chatTestAbortMessage(abandoned, abandoned === 'stalled' ? stallMs : deadlineMs))
    }
    if (streamError) throw streamError
    const failure = chatToolTestFailure({
      calls: (await result.toolCalls).map((call) => ({ toolName: call.toolName, invalid: call.invalid === true })),
      finishReason: await result.finishReason,
    })
    if (failure) throw new Error(failure)
  } finally {
    guard.stop()
  }
}

/** The sentence a test button shows for a failed request. */
function describeTestFailure(described: ReturnType<typeof describeAiError>): string {
  const detail = [
    described.status != null ? `HTTP ${described.status}` : null,
    described.providerMessage || null,
  ]
    .filter(Boolean)
    .join(' — ')

  const base = detail ? `${described.message} (${detail})` : described.message

  // The hint goes AFTER the provider's own words rather than instead of them.
  // This is the button someone presses to find out what is wrong, and a 404
  // from a bare Z.AI host reads as a dead key to anyone who has configured an
  // AI provider before — so the specific cause is worth the extra sentence.
  return described.hint ? `${base} — ${described.hint}` : base
}

/**
 * What a language model that just passed its test can be configured with: its
 * reasoning-effort words, and whether OpenRouter sells it on the flex tier.
 *
 * Never throws. The connection already worked, and a report about options must
 * not be able to turn that into a failure — each half that cannot be answered is
 * simply left out.
 */
async function describeLanguageModelOptions(
  config: ProviderConfig,
  fn: AIFunction,
  options: ProviderConnectionTestOptions
): Promise<Pick<ProviderConnectionTest, 'reasoningEfforts' | 'flexTier'>> {
  const out: Pick<ProviderConnectionTest, 'reasoningEfforts' | 'flexTier'> = {}

  // The same call the dropdown and the save route make, so the test cannot
  // report a vocabulary the card would not then offer.
  if (roleReadsReasoningEffort(fn)) {
    try {
      out.reasoningEfforts = await getSupportedReasoningEfforts(config.provider, config.model, fn)
    } catch (err) {
      logger.warn({ err, model: config.model }, 'Could not read reasoning efforts for the test report')
    }
  }

  if (options.serviceTierReport === true && config.provider === 'openrouter' && roleReadsServiceTier(fn)) {
    try {
      // Fresh: a Test button answering from yesterday's cache cannot report a
      // model that gained or lost a tier since.
      const facts = await getOpenRouterServiceTierFacts(config.model, { fresh: true })
      const summary = summarizeFlex(facts)
      out.flexTier =
        summary.status === 'available' ? { ...summary, probe: await probeFlexTier(config, fn) } : summary
    } catch (err) {
      logger.warn({ err, model: config.model }, 'Could not read service tiers for the test report')
    }
  }

  return out
}

/**
 * Send one real flex request down the production path and report what came
 * back. See {@link FlexProbe} for why the listing alone is not the answer.
 *
 * Built with the same provider factory and the same `extraBody` shape a role's
 * model gets, so it tests the path every flex call takes rather than a request
 * assembled by hand. The fetch is the metered one, wrapped: the probe is a
 * billable call and lands in the ledger like the test call before it. No
 * retries — a flex capacity refusal is the finding, and waiting through two
 * backoffs to repeat it helps nobody.
 */
async function probeFlexTier(config: ProviderConfig, fn: AIFunction): Promise<FlexProbe> {
  let sent = false
  let servedTier: EndpointTier | null = null

  const metered = createOpenRouterUsageFetch(fn)
  const capture = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    try {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { service_tier?: unknown }) : null
      sent = body?.service_tier === 'flex'
    } catch {
      // Not JSON: `sent` stays false, which is what the report should say.
    }
    const response = await metered(input, init)
    if (response.ok) {
      try {
        const json = (await response.clone().json()) as { service_tier?: unknown }
        servedTier = normalizeServedTier(json?.service_tier)
      } catch {
        // An unreadable body leaves the served tier unknown, never guessed.
      }
    }
    return response
  }

  // The one copy of the field's shape, from the resolver every role model uses.
  const { extraBody } = resolveServiceTierDelivery({ provider: 'openrouter', tier: 'flex', facts: null })

  try {
    const provider = createOpenRouterProvider(config.apiKey, fn, capture as typeof fetch)
    const model = provider(config.model, { extraBody })
    const { generateText } = await import('ai')
    await generateText({
      model,
      prompt: 'Say "ok" and nothing else.',
      maxOutputTokens: 20,
      maxRetries: 0,
    })
    return { sent, servedTier }
  } catch (error) {
    const described = describeAiError(error)
    logger.warn(
      { ...described, model: config.model },
      'Flex probe failed: the model lists a flex endpoint, but a flex request was not served'
    )
    return { sent, servedTier, error: describeTestFailure(described) }
  }
}

// ============================================================================
// Backwards Compatibility
// ============================================================================

/**
 * Get OpenAI API key (for backwards compatibility)
 * @deprecated Use getAIConfig() and access the provider config directly
 */
export async function getOpenAIApiKeyLegacy(): Promise<string | null> {
  // First check new config
  const config = await getAIConfig()
  if (config.embeddings?.provider === 'openai' && config.embeddings.apiKey) {
    return config.embeddings.apiKey
  }

  // Fall back to legacy setting
  return getSystemSetting('openai_api_key')
}

// ============================================================================
// Custom Models (Ollama & OpenAI-Compatible)
// ============================================================================

/**
 * Custom model stored in the database
 */
export interface CustomModel {
  id: number
  provider: CustomModelProvider
  functionType: AIFunction
  modelId: string
  embeddingDimensions?: number  // Only for embeddings function
  createdAt: Date
}

/**
 * Get custom models for a specific provider and function
 */
export async function getCustomModels(
  providerId: string,
  fn: AIFunction
): Promise<CustomModel[]> {
  // The same list `addCustomModel` accepts. It used to be a hand-written copy
  // that had drifted a provider short of it, so a Hugging Face model could be
  // stored and then never appeared in the picker it was stored for.
  if (!isCustomModelProvider(providerId)) {
    return []
  }

  const { query } = await import('./db.js')
  
  const result = await query<{
    id: number
    provider: CustomModelProvider
    function_type: string
    model_id: string
    embedding_dimensions: number | null
    created_at: Date
  }>(
    `SELECT id, provider, function_type, model_id, embedding_dimensions, created_at 
     FROM custom_ai_models 
     WHERE provider = $1 AND function_type = $2
     ORDER BY model_id`,
    [providerId, fn]
  )

  return result.rows.map(row => ({
    id: row.id,
    provider: row.provider,
    functionType: row.function_type as AIFunction,
    modelId: row.model_id,
    embeddingDimensions: row.embedding_dimensions ?? undefined,
    createdAt: row.created_at,
  }))
}

/**
 * Add a custom model for Ollama, OpenAI-compatible, OpenRouter, or HuggingFace provider
 */
export async function addCustomModel(
  providerId: CustomModelProvider,
  fn: AIFunction,
  modelId: string,
  embeddingDimensions?: number
): Promise<CustomModel> {
  // Migration 0144 dropped the CHECK constraint that used to guard this column,
  // because it was a hand-written copy of the role list and had been stale since
  // `webSearch` was added. This is the replacement, and the difference that
  // matters is that it is DERIVED from `AI_FUNCTIONS` and so cannot go stale.
  // The caller's type says `AIFunction`, but the value arrives over HTTP and is
  // cast at the route, so the narrowing is real work rather than ceremony.
  if (!isAIFunction(fn)) {
    throw new Error(`Unknown AI role "${fn}" — cannot add a custom model for a role that does not exist`)
  }

  const { queryOne } = await import('./db.js')

  const result = await queryOne<{
    id: number
    provider: CustomModelProvider
    function_type: string
    model_id: string
    embedding_dimensions: number | null
    created_at: Date
  }>(
    `INSERT INTO custom_ai_models (provider, function_type, model_id, embedding_dimensions)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider, function_type, model_id) DO UPDATE SET 
       model_id = EXCLUDED.model_id,
       embedding_dimensions = EXCLUDED.embedding_dimensions
     RETURNING id, provider, function_type, model_id, embedding_dimensions, created_at`,
    [providerId, fn, modelId, embeddingDimensions ?? null]
  )

  if (!result) {
    throw new Error('Failed to add custom model')
  }

  logger.info({ provider: providerId, function: fn, model: modelId, embeddingDimensions }, 'Added custom AI model')

  return {
    id: result.id,
    provider: result.provider,
    functionType: result.function_type as AIFunction,
    modelId: result.model_id,
    embeddingDimensions: result.embedding_dimensions ?? undefined,
    createdAt: result.created_at,
  }
}

/**
 * Delete a custom model
 */
export async function deleteCustomModel(
  providerId: CustomModelProvider,
  fn: AIFunction,
  modelId: string
): Promise<boolean> {
  const { query } = await import('./db.js')
  
  const result = await query(
    `DELETE FROM custom_ai_models 
     WHERE provider = $1 AND function_type = $2 AND model_id = $3`,
    [providerId, fn, modelId]
  )

  const deleted = (result.rowCount ?? 0) > 0
  if (deleted) {
    logger.info({ provider: providerId, function: fn, model: modelId }, 'Deleted custom AI model')
  }
  return deleted
}

/**
 * Get models for a provider/function including custom models from the database.
 * Use this instead of getModelsForFunction when you need custom models included.
 */
/**
 * The reasoning fields a catalog entry contributes to a model's metadata.
 *
 * Stamped rather than declared because OpenRouter's chat models are all
 * user-entered — there is no static entry to write it on — and because the
 * vocabulary is OpenRouter's to change. A model that lists no efforts
 * contributes NOTHING, leaving `reasoningMechanism` absent so every reader
 * treats it as "takes none" rather than as an empty list to fall through.
 */
/**
 * The sampling declaration from a catalogue entry, or nothing.
 *
 * A sibling of {@link reasoningFromCatalog} rather than part of it: the two
 * answer different questions about the same entry, and folding them together
 * would mean a model that reasons without an effort list also loses its
 * temperature control.
 */
function samplingFromCatalog(
  info: { supportedParameters: string[] | null } | null
): Pick<ModelMetadata, 'supportedParameters'> {
  if (!info?.supportedParameters?.length) return {}
  return { supportedParameters: info.supportedParameters }
}

function reasoningFromCatalog(
  info: { supportedEfforts: string[] | null } | null
): Pick<ModelMetadata, 'reasoningMechanism' | 'supportedEfforts'> {
  if (!info?.supportedEfforts?.length) return {}
  return {
    reasoningMechanism: 'effort',
    supportedEfforts: orderReasoningEfforts(info.supportedEfforts),
  }
}

/**
 * Fill in the effort words for a model that declares a mechanism but no list.
 *
 * The picker's dropdown is fed by `ModelMetadata.supportedEfforts` and nothing
 * else, while the save route validates against `getSupportedReasoningEfforts`.
 * Only OpenRouter ever stamped the field, so the two disagreed for every other
 * mechanism: native Google's models declare `thinkingLevel` in `google.json` and
 * Z.AI's declare `reasoningEffort` in `zai.json`, both of them draw their
 * vocabulary from a constant the server already knows, and neither has ever
 * rendered a control. The save route would have accepted a value there was no
 * way to set.
 *
 * So the list comes from `reasoningEffortsFor` — the same function
 * `getSupportedReasoningEfforts` calls, whose own docstring is that the offered
 * list, the saved value and the sent field must not be able to drift. A model
 * that already carries a list (OpenRouter's, which is live and per model) keeps
 * it untouched.
 */
function withReasoningEfforts(model: ModelMetadata): ModelMetadata {
  if (!model.reasoningMechanism || model.supportedEfforts?.length) return model
  const efforts = reasoningEffortsFor(model)
  if (efforts.length === 0) return model
  return { ...model, supportedEfforts: orderReasoningEfforts(efforts) }
}

export async function getModelsForFunctionWithCustom(
  providerId: string,
  fn: AIFunction
): Promise<ModelMetadata[]> {
  // Get built-in models
  const builtInModels = getModelsForFunction(providerId, fn)

  // OpenRouter ships built-in models for embeddings only (its chat catalog is
  // thousands of entries and belongs to the custom path), and those entries
  // carry no price on purpose — `pricing-cache.ts` has no openrouter table, so
  // a hardcoded number would be the only source and would silently go stale.
  // The live catalog is the authority, and it is the same cached fetch the
  // custom branch below already makes.
  //
  // Without this, promoting a model from custom to built-in would LOSE its
  // price: the custom path enriches, the built-in path did not.
  const enrichedBuiltIns =
    providerId === 'openrouter' && builtInModels.length > 0
      ? await Promise.all(
          builtInModels.map(async (m) => {
            const catalogInfo = await getOpenRouterModelInfo(m.id)
            if (!catalogInfo) return m
            return {
              ...m,
              ...(catalogInfo.inputCostPerMillion != null && {
                inputCostPerMillion: catalogInfo.inputCostPerMillion,
              }),
              ...(catalogInfo.outputCostPerMillion != null && {
                outputCostPerMillion: catalogInfo.outputCostPerMillion,
              }),
              ...(catalogInfo.contextLength != null && {
                contextWindow: formatContextWindow(catalogInfo.contextLength),
              }),
              ...reasoningFromCatalog(catalogInfo),
              ...samplingFromCatalog(catalogInfo),
            }
          })
        )
      : builtInModels

  // Get custom models from the database (only for the providers that store them)
  const customModels = await getCustomModels(providerId, fn)

  // Local-server probes need the provider's base URL, which lives in the
  // shared credential store or on whichever function uses the provider
  const probeBaseUrl =
    customModels.length > 0 && probesLocalServer(providerId)
      ? await resolveBaseUrlForProvider(providerId as ProviderType)
      : undefined

  // Convert custom models to ModelMetadata format
  const customModelMetadata: ModelMetadata[] = await Promise.all(
    customModels.map(async cm => {
      // OpenRouter's catalog also publishes pricing and context length
      const catalogInfo =
        providerId === 'openrouter' ? await getOpenRouterModelInfo(cm.modelId) : null

      return {
        id: cm.modelId,
        name: cm.modelId, // Use the model ID as the name
        description: 'Custom model',
        // Real capabilities from the provider's catalog or a local probe when
        // available, otherwise assume the model fits its function
        capabilities:
          (await liveModelCapabilities(providerId, cm.modelId, fn, probeBaseUrl)) ??
          assumedCustomModelCapabilities(fn),
        quality: 'standard' as const,
        costTier: 'free' as const,
        // Include embedding dimensions for custom embedding models
        embeddingDimensions: cm.embeddingDimensions,
        ...(catalogInfo?.inputCostPerMillion != null && {
          inputCostPerMillion: catalogInfo.inputCostPerMillion,
        }),
        ...(catalogInfo?.outputCostPerMillion != null && {
          outputCostPerMillion: catalogInfo.outputCostPerMillion,
        }),
        ...(catalogInfo?.contextLength != null && {
          contextWindow: formatContextWindow(catalogInfo.contextLength),
        }),
        ...reasoningFromCatalog(catalogInfo),
        // Same live source, and this is the branch that matters for sampling:
        // OpenRouter's chat models are all user-entered, so a hand-typed id is
        // the ordinary way a model reaches this app at all.
        ...samplingFromCatalog(catalogInfo),
        // A custom model has no catalog entry to declare a mechanism, so this
        // is the only place one can be inferred — and for Z.AI's GLM-5.x that
        // matters, because the alternative is a model that forces thinking on,
        // defaults to its most expensive level, and offers no way to say so.
        ...(inferredReasoningFacts(providerId, cm.modelId) ?? {}),
        // Mark as custom for UI
        isCustom: true,
      }
    })
  )

  // Built-in models first, then any custom model that is not already one of
  // them.
  //
  // The dedupe is not cosmetic. Anyone running this fork before a model was
  // promoted to the built-in catalog had to add it by hand, so the same id now
  // exists in both lists — and the picker would offer it twice, one row tagged
  // "Custom model", with no way to tell which one a stored config refers to.
  // The built-in wins because that is already the precedence everywhere else:
  // `getCurrentEmbeddingDimensions` consults the catalog before the custom
  // table, so keeping the custom row here would let a dropdown entry advertise
  // a dimension the resolver would not use.
  const builtInIds = new Set(enrichedBuiltIns.map((m) => m.id))

  // Applied last, over both lists, so a mechanism from any of the three sources
  // — the catalog file, OpenRouter's live data, or the Z.AI inference above —
  // reaches the picker with the words it accepts.
  return [
    ...enrichedBuiltIns,
    ...customModelMetadata.filter((m) => !builtInIds.has(m.id)),
  ].map(withReasoningEfforts)
}

/**
 * Stamp OpenRouter's flex tier onto a model list, as a DECIDED value.
 *
 * Only where a tier is applied — OpenRouter, on a role whose model is built
 * with one — so the card needs no copy of the role list to know whether to draw
 * the control, and an absent field means "no control". Every OpenRouter chat
 * model is user-entered, so this is one cached endpoints lookup per model the
 * operator added.
 *
 * Separate from {@link getModelsForFunctionWithCustom} on purpose: that list
 * also feeds the setup wizard and the analysis bench's picker, and neither draws
 * a tier control — the wizard cannot save one and the bench never applies one —
 * so stamping there would buy a network lookup per model (a ten-second wait
 * when OpenRouter is unreachable) for a field nothing reads. The settings
 * models route is the one caller.
 */
export async function withServiceTierFacts(
  providerId: string,
  fn: AIFunction,
  models: ModelMetadata[]
): Promise<ModelMetadata[]> {
  if (providerId !== 'openrouter' || !roleReadsServiceTier(fn)) return models
  return Promise.all(
    models.map(async (m) => {
      const facts = await getOpenRouterServiceTierFacts(m.id)
      return { ...m, flexTier: summarizeFlex(facts), upstreams: upstreamOptionsFor(facts) }
    })
  )
}

// ============================================================================
// Re-exports for convenience
// ============================================================================

export {
  getProvider,
  getModel,
  getDefaultModel,
  validateCapabilityForFeature,
  getEmbeddingDimensions,
  getProvidersForFunction,
  getModelsForFunction,
  getPricingForModel,
  getPricingForModelAsync,
  PROVIDERS,
  AI_FUNCTIONS,
  isAIFunction,
} from './ai-capabilities.js'

export type { AIFunction, ModelMetadata, ProviderMetadata, ModelCapabilities, FunctionPricing } from './ai-capabilities.js'

// Pricing cache exports
export {
  getPricingData,
  findModelPricing,
  refreshPricingCache,
  getPricingCacheStatus,
} from './pricing-cache.js'

