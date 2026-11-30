/**
 * The pure half of the decision-model integration: its settings, where a call
 * goes, and how an answer is read. No runtime imports, so the rules can be
 * pinned by a test without a database or a key.
 *
 * WHAT A DECISION MODEL IS. A "System One" model (TypeSafe's Jev, and the
 * open-weight models that copy its contract — Kev, Clef, Mercury Decide,
 * Liquid D1) does not generate text. It takes application state plus named,
 * typed questions and returns a probability per question. This app asks it one
 * kind of question, a `noul` (yes/no), whose answer arrives as
 *
 *   { "type": "noul", "noul": 0.93 }
 *
 * WHY IT IS AN INTEGRATION AND NOT AN AI ROLE. Roles are text-generation slots
 * wired through the AI SDK, a JSON-Schema enum on ten routes, and the spend
 * dashboard's role list (F-002). This is a different API with a different
 * response, consumed by exactly one feature, and it is OPTIONAL: nothing in the
 * app depends on it being configured. A role would make it look load-bearing.
 *
 * ONE CONTRACT, TWO PLACES TO SEND IT. OpenRouter serves the catalog at
 * `/api/v1/systemone`; a self-hosted server (Ollaya, Kev's own `serve`) speaks
 * the same TypeSafe-compatible contract at `<root>/v1/systemone`. So moving
 * from the hosted trial to a local model is a settings change, not a code one.
 */

/** Where the request goes. */
export const DECISION_MODEL_SOURCES = ['openrouter', 'custom'] as const
export type DecisionModelSource = (typeof DECISION_MODEL_SOURCES)[number]

export function isDecisionModelSource(value: unknown): value is DecisionModelSource {
  return typeof value === 'string' && (DECISION_MODEL_SOURCES as readonly string[]).includes(value)
}

export interface DecisionModelConfig {
  /** Off by default. Nothing reads a verdict that was never written. */
  enabled: boolean
  /**
   * ALSO use it to weed the title-analysis retrieval (analysis/judgeSources.ts).
   *
   * ITS OWN SWITCH, UNDER `enabled`, because the two consumers are not one
   * decision. The evidence heading asks a few dozen questions per
   * recommendation run; this asks one per retrieved document per title, over a
   * library that can be five figures, and an operator who wants the cheap one
   * must not be signed up for the expensive one by turning the integration on.
   *
   * Absent reads as OFF, which is what every config stored before this field
   * existed means and what the pre-feature behaviour was.
   */
  filterAnalysisSources: boolean
  source: DecisionModelSource
  /**
   * The model id as the endpoint names it. A VERSIONED id, never an alias:
   * `~typesafe/jev-latest` moves under stored verdicts, and two runs judged by
   * different models would then read as one population.
   */
  model: string
  /**
   * Server root for `custom`, e.g. `http://host.docker.internal:11435`. Ignored
   * for `openrouter`, whose address is fixed. `/v1` or `/v1/systemone` pasted
   * on the end is tolerated — see {@link systemOneUrl}.
   */
  baseUrl: string
  /** Optional bearer for `custom`. OpenRouter reuses the AI page's key. */
  apiKey: string
  /** Per request. A judgment is one short call; a slow one is a stuck one. */
  timeoutMs: number
  /** Picks judged at once. A run has a few dozen at most. */
  concurrency: number
  /**
   * The most requests `model` may be sent per minute; 0 = no limit. For a free
   * model, whose provider refuses past a published rate (OpenRouter's free
   * models: 20 a minute). Requests are spaced evenly (`decisionSpacingMs`), so
   * `concurrency` overlaps the waiting, never the sending. Applies to `model`
   * only: the fallback is a different account of limits.
   */
  requestsPerMinute: number
  /**
   * The most requests `model` may be sent per UTC day; 0 = no limit
   * (OpenRouter's free models: 1,000 a day once the account holds credit).
   * Past it the call goes to `fallbackModel`, or fails as a refusal would.
   */
  requestsPerDay: number
  /**
   * A second model, asked when `model` cannot answer: its day is spent, or it
   * failed in a way another model might not (`fallbackAfter`). '' = none. On the
   * same source and key as `model`. A verdict records the model that ANSWERED
   * (`judged_model`), so a run judged partly by each stays separable.
   */
  fallbackModel: string
}

