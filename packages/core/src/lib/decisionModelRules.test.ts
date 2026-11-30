import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_DECISION_MODEL_CONFIG,
  DECISION_CONCURRENCY_MAX,
  DECISION_TIMEOUT_MIN_MS,
  dayBudgetLeft,
  decisionDayKey,
  decisionOpenRouterKey,
  decisionSpacingMs,
  pacedCallsWithin,
  fallbackAfter,
  nextDecisionDay,
  isRetryableDecisionFailure,
  isSystemicDecisionFailure,
  modelsUrlFor,
  parseDecisionCatalog,
  readNoul,
  readSystemOneUsage,
  retryCatalogUnfiltered,
  sanitizeDecisionModelConfig,
  sourceWeedingLogLine,
  sourceWeedingState,
  sourceWeedingStatus,
  systemOneUrl,
  unfilteredModelsUrlFor,
  type SystemOneUsage,
} from './decisionModelRules.js'

test('the feature is off unless something explicitly turned it on', () => {
  assert.equal(DEFAULT_DECISION_MODEL_CONFIG.enabled, false)
  assert.equal(sanitizeDecisionModelConfig(undefined).enabled, false)
  assert.equal(sanitizeDecisionModelConfig({}).enabled, false)
  // Only a real true counts — a stored string is not a switch.
  assert.equal(sanitizeDecisionModelConfig({ enabled: 'true' as unknown as boolean }).enabled, false)
  assert.equal(sanitizeDecisionModelConfig({ enabled: true }).enabled, true)
})

test('a missing knob takes its default, not its minimum', () => {
  // Number(null) is 0 and finite, so coercing before checking absence would
  // clamp a missing timeout to the floor.
  const config = sanitizeDecisionModelConfig({ timeoutMs: null as unknown as number })
  assert.equal(config.timeoutMs, DEFAULT_DECISION_MODEL_CONFIG.timeoutMs)
  assert.equal(config.concurrency, DEFAULT_DECISION_MODEL_CONFIG.concurrency)
})

test('out-of-range stored values are clamped and junk falls back', () => {
  const config = sanitizeDecisionModelConfig({
    timeoutMs: 5,
    concurrency: 999,
    source: 'nonsense' as never,
    model: '   ',
  })
  assert.equal(config.timeoutMs, DECISION_TIMEOUT_MIN_MS)
  assert.equal(config.concurrency, DECISION_CONCURRENCY_MAX)
  assert.equal(config.source, 'openrouter')
  assert.equal(config.model, DEFAULT_DECISION_MODEL_CONFIG.model)
})

test('a self-hosted URL is accepted as root, /v1 or the full endpoint', () => {
  const want = 'http://host.docker.internal:11435/v1/systemone'
  assert.equal(systemOneUrl('http://host.docker.internal:11435'), want)
  assert.equal(systemOneUrl('http://host.docker.internal:11435/'), want)
  assert.equal(systemOneUrl('http://host.docker.internal:11435/v1'), want)
  assert.equal(systemOneUrl('http://host.docker.internal:11435/v1/systemone'), want)
  assert.equal(systemOneUrl('  http://host.docker.internal:11435/v1/  '), want)
  assert.equal(
    modelsUrlFor('http://localhost:8009'),
    'http://localhost:8009/v1/models?output_modalities=decisions'
  )
  assert.equal(unfilteredModelsUrlFor('http://localhost:8009'), 'http://localhost:8009/v1/models')
})

test('the OpenRouter key: shared first, then the Title Analysis card, never another provider', () => {
  const role = { provider: 'openrouter', apiKey: 'role-key' }
  assert.equal(decisionOpenRouterKey('shared-key', role), 'shared-key')
  assert.equal(decisionOpenRouterKey(undefined, role), 'role-key')
  assert.equal(decisionOpenRouterKey(undefined, { provider: 'google', apiKey: 'grounding-key' }), undefined)
  assert.equal(decisionOpenRouterKey(undefined, { provider: 'openrouter', apiKey: '' }), undefined)
  assert.equal(decisionOpenRouterKey(undefined, null), undefined)
})

test('only a refusal of the request is asked again without the modality filter', () => {
  assert.equal(retryCatalogUnfiltered(400), true)
  assert.equal(retryCatalogUnfiltered(422), true)
  // These would answer the bare list the same way, so asking again only waits twice.
  for (const status of [200, 401, 403, 404, 500, 503]) {
    assert.equal(retryCatalogUnfiltered(status), false, String(status))
  }
})

test('anything that is not an http URL has no endpoint', () => {
  assert.equal(systemOneUrl(''), null)
  assert.equal(systemOneUrl('localhost:11435'), null)
  assert.equal(systemOneUrl('ftp://x'), null)
  assert.equal(modelsUrlFor(''), null)
})

