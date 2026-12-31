import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchSteps, namedTieTitles, AUTHOR_TITLES_NAMED } from './matchSteps'

test('without an author lift the line is blend + preferences = match, as before', () => {
  assert.deepEqual(matchSteps({ final: 0.897, base: 0.824 }), {
    basePct: 82,
    preferenceDeltaPct: 8,
    authorDeltaPct: 0,
    likedDeltaPct: 0,
    matchPct: 90,
  })
})

test('the author step sits between the preferences and the match, and the line adds up', () => {
  const steps = matchSteps({ final: 0.784, base: 0.7, authorLift: 0.06 })
  assert.equal(steps.matchPct, 78)
  assert.equal(steps.authorDeltaPct, 6)
  assert.equal(steps.preferenceDeltaPct, 2)
  assert.equal(steps.basePct! + steps.preferenceDeltaPct + steps.authorDeltaPct, steps.matchPct)
})

test('rounding never makes the printed steps disagree with the match', () => {
  for (const [final, base, lift] of [
    [0.8249, 0.7651, 0.0249],
    [0.6351, 0.6349, 0.02],
    [0.999, 0.9, 0.06],
  ]) {
    const s = matchSteps({ final, base, authorLift: lift })
    assert.equal(s.basePct! + s.preferenceDeltaPct + s.authorDeltaPct, s.matchPct)
  }
})

test('both lifts are steps of their own, and the line still adds up', () => {
  const steps = matchSteps({ final: 0.844, base: 0.7, authorLift: 0.04, likedLift: 0.06 })
  assert.deepEqual([steps.preferenceDeltaPct, steps.authorDeltaPct, steps.likedDeltaPct, steps.matchPct], [4, 4, 6, 84])
  for (const [final, base, authorLift, likedLift] of [
    [0.8249, 0.7651, 0.0249, 0.0151],
    [0.6351, 0.6349, 0, 0.009],
    [1, 0.93, 0.02, 0.041],
  ]) {
    const s = matchSteps({ final, base, authorLift, likedLift })
    assert.equal(s.basePct! + s.preferenceDeltaPct + s.authorDeltaPct + s.likedDeltaPct, s.matchPct)
  }
  assert.equal(matchSteps({ final: 0.8, base: 0.75, likedLift: Number.NaN }).likedDeltaPct, 0)
})

test('a run without the blend stored has no line to add up', () => {
  const s = matchSteps({ final: 0.8, base: null, authorLift: 0.06 })
  assert.equal(s.basePct, null)
  assert.equal(s.preferenceDeltaPct, 0)
  assert.equal(s.authorDeltaPct, 6)
})

test('a zero, negative or missing lift is no author step', () => {
  for (const authorLift of [0, -0.1, null, undefined, Number.NaN]) {
    assert.equal(matchSteps({ final: 0.8, base: 0.75, authorLift }).authorDeltaPct, 0)
  }
})

test('the tie line names a few titles and counts the rest', () => {
  const titles = ['A', 'B', 'C', 'D'].map((title) => ({ title }))
  assert.deepEqual(namedTieTitles(titles, 6), { named: ['A', 'B', 'C'], more: 3 })
  assert.deepEqual(namedTieTitles(titles.slice(0, 2), 2), { named: ['A', 'B'], more: 0 })
  assert.equal(namedTieTitles(titles, 0).named.length, AUTHOR_TITLES_NAMED)
})
