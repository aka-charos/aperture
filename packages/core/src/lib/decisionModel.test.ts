/**
 * The ask flow: limits, the fallback, and which failure a caller is handed.
 * Over a stubbed `fetch` and an unmetered endpoint, so nothing reaches a
 * network or the database. The rules it rests on are pinned separately in
 * decisionModelRules.test.ts; this pins how askDecisionModel combines them.
 */
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  askDecisionModel,
  DecisionModelError,
  heldOutDecisionModels,
  releaseHeldDecisionModels,
  resetDecisionModelState,
  type DecisionEndpoint,
} from './decisionModel.js'
import { resetCallPacing } from './callPacing.js'
import { sanitizeDecisionModelConfig, type DecisionModelConfig } from './decisionModelRules.js'

const endpoint: DecisionEndpoint = { url: 'http://decision.test/v1/systemone', metered: false }
const call = { state: 'a state', questions: { q: { type: 'noul', description: 'Related?' } } } as never

/** What each model answers: a status, or an answer. */
type Behaviour = number | 'ok'
let behaviour: Record<string, Behaviour> = {}
let asked: string[] = []
const realFetch = globalThis.fetch

beforeEach(() => {
  resetDecisionModelState()
  resetCallPacing()
  behaviour = {}
  asked = []
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    const model = (JSON.parse(init.body) as { model: string }).model
    asked.push(model)
    const b = behaviour[model] ?? 'ok'
    if (b === 'ok') return new Response(JSON.stringify({ model, answers: { q: 0.9 } }), { status: 200 })
    return new Response(JSON.stringify({ error: { message: `refused ${b}` } }), { status: b })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

const config = (over: Partial<DecisionModelConfig>): DecisionModelConfig =>
  sanitizeDecisionModelConfig({ enabled: true, model: 'free', fallbackModel: 'paid', ...over })

const ask = (c: DecisionModelConfig, options = {}) => askDecisionModel(c, endpoint, call, 5_000, options)

test('the primary answers while its day lasts, then the fallback', async () => {
  const c = config({ requestsPerDay: 2 })
  const answered = []
  for (let i = 0; i < 3; i++) answered.push((await ask(c)).usedFallback)
  assert.deepEqual(answered, [false, false, true])
  assert.deepEqual(asked, ['free', 'free', 'paid'])
})

test('a measurement never falls back: a spent day is a 429', async () => {
  const c = config({ requestsPerDay: 1 })
  await ask(c, { fallback: false })
  await assert.rejects(ask(c, { fallback: false }), (err: DecisionModelError) => err.status === 429)
  assert.deepEqual(asked, ['free'])
})

test('a primary that is gone is held out and named, not asked for every question', async () => {
  behaviour.free = 404
  const c = config({})
  assert.equal((await ask(c)).usedFallback, true)
  assert.equal((await ask(c)).usedFallback, true)
  // Asked once; the second question went straight to the fallback.
  assert.deepEqual(asked, ['free', 'paid', 'paid'])
  assert.deepEqual(
    heldOutDecisionModels(c).map((h) => [h.model, h.role]),
    [['free', 'primary']]
  )
  // Saving the settings asks it again.
  releaseHeldDecisionModels()
  behaviour.free = 'ok'
  assert.equal((await ask(c)).usedFallback, false)
})

test('with no fallback, a primary that is gone stops the run as before', async () => {
  behaviour.free = 404
  await assert.rejects(ask(config({ fallbackModel: '' })), (err: DecisionModelError) => err.status === 404)
})

test('an unusable fallback never replaces the primary’s own failure', async () => {
  // The primary is overloaded (a failure about this one request); the
  // fallback has no credit. The caller must see the 503, which a run counts
  // and carries on from, not the 402, which would stop it.
  behaviour.free = 503
  behaviour.paid = 402
  const c = config({})
  await assert.rejects(ask(c), (err: DecisionModelError) => err.status === 503)
  await assert.rejects(ask(c), (err: DecisionModelError) => err.status === 503)
  // The fallback was asked once, then held out.
  assert.deepEqual(asked, ['free', 'paid', 'free'])
  assert.deepEqual(
    heldOutDecisionModels(c).map((h) => [h.model, h.role]),
    [['paid', 'fallback']]
  )
})

test('a refusal of the request itself goes nowhere else', async () => {
  behaviour.free = 400
  await assert.rejects(ask(config({})), (err: DecisionModelError) => err.status === 400)
  assert.deepEqual(asked, ['free'])
})

test('a wait past the deadline gives up without asking the primary', async () => {
  const c = config({ requestsPerMinute: 1 })
  await ask(c, { fallback: false })
  await assert.rejects(
    ask(c, { fallback: false, deadline: Date.now() + 300 }),
    (err: DecisionModelError) => /before the deadline/.test(err.message)
  )
  assert.deepEqual(asked, ['free'])
})
