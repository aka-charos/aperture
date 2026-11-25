/**
 * Taste centroid and dispersion
 *
 * Pure, DB-free math with no imports, so builder.ts, index.ts and lib/ may all
 * depend on it without a cycle.
 *
 * A viewer's taste is ONE engagement-weighted centroid. It used to be split
 * into 1-3 clusters (spherical k-means, merged by max similarity at
 * retrieval). The split never fired on real histories and, when forced on a
 * holdout, lost to the single centroid under every merge rule tried,
 * weight-aware ones included, on both a recent and a spread answer key
 * (F-206). It was removed; do not bring clusters back without beating that
 * measurement.
 *
 * The centroid is stored twice: as the profile (`user_taste_profiles`, what
 * the recommender retrieves from) and as the one row of `user_taste_clusters`
 * (the table name predates the removal), which Discovery scores against
 * (F-106) and which carries the dispersion score, stored for measurement
 * (nothing reads it since the diversity nudge was removed).
 */

export interface WeightedEmbeddingItem {
  id: string
  weight: number
  embedding: number[]
}

/**
 * The dispersion score is measured over at most this many of the heaviest
 * titles, as it always has been, so the stored value did not move when
 * clustering was removed. The centroid itself uses the whole history.
 */
export const DISPERSION_SAMPLE_ITEMS = 150

/**
 * The raw-distance window the stored score is rescaled from: a raw distance of
 * DISPERSION_RAW_FLOOR reads 0, FLOOR + SPAN reads 1. A window guessed for an
 * older embedding space, not measured; kept so stored scores stay comparable
 * across builds. Re-derive it before any rule thresholds the score.
 */
export const DISPERSION_RAW_FLOOR = 0.3
export const DISPERSION_RAW_SPAN = 0.5

// ============================================================================
// Vector primitives
// ============================================================================

export function l2Normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0))
  if (norm === 0) return vector.slice()
  return vector.map((v) => v / norm)
}

function dotProduct(a: number[], b: number[]): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

/**
 * The taste centroid: weighted mean of UNIT-normalized embeddings, then
 * L2-normalized. Null for no items or no weight. The profile is built with
 * this (builder.ts), and so is the centroid the dispersion is measured from.
 *
 * Each item is unit-normalized before weighting because a centroid is a SUM,
 * not a comparison. Every comparison here is pgvector's cosine `<=>`, which is
 * magnitude-invariant, but a sum makes a title's influence `weight * ||v||`
 * instead of `weight`, quietly multiplying every tuned number that feeds the
 * weight (episode counts, completion bands, the favourite bonus, the recency
 * half-life) by an uncontrolled per-title factor. The trailing normalize does
 * not fix that: it rescales the finished mean after the relative contributions
 * are decided. Inert while vectors arrive unit-length (gemini-embedding-001 at
 * its native 3072), wrong at every MRL-truncated width Google returns
 * unnormalized, and wrong for pplx-embed-v1-4b even at its native 2560 (F-037).
 *
 * Callers pass items sorted by descending weight: float addition is not
 * associative, so the order fixes the last bits of the result.
 */
export function weightedMeanEmbedding(items: WeightedEmbeddingItem[]): number[] | null {
  if (items.length === 0) return null

  const dimension = items[0].embedding.length
  const sum = new Array(dimension).fill(0)
  let totalWeight = 0

  for (const item of items) {
    // `unit[i] * weight`, not `raw[i] * (weight / norm)`: float multiply is not
    // associative, and tasteCentroid.test.ts pins the result bit for bit.
    const unit = l2Normalize(item.embedding)
    for (let i = 0; i < dimension; i++) {
      sum[i] += unit[i] * item.weight
    }
    totalWeight += item.weight
  }

  if (totalWeight === 0) return null

  for (let i = 0; i < dimension; i++) {
    sum[i] /= totalWeight
  }

  return l2Normalize(sum)
}

// ============================================================================
// Dispersion
// ============================================================================

/**
 * Rescales a raw distance onto [0,1] over the DISPERSION_RAW_* window. On
 * centred profiles the score runs 0.64-1.0 and rises with history size; raw
 * profiles read 0 (below the floor). Reported beside the raw value for that
 * reason.
 */
function normalizeDispersion(rawDispersion: number): number {
  return Math.min(1, Math.max(0, (rawDispersion - DISPERSION_RAW_FLOOR) / DISPERSION_RAW_SPAN))
}

/**
 * The dispersion measurement before any rescaling: weighted mean cosine
 * distance from each item to the items' own centroid.
 */
export function calculateRawDispersion(items: WeightedEmbeddingItem[]): number {
  const centroid = weightedMeanEmbedding(items)
  if (!centroid) return 0

  let weightedDistanceSum = 0
  let totalWeight = 0
  for (const item of items) {
    const distance = 1 - dotProduct(l2Normalize(item.embedding), centroid)
    weightedDistanceSum += distance * item.weight
    totalWeight += item.weight
  }
  return totalWeight > 0 ? weightedDistanceSum / totalWeight : 0
}

/**
 * Pure. The stored dispersion score and the raw distance behind it, measured
 * over the heaviest DISPERSION_SAMPLE_ITEMS of `items` (sorted by descending
 * weight).
 */
export function measureTasteDispersion(items: WeightedEmbeddingItem[]): {
  dispersion: number
  rawDispersion: number
} {
  const sample = items.slice(0, DISPERSION_SAMPLE_ITEMS)
  if (sample.length === 0) return { dispersion: 0, rawDispersion: 0 }
  const rawDispersion = calculateRawDispersion(sample)
  return { dispersion: normalizeDispersion(rawDispersion), rawDispersion }
}
