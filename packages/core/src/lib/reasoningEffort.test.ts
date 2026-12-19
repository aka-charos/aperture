/**
 * The reasoning-effort mapping.
 *
 * The regression these exist for: this module first shipped with a fixed
 * `minimal | low | medium | high` union applied to every model on two
 * providers. Measured against OpenRouter's live catalog that is wrong three
 * ways at once — it offers words a model rejects (`minimal` to Anthropic),
 * hides words it accepts (`xhigh`, `max`, `none`), and cannot grow. So the
 * tests below drive the resolver with REAL vocabularies read off the live
 * catalog on 2026-09-01, not with a convenient invented one.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  analysisLinksEffort,
  GLM_REASONING_EFFORTS,
  isGlmReasoningModel,
  KNOWN_REASONING_EFFORTS,
  THINKING_LEVELS,
  ROLES_WITH_REASONING_EFFORT,
  isThinkingLevel,
  orderReasoningEfforts,
  catalogReasoningEfforts,
  reasoningEffortsFor,
  resolveReasoningEffort,
  resolveReasoningOptions,
  roleReadsReasoningEffort,
  SHORT_TEXT_REASONING_FLOOR,
  weakestEffortAtOrAbove,
  type ReasoningCapableModel,
} from './reasoningEffort.js'

/** Vocabularies as OpenRouter published them, verbatim. */
const OPENROUTER = {
  // google/gemini-3.6-flash and 18 others
  gemini: ['high', 'medium', 'low', 'minimal'],
  // openai/gpt-5.6-luna-pro and 12 others
  gpt: ['max', 'xhigh', 'high', 'medium', 'low', 'none'],
  // anthropic/claude-opus-4.6 and 3 others
  claude: ['max', 'high', 'medium', 'low'],
  // sakana/fugu-ultra
  fugu: ['max', 'xhigh', 'high'],
} as const

const orModel = (efforts: readonly string[]): ReasoningCapableModel => ({
  reasoningMechanism: 'effort',
  supportedEfforts: efforts,
})

const googleModel: ReasoningCapableModel = { reasoningMechanism: 'thinkingLevel' }

const zaiModel: ReasoningCapableModel = { reasoningMechanism: 'reasoningEffort' }

// ---------------------------------------------------------------------------
// Absent means send nothing
// ---------------------------------------------------------------------------

test('no effort configured sends nothing and reports no problem', () => {
  const out = resolveReasoningOptions({
    provider: 'openrouter',
    model: orModel(OPENROUTER.gpt),
    effort: undefined,
  })
  assert.equal(out.providerOptions, undefined)
  // Not `undeliverable` — nothing was asked for, so nothing failed. The caller
  // logs only a real failure, and conflating the two would warn on every call
  // made by every role that has never chosen an effort.
  assert.equal(out.undeliverable, null)
})

test('a model declaring no mechanism takes no effort', () => {
  // gemini-1.5-pro / gemini-2.5-flash in google.json: 2.5 uses thinkingBudget
  // (a token count) and 1.5 has no thinking at all. Sending thinking_level to
  // either is a 400, which is what a provider-level guard used to ship.
  const out = resolveReasoningOptions({ provider: 'google', model: {}, effort: 'high' })
  assert.equal(out.providerOptions, undefined)
  assert.equal(out.undeliverable, 'model')
})

test('a model the catalog does not know takes no effort', () => {
  for (const model of [null, undefined]) {
    const out = resolveReasoningOptions({ provider: 'openrouter', model, effort: 'high' })
    assert.equal(out.providerOptions, undefined)
    assert.equal(out.undeliverable, 'model')
  }
})

// ---------------------------------------------------------------------------
// The vocabulary is the MODEL'S, not the app's
// ---------------------------------------------------------------------------

test('each model offers exactly what the catalog says, and nothing else', () => {
  assert.deepEqual(reasoningEffortsFor(orModel(OPENROUTER.claude)), OPENROUTER.claude)
  assert.deepEqual(reasoningEffortsFor(orModel(OPENROUTER.fugu)), OPENROUTER.fugu)
  assert.deepEqual(reasoningEffortsFor(orModel([])), [])
  assert.deepEqual(reasoningEffortsFor(orModel(OPENROUTER.gpt)), OPENROUTER.gpt)
})

