import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FALLBACK_CONFIG, type Candidate, type PipelineConfig } from '../types.js'
import { calculateRatingScore } from '../shared/index.js'
import { scoreCandidates } from './scoring.js'

// These tests read the rating term only; any blend weights will do.
const CONFIG: PipelineConfig = {
  ...FALLBACK_CONFIG,
  similarityWeight: 0.4,
  noveltyWeight: 0,
  ratingWeight: 0.2,
  diversityWeight: 0.2,
}

function candidate(
  id: string,
  communityRating: number | null,
  qualityRating: number | null,
  qualityRatingSources: string[] | null
): Candidate {
  return {
    movieId: id,
    id,
    title: `Movie ${id}`,
    year: 2020,
    genres: [],
    communityRating,
    qualityRating,
    qualityRatingSources,
    voteCount: null,
    similarity: 0.5,
    normalizedSimilarity: 0,
    novelty: 0,
    ratingScore: 0,
    diversityScore: 0,
    diversityBoost: 0,
    finalScore: 0,
  }
}

test('the rating scored is the stored unified one, not the media server copy', () => {
  // Media server says 9.3 (stale), the unified rating says 7.5 (F-167).
  const { candidates } = scoreCandidates([candidate('a', 9.3, 7.5, ['imdb'])], new Map(), CONFIG)
  assert.equal(candidates[0].ratingScore, calculateRatingScore(7.5))
  // And keeps the rating it scored, for the insights panel (0216).
  assert.equal(candidates[0].scoredRating, 7.5)
  // The media server's number stays on the candidate for the acclaimed gate.
  assert.equal(candidates[0].communityRating, 9.3)
})

test('a film not computed yet scores on the media server rating', () => {
  const { candidates } = scoreCandidates([candidate('new', 6.4, null, null)], new Map(), CONFIG)
  assert.equal(candidates[0].ratingScore, calculateRatingScore(6.4))
})

test('a film no source rates gets the neutral score, not the fallback', () => {
  const { candidates } = scoreCandidates([candidate('none', 8, null, [])], new Map(), CONFIG)
  assert.equal(candidates[0].ratingScore, calculateRatingScore(null))
})
