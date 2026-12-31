import type { LibraryScope } from '../lib/libraryScope.js'
import type { StoredAuthorMatch } from './shared/authorAffinity.js'
import type { StoredLikedMatch } from './shared/likedLists.js'

export interface User {
  id: string
  username: string
  providerUserId: string
  maxParentalRating?: number | null
  /**
   * What this viewer may be shown. Resolved by the job loops for everyone at
   * once; a single-user caller may omit it and the pipeline reads it.
   */
  scope?: LibraryScope
}

export interface WatchedMovie {
  movieId: string
  lastPlayedAt: Date | null
  playCount: number
  /** A SETTLED favourite (taste-profile/favoriteStanding.ts), never a bare flag. */
  isFavorite: boolean
  /** False marks a bookmark: favourited, never played (F-201). */
  played: boolean
}

export interface Candidate {
  movieId: string
  id: string // Alias for movieId - used by shared selection algorithm
  title: string
  year: number | null
  genres: string[]
  communityRating: number | null
  /**
   * The stored unified rating and what it is made of (movies.quality_rating,
   * quality_rating_sources, migration 0213); read through scoringRating, which
   * falls back to communityRating while sources is null (not computed yet).
   */
  qualityRating: number | null
  qualityRatingSources: string[] | null
  /**
   * Votes behind communityRating. Read ONLY by the acclaimed-slot gate
   * (shared/acclaimedSlots.ts) -- never by scoring, where it would promote
   * obscure poorly-rated titles.
   */
  voteCount: number | null
  /** Raw cosine to the taste vector. See BaseCandidate. */
  similarity: number
  /** Pool-relative similarity, which is what the score blend reads. See BaseCandidate. */
  normalizedSimilarity: number
  novelty: number
  ratingScore: number
  /**
   * The rating ratingScore was computed from (scoringRating); null when the
   * title had none and scored the neutral default. Stored (0216) so the
   * insights panel can name it after the title's rating moves.
   */
  scoredRating?: number | null
  diversityScore: number
  diversityBoost: number // Used by shared selection algorithm
  /** Quality match, comparable across every candidate in a run. See BaseCandidate. */
  finalScore: number
  /** The blend before preference affinities moved it. See BaseCandidate. */
  baseScore?: number
  /** Diversity-blended ranking score, selected candidates only. See BaseCandidate. */
  selectionScore?: number
  /**
   * The author term's tie and the lift it applied (shared/authorAffinity.ts).
   * Absent when no director of the film is one the viewer keeps finishing.
   */
  authorMatch?: StoredAuthorMatch
  /**
   * The liked films whose lists it stands high on, and the lift that gave it
   * (shared/likedLists.ts). Absent without one.
   */
  likedMatch?: StoredLikedMatch
}

export interface PipelineConfig {
  maxCandidates: number
  selectedCount: number
  similarityWeight: number
  noveltyWeight: number
  ratingWeight: number
  diversityWeight: number
  recentWatchLimit: number
  /** MAD multiplier deciding who counts as a taste twin. See twinAffinity.ts. */
  twinThresholdK: number
  /** Ceiling on picks borrowed from a taste twin; 0 disables. */
  twinMaxSlots: number
  /** Ceiling on picks reserved for stated interests; 0 disables. */
  interestMaxSlots: number
  /** Ceiling on picks reserved for widely-acclaimed titles; 0 disables (default). */
  acclaimedMaxSlots: number
  /** Rating an acclaimed pick must reach. */
  acclaimedMinRating: number
  /** Votes that rating must be built on. A gate, never a score term. */
  acclaimedMinVotes: number
  /**
   * Share of the remaining gap to 1.0 a maxed preference signal may close.
   * 0 switches the nudge off.
   */
  preferenceStrength: number
  /**
   * Relative strength of the decade-preference dimension inside that nudge.
   * 0 disables it and restores the exact pre-era behaviour of the other three.
   * See recommender/eraAffinity.ts.
   */
  eraWeight: number
  /**
   * Lift for a title by a director/creator the viewer keeps finishing
   * (shared/authorAffinity.ts). 0 disables it.
   */
  authorWeight: number
  /**
   * Lift for a film high on the lists of films the viewer liked
   * (shared/likedLists.ts). 0 disables it, and shows always have 0 (F-236).
   */
  likedWeight: number
}

/** The four blend weights, which differ per media type (movie novelty is 0, F-205). */
export type BlendWeightKey = 'similarityWeight' | 'noveltyWeight' | 'ratingWeight' | 'diversityWeight'

// Fallback defaults (used only if DB fetch fails)
// selectedCount is the admin's `recommendation_config.{movie,series}_selected_count`
// in every normal run; this value applies only when that read throws.
// No blend weights: they differ per media type, so config.ts fallbackFor takes
// them from lib/recommendationConfig.ts's defaults, the one copy.
export const FALLBACK_CONFIG: Omit<PipelineConfig, BlendWeightKey> = {
  maxCandidates: 50000,
  selectedCount: 20,
  recentWatchLimit: 50,
  twinThresholdK: 2.0,
  twinMaxSlots: 4,
  interestMaxSlots: 3,
  acclaimedMaxSlots: 0,
  acclaimedMinRating: 8.3,
  acclaimedMinVotes: 50000,
  preferenceStrength: 0.5,
  // Literal rather than imported: this module is types only and pulling in
  // scoring.ts for one constant would make a type file a runtime dependency.
  // scoring.ts's DEFAULT_ERA_WEIGHT is the value that governs; this is the
  // fallback for a config read that threw, and both are the feature's off state.
  eraWeight: 0,
  // Same reasoning, literal for the same reason: authorAffinity.ts's
  // DEFAULT_AUTHOR_WEIGHT governs, this applies only when the config read threw.
  authorWeight: 0.06,
  // Off when the config could not be read: it would reach shows as well.
  likedWeight: 0,
}

