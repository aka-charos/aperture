/**
 * Decision-model integration — an OPTIONAL second opinion for bounded yes/no
 * judgments. The rules (settings, URLs, answer parsing) are pure and live in
 * ./decisionModelRules.ts; this file stores the settings and makes the calls.
 *
 * NOTHING MAY DEPEND ON THIS. Every caller treats "off", "unconfigured",
 * "failed" and "timed out" identically: it falls back to whatever the app did
 * before the integration existed. The one consumer today is the evidence
 * heading (recommender/judgeEvidence.ts), where the fallback is the cosine bar.
 *
 * Config is one JSON blob in `system_settings`, like ./crw.ts and ./tavily.ts.
 * Calls through OpenRouter go through the metered fetch, so they appear on the
 * AI spend dashboard (F-119); a self-hosted server is free and is not metered.
 */
import { getSystemSetting, setSystemSetting } from '../settings/systemSettings.js'
import { createChildLogger } from './logger.js'
import { createMeteredFetch } from './usageFetch.js'
import { getFunctionConfig, resolveProviderEndpoint } from './ai-provider.js'
import { query } from './db.js'
import { waitForCallSlot } from './callPacing.js'
import {
  DEFAULT_DECISION_MODEL_CONFIG,
  dayBudgetLeft,
  decisionDayKey,
  decisionSpacingMs,
  fallbackAfter,
  nextDecisionDay,
  OPENROUTER_DECISION_MODELS_URL,
  OPENROUTER_SYSTEMONE_URL,
  decisionOpenRouterKey,
  isRetryableDecisionFailure,
  isSystemicDecisionFailure,
  modelsUrlFor,
  parseDecisionCatalog,
  retryCatalogUnfiltered,
  unfilteredModelsUrlFor,
  readSystemOneUsage,
  sanitizeDecisionModelConfig,
  systemOneUrl,
  type DecisionModelConfig,
  type DecisionModelOption,
  type SystemOneCall,
} from './decisionModelRules.js'

export type { DecisionModelOption }

const logger = createChildLogger('decision-model')

const SETTING_KEY = 'decision_model_integration'

/** Ledger role for these calls. Not an AI function, so it reads as its own row. */
const LEDGER_ROLE = 'decisionModel'

export async function getDecisionModelConfig(): Promise<DecisionModelConfig> {
  const json = await getSystemSetting(SETTING_KEY)
  if (json) {
    try {
      return sanitizeDecisionModelConfig(JSON.parse(json) as Partial<DecisionModelConfig>)
    } catch (err) {
      logger.error({ err }, 'Failed to parse decision_model_integration config')
    }
  }
  return { ...DEFAULT_DECISION_MODEL_CONFIG }
}

export async function setDecisionModelConfig(config: DecisionModelConfig): Promise<void> {
  await setSystemSetting(
    SETTING_KEY,
    JSON.stringify(sanitizeDecisionModelConfig(config)),
    'Optional decision model (System One API) used to judge recommendation evidence'
  )
  // A hold was about the old settings: a model switched, or credit topped up
  // and saved, is asked again at once.
  releaseHeldDecisionModels()
  logger.info('Decision model configuration updated')
}

export interface DecisionEndpoint {
  url: string
  apiKey?: string
  /** True when the call costs money and belongs on the spend dashboard. */
  metered: boolean
}

export type DecisionEndpointResolution =
  | { ok: true; endpoint: DecisionEndpoint }
  | { ok: false; reason: string }

/**
 * Where a call goes and with what credential, or why it cannot go anywhere.
 *
 * The OpenRouter key is the one the AI page already holds — there is no second
 * copy to drift — which is also why "no key" is a readiness answer rather than
 * a field on this card.
 */
export async function resolveDecisionEndpoint(
  config: DecisionModelConfig
): Promise<DecisionEndpointResolution> {
  if (config.source === 'openrouter') {
    const { apiKey: sharedKey } = await resolveProviderEndpoint('openrouter')
    const apiKey = decisionOpenRouterKey(sharedKey, await getFunctionConfig('titleAnalysis'))
    if (!apiKey) {
      return {
        ok: false,
        reason:
          'No OpenRouter API key is configured. Add one to any AI role that uses OpenRouter, or point this at a self-hosted server.',
      }
    }
    return { ok: true, endpoint: { url: OPENROUTER_SYSTEMONE_URL, apiKey, metered: true } }
  }

  const url = systemOneUrl(config.baseUrl)
  if (!url) {
    return { ok: false, reason: 'A self-hosted server needs a base URL starting with http:// or https://' }
  }
  return {
    ok: true,
    endpoint: { url, apiKey: config.apiKey || undefined, metered: false },
  }
}