test('a word one model takes is refused on a model that does not list it', () => {
  // The exact fault the old fixed union shipped: `minimal` is real on Gemini
  // and absent from Anthropic's list, and `xhigh`/`max` are the mirror image.
  assert.equal(
    resolveReasoningOptions({
      provider: 'openrouter',
      model: orModel(OPENROUTER.claude),
      effort: 'minimal',
    }).undeliverable,
    'effort'
  )
  assert.equal(
    resolveReasoningOptions({
      provider: 'openrouter',
      model: orModel(OPENROUTER.gemini),
      effort: 'max',
    }).undeliverable,
    'effort'
  )
})

test('words outside the old union are delivered, not dropped', () => {
  // `xhigh`, `max` and `none` are real on the live catalog and were
  // unrepresentable before. `none` matters most: for a batch writing role it is
  // the strongest form of the thing this feature exists to do.
  for (const effort of ['xhigh', 'max', 'none'] as const) {
    const out = resolveReasoningOptions({
      provider: 'openrouter',
      model: orModel(OPENROUTER.gpt),
      effort,
    })
    assert.deepEqual(out.providerOptions, { openrouter: { reasoning: { effort } } })
    assert.equal(out.undeliverable, null)
  }
})

test('a word the catalog invents tomorrow is offered and sent, not filtered', () => {
  // KNOWN_REASONING_EFFORTS is a display order, never a filter — filtering
  // there would hide a capability the model genuinely has, which is the class
  // of bug this module was rebuilt to stop making.
  const exotic = orModel(['low', 'ultra'])
  assert.ok(reasoningEffortsFor(exotic).includes('ultra'))
  assert.deepEqual(
    resolveReasoningOptions({ provider: 'openrouter', model: exotic, effort: 'ultra' })
      .providerOptions,
    { openrouter: { reasoning: { effort: 'ultra' } } }
  )
})

test('nothing is rounded to a neighbouring level', () => {
  // Mapping `minimal` onto `low` would make the settings page and the wire
  // disagree about what was asked for, and the silent direction of that error
  // is cheaper thinking than requested. Falling back to the provider default
  // errs toward MORE thinking — a cost an operator can see.
  const out = resolveReasoningOptions({
    provider: 'openrouter',
    model: orModel(OPENROUTER.claude),
    effort: 'minimal',
  })
  assert.equal(out.providerOptions, undefined)
})

// ---------------------------------------------------------------------------
// Google's mechanism is fixed by the SDK, not by the catalog
// ---------------------------------------------------------------------------

test('thinkingLevel takes exactly the SDK enum, whatever else is declared', () => {
  assert.deepEqual(reasoningEffortsFor(googleModel), THINKING_LEVELS)
  // A supportedEfforts claim on a thinkingLevel model must not widen it: the
  // SDK validates this field against a zod enum before the request is built, so
  // an off-list value throws locally rather than reaching Google.
  assert.deepEqual(
    reasoningEffortsFor({ reasoningMechanism: 'thinkingLevel', supportedEfforts: ['max'] }),
    THINKING_LEVELS
  )
  assert.equal(
    resolveReasoningOptions({
      provider: 'google',
      model: { reasoningMechanism: 'thinkingLevel', supportedEfforts: ['max'] },
      effort: 'max',
    }).undeliverable,
    'effort'
  )
})

test('google nests under thinkingConfig, all four levels', () => {
  for (const effort of THINKING_LEVELS) {
    const out = resolveReasoningOptions({ provider: 'google', model: googleModel, effort })
    assert.deepEqual(out.providerOptions, { google: { thinkingConfig: { thinkingLevel: effort } } })
    assert.equal(out.undeliverable, null)
  }
})

// ---------------------------------------------------------------------------
// The namespace key must be the provider id
// ---------------------------------------------------------------------------

test('a mechanism on the wrong provider is refused, not misfiled', () => {
  // The SDK hands providerOptions.<id> to that provider and silently ignores
  // every other key, so a mismatch is not an error — it is a setting that
  // saves, displays and does nothing.
  assert.equal(
    resolveReasoningOptions({ provider: 'google', model: orModel(['high']), effort: 'high' })
      .undeliverable,
    'provider'
  )
  assert.equal(
    resolveReasoningOptions({ provider: 'openrouter', model: googleModel, effort: 'high' })
      .undeliverable,
    'provider'
  )
  assert.equal(
    resolveReasoningOptions({ provider: 'anthropic', model: orModel(['high']), effort: 'high' })
      .undeliverable,
    'provider'
  )
})

