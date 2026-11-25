import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeWeights } from './userAlgorithmSettings.js'

test('custom weights all at zero take the fallback they are given, not a fixed set', () => {
  // A viewer's movie weights all at 0 must fall back to the admin's movie
  // weights, whose novelty is 0 (F-205), not to novelty 0.2.
  const admin = { similarityWeight: 0.4, noveltyWeight: 0, ratingWeight: 0.2, diversityWeight: 0.2, recentWatchLimit: 200 }
  const zero = { similarityWeight: 0, noveltyWeight: 0, ratingWeight: 0, diversityWeight: 0, recentWatchLimit: 200 }
  assert.deepEqual(normalizeWeights(zero, admin), admin)
})

test('custom weights that sum above zero are scaled to sum to one', () => {
  const weights = normalizeWeights({ similarityWeight: 0.6, noveltyWeight: 0, ratingWeight: 0.2, diversityWeight: 0.2 })
  assert.equal(weights.noveltyWeight, 0)
  assert.ok(Math.abs(weights.similarityWeight - 0.6) < 1e-12)
})