export interface DecisionModelReadiness {
  /** True when a run would actually ask the model. */
  ready: boolean
  /** Why not, in a sentence an operator can act on. Null when ready or simply off. */
  reason: string | null
}

export async function checkDecisionModelReadiness(
  config: DecisionModelConfig
): Promise<DecisionModelReadiness> {
  if (!config.enabled) return { ready: false, reason: null }
  if (!config.model.trim()) return { ready: false, reason: 'No model is selected.' }
  const resolved = await resolveDecisionEndpoint(config)
  return resolved.ok ? { ready: true, reason: null } : { ready: false, reason: resolved.reason }
}

export class DecisionModelError extends Error {
  status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'DecisionModelError'
    this.status = status
  }
}

export interface SystemOneAnswer {
  /** The model the endpoint says answered — may carry a date suffix. */
  model: string
  answers: Record<string, unknown>
  latencyMs: number
}

const meteredFetch = createMeteredFetch({
  provider: 'openrouter',
  role: LEDGER_ROLE,
  readChunk: readSystemOneUsage,
})

/** The provider's own words, when the body has any. */
async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text()
    try {
      const json = JSON.parse(text) as { error?: unknown; message?: unknown; detail?: unknown }
      const error = json.error
      if (typeof error === 'string') return error
      if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
        return (error as { message: string }).message
      }
      if (typeof json.message === 'string') return json.message
      if (typeof json.detail === 'string') return json.detail
    } catch {
      // Not JSON: fall through to the raw text.
    }
    return text.slice(0, 300) || response.statusText
  } catch {
    return response.statusText
  }
}