test('every delivered namespace key is the provider id it was resolved for', () => {
  const cases = [
    { provider: 'openrouter', model: orModel(OPENROUTER.gpt), effort: 'high' },
    { provider: 'google', model: googleModel, effort: 'low' },
    { provider: 'zai', model: zaiModel, effort: 'max' },
  ]
  for (const c of cases) {
    const out = resolveReasoningOptions(c)
    assert.ok(out.providerOptions, `${c.provider} should deliver`)
    assert.deepEqual(Object.keys(out.providerOptions), [c.provider])
  }
})

// ---------------------------------------------------------------------------
// Normalisation and ordering
// ---------------------------------------------------------------------------

test('a stored effort is trimmed and lower-cased, and blank reads as unset', () => {
  assert.equal(resolveReasoningEffort({ reasoningEffort: '  HIGH ' }), 'high')
  assert.equal(resolveReasoningEffort({ reasoningEffort: 'xHigh' }), 'xhigh')
  assert.equal(resolveReasoningEffort({ reasoningEffort: '   ' }), undefined)
  assert.equal(resolveReasoningEffort({ reasoningEffort: '' }), undefined)
  assert.equal(resolveReasoningEffort({}), undefined)
  assert.equal(resolveReasoningEffort(null), undefined)
  assert.equal(resolveReasoningEffort(undefined), undefined)
})

test('an unrecognised stored value is NOT dropped here', () => {
  // Normalisation only. Whether a word is acceptable depends on the model, and
  // deciding it here would need a vocabulary — the thing this module no longer
  // has. The resolver refuses it once it knows which model is in hand.
  assert.equal(resolveReasoningEffort({ reasoningEffort: 'ultra' }), 'ultra')
  assert.equal(
    resolveReasoningOptions({
      provider: 'openrouter',
      model: orModel(OPENROUTER.gemini),
      effort: 'ultra',
    }).undeliverable,
    'effort'
  )
})

test('ordering is weakest first and keeps unknown words at the end', () => {
  assert.deepEqual(orderReasoningEfforts(OPENROUTER.gpt), [
    'none',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])
  assert.deepEqual(orderReasoningEfforts(OPENROUTER.gemini), ['minimal', 'low', 'medium', 'high'])
  assert.deepEqual(orderReasoningEfforts(['ultra', 'high', 'low']), ['low', 'high', 'ultra'])
  // Ordering must not add or drop anything.
  assert.equal(orderReasoningEfforts(OPENROUTER.fugu).length, OPENROUTER.fugu.length)
})

test('KNOWN_REASONING_EFFORTS covers every word the live catalog publishes', () => {
  // Measured 2026-09-01 across all 418 models: the union of every
  // supported_efforts list. A word missing here still works (it sorts last and
  // labels as itself) but has no translated label, so this is the reminder.
  const observed = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  for (const word of observed) {
    assert.ok(
      (KNOWN_REASONING_EFFORTS as readonly string[]).includes(word),
      `${word} is published by OpenRouter and needs a label`
    )
  }
})

test('isThinkingLevel guards the SDK enum', () => {
  assert.ok(isThinkingLevel('minimal'))
  assert.ok(!isThinkingLevel('xhigh'))
  assert.ok(!isThinkingLevel('none'))
  assert.ok(!isThinkingLevel(undefined))
})

// ---------------------------------------------------------------------------
// Z.AI / GLM
// ---------------------------------------------------------------------------

test('GLM takes exactly the three words Z.AI documents', () => {
  // No live catalog to ask, so the vocabulary is the mechanism's own — and a
  // supportedEfforts claim must not widen it, the same rule thinkingLevel has.
  assert.deepEqual(reasoningEffortsFor(zaiModel), ['low', 'high', 'max'])
  assert.deepEqual(
    reasoningEffortsFor({ reasoningMechanism: 'reasoningEffort', supportedEfforts: ['xhigh'] }),
    ['low', 'high', 'max']
  )
  assert.equal(
    resolveReasoningOptions({ provider: 'zai', model: zaiModel, effort: 'xhigh' }).undeliverable,
    'effort'
  )
})

test('thinking cannot be switched off on GLM, so no word promises it', () => {
  // GLM-5.3 errors when thinking is disabled. Offering `none` or `minimal`
  // would be a setting that saves and then 400s on the first real call.
  for (const off of ['none', 'minimal']) {
    assert.ok(!(GLM_REASONING_EFFORTS as readonly string[]).includes(off))
    assert.equal(
      resolveReasoningOptions({ provider: 'zai', model: zaiModel, effort: off }).undeliverable,
      'effort'
    )
  }
})

