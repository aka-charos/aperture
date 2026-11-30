export type ProviderType =
  | 'openai'
  | 'anthropic'
  | 'ollama'
  | 'lmstudio'
  | 'unsloth'
  | 'groq'
  | 'google'
  | 'openai-compatible'
  | 'deepseek'
  | 'openrouter'
  | 'huggingface'
  | 'zai'

/**
 * The translation keys a role card shows for one provider, where it says
 * something of its own. Each field absent means the card's generic text. Kept
 * here rather than as `provider === …` branches in the card, so a new provider
 * is one entry and cannot be half-wired across a dozen conditionals.
 */
export interface ProviderCopy {
  /** Under the API key field, in place of the "get your key from" link. */
  apiKeyHelper?: string
  baseUrlHelper?: string
  /** The add-custom-model dialog's introduction. */
  addCustomDialog?: string
  /** The model id field's placeholder in that dialog. */
  modelPlaceholder?: string
  /** The installed-model list could not be read. */
  discoverUnreachable?: string
  /** The list was read and nothing in it fits the role. */
  discoverNoneForRole?: string
  /** What the server-status check found. Gets api, version, total, language, embedding. */
  serverSummary?: string
  /**
   * `serverSummary` for a server that did not say its version, where that one
   * names it. Without it the line would read "Unsloth Studio ? answered".
   */
  serverSummaryNoVersion?: string
}

/**
 * A local server's own setup, in its own UI, as one caption with the steps
 * behind an info icon. A note with `onlyForRole` is shown on that role's card
 * alone.
 */
export interface ProviderSetupHint {
  title: string
  notes: { key: string; onlyForRole?: string }[]
}

export const DEFAULT_PROVIDER_COPY: Required<Omit<ProviderCopy, 'apiKeyHelper' | 'serverSummaryNoVersion'>> = {
  baseUrlHelper: 'aiFunctionCard.baseUrlHelperCompatible',
  addCustomDialog: 'aiFunctionCard.addCustomDialog_compatible',
  modelPlaceholder: 'aiFunctionCard.placeholderDefault',
  discoverUnreachable: 'aiFunctionCard.discoverUnreachable',
  discoverNoneForRole: 'aiFunctionCard.discoverNoneForRole',
  serverSummary: 'aiFunctionCard.serverSummary',
}

export interface ProviderInfo {
  id: ProviderType
  name: string
  type: 'cloud' | 'self-hosted' | 'openai-compatible'
  requiresApiKey: boolean
  /**
   * Takes a key without needing one, so the field is shown and may be left
   * empty. Unsloth Studio is the case: its keyless access covers localhost and
   * private addresses, and a Tailscale or public address needs a key.
   */
  acceptsApiKey?: boolean
  requiresBaseUrl: boolean
  defaultBaseUrl?: string
  website?: string
  logoPath?: string
  /**
   * Stores its models in `custom_ai_models`. Mirrors core's
   * `CUSTOM_MODEL_PROVIDERS` (the web bundle never imports core): a provider
   * without it has no "add a custom model" option, which for a local server
   * means no way to use it.
   */
  customModels?: boolean
  /**
   * The server can be asked what it holds: which status route the card's Test
   * checks first, and whether the add dialog reads the installed-model list.
   * Mirrors core's `isDiscoverableProvider`. `openai-compatible` takes LM
   * Studio's, since it has shipped LM Studio's port as its default address.
   */
  serverProbe?: 'lmstudio' | 'unsloth'
  copy?: ProviderCopy
  setupHint?: ProviderSetupHint
}

/**
 * One spare-key field on a role card: a key the server holds, shown by its hint
 * and sent back as `{ keep: saved }`, or a key typed in this visit.
 */
export type FallbackKeySlot = { saved: number; hint: string } | { value: string }