export const DECISION_MODEL_DEFAULT_MODEL = 'typesafe/jev-1.13'

export const DEFAULT_DECISION_MODEL_CONFIG: DecisionModelConfig = {
  enabled: false,
  filterAnalysisSources: false,
  source: 'openrouter',
  model: DECISION_MODEL_DEFAULT_MODEL,
  baseUrl: '',
  apiKey: '',
  timeoutMs: 20_000,
  concurrency: 4,
  requestsPerMinute: 0,
  requestsPerDay: 0,
  fallbackModel: '',
}

export const DECISION_TIMEOUT_MIN_MS = 2_000
export const DECISION_TIMEOUT_MAX_MS = 120_000
export const DECISION_CONCURRENCY_MIN = 1
export const DECISION_CONCURRENCY_MAX = 16
/** Limits are whole requests; past these a limit means nothing a provider publishes. */
export const DECISION_PER_MINUTE_MAX = 600
export const DECISION_PER_DAY_MAX = 1_000_000

/**
 * The gap between two requests to `model` under a per-minute limit, in ms; 0
 * when there is none. Even spacing, not a burst of N then a wait: a provider
 * counting a rolling minute refuses the burst's tail just the same.
 */
export function decisionSpacingMs(requestsPerMinute: number): number {
  return requestsPerMinute > 0 ? Math.ceil(60_000 / requestsPerMinute) : 0
}

/**
 * How many paced requests can START within `ms`: the first at once, then one
 * per spacing. Infinity with no per-minute limit. For a caller that must plan
 * its asks inside a deadline (the benchmark) rather than discover the limit by
 * running out of time halfway through.
 */
export function pacedCallsWithin(ms: number, requestsPerMinute: number): number {
  const spacing = decisionSpacingMs(requestsPerMinute)
  if (spacing <= 0) return Infinity
  return ms < 0 ? 0 : Math.floor(ms / spacing) + 1
}

/**
 * The day a request counts against: the UTC date, the day OpenRouter's free
 * quota resets on. Never the server's local date (a container in Athens would
 * reset two hours early and spend the provider's last two hours twice).
 */