test('GLM delivers a flat reasoningEffort field, not a nested one', () => {
  // @ai-sdk/openai-compatible names this field in its own provider-options
  // schema and writes it as `reasoning_effort`. Nesting it the way OpenRouter
  // and Google nest theirs would fall into the schema's passthrough branch and
  // put an object on the wire where a string belongs.
  for (const effort of GLM_REASONING_EFFORTS) {
    const out = resolveReasoningOptions({ provider: 'zai', model: zaiModel, effort })
    assert.deepEqual(out.providerOptions, { zai: { reasoningEffort: effort } })
    assert.equal(out.undeliverable, null)
  }
})

test('a custom GLM-5 model is recognised across the whole line', () => {
    // Why this is inferred at all: Z.AI is a custom-model provider, so the
    // ordinary way to reach a model newer than zai.json is to type its id --
    // and a custom model carries no catalog metadata, so it declared no
    // mechanism and got no control. That is not the usual harmless "no
    // control": GLM-5.x forces deep thinking on and defaults to max.
  for (const id of [
    'glm-5',
    'glm-5.1',
    'glm-5.2',
    'glm-5.3',
    'glm-5.3-flash',
    // Z.AI's own tooling appends this to ask for the 1M context window. Same
    // model, so the same control.
    'glm-5.3-flash[1m]',
    'GLM-5.3',
    '  glm-5.3  ',
  ]) {
    assert.ok(isGlmReasoningModel(id), id)
  }
})

test('GLM-4.x and near misses are left alone', () => {
  // 4.x uses the older thinking:{type} switch and does NOT force thinking on,
  // so it has neither the capability nor the problem. And a prefix match would
  // sweep in a hypothetical glm-50, which is why the pattern guards the digit.
  for (const id of ['glm-4.7', 'glm-4.7-flash', 'glm-4.6', 'glm-50', 'glm-51-x', '', 'gpt-5']) {
    assert.ok(!isGlmReasoningModel(id), id)
  }
})

test('an inferred GLM model gets the mechanism vocabulary, not a wider one', () => {
  // The inference supplies a mechanism and nothing else; the words still come
  // from GLM_REASONING_EFFORTS, so there is no second list to maintain and no
  // way for a custom model to be offered a word the sender would refuse.
  const inferred = { reasoningMechanism: 'reasoningEffort' } as ReasoningCapableModel
  assert.deepEqual(reasoningEffortsFor(inferred), ['low', 'high', 'max'])
  assert.deepEqual(
    resolveReasoningOptions({ provider: 'zai', model: inferred, effort: 'max' }).providerOptions,
    { zai: { reasoningEffort: 'max' } }
  )
})

test('every GLM word already has a label', () => {
  // KNOWN_REASONING_EFFORTS is a display order and label-key set. A GLM word
  // missing from it would render as a raw key path in the dropdown.
  for (const word of GLM_REASONING_EFFORTS) {
    assert.ok((KNOWN_REASONING_EFFORTS as readonly string[]).includes(word), word)
  }
})

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

test('only the batch writing roles read an effort', () => {
  assert.deepEqual([...ROLES_WITH_REASONING_EFFORT], ['textGeneration', 'titleAnalysis', 'analysisLinks'])
  assert.ok(roleReadsReasoningEffort('textGeneration'))
  assert.ok(roleReadsReasoningEffort('titleAnalysis'))
  assert.ok(roleReadsReasoningEffort('analysisLinks'))
  // chat is interactive — a reader is watching and thinking is often the point.
  assert.ok(!roleReadsReasoningEffort('chat'))
  assert.ok(!roleReadsReasoningEffort('embeddings'))
  assert.ok(!roleReadsReasoningEffort('webSearch'))
  assert.ok(!roleReadsReasoningEffort('exploration'))
})

// ---------------------------------------------------------------------------
// Short interactive text: the weakest effort at or above `low`
// ---------------------------------------------------------------------------

test('short text asks for low, and the floor is low', () => {
  assert.equal(SHORT_TEXT_REASONING_FLOOR, 'low')
  // The model a production ledger measured starving: deepseek-v4.1-flash.
  assert.equal(weakestEffortAtOrAbove(['low', 'high', 'max']), 'low')
  assert.equal(weakestEffortAtOrAbove(GLM_REASONING_EFFORTS), 'low')
  assert.equal(weakestEffortAtOrAbove(OPENROUTER.claude), 'low')
})

test('none and minimal are skipped even when offered', () => {
  // The operator's call: the floor is low, not "as little as the model allows".
  assert.equal(weakestEffortAtOrAbove(OPENROUTER.gpt), 'low')
  assert.equal(weakestEffortAtOrAbove(OPENROUTER.gemini), 'low')
  assert.equal(weakestEffortAtOrAbove(THINKING_LEVELS), 'low')
})