test('a noul answer is a probability in [0, 1], and anything else is no answer', () => {
  assert.equal(readNoul({ type: 'noul', noul: 0.93 }), 0.93)
  assert.equal(readNoul({ noul: 0 }), 0)
  assert.equal(readNoul({ type: 'noul', noul: 1 }), 1)
  // Never coerced to "no": a malformed answer must fall back, not hedge.
  assert.equal(readNoul({ type: 'noul', noul: '0.9' }), null)
  assert.equal(readNoul({ type: 'noul', noul: 1.2 }), null)
  assert.equal(readNoul({ type: 'noul', noul: Number.NaN }), null)
  assert.equal(readNoul({ type: 'choice', choice: 'yes' }), null)
  assert.equal(readNoul(null), null)
  assert.equal(readNoul(0.9), null)
})

test('usage is read from the System One spelling, not the OpenAI one', () => {
  // The documented response, as OpenRouter's tutorial prints it.
  const body = {
    model: 'typesafe/jev-1.13-20260917',
    answers: { offsite_transaction: { type: 'noul', noul: 0.05 } },
    usage: { input_tokens: 492, output_tokens: 38, cost: 0.000020664 },
    id: 'gen-dec-1790099229-ahAseXX5gNJzoLiCZICn',
    provider: 'TypeSafe',
  }
  const usage: SystemOneUsage = {}
  readSystemOneUsage(body, usage)
  assert.deepEqual(usage, {
    promptTokens: 492,
    completionTokens: 38,
    cost: 0.000020664,
    generationId: 'gen-dec-1790099229-ahAseXX5gNJzoLiCZICn',
    upstreamProvider: 'TypeSafe',
  })
})

test('a response without usage leaves the accumulator alone', () => {
  const usage: SystemOneUsage = {}
  readSystemOneUsage({ answers: {} }, usage)
  assert.deepEqual(usage, {})
})

test('only configuration faults stop a run at the first failure', () => {
  for (const status of [401, 402, 403, 404]) assert.equal(isSystemicDecisionFailure(status), true)
  // One oversized state answers 400/422 too; that is a fact about one pick.
  for (const status of [400, 422, 429, 500, undefined]) {
    assert.equal(isSystemicDecisionFailure(status), false)
  }
  for (const status of [429, 529, 500, 503]) assert.equal(isRetryableDecisionFailure(status), true)
  for (const status of [400, 401, 422, undefined]) assert.equal(isRetryableDecisionFailure(status), false)
})

test('a server that serves chat models too offers only its decision models', () => {
  // Unsloth Studio's /v1/models, as a live server (v0.1.911-beta) answered it:
  // a chat GGUF beside two decision models, the second two verbatim.
  const listed = parseDecisionCatalog({
    object: 'list',
    data: [
      {
        id: 'ornith-ai/Ornith-1.5-9B-GGUF',
        object: 'model',
        owned_by: 'unsloth-studio',
        loaded: false,
        quant: 'Q4_K_M',
      },
      {
        id: 'laya-multilingual',
        object: 'model',
        owned_by: 'unsloth',
        architecture: { input_modalities: ['text'], output_modalities: ['decisions'] },
      },
      {
        id: 'clef',
        object: 'model',
        owned_by: 'unsloth',
        architecture: { input_modalities: ['text', 'image'], output_modalities: ['decisions'] },
      },
      { id: 'some-text-model', architecture: { output_modalities: ['text'] } },
    ],
  })
  // The chat GGUF names no modality, so it survives the filter: that is why the
  // URL asks the server for decision models rather than relying on this alone.
  assert.deepEqual(
    listed.map((m) => m.id),
    ['ornith-ai/Ornith-1.5-9B-GGUF', 'laya-multilingual', 'clef']
  )
})

test('a catalog that never mentions modality keeps every entry', () => {
  assert.deepEqual(
    parseDecisionCatalog({ models: [{ name: 'kev-4b' }, { id: 'jev-1.13', context_length: 8192 }] }),
    [
      { id: 'kev-4b', name: null, contextLength: null, inputPricePerMillion: null },
      { id: 'jev-1.13', name: null, contextLength: 8192, inputPricePerMillion: null },
    ]
  )
  assert.deepEqual(parseDecisionCatalog(null), [])
})

test('source weeding is on only with both switches, a callable model and fastCRW retrieval', () => {
  const on = { enabled: true, filterAnalysisSources: true }
  assert.equal(sourceWeedingState(on, true, 'crw'), 'on')
  assert.equal(sourceWeedingState(on, false, 'crw'), 'unavailable')
  // Weeding runs only on pages fastCRW retrieved: grounding never calls it.
  assert.equal(sourceWeedingState(on, true, 'grounding'), 'off')
  assert.equal(sourceWeedingState(on, false, 'grounding'), 'off')
  // The weeding switch is a sub-switch: the main one off means no call at all.
  assert.equal(sourceWeedingState({ enabled: false, filterAnalysisSources: true }, true, 'crw'), 'off')
  assert.equal(sourceWeedingState({ enabled: true, filterAnalysisSources: false }, true, 'crw'), 'off')
})