async function sendOnce(
  endpoint: DecisionEndpoint,
  call: SystemOneCall,
  timeoutMs: number
): Promise<SystemOneAnswer> {
  const startedAt = Date.now()
  const doFetch = endpoint.metered ? meteredFetch : fetch
  let response: Response
  try {
    response = await doFetch(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {}),
      },
      body: JSON.stringify(call),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    throw new DecisionModelError(
      timedOut
        ? `No answer within ${Math.round(timeoutMs / 1000)}s`
        : `Could not reach the decision model: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  if (!response.ok) {
    const message = await readErrorMessage(response)
    throw new DecisionModelError(`HTTP ${response.status}: ${message}`, response.status)
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (err) {
    // The timeout covers the body as well as the headers, and a stall there
    // must not be reported as a malformed answer.
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    throw new DecisionModelError(
      timedOut
        ? `No answer within ${Math.round(timeoutMs / 1000)}s`
        : 'The decision model returned a body that is not JSON'
    )
  }
  const body = (json ?? {}) as { model?: unknown; answers?: unknown }
  if (!body.answers || typeof body.answers !== 'object') {
    throw new DecisionModelError('The response carried no answers', response.status)
  }
  return {
    model: typeof body.model === 'string' && body.model ? body.model : call.model,
    answers: body.answers as Record<string, unknown>,
    latencyMs: Date.now() - startedAt,
  }
}

/** Retried once on a rate limit, overload or 5xx, after a short pause. */
const RETRY_DELAY_MS = 1_500

/** A retry with less time than this left is not worth starting. */
const MIN_RETRY_MS = 1_000

export async function callSystemOne(
  endpoint: DecisionEndpoint,
  call: SystemOneCall,
  timeoutMs: number,
  /**
   * Epoch ms by which the whole call, retry included, must be over. A caller
   * answering inside one HTTP request (the benchmark) needs this: without it a
   * rate-limited first try plus a full-length retry runs past the deadline the
   * caller already budgeted for.
   */
  deadline?: number
): Promise<SystemOneAnswer> {
  try {
    return await sendOnce(endpoint, call, timeoutMs)
  } catch (err) {
    if (err instanceof DecisionModelError && isRetryableDecisionFailure(err.status)) {
      const left = deadline === undefined ? timeoutMs : deadline - Date.now() - RETRY_DELAY_MS
      if (left < MIN_RETRY_MS) throw err
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
      return sendOnce(endpoint, call, Math.min(timeoutMs, left))
    }
    throw err
  }
}

// ------------------------------------------------- limits and the fallback

/**
 * Requests sent to a model today, per `day|model`. Seeded once per day from the
 * spend ledger (OpenRouter calls are metered, so a restart does not hand the
 * day's budget back), then counted here, synchronously, before each send — so
 * concurrent callers cannot both take the last request.
 *
 * Seeded on the day's first ask WHETHER OR NOT a daily limit is set, so a limit
 * switched on mid-day starts from the true count rather than from whatever
 * this process happened to count since it started.
 */
const sentToday = new Map<string, number>()
const seeding = new Map<string, Promise<void>>()

async function seedDay(key: string, model: string, metered: boolean, now: number): Promise<void> {
  if (sentToday.has(key)) return
  let pending = seeding.get(key)
  if (!pending) {
    // Yesterday's counts are never read again.
    const day = decisionDayKey(now)
    for (const old of sentToday.keys()) if (!old.startsWith(`${day}|`)) sentToday.delete(old)
    pending = (async () => {
      let count = 0
      if (metered) {
        try {
          const dayStart = new Date(`${day}T00:00:00Z`)
          const result = await query<{ n: string }>(
            `SELECT count(*) AS n FROM llm_inference_calls
              WHERE provider = 'openrouter' AND role = $1 AND model = $2 AND created_at >= $3`,
            [LEDGER_ROLE, model, dayStart]
          )
          count = Number(result.rows[0]?.n ?? 0)
        } catch (err) {
          // Unread, the day starts from zero: the provider's own refusal is the
          // backstop, and the fallback catches it.
          logger.warn({ err, model }, 'Could not read today’s decision-model requests; counting from zero')
        }
      }
      // Requests counted while the read was out are kept on top of it.
      sentToday.set(key, count + (sentToday.get(key) ?? 0))
    })().finally(() => seeding.delete(key))
    seeding.set(key, pending)
  }
  await pending
}

/**
 * Models held out after a failure about the MODEL rather than the request —
 * gone (404), unpaid (402) — while a second model can answer instead. Without
 * this a dead primary costs two requests per question for the rest of the run,
 * answered by the fallback with nothing to say the primary never did; and a
 * fallback with no credit would hand its own refusal to a run the primary was
 * answering. Held for `MODEL_HOLD_MS`, named on the settings card, and released
 * by any save of the settings (topping up credit and saving retries at once).
 */
const MODEL_HOLD_MS = 10 * 60 * 1000
const heldOut = new Map<string, { until: number; reason: string }>()

function holdReason(model: string, now = Date.now()): string | null {
  const held = heldOut.get(model)
  if (!held) return null
  if (now >= held.until) {
    heldOut.delete(model)
    return null
  }
  return held.reason
}

function holdOut(model: string, err: DecisionModelError, role: 'primary' | 'fallback'): void {
  if (!heldOut.has(model)) {
    logger.warn(
      { model, role, status: err.status, reason: err.message },
      `Decision model: ${model} (${role}) is not being asked for ${MODEL_HOLD_MS / 60_000} minutes`
    )
  }
  heldOut.set(model, { until: Date.now() + MODEL_HOLD_MS, reason: err.message })
}

/** Models currently held out, for the settings card. */
export function heldOutDecisionModels(
  config: DecisionModelConfig,
  now = Date.now()
): Array<{ model: string; role: 'primary' | 'fallback'; reason: string; until: string }> {
  const out: Array<{ model: string; role: 'primary' | 'fallback'; reason: string; until: string }> = []
  for (const [model, role] of [
    [config.model, 'primary'],
    [config.fallbackModel, 'fallback'],
  ] as const) {
    const reason = model ? holdReason(model, now) : null
    const held = model ? heldOut.get(model) : undefined
    if (reason && held) out.push({ model, role, reason, until: new Date(held.until).toISOString() })
  }
  return out
}

/** Forget every hold, after the settings change (or in a test). */
export function releaseHeldDecisionModels(): void {
  heldOut.clear()
}

/** Every counter and hold this module keeps. Tests only. */
export function resetDecisionModelState(): void {
  sentToday.clear()
  seeding.clear()
  heldOut.clear()
}

export interface DecisionAskOptions {
  /** Epoch ms by which the whole ask must be over (see `callSystemOne`). */
  deadline?: number
  /**
   * Off for a measurement of the configured model (the benchmark, the Test
   * buttons): a score that quietly mixed two models would name the wrong one.
   * Such an ask also ignores a hold on the primary — a measurement asks it.
   */
  fallback?: boolean
}

export interface DecisionAnswer extends SystemOneAnswer {
  /** True when `fallbackModel` answered. `model` says which model it was. */
  usedFallback: boolean
}

/** Why the primary was not asked, or failed, as one line for the log. */
function primaryUnavailable(config: DecisionModelConfig, now: number): DecisionModelError {
  const refill = new Date(nextDecisionDay(now)).toISOString().slice(11, 16)
  return new DecisionModelError(
    `Today's ${config.requestsPerDay.toLocaleString('en')} requests to ${config.model} are spent (the day refills at ${refill} UTC)`,
    429
  )
}

