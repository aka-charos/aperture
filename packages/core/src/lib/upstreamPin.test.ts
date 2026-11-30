import { test } from 'node:test'
import assert from 'node:assert/strict'

import { resolveUpstreamPin, upstreamOptionsFor, upstreamPinBody, upstreamPinProblem } from './upstreamPin.js'
import type { ServiceTierFacts } from './serviceTier.js'

const endpoint = (tag: string, providerName: string | null) => ({
  tag,
  providerName,
  tier: 'default' as const,
  inputCostPerMillion: null,
  outputCostPerMillion: null,
  supportedParameters: null,
})

const facts: ServiceTierFacts = {
  endpoints: [endpoint('wafer/nvfp4', 'Wafer'), endpoint('wafer', 'Wafer'), endpoint('wafer/nvfp4', 'Wafer')],
}

test('the options are the listing’s tags, once each; an unread listing is unknown, not empty', () => {
  assert.deepEqual(upstreamOptionsFor(facts), [
    { tag: 'wafer/nvfp4', providerName: 'Wafer' },
    { tag: 'wafer', providerName: 'Wafer' },
  ])
  assert.equal(upstreamOptionsFor(null), null)
  assert.deepEqual(upstreamOptionsFor({ endpoints: [] }), [])
})

test('a pin is sent only on OpenRouter, only for a language role, only when set', () => {
  assert.equal(resolveUpstreamPin({ provider: 'openrouter', providerOnly: ' wafer/nvfp4 ' }, true), 'wafer/nvfp4')
  assert.equal(resolveUpstreamPin({ provider: 'openrouter', providerOnly: 'wafer/nvfp4' }, false), undefined)
  assert.equal(resolveUpstreamPin({ provider: 'zai', providerOnly: 'wafer/nvfp4' }, true), undefined)
  assert.equal(resolveUpstreamPin({ provider: 'openrouter', providerOnly: '  ' }, true), undefined)
  assert.equal(resolveUpstreamPin({ provider: 'openrouter' }, true), undefined)
})

test('a pin the read listing does not name is refused; an unread listing accepts it', () => {
  const options = upstreamOptionsFor(facts)
  assert.equal(upstreamPinProblem('wafer/nvfp4', 'z-ai/glm-5.3-flash', options), null)
  assert.match(upstreamPinProblem('relace', 'z-ai/glm-5.3-flash', options) ?? '', /no "relace" endpoint.*wafer\/nvfp4, wafer/)
  assert.equal(upstreamPinProblem('relace', 'z-ai/glm-5.3-flash', null), null)
  assert.match(upstreamPinProblem('relace', 'm', []) ?? '', /lists no endpoints/)
})

test('the body is OpenRouter’s provider routing with fallbacks off', () => {
  assert.deepEqual(upstreamPinBody('wafer/nvfp4'), { provider: { only: ['wafer/nvfp4'], allow_fallbacks: false } })
})