export function decisionDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/** The next UTC midnight after `now`, for saying when a spent day refills. */
export function nextDecisionDay(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

/** Whether `model` may be sent one more request today. */
export function dayBudgetLeft(sentToday: number, requestsPerDay: number): boolean {
  return requestsPerDay <= 0 || sentToday < requestsPerDay
}

/**
 * Whether a failure of `model` is worth asking the fallback about. A refusal
 * of the REQUEST (400/422: the question is malformed) or of the KEY (401/403:
 * the fallback shares it) would fail there too; anything else — a rate limit,
 * a spent quota, an outage, a timeout (no status) — is the primary's own.
 */
export function fallbackAfter(status: number | undefined): boolean {
  return status !== 400 && status !== 401 && status !== 403 && status !== 422
}

/** OpenRouter's System One endpoint. Fixed: a base URL setting there is a trap. */
export const OPENROUTER_SYSTEMONE_URL = 'https://openrouter.ai/api/v1/systemone'

/**
 * OpenRouter's decision catalog. The plain `/api/v1/models` lists text models
 * only — the same trap embeddings hit (F-096) — so the modality is required.
 */
export const OPENROUTER_DECISION_MODELS_URL =
  'https://openrouter.ai/api/v1/models?output_modalities=decisions'

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * A stored blob, made whole. Absent fields take their defaults, so a config
 * written before a field existed still reads as a complete one; absent
 * `enabled` reads as OFF, which is the pre-feature behaviour.
 *
 * Absence is checked BEFORE coercion: `Number(null)` is 0 and finite, so a
 * missing knob would otherwise clamp to its minimum instead of its default.
 */
export function sanitizeDecisionModelConfig(
  raw: Partial<DecisionModelConfig> | null | undefined
): DecisionModelConfig {
  const input = raw ?? {}
  const d = DEFAULT_DECISION_MODEL_CONFIG
  const model = typeof input.model === 'string' ? input.model.trim() : ''
  return {
    enabled: input.enabled === true,
    filterAnalysisSources: input.filterAnalysisSources === true,
    source: isDecisionModelSource(input.source) ? input.source : d.source,
    model: model || d.model,
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl.trim() : '',
    apiKey: typeof input.apiKey === 'string' ? input.apiKey.trim() : '',
    timeoutMs:
      input.timeoutMs == null
        ? d.timeoutMs
        : clampInt(input.timeoutMs, DECISION_TIMEOUT_MIN_MS, DECISION_TIMEOUT_MAX_MS, d.timeoutMs),
    concurrency:
      input.concurrency == null
        ? d.concurrency
        : clampInt(
            input.concurrency,
            DECISION_CONCURRENCY_MIN,
            DECISION_CONCURRENCY_MAX,
            d.concurrency
          ),
    requestsPerMinute:
      input.requestsPerMinute == null ? 0 : clampInt(input.requestsPerMinute, 0, DECISION_PER_MINUTE_MAX, 0),
    requestsPerDay: input.requestsPerDay == null ? 0 : clampInt(input.requestsPerDay, 0, DECISION_PER_DAY_MAX, 0),
    // The same model twice is no fallback: it would spend the primary's budget.
    fallbackModel:
      typeof input.fallbackModel === 'string' && input.fallbackModel.trim() !== (model || d.model)
        ? input.fallbackModel.trim()
        : '',
  }
}

/**
 * The System One URL for a self-hosted server root.
 *
 * Accepts the root, `<root>/v1`, or the full `<root>/v1/systemone`, because
 * which of those an operator pastes depends on which README they read last —
 * and a doubled path 404s, which reads exactly like a server that is not there.
 * Returns null for anything that is not an http(s) URL.
 */
export function systemOneUrl(baseUrl: string): string | null {
  const trimmed = baseUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  const root = trimmed
    .replace(/\/+$/, '')
    .replace(/\/systemone$/i, '')
    .replace(/\/v1$/i, '')
  return `${root}/v1/systemone`
}

/**
 * The models list beside a self-hosted server's System One endpoint, asked for
 * decision models only.
 *
 * The modality is required for OpenRouter's reason (above): a server that also
 * serves chat models lists THOSE under a bare `/v1/models`. Unsloth Studio is
 * the case, measured live: the bare list held its four chat GGUFs and none of
 * its fifteen decision models, so the card offered chat models as judges and
 * every one of them failed. `parseDecisionCatalog` keeps any entry that says
 * nothing about its modality, so a server with only decision models loses
 * nothing by being asked.
 *
 * That such a server IGNORES the parameter is measured on Unsloth only. One that
 * validates its query string answers 400 or 422 instead, and the card would call
 * a healthy server unreachable, so `retryCatalogUnfiltered` says when to ask
 * again at `unfilteredModelsUrlFor`.
 */
export function modelsUrlFor(baseUrl: string): string | null {
  const url = unfilteredModelsUrlFor(baseUrl)
  return url ? `${url}?output_modalities=decisions` : null
}

/** The same list without the modality filter, for a server that refuses it. */
export function unfilteredModelsUrlFor(baseUrl: string): string | null {
  const url = systemOneUrl(baseUrl)
  return url ? url.replace(/\/systemone$/, '/models') : null
}

/**
 * Whether a refusal of the filtered list is a refusal of the PARAMETER, worth
 * asking again without it. Only a request-validation answer: a 401, 404 or 5xx
 * would answer the bare list identically, and asking twice would only double
 * the wait on a server that is down.
 */
export function retryCatalogUnfiltered(status: number): boolean {
  return status === 400 || status === 422
}

/**
 * The OpenRouter key the decision model calls with: the shared one, else the
 * one saved on the Title Analysis card when that role is on OpenRouter.
 *
 * That card's key never reaches the shared lookup, which is right for a Google
 * key holding grounding quota and has no such reason on OpenRouter. Without
 * this, an operator whose only OpenRouter role is Title Analysis is told to add
 * a key to a role that has one. Shared first, so a key the operator kept separate
 * for Title Analysis is not spent here while another is available.
 */
export function decisionOpenRouterKey(
  sharedKey: string | undefined,
  titleAnalysisRole: { provider: string; apiKey?: string } | null | undefined
): string | undefined {
  if (sharedKey) return sharedKey
  return titleAnalysisRole?.provider === 'openrouter' ? titleAnalysisRole.apiKey || undefined : undefined
}

/** One entry of a decision catalog, as the card offers it. */
export interface DecisionModelOption {
  id: string
  name: string | null
  contextLength: number | null
  /** USD per million input tokens; output is free on every listed model. */
  inputPricePerMillion: number | null
}

/**
 * Whether a catalog entry can answer System One. An entry that names its
 * output modalities must include `decisions`; one that names none is kept,
 * because a server that only serves decision models has no reason to say so,
 * and dropping its whole list would read as "nothing installed".
 */
function answersDecisions(entry: Record<string, unknown>): boolean {
  const modalities = (entry.architecture as { output_modalities?: unknown } | undefined)?.output_modalities
  return !Array.isArray(modalities) || modalities.includes('decisions')
}

/**
 * Read a decision catalog: OpenRouter's, or a self-hosted server's `/v1/models`.
 * Pure. Accepts `data` (OpenAI's shape) or `models`, and `id` or `name`.
 */
export function parseDecisionCatalog(json: unknown): DecisionModelOption[] {
  const data = (json as { data?: unknown; models?: unknown })?.data ?? (json as { models?: unknown })?.models
  if (!Array.isArray(data)) return []
  const out: DecisionModelOption[] = []
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (!answersDecisions(e)) continue
    const id = typeof e.id === 'string' ? e.id : typeof e.name === 'string' ? e.name : null
    if (!id) continue
    const pricing = e.pricing as { prompt?: unknown } | undefined
    const prompt = pricing?.prompt != null ? Number(pricing.prompt) : NaN
    out.push({
      id,
      name: typeof e.name === 'string' && e.name !== id ? e.name : null,
      contextLength: typeof e.context_length === 'number' ? e.context_length : null,
      inputPricePerMillion: Number.isFinite(prompt) ? prompt * 1_000_000 : null,
    })
  }
  return out
}