/**
 * Ask the decision model, within its limits, falling back when it cannot
 * answer. THE ONE WAY a caller asks: `callSystemOne` sends one request and
 * knows nothing about budgets or second models.
 *
 * The primary is spaced at `requestsPerMinute` and counted against
 * `requestsPerDay` (UTC). A spent day, or a failure another model might not
 * share (`fallbackAfter`), goes to `fallbackModel` when there is one and the
 * caller allows it; the fallback is unpaced (it is a paid model with the
 * account's ordinary limits). Throws `DecisionModelError` as `callSystemOne`
 * does, so every caller's fail-open handling is unchanged.
 *
 * Which error a caller sees decides whether its run stops
 * (`isSystemicDecisionFailure`), so it is always one about a model the run
 * still depends on: a fallback that cannot be used (no credit, gone) is held
 * out and the PRIMARY's failure is thrown; a primary that is gone while the
 * fallback answers is held out and the run goes on, on the fallback.
 */
export async function askDecisionModel(
  config: DecisionModelConfig,
  endpoint: DecisionEndpoint,
  call: Omit<SystemOneCall, 'model'>,
  timeoutMs: number,
  options: DecisionAskOptions = {}
): Promise<DecisionAnswer> {
  const fallbackModel = options.fallback === false ? '' : config.fallbackModel
  const deadline = options.deadline
  const askFallback = async (cause: DecisionModelError): Promise<DecisionAnswer> => {
    if (!fallbackModel || holdReason(fallbackModel)) throw cause
    // Whatever the primary used of the deadline is gone: the fallback gets
    // what is left, never a full timeout of its own past it.
    const left = deadline === undefined ? timeoutMs : deadline - Date.now()
    if (left < MIN_RETRY_MS) throw cause
    logger.info({ model: config.model, fallback: fallbackModel, cause: cause.message }, 'Decision model: asking the fallback')
    try {
      const answer = await callSystemOne(endpoint, { ...call, model: fallbackModel }, Math.min(timeoutMs, left), deadline)
      return { ...answer, usedFallback: true }
    } catch (err) {
      if (err instanceof DecisionModelError && isSystemicDecisionFailure(err.status)) {
        holdOut(fallbackModel, err, 'fallback')
        throw cause
      }
      throw err
    }
  }

  // A primary held out goes straight to the fallback, if it is still usable;
  // with none, it is asked as before (and its failure stops the run).
  const held = fallbackModel ? holdReason(config.model) : null
  if (held && !holdReason(fallbackModel)) {
    return askFallback(new DecisionModelError(`${config.model} is held out: ${held}`))
  }

  const now = Date.now()
  const dayKey = `${decisionDayKey(now)}|${config.model}`
  await seedDay(dayKey, config.model, endpoint.metered, now)
  if (!dayBudgetLeft(sentToday.get(dayKey) ?? 0, config.requestsPerDay)) {
    return askFallback(primaryUnavailable(config, now))
  }

  const paced = await waitForCallSlot(`decision:${config.model}`, decisionSpacingMs(config.requestsPerMinute), {
    shouldCancel: deadline === undefined ? undefined : () => Date.now() >= deadline,
  })
  if (paced.cancelled) {
    return askFallback(new DecisionModelError(`No turn for ${config.model} before the deadline (${config.requestsPerMinute} a minute)`))
  }
  // Re-checked after the wait: other callers may have spent the day meanwhile.
  if (!dayBudgetLeft(sentToday.get(dayKey) ?? 0, config.requestsPerDay)) {
    return askFallback(primaryUnavailable(config, Date.now()))
  }
  sentToday.set(dayKey, (sentToday.get(dayKey) ?? 0) + 1)

  try {
    // With a fallback to turn to, the primary gets one request, not
    // callSystemOne's retry: a retried 429 would spend another of its requests
    // on a refusal the fallback can answer instead.
    const primary = { ...call, model: config.model }
    const answer = fallbackModel
      ? await sendOnce(endpoint, primary, deadline === undefined ? timeoutMs : Math.max(1, Math.min(timeoutMs, deadline - Date.now())))
      : await callSystemOne(endpoint, primary, timeoutMs, deadline)
    return { ...answer, usedFallback: false }
  } catch (err) {
    if (err instanceof DecisionModelError && fallbackAfter(err.status) && fallbackModel) {
      if (isSystemicDecisionFailure(err.status)) holdOut(config.model, err, 'primary')
      return askFallback(err)
    }
    throw err
  }
}