test('the weeding status says who bills it and why it cannot run', () => {
  const config = { enabled: true, filterAnalysisSources: true, model: 'typesafe/jev-1.13' }
  const openrouter = sourceWeedingStatus({ ...config, source: 'openrouter' }, { ready: true, reason: null }, 'crw')
  assert.deepEqual(openrouter, { state: 'on', model: 'typesafe/jev-1.13', metered: true, reason: null })
  const own = sourceWeedingStatus({ ...config, source: 'custom' }, { ready: true, reason: null }, 'crw')
  assert.equal(own.metered, false)
  const blank = sourceWeedingStatus(
    { ...config, model: '', source: 'openrouter' },
    { ready: false, reason: 'No model is selected.' },
    'crw'
  )
  assert.equal(blank.state, 'unavailable')
  assert.equal(blank.reason, 'No model is selected.')
})

test('the job log line follows the status, never claiming a call that is not made', () => {
  const base = { model: 'typesafe/jev-1.13', metered: true, reason: null }
  assert.equal(sourceWeedingLogLine({ ...base, state: 'off' }), null)
  const paid = sourceWeedingLogLine({ ...base, state: 'on' })
  assert.equal(paid?.level, 'info')
  assert.match(paid?.message ?? '', /typesafe\/jev-1\.13.*OpenRouter call/)
  const free = sourceWeedingLogLine({ ...base, metered: false, state: 'on' })
  assert.match(free?.message ?? '', /at no cost/)
  const broken = sourceWeedingLogLine({ ...base, state: 'unavailable', reason: 'No model is selected.' })
  assert.equal(broken?.level, 'warn')
  assert.match(broken?.message ?? '', /every page is kept: No model is selected\./)
})

test('limits and the fallback are absent on a config stored before them, and mean none', () => {
  const old = sanitizeDecisionModelConfig({ enabled: true, model: 'typesafe/jev-1.13' })
  assert.equal(old.requestsPerMinute, 0)
  assert.equal(old.requestsPerDay, 0)
  assert.equal(old.fallbackModel, '')
  // Absence is checked before coercion: null is no limit, never the minimum.
  const nulls = sanitizeDecisionModelConfig({ requestsPerMinute: null, requestsPerDay: null } as never)
  assert.equal(nulls.requestsPerMinute, 0)
  assert.equal(nulls.requestsPerDay, 0)
  const set = sanitizeDecisionModelConfig({ requestsPerMinute: 20, requestsPerDay: 1000, fallbackModel: ' respan/span-02 ' })
  assert.deepEqual([set.requestsPerMinute, set.requestsPerDay, set.fallbackModel], [20, 1000, 'respan/span-02'])
})

test('a fallback naming the primary itself is no fallback', () => {
  const same = sanitizeDecisionModelConfig({ model: 'respan/span-02', fallbackModel: 'respan/span-02' })
  assert.equal(same.fallbackModel, '')
})

test('a per-minute limit spaces requests evenly, and none spaces nothing', () => {
  assert.equal(decisionSpacingMs(0), 0)
  assert.equal(decisionSpacingMs(20), 3000)
  // Rounded up, never down: rounding down would send the limit plus one a minute.
  assert.equal(decisionSpacingMs(7), 8572)
})

test('a deadline fits the first request at once, then one per spacing', () => {
  assert.equal(pacedCallsWithin(45_000, 0), Infinity)
  assert.equal(pacedCallsWithin(43_500, 20), 15)
  assert.equal(pacedCallsWithin(0, 20), 1)
  assert.equal(pacedCallsWithin(-1, 20), 0)
})

test('the day is the UTC date, and refills at the next UTC midnight', () => {
  // 23:30 in Athens on 29 Nov is still 29 Nov in UTC until 02:00 local.
  const lateAthens = Date.UTC(2026, 10, 29, 21, 30)
  assert.equal(decisionDayKey(lateAthens), '2026-11-29')
  assert.equal(nextDecisionDay(lateAthens), Date.UTC(2026, 10, 30))
  assert.equal(decisionDayKey(Date.UTC(2026, 10, 30, 0, 0, 1)), '2026-11-30')
})

test('the day budget allows exactly the limit, and no limit allows everything', () => {
  assert.equal(dayBudgetLeft(999, 1000), true)
  assert.equal(dayBudgetLeft(1000, 1000), false)
  assert.equal(dayBudgetLeft(1_000_000, 0), true)
})

test('only failures another model might not share go to the fallback', () => {
  for (const status of [429, 402, 404, 500, 503, 529, undefined]) assert.equal(fallbackAfter(status), true, String(status))
  // A malformed question or a refused key fails the same on the fallback.
  for (const status of [400, 401, 403, 422]) assert.equal(fallbackAfter(status), false, String(status))
})