/** A yes/no question. The only kind this app asks. */
export interface SystemOneQuestion {
  type: 'noul'
  instructions: string
  /** Optional per TypeSafe: what counts as true and as false, when the line is subtle. */
  criteria?: { true: string; false: string }
}

/** The request body for `/v1/systemone`. */
export interface SystemOneCall {
  model: string
  state: Record<string, unknown>
  questions: Record<string, SystemOneQuestion>
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Read a `noul` answer: the probability of yes, or null.
 *
 * Null for anything that is not a number in [0, 1] — a missing key, an answer
 * of another type, a string. A malformed answer is NOT a "no": treating it as
 * 0 would quietly flip a pick's heading to the hedged one on a parse fault.
 */
export function readNoul(answer: unknown): number | null {
  if (!answer || typeof answer !== 'object') return null
  const a = answer as Record<string, unknown>
  if (a.type !== undefined && a.type !== 'noul') return null
  const value = finite(a.noul)
  if (value === undefined || value < 0 || value > 1) return null
  return value
}

/** What a response said about its own cost. Every field optional — see usageFetch. */
export interface SystemOneUsage {
  promptTokens?: number
  completionTokens?: number
  cost?: number
  generationId?: string
  upstreamProvider?: string
}

/**
 * Read the usage block of a System One response.
 *
 * The documented shape is `usage: { input_tokens, output_tokens }`, which is
 * NOT the OpenAI spelling the shared reader expects — so a naive reuse records
 * zero tokens on every call. OpenRouter adds `usage.cost` (output is free, so
 * cost is input only), plus `id` and `provider` at the top level.
 */
export function readSystemOneUsage(chunk: Record<string, unknown>, into: SystemOneUsage): void {
  if (typeof chunk.id === 'string' && chunk.id) into.generationId = chunk.id
  if (typeof chunk.provider === 'string' && chunk.provider) into.upstreamProvider = chunk.provider

  const usage = chunk.usage as Record<string, unknown> | undefined
  if (!usage || typeof usage !== 'object') return
  into.promptTokens =
    finite(usage.input_tokens) ?? finite(usage.prompt_tokens) ?? into.promptTokens
  into.completionTokens =
    finite(usage.output_tokens) ?? finite(usage.completion_tokens) ?? into.completionTokens
  into.cost = finite(usage.cost) ?? into.cost
}

/**
 * Whether a failed call says something about the CONFIGURATION rather than
 * about this one request. Such a failure will repeat for every pick, so the
 * run stops asking instead of paying a timeout per pick to learn it again.
 *
 * 400 and 422 are deliberately NOT here: they also mean "this one state was too
 * long for the model's context", which is a fact about one pick. A wrong model
 * id answers 400 too, and the consecutive-failure limit catches that instead.
 */
export function isSystemicDecisionFailure(status: number | undefined): boolean {
  return status === 401 || status === 402 || status === 403 || status === 404
}

/** Worth one more try: rate limited, overloaded, or a server hiccup. */
export function isRetryableDecisionFailure(status: number | undefined): boolean {
  return status === 429 || status === 529 || (status !== undefined && status >= 500)
}

/**
 * Whether title analysis will weed its sources, decided once for every place
 * that says so (the Title Analysis and fastCRW cards, the job log): `on` = a
 * title with pages to spare also asks the decision model, `unavailable` =
 * switched on but the model cannot be called (every page is kept), `off` = no
 * call. Weeding runs only on pages fastCRW retrieved, so grounding mode is
 * `off` whatever the switches say. `ready` is `checkDecisionModelReadiness`'s.
 */
export type SourceWeedingState = 'on' | 'unavailable' | 'off'

export function sourceWeedingState(
  config: Pick<DecisionModelConfig, 'enabled' | 'filterAnalysisSources'>,
  ready: boolean,
  retrievalMode: 'crw' | 'grounding'
): SourceWeedingState {
  if (!config.enabled || !config.filterAnalysisSources || retrievalMode !== 'crw') return 'off'
  return ready ? 'on' : 'unavailable'
}

/** What the cards and the job log are told. */
export interface SourceWeedingStatus {
  state: SourceWeedingState
  model: string
  /** OpenRouter bills the call; a self-hosted server does not. */
  metered: boolean
  /** Why it cannot be called, when `unavailable`. */
  reason: string | null
}

export function sourceWeedingStatus(
  config: Pick<DecisionModelConfig, 'enabled' | 'filterAnalysisSources' | 'model' | 'source'>,
  readiness: { ready: boolean; reason: string | null },
  retrievalMode: 'crw' | 'grounding'
): SourceWeedingStatus {
  const state = sourceWeedingState(config, readiness.ready, retrievalMode)
  return {
    state,
    model: config.model,
    metered: config.source === 'openrouter',
    reason: state === 'unavailable' ? readiness.reason : null,
  }
}

const DECISION_MODEL_PLACE = 'Admin > AI models > Decision model'

/** The job log's line for a run, or null when weeding is off. */
export function sourceWeedingLogLine(
  status: SourceWeedingStatus
): { level: 'info' | 'warn'; message: string } | null {
  if (status.state === 'off') return null
  if (status.state === 'unavailable') {
    const why = status.reason ? `: ${status.reason}` : ''
    return {
      level: 'warn',
      message: `Source weeding is on (${DECISION_MODEL_PLACE}) but the decision model cannot be called, so every page is kept${why}`,
    }
  }
  const cost = status.metered ? 'one more OpenRouter call' : 'one more call to your own server, at no cost'
  return {
    level: 'info',
    message: `🧹 Source weeding is on: a title with pages to spare also asks the decision model (${status.model}) which to keep, ${cost}. Switch it off under ${DECISION_MODEL_PLACE}.`,
  }
}
