import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DISPERSION_SAMPLE_ITEMS,
  weightedMeanEmbedding,
  calculateRawDispersion,
  measureTasteDispersion,
  DISPERSION_RAW_FLOOR,
  DISPERSION_RAW_SPAN,
  type WeightedEmbeddingItem,
} from './tasteCentroid.js'

// ============================================================================
// Fixtures / helpers
// ============================================================================

/** Deterministic PRNG (mulberry32) -- never Math.random(), so failures reproduce. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function l2Norm(v: number[]): number {
  return Math.sqrt(v.reduce((s, x) => s + x * x, 0))
}

function dot(a: number[], b: number[]): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/**
 * Independent copy of production's l2Normalize. Written out rather than
 * imported so the reference implementations below stay genuine cross-checks.
 * Must match operation for operation -- the exactness tests assert bit
 * equality, and float arithmetic is not associative.
 */
function unitVector(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0))
  if (norm === 0) return v.slice()
  return v.map((x) => x / norm)
}

/**
 * Independent reference implementation of the weighted mean + L2 normalize,
 * written directly from the formula (weighted sum of unit vectors, divide, normalize)
 * rather than calling any production code -- so the exactness test below is
 * a genuine cross-check, not a tautology.
 */
function referenceWeightedMean(items: WeightedEmbeddingItem[]): number[] {
  const dim = items[0].embedding.length
  const acc = new Array(dim).fill(0)
  let totalWeight = 0
  for (const item of items) {
    const unit = unitVector(item.embedding)
    for (let i = 0; i < dim; i++) acc[i] += unit[i] * item.weight
    totalWeight += item.weight
  }
  for (let i = 0; i < dim; i++) acc[i] /= totalWeight
  const norm = l2Norm(acc)
  return acc.map((v) => v / norm)
}

// ============================================================================
// The centroid
// ============================================================================

test('the centroid is the weighted mean, L2-normalized, matching the reference formula', () => {
  const items: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 2, embedding: [1, 0, 0] },
    { id: 'b', weight: 1, embedding: [0, 2, 0] },
    { id: 'c', weight: 3, embedding: [0, 0, 1] },
  ]

  const centroid = weightedMeanEmbedding(items)!

  const expected = referenceWeightedMean(items)
  assert.equal(centroid.length, expected.length)
  for (let i = 0; i < expected.length; i++) {
    assert.ok(
      Math.abs(centroid[i] - expected[i]) < 1e-9,
      `dim ${i}: ${centroid[i]} != ${expected[i]}`
    )
  }
  assert.ok(Math.abs(l2Norm(centroid) - 1) < 1e-9)
})

test('the centroid is BIT-identical to the profile formula it replaced', () => {
  // buildTasteProfile used its own copy of this formula until both centroids
  // were built from one (F-206). This replicates that copy's body verbatim
  // (weighted sum -> divide by totalWeight -> L2 normalize, iterating items in
  // order and skipping ones missing from the embeddings Map) and asserts exact
  // equality -- no tolerance -- so merging them moved no profile by a bit.
  // Float addition is not associative, so this also pins the summation ORDER:
  // buildTasteProfile sorts by descending weight before averaging.
  function buildWeightedAverageEmbeddingReplica(
    items: Array<{ id: string; weight: number }>,
    embeddings: Map<string, number[]>
  ): number[] | null {
    const firstEmbedding = embeddings.values().next().value
    if (!firstEmbedding) return null
    const dimension = firstEmbedding.length
    const result = new Array(dimension).fill(0)
    let totalWeight = 0
    for (const item of items) {
      const embedding = embeddings.get(item.id)
      if (!embedding) continue
      const unit = unitVector(embedding)
      for (let i = 0; i < dimension; i++) result[i] += unit[i] * item.weight
      totalWeight += item.weight
    }
    if (totalWeight === 0) return null
    for (let i = 0; i < dimension; i++) result[i] /= totalWeight
    const norm = Math.sqrt(result.reduce((sum, val) => sum + val * val, 0))
    if (norm > 0) for (let i = 0; i < dimension; i++) result[i] /= norm
    return result
  }

  const rng = makeRng(2718)
  for (let trial = 0; trial < 25; trial++) {
    const count = 3 + trial * 7
    const dim = 5 + (trial % 7)
    const raw = Array.from({ length: count }, (_, i) => ({
      id: `x${i}`,
      weight: 0.05 + rng() * 4,
      embedding: Array.from({ length: dim }, () => (rng() - 0.5) * 3),
    }))
    // Mirror builder.ts: sort by descending weight, then average.
    raw.sort((a, b) => b.weight - a.weight)
    const embeddings = new Map(raw.map((r) => [r.id, r.embedding]))

    const expected = buildWeightedAverageEmbeddingReplica(raw, embeddings)
    const actual = weightedMeanEmbedding(raw)

    assert.deepStrictEqual(
      actual,
      expected,
      `trial ${trial}: the centroid diverged from the production averaging formula`
    )
  }
})

test('a single item and an empty list', () => {
  const single = weightedMeanEmbedding([{ id: 'a', weight: 1, embedding: [3, 4] }])!
  // [3,4] normalized is [0.6, 0.8]
  assert.ok(Math.abs(single[0] - 0.6) < 1e-9)
  assert.ok(Math.abs(single[1] - 0.8) < 1e-9)

  assert.equal(weightedMeanEmbedding([]), null)
  assert.equal(weightedMeanEmbedding([{ id: 'z', weight: 0, embedding: [1, 0] }]), null)
})