export interface FunctionConfig {
  provider: ProviderType
  model: string
  apiKey?: string
  baseUrl?: string
  /**
   * Spare keys, tried in order when the main one runs out of quota. Offered by
   * the grounding roles (Web Search, Title Analysis), where a free-tier daily
   * cap is what actually runs out. Omitted from a save request means "leave
   * them as they are"; an empty array clears them (see the PATCH handler in
   * settings/aiConfig.ts).
   *
   * Each key should belong to a separate provider project — two keys on one
   * project share a quota, so the second buys nothing.
   */
  fallbackApiKeys?: Array<string | { keep: number }>
  /**
   * Received, never sent: whether the role holds its own key. The server never
   * returns a key — not this one, not a shared one, not a spare.
   */
  hasApiKey?: boolean
  /**
   * Received, never sent: one hint per saved spare key (its last four
   * characters, or '…' for a short key), in the order a save names them with
   * `{ keep: <position> }` in `fallbackApiKeys`.
   */
  fallbackKeyHints?: string[]
  /**
   * Whether this role's Google keys are on the free tier. Only affects what the
   * usage meter may assume: on, the shipped free-tier ceilings give the bars a
   * denominator; off, only limits Google has actually enforced are drawn.
   * Nothing throttles on it. Absent means free tier.
   */
  freeTier?: boolean
  /**
   * Models to try, in order, when the one above cannot be reached — a 429, a
   * 5xx, or the 404 a provider answers with once it has withdrawn an endpoint.
   * Each entry carries its own provider, so a cloud role can fall back to a
   * local server. Omitted from a save means "leave alone"; an empty array
   * clears the list.
   */
  fallbackModels?: FallbackModelConfig[]
  /**
   * Minimum seconds between calls on this role's provider; 0 or absent is off.
   * For free-tier credentials, whose limits are per minute as well as per day.
   */
  callSpacingSeconds?: number
  /**
   * Which retrieval space the Embeddings role embeds into. Absent = the
   * provider's default, where every vector written before this existed lives.
   *
   * Changing it is a NEW SET OF VECTORS, not a setting tweak: it rides in the
   * stored set identity, so the existing library stays untouched beside it and
   * a full re-embed is needed before anything reads the new space. `null`
   * clears it back to the default; omitting the field means "leave alone".
   *
   * The values are OpenRouter's; the server maps them to Google's native task
   * types on that provider. Only providers that can actually send one accept
   * it — the server rejects the rest rather than storing a mode that would
   * never reach the model.
   */
  embeddingInputType?: EmbeddingInputTypeValue | null
  /**
   * Pin OpenRouter routing for the Embeddings role to one upstream.
   *
   * Required when the chosen mode reaches the model as a request PARAMETER:
   * OpenRouter routes each call to whichever upstream it likes and they do not
   * all honour an undocumented field, so an unpinned parameter mode makes the
   * library a mixture of two spaces. Not needed for a text-prefix mode, which
   * conditions the input and so cannot be dropped by a route.
   */
  embeddingProviderOnly?: string | null
  /**
   * How hard this role's model is asked to think. Absent/null = the provider
   * default, which is what every role got before this existed.
   *
   * A plain string, because the accepted words belong to the MODEL rather than
   * to this app: OpenRouter publishes 21 distinct vocabularies over seven words
   * and no model takes all seven. The list for the chosen model rides in the
   * models response as `supportedEfforts`; the server validates against the
   * same list, so a value that saves is a value that reaches the wire.
   */
  reasoningEffort?: string | null
  /** Which prompt the analysis writer sends; null or absent = the version's own. */
  analysisPromptVariant?: string | null
  /**
   * How the model samples. Absent/null = the provider default, which is what
   * every role got before these existed.
   *
   * Whether the chosen model accepts either is a live catalogue fact that rides
   * in the models response as `supportedParameters`; the server validates
   * against the same declaration, so a value that saves is a value that reaches
   * the wire.
   */
  temperature?: number | null
  topP?: number | null
  /**
   * OpenRouter's capacity tier. Absent = the default tier; `flex` is cheaper
   * and slower and is never retried on standard capacity. Sent as null to go
   * back to Default — `default` itself is never stored.
   *
   * Whether the chosen model has a flex tier is decided server-side from its
   * endpoints listing and rides in the models response as `flexTier`; the
   * server validates against the same listing.
   */
  serviceTier?: 'flex' | null
  /** One OpenRouter upstream for a language role (core lib/upstreamPin.ts). */
  providerOnly?: string | null
}

/**
 * What the server decided about OpenRouter's flex tier for one model. Mirrors
 * core's `FlexSummary` (the web bundle never imports `@aperture/core`).
 *
 * `unknown` means the endpoints listing could not be read, and is deliberately
 * NOT `unavailable`: telling an operator a model has no flex tier when the truth
 * is that OpenRouter did not answer would send them looking for another model
 * for no reason.
 */
export interface FlexTierInfo {
  status: 'available' | 'unavailable' | 'unknown'
  providers: string[]
  inputCostPerMillion: number | null
  outputCostPerMillion: number | null
  standardInputCostPerMillion: number | null
  standardOutputCostPerMillion: number | null
  /** Parameters this app sends that standard capacity takes and flex does not. */
  missingParameters: string[]
}

