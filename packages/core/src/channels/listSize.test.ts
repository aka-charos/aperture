import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_MAX_ITEMS,
  DEFAULT_MIN_ITEMS,
  MAX_LIST_ITEMS,
  assembleChannelList,
  generatedCount,
  listSizeProblem,
  resolveListSize,
  webShareOf,
} from './listSize.js'
import type { ChannelRecommendation } from './types.js'

const rec = (id: string, extra: Partial<ChannelRecommendation> = {}): ChannelRecommendation => ({
  mediaType: 'movie',
  itemId: id,
  providerItemId: `p-${id}`,
  title: id,
  year: null,
  score: 0.5,
  ...extra,
})

test('an unset range is the pre-existing 20 embedding + 20 web picks', () => {
  assert.deepEqual(resolveListSize(null, null), { min: DEFAULT_MIN_ITEMS, max: DEFAULT_MAX_ITEMS })
  assert.deepEqual(resolveListSize(undefined, undefined), { min: 20, max: 40 })
})

test('unusable stored values read as the default for that end', () => {
  assert.deepEqual(resolveListSize(0, 500), { min: 20, max: 40 })
  assert.deepEqual(resolveListSize('10', 2.5), { min: 20, max: 40 })
})

test('a stored minimum above the maximum lifts the maximum', () => {
  assert.deepEqual(resolveListSize(60, null), { min: 60, max: 60 })
  assert.deepEqual(resolveListSize(5, 12), { min: 5, max: 12 })
})

test('the save check refuses out of range and inverted ranges, never clamps', () => {
  assert.equal(listSizeProblem(10, 30), null)
  assert.equal(listSizeProblem(null, null), null)
  assert.equal(listSizeProblem(undefined, undefined), null)
  assert.equal(listSizeProblem(0, 30)?.code, 'range')
  assert.match(listSizeProblem(0, 30)?.message ?? '', /minItems/)
  assert.match(listSizeProblem(10, MAX_LIST_ITEMS + 1)?.message ?? '', /maxItems/)
  assert.equal(listSizeProblem(1.5, 30)?.code, 'range')
  assert.equal(listSizeProblem('10', 30)?.code, 'range')
  assert.equal(listSizeProblem(40, 30)?.code, 'order')
})

test('the save check judges an omitted end against what is stored', () => {
  assert.equal(listSizeProblem(50, undefined, { min: null, max: 30 })?.code, 'order')
  assert.equal(listSizeProblem(undefined, 10, { min: 5, max: 30 }), null)
  // Only a minimum against the default maximum: the maximum follows it up.
  assert.equal(listSizeProblem(60, null), null)
})

test('the list is seeds, then web picks, then embedding picks, cut at max', () => {
  const list = assembleChannelList({
    seeds: [rec('s1', { isSeed: true })],
    web: [rec('w1', { fromWeb: true }), rec('w2', { fromWeb: true })],
    library: [rec('l1'), rec('l2'), rec('l3')],
    max: 4,
  })
  assert.deepEqual(
    list.map((r) => r.itemId),
    ['s1', 'w1', 'w2', 'l1', 'l2']
  )
  assert.equal(generatedCount(list), 4)
})

test('web picks take at most half the list ahead of the embedding picks', () => {
  assert.equal(webShareOf(40), 20)
  assert.equal(webShareOf(5), 3)
  const list = assembleChannelList({
    seeds: [],
    web: [rec('w1'), rec('w2'), rec('w3'), rec('w4')],
    library: [rec('l1'), rec('l2'), rec('l3')],
    max: 4,
  })
  assert.deepEqual(
    list.map((r) => r.itemId),
    ['w1', 'w2', 'l1', 'l2']
  )
})

test('a title appears once, its first appearance wins', () => {
  const list = assembleChannelList({
    seeds: [rec('a', { isSeed: true })],
    web: [rec('a', { fromWeb: true }), rec('b', { fromWeb: true })],
    library: [rec('b'), rec('c')],
    max: 10,
  })
  assert.deepEqual(
    list.map((r) => [r.itemId, !!r.isSeed, !!r.fromWeb]),
    [
      ['a', true, false],
      ['b', false, true],
      ['c', false, false],
    ]
  )
})

test('web picks past their share fill in when the library runs short', () => {
  const list = assembleChannelList({
    seeds: [],
    web: [rec('w1'), rec('w2'), rec('w3'), rec('w4')],
    library: [rec('l1')],
    max: 4,
  })
  assert.deepEqual(
    list.map((r) => r.itemId),
    ['w1', 'w2', 'l1', 'w3']
  )
})