test("an item's vector MAGNITUDE does not change the centroid, only its weight does", () => {
  // The defect this pins: the weighted mean used to sum raw vectors, so a
  // title's influence was `weight * ||v||` rather than `weight`. Inert while
  // every vector arrives unit-length, and silently wrong the moment one does
  // not -- Google returns unnormalized vectors for every MRL-truncated
  // dimension, which for any given model is all but one entry in
  // VALID_EMBEDDING_DIMENSIONS, and pplx-embed-v1-4b returns them unnormalized
  // even at its own native width.
  const base: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 2, embedding: [1, 0, 0] },
    { id: 'b', weight: 1, embedding: [0, 1, 0] },
    { id: 'c', weight: 1, embedding: [0, 0, 1] },
  ]
  // Same directions, same weights, wildly different magnitudes.
  const scaled: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 2, embedding: [0.01, 0, 0] },
    { id: 'b', weight: 1, embedding: [0, 40, 0] },
    { id: 'c', weight: 1, embedding: [0, 0, 7] },
  ]

  const fromBase = weightedMeanEmbedding(base)!
  const fromScaled = weightedMeanEmbedding(scaled)!

  for (let i = 0; i < fromBase.length; i++) {
    assert.ok(
      Math.abs(fromBase[i] - fromScaled[i]) < 1e-12,
      `dim ${i}: magnitude leaked into the centroid (${fromBase[i]} vs ${fromScaled[i]})`
    )
  }
})

test("doubling an item's WEIGHT still moves the centroid", () => {
  // The guard above must not be satisfied by ignoring weights altogether.
  const even: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 1, embedding: [1, 0, 0] },
    { id: 'b', weight: 1, embedding: [0, 1, 0] },
  ]
  const tilted: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 4, embedding: [1, 0, 0] },
    { id: 'b', weight: 1, embedding: [0, 1, 0] },
  ]

  const flat = weightedMeanEmbedding(even)!
  const leaning = weightedMeanEmbedding(tilted)!

  assert.ok(leaning[0] > flat[0] + 0.1, 'a heavier item must pull the centroid toward it')
})

// ============================================================================
// Dispersion
// ============================================================================

test('dispersion of nothing is zero', () => {
  assert.deepEqual(measureTasteDispersion([]), { dispersion: 0, rawDispersion: 0 })
})

test('the stored score is the raw distance rescaled over its fixed window', () => {
  // Stored scores must stay comparable across builds, so the window is pinned.
  assert.equal(DISPERSION_RAW_FLOOR, 0.3)
  assert.equal(DISPERSION_RAW_SPAN, 0.5)

  const rng = makeRng(33)
  for (let trial = 0; trial < 40; trial++) {
    const items = Array.from({ length: 1 + trial * 5 }, (_, i) => ({
      id: `i${i}`,
      weight: 0.5 + rng(),
      embedding: Array.from({ length: 6 }, () => rng() - (trial % 2 ? 0.5 : 0)),
    }))
    const { dispersion, rawDispersion } = measureTasteDispersion(items)
    // Raw is an unclamped cosine distance; normalized is that mapped from
    // [FLOOR, FLOOR+SPAN] onto [0,1], so everything below the floor reads 0.
    assert.ok(rawDispersion >= 0 && rawDispersion <= 2, `raw out of range: ${rawDispersion}`)
    assert.ok(dispersion >= 0 && dispersion <= 1, `dispersion out of range: ${dispersion}`)
    assert.ok(
      Math.abs(
        dispersion -
          Math.min(1, Math.max(0, (rawDispersion - DISPERSION_RAW_FLOOR) / DISPERSION_RAW_SPAN))
      ) < 1e-12,
      'normalized dispersion is no longer derivable from the raw measurement'
    )
    assert.equal(rawDispersion, calculateRawDispersion(items.slice(0, DISPERSION_SAMPLE_ITEMS)))
  }
})

test('raw dispersion is the weighted mean distance to the centroid', () => {
  const items: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 3, embedding: [1, 0] },
    { id: 'b', weight: 1, embedding: [0, 5] },
  ]
  const centroid = referenceWeightedMean(items)
  const expected =
    (3 * (1 - dot(unitVector([1, 0]), centroid)) + 1 * (1 - dot(unitVector([0, 5]), centroid))) / 4
  assert.ok(Math.abs(calculateRawDispersion(items) - expected) < 1e-12)

  // One direction, any magnitudes: no spread at all.
  const tight: WeightedEmbeddingItem[] = [
    { id: 'a', weight: 1, embedding: [2, 2] },
    { id: 'b', weight: 2, embedding: [0.1, 0.1] },
  ]
  assert.ok(Math.abs(calculateRawDispersion(tight)) < 1e-12)
})

test('dispersion is measured over the heaviest titles only', () => {
  // The stored value must not move with the centroid's input: it has always
  // been the first DISPERSION_SAMPLE_ITEMS of a weight-sorted list.
  const rng = makeRng(7)
  const items: WeightedEmbeddingItem[] = Array.from({ length: DISPERSION_SAMPLE_ITEMS + 40 }, (_, i) => ({
    id: `i${i}`,
    weight: 10 - i * 0.01,
    embedding: Array.from({ length: 5 }, () => rng() - 0.5),
  }))
  assert.equal(
    measureTasteDispersion(items).rawDispersion,
    calculateRawDispersion(items.slice(0, DISPERSION_SAMPLE_ITEMS))
  )
  assert.notEqual(measureTasteDispersion(items).rawDispersion, calculateRawDispersion(items))
})