/**
 * Display order for effort words, weakest first, mirroring core's
 * `KNOWN_REASONING_EFFORTS`.
 *
 * An ORDER and a label-key set — never a filter. A model's own list is the
 * authority on what is offered; a word absent from here still appears (sorted
 * last, labelled with its own name) because filtering would hide a capability
 * the model genuinely has. Duplicated rather than imported: the web bundle
 * never imports `@aperture/core`.
 */
export const KNOWN_REASONING_EFFORTS: readonly string[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

/**
 * The roles that read one, and therefore the only ones that may store one.
 * Mirrors core's `ROLES_WITH_REASONING_EFFORT`.
 */
export const ROLES_WITH_REASONING_EFFORT: readonly string[] = [
  'textGeneration',
  'titleAnalysis',
  'analysisLinks',
]

/**
 * The roles whose unset effort sends the weakest level the model offers rather
 * than nothing (the provider default). Mirrors core's `analysisLinksEffort`;
 * only the wording of the empty option and its help depends on it.
 */
export const ROLES_UNSET_EFFORT_IS_WEAKEST: readonly string[] = ['analysisLinks']

/**
 * The roles that read sampling settings. Mirrors core's
 * `ROLES_WITH_GENERATION_PARAMS`.
 *
 * One role, and deliberately: a sampling value only reaches a model at the call
 * sites that pass it, and `textGeneration` has eight — three of which pick
 * between `textGeneration` and `chat` at runtime. Showing the fields on a card
 * whose role only half-applies them is a control that appears to work.
 */
export const ROLES_WITH_GENERATION_PARAMS: readonly string[] = ['titleAnalysis']

/**
 * The suggestion shown in an empty sampling field, per role. Mirrors core's
 * `SUGGESTED_GENERATION_PARAMS`.
 *
 * A PLACEHOLDER and never a value: pre-filling would make "unset" and "set to
 * the number we suggest" the same state, and unset is the one that sends
 * nothing. There is no vendor recommendation to use instead — OpenRouter
 * publishes `default_parameters` per model and for DeepSeek V4.1 Flash it is
 * empty.
 */
export const SUGGESTED_GENERATION_PARAMS: Record<
  string,
  { temperature: number; topP: number } | undefined
> = {
  titleAnalysis: { temperature: 0.3, topP: 0.9 },
  textGeneration: { temperature: 0.7, topP: 0.95 },
  chat: { temperature: 1, topP: 1 },
}

/** Bounds for the sampling fields. Mirrors core's `GENERATION_PARAM_RANGES`. */
export const GENERATION_PARAM_RANGES = {
  temperature: { min: 0, max: 2, step: 0.05 },
  top_p: { min: 0.01, max: 1, step: 0.01 },
} as const

/**
 * What to put in the effort dropdown: what THIS model accepts, plus whatever
 * this instance has already stored.
 *
 * The stored value is re-added for the same reason
 * {@link embeddingInputTypeOptions} does it: a MUI Select whose value is not
 * among its options renders blank, and the next save would write that blank
 * over a real setting for someone who only opened the page. That is not
 * hypothetical here — OpenRouter's catalog moves under stored settings, and
 * switching models is the ordinary way to end up off-list.
 */
export function reasoningEffortOptions(
  supported: readonly string[] | undefined,
  current: string
): readonly string[] {
  const offered = supported ?? []
  if (!current || offered.includes(current)) return offered
  return [...offered, current]
}

/**
 * The label key for an effort word, or null when there is no translation.
 *
 * A word OpenRouter adds after this ships has no key, and `t()` would render
 * the raw key path — so the caller falls back to the word itself, which is
 * already the vendor's own English name for it.
 */
export function reasoningEffortLabelKey(effort: string): string | null {
  return KNOWN_REASONING_EFFORTS.includes(effort)
    ? `aiFunctionCard.reasoningOptions.${effort}`
    : null
}

/** OpenRouter upstreams worth pinning to, base slugs (not region-scoped tags). */
export const OPENROUTER_UPSTREAMS = ['google-vertex', 'google-ai-studio'] as const

/**
 * The retrieval modes offered for the Embeddings role.
 *
 * Duplicated from core's `EMBEDDING_INPUT_TYPES` rather than imported — the web
 * bundle never imports `@aperture/core`. The server is authoritative and
 * rejects anything it does not recognise, so a drift here fails loudly at save
 * rather than silently mislabelling vectors.
 */
export const EMBEDDING_INPUT_TYPE_VALUES = [
  'semantic_similarity',
  'search_query',
  'search_document',
  'clustering',
] as const

export type EmbeddingInputTypeValue = (typeof EMBEDDING_INPUT_TYPE_VALUES)[number]

/**
 * The subset the dropdown OFFERS, which is deliberately not everything the
 * server accepts.
 *
 * `search_query` is withheld. Measured on `gemini-embedding-001` — the only
 * catalogued model that takes it — it returns the byte-identical vector to
 * sending nothing, because that model's default output space already IS
 * `RETRIEVAL_QUERY`; on `gemini-embedding-2` there is no verified prefix for it
 * and the settings route refuses it outright. So on every model available here
 * it is either a no-op or an error, and its one achievable effect is to
 * re-embed the whole library into a NEW set identity holding vectors that
 * already exist — full cost, doubled storage, zero difference.
 *
 * It stays in {@link EMBEDDING_INPUT_TYPE_VALUES} rather than being deleted,
 * because core still accepts it: an instance that already stored it must keep
 * resolving to the same set id. Dropping it from the vocabulary would make
 * `embeddingSetId` return the bare `provider:model`, every read would miss rows
 * written under `…~search_query`, and the library would read as permanently
 * empty AND permanently pending while silently re-embedding.
 */
export const EMBEDDING_INPUT_TYPES_OFFERED: readonly EmbeddingInputTypeValue[] = [
  'semantic_similarity',
  'clustering',
  'search_document',
]

/**
 * What to put in the mode dropdown: the offered set, plus whatever this
 * instance has already stored.
 *
 * A MUI Select whose `value` is absent from its options renders blank, and the
 * next save would then write that blank over a real setting — changing the set
 * identity and orphaning every vector, for someone who only opened the page.
 */
export function embeddingInputTypeOptions(current: string): readonly EmbeddingInputTypeValue[] {
  if (!current || EMBEDDING_INPUT_TYPES_OFFERED.includes(current as EmbeddingInputTypeValue)) {
    return EMBEDDING_INPUT_TYPES_OFFERED
  }
  return [...EMBEDDING_INPUT_TYPES_OFFERED, current as EmbeddingInputTypeValue]
}

/** Providers whose embeddings API can carry a retrieval mode. Mirrors core. */
export const PROVIDERS_WITH_INPUT_TYPE: readonly ProviderType[] = ['openrouter', 'google']

/**
 * Providers with no rate limit to space calls against — they run on the
 * operator's own hardware. Mirrors core's `PROVIDERS_WITHOUT_RATE_LIMIT`.
 *
 * `openai-compatible` is deliberately absent: it is also how a hosted gateway
 * with a real per-minute cap is reached, and the address cannot say which one.
 */
export const PROVIDERS_WITHOUT_RATE_LIMIT: readonly ProviderType[] = ['lmstudio', 'unsloth', 'ollama']

/** Whether the free-tier pacing option means anything for this provider. */
export function providerHasRateLimit(provider: ProviderType | null | undefined): boolean {
  return !provider || !PROVIDERS_WITHOUT_RATE_LIMIT.includes(provider)
}

export interface FallbackModelConfig {
  provider: ProviderType
  model: string
}

export const PROVIDER_INFO: Record<ProviderType, ProviderInfo> = {
  openai: {
    id: 'openai',
    name: 'OpenAI',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://platform.openai.com/api-keys',
    logoPath: '/openai.svg',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://console.anthropic.com',
    logoPath: '/claude.svg',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://console.groq.com',
    logoPath: '/groq.svg',
  },
  google: {
    id: 'google',
    name: 'Google AI',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://makersuite.google.com/app/apikey',
    logoPath: '/gemini.svg',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://platform.deepseek.com',
    logoPath: '/deepseek.svg',
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama',
    type: 'self-hosted',
    requiresApiKey: false,
    requiresBaseUrl: true,
    defaultBaseUrl: 'http://localhost:11434',
    website: 'https://ollama.ai',
    logoPath: '/ollama.svg',
    customModels: true,
    copy: {
      baseUrlHelper: 'aiFunctionCard.baseUrlHelperOllama',
      addCustomDialog: 'aiFunctionCard.addCustomDialog_ollama',
      modelPlaceholder: 'aiFunctionCard.placeholderOllama',
    },
  },
  lmstudio: {
    id: 'lmstudio',
    // No logoPath: the card falls back to a computer icon for a self-hosted
    // provider, which is honest. An invented logo would be worse than none.
    name: 'LM Studio',
    type: 'self-hosted',
    requiresApiKey: false,
    requiresBaseUrl: true,
    defaultBaseUrl: 'http://localhost:1234/v1',
    website: 'https://lmstudio.ai',
    customModels: true,
    serverProbe: 'lmstudio',
    copy: {
      baseUrlHelper: 'aiFunctionCard.baseUrlHelperLmStudio',
      addCustomDialog: 'aiFunctionCard.addCustomDialog_lmstudio',
    },
    // Models are downloaded in LM Studio's own UI, so what it needs is the two
    // settings that decide whether anything here can reach it: the local
    // server started, and for Embeddings an embedding model downloaded.
    setupHint: {
      title: 'aiFunctionCard.lmStudioSetupTitle',
      notes: [
        { key: 'aiFunctionCard.lmStudioStepDownload' },
        { key: 'aiFunctionCard.lmStudioStepServer' },
        { key: 'aiFunctionCard.lmStudioStepDetect' },
        { key: 'aiFunctionCard.lmStudioEmbeddingNote', onlyForRole: 'embeddings' },
        { key: 'aiFunctionCard.lmStudioAutoEvictNote' },
      ],
    },
  },
  unsloth: {
    id: 'unsloth',
    // No logoPath, for LM Studio's reason: an invented logo is worse than none.
    name: 'Unsloth Studio',
    type: 'self-hosted',
    requiresApiKey: false,
    acceptsApiKey: true,
    requiresBaseUrl: true,
    defaultBaseUrl: 'http://localhost:8888/v1',
    website: 'https://unsloth.ai/docs/basics/api',
    customModels: true,
    serverProbe: 'unsloth',
    copy: {
      apiKeyHelper: 'aiFunctionCard.unslothApiKeyHelper',
      baseUrlHelper: 'aiFunctionCard.baseUrlHelperUnsloth',
      addCustomDialog: 'aiFunctionCard.addCustomDialog_unsloth',
      modelPlaceholder: 'aiFunctionCard.placeholderUnsloth',
      discoverUnreachable: 'aiFunctionCard.discoverUnreachableUnsloth',
      discoverNoneForRole: 'aiFunctionCard.discoverNoneForRoleUnsloth',
      serverSummary: 'aiFunctionCard.unslothServerSummary',
      serverSummaryNoVersion: 'aiFunctionCard.unslothServerSummaryNoVersion',
    },
    // Three settings in Unsloth's own UI each decide whether anything here
    // works: where it listens, whether it loads the model a request names, and
    // whether this caller needs a key.
    setupHint: {
      title: 'aiFunctionCard.unslothSetupTitle',
      notes: [
        { key: 'aiFunctionCard.unslothStepListen' },
        { key: 'aiFunctionCard.unslothStepSwitch' },
        { key: 'aiFunctionCard.unslothStepKey' },
        { key: 'aiFunctionCard.unslothContextNote' },
        { key: 'aiFunctionCard.unslothOneModelNote' },
        { key: 'aiFunctionCard.unslothTunnelNote' },
      ],
    },
  },
  'openai-compatible': {
    id: 'openai-compatible',
    name: 'OpenAI Compatible',
    type: 'openai-compatible',
    requiresApiKey: false,
    requiresBaseUrl: true,
    defaultBaseUrl: 'http://localhost:1234/v1',
    customModels: true,
    serverProbe: 'lmstudio',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://openrouter.ai/keys',
    logoPath: '/openrouter.svg',
    customModels: true,
    copy: {
      addCustomDialog: 'aiFunctionCard.addCustomDialog_openrouter',
      modelPlaceholder: 'aiFunctionCard.placeholderOpenrouter',
    },
  },
  zai: {
    id: 'zai',
    name: 'Z.AI',
    type: 'cloud',
    requiresApiKey: true,
    // A cloud provider that still shows the base-URL field, because Z.AI is two
    // separate platforms: api.z.ai (international) and open.bigmodel.cn
    // (mainland China), with their own accounts, keys and model catalogs. The
    // default below is the international one; a mainland operator edits it.
    requiresBaseUrl: true,
    defaultBaseUrl: 'https://api.z.ai/api/paas/v4',
    website: 'https://z.ai/manage-apikey/apikey-list',
    customModels: true,
    copy: {
      baseUrlHelper: 'aiFunctionCard.baseUrlHelperZai',
      addCustomDialog: 'aiFunctionCard.addCustomDialog_zai',
      modelPlaceholder: 'aiFunctionCard.placeholderZai',
    },
    // No logoPath: the card falls back to a cloud icon, which is honest. An
    // invented logo would be worse than none.
  },
  huggingface: {
    id: 'huggingface',
    name: 'Hugging Face',
    type: 'cloud',
    requiresApiKey: true,
    requiresBaseUrl: false,
    website: 'https://huggingface.co/settings/tokens',
    logoPath: '/huggingface.svg',
    customModels: true,
    copy: {
      addCustomDialog: 'aiFunctionCard.addCustomDialog_huggingface',
      modelPlaceholder: 'aiFunctionCard.placeholderHuggingface',
    },
  },
}