/** Requests sent to `model` today (UTC), as this process counts them. For the settings card. */
export function decisionRequestsToday(model: string, now = Date.now()): number | null {
  return sentToday.get(`${decisionDayKey(now)}|${model}`) ?? null
}

/**
 * Requests the primary may still be sent today: Infinity with no daily limit.
 * Seeds the day first, so it is right on a fresh process. For callers that
 * plan their asks (the benchmark), never a substitute for `askDecisionModel`'s
 * own count.
 */
export async function decisionRequestsLeftToday(
  config: DecisionModelConfig,
  endpoint: DecisionEndpoint,
  now = Date.now()
): Promise<number> {
  if (config.requestsPerDay <= 0) return Infinity
  const key = `${decisionDayKey(now)}|${config.model}`
  await seedDay(key, config.model, endpoint.metered, now)
  return Math.max(0, config.requestsPerDay - (sentToday.get(key) ?? 0))
}

export interface DecisionModelCatalog {
  /** False when the server could not be asked — not the same as "lists nothing". */
  reachable: boolean
  models: DecisionModelOption[]
}

const CATALOG_TTL_MS = 10 * 60 * 1000
let openRouterCatalog: { fetchedAt: number; catalog: DecisionModelCatalog } | null = null

/**
 * What the configured source offers.
 *
 * OpenRouter's list is public and cached for ten minutes. A self-hosted server
 * is asked at `<root>/v1/models` every time, because "Refresh" must not answer
 * from a cache (F-115 rule 6); a server that does not expose the list is
 * `reachable: false`, and the card falls back to a typed id.
 */
export async function listDecisionModels(config: DecisionModelConfig): Promise<DecisionModelCatalog> {
  if (config.source === 'openrouter') {
    const cached = openRouterCatalog
    if (cached && Date.now() - cached.fetchedAt < CATALOG_TTL_MS) return cached.catalog
    try {
      const response = await fetch(OPENROUTER_DECISION_MODELS_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) return { reachable: false, models: [] }
      const catalog = { reachable: true, models: parseDecisionCatalog(await response.json()) }
      openRouterCatalog = { fetchedAt: Date.now(), catalog }
      return catalog
    } catch (err) {
      logger.warn({ err }, 'Failed to fetch the OpenRouter decision-model catalog')
      return { reachable: false, models: [] }
    }
  }

  const url = modelsUrlFor(config.baseUrl)
  const unfiltered = unfilteredModelsUrlFor(config.baseUrl)
  if (!url || !unfiltered) return { reachable: false, models: [] }
  const ask = (target: string) =>
    fetch(target, {
      headers: {
        Accept: 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    })
  try {
    let response = await ask(url)
    // A server that validates its query string refuses the modality filter;
    // the bare list is then the answer (see modelsUrlFor).
    if (retryCatalogUnfiltered(response.status)) response = await ask(unfiltered)
    if (!response.ok) return { reachable: false, models: [] }
    return { reachable: true, models: parseDecisionCatalog(await response.json()) }
  } catch {
    return { reachable: false, models: [] }
  }
}