test('a model without low gets the next level up, never one below', () => {
  assert.equal(weakestEffortAtOrAbove(['medium', 'high']), 'medium')
  assert.equal(weakestEffortAtOrAbove(OPENROUTER.fugu), 'high')
  // Only levels below the floor: send nothing rather than go under it.
  assert.equal(weakestEffortAtOrAbove(['none', 'minimal']), undefined)
})

test('the answer does not depend on the order the catalog lists words in', () => {
  // OpenRouter publishes strongest-first; a sort-dependent pick would say max.
  assert.equal(weakestEffortAtOrAbove(['max', 'high', 'low']), 'low')
  assert.equal(weakestEffortAtOrAbove(['high', 'medium', 'max']), 'medium')
})

test('an unrankable word is never chosen, and no vocabulary means send nothing', () => {
  assert.equal(weakestEffortAtOrAbove(['ultra', 'high']), 'high')
  assert.equal(weakestEffortAtOrAbove(['ultra']), undefined)
  assert.equal(weakestEffortAtOrAbove([]), undefined)
  // A model with no mechanism has an empty vocabulary.
  assert.equal(weakestEffortAtOrAbove(reasoningEffortsFor(null)), undefined)
})

test('the chosen word is always one the resolver will send', () => {
  // Chosen from the model's own list, so it can never be reported undeliverable.
  for (const efforts of Object.values(OPENROUTER)) {
    const effort = weakestEffortAtOrAbove(efforts)
    const out = resolveReasoningOptions({ provider: 'openrouter', model: orModel(efforts), effort })
    assert.equal(out.undeliverable, null, efforts.join(','))
    assert.deepEqual(out.providerOptions, { openrouter: { reasoning: { effort } } })
  }
  const zai = resolveReasoningOptions({
    provider: 'zai',
    model: zaiModel,
    effort: weakestEffortAtOrAbove(reasoningEffortsFor(zaiModel)),
  })
  assert.deepEqual(zai.providerOptions, { zai: { reasoningEffort: 'low' } })
  const gemini = resolveReasoningOptions({
    provider: 'google',
    model: googleModel,
    effort: weakestEffortAtOrAbove(reasoningEffortsFor(googleModel)),
  })
  assert.deepEqual(gemini.providerOptions, { google: { thinkingConfig: { thinkingLevel: 'low' } } })
})

// ---------------------------------------------------------------------------
// Analysis links: the chosen effort, else the weakest offered (none included)
// ---------------------------------------------------------------------------

test('analysis links sends the weakest effort the model offers, none included', () => {
  // deepseek/deepseek-v4.1-flash as OpenRouter lists it: low still thought
  // about 2,500 tokens per analysis.
  assert.equal(analysisLinksEffort(undefined, ['max', 'high', 'low', 'none']), 'none')
  assert.equal(analysisLinksEffort(undefined, OPENROUTER.gemini), 'minimal')
  assert.equal(analysisLinksEffort(undefined, OPENROUTER.claude), 'low')
  assert.equal(analysisLinksEffort(undefined, OPENROUTER.fugu), 'high')
})

test('analysis links honours an effort the operator chose', () => {
  assert.equal(analysisLinksEffort('high', OPENROUTER.gpt), 'high')
})

test('analysis links falls back to the weakest when the saved effort is not offered', () => {
  // Saved as none, then the role was pointed at a model without it: sending
  // nothing would mean the provider default, often its deepest thinking.
  assert.equal(analysisLinksEffort('none', OPENROUTER.claude), 'low')
  assert.equal(analysisLinksEffort('none', []), undefined)
})

test('analysis links sends nothing to a model with no effort vocabulary', () => {
  assert.equal(analysisLinksEffort(undefined, []), undefined)
  // An unrecognised word has no rank, so it is never called the weakest.
  assert.equal(analysisLinksEffort(undefined, ['turbo']), undefined)
})

test('an on/off model offers the one word that switches its thinking off', () => {
  assert.deepEqual(catalogReasoningEfforts({ mandatory: false, default_enabled: true }), ['none'])
  assert.equal(catalogReasoningEfforts({ mandatory: true, default_enabled: true }), null)
  assert.equal(catalogReasoningEfforts({ mandatory: false }), null)
  assert.equal(catalogReasoningEfforts(undefined), null)
  assert.deepEqual(
    catalogReasoningEfforts({ mandatory: false, default_enabled: true, supported_efforts: ['high', 'low'] }),
    ['high', 'low']
  )
})
