/**
 * Discovery Feature Types
 * 
 * Types for suggesting content not in the user's library
 */

export type MediaType = 'movie' | 'series'

export type DiscoverySource = 
  | 'tmdb_recommendations'
  | 'tmdb_similar'
  | 'tmdb_discover'
  | 'trakt_trending'
  | 'trakt_popular'
  | 'trakt_recommendations'
  | 'mdblist'

// Global sources are fetched once and shared across all users
export type GlobalDiscoverySource = 'tmdb_discover' | 'trakt_trending' | 'trakt_popular'

// Personalized sources are fetched per-user based on their watch history
export type PersonalizedDiscoverySource = 'tmdb_recommendations' | 'tmdb_similar' | 'trakt_recommendations'

export const GLOBAL_SOURCES: GlobalDiscoverySource[] = ['tmdb_discover', 'trakt_trending', 'trakt_popular']
export const PERSONALIZED_SOURCES: PersonalizedDiscoverySource[] = ['tmdb_recommendations', 'tmdb_similar', 'trakt_recommendations']

export type DiscoveryRunStatus = 'running' | 'completed' | 'failed'

export type DiscoveryRequestStatus = 
  | 'pending'
  | 'submitted'
  | 'approved'
  | 'declined'
  | 'available'
  | 'failed'

/** Where the Seerr request was initiated */
/**
 * Where a request came from.
 *
 * `direct` is someone searching for a title and asking for it, which is a
 * different act from accepting a suggestion the Discovery run produced — and
 * the distinction is the whole value of the column, since it separates what
 * the recommender proposed from what people went looking for.
 */
export type DiscoveryRequestSource = 'discovery' | 'gap_analysis' | 'direct'

export interface CastMember {
  id: number
  name: string
  character: string
  profilePath: string | null
}

export interface DiscoveryCandidate {
  id: string
  runId: string
  userId: string
  mediaType: MediaType
  tmdbId: number
  imdbId: string | null
  rank: number
  finalScore: number
  similarityScore: number | null
  popularityScore: number | null
  recencyScore: number | null
  sourceScore: number | null
  source: DiscoverySource
  sourceMediaId: number | null
  title: string
  originalTitle: string | null
  originalLanguage: string | null
  releaseYear: number | null
  posterPath: string | null
  backdropPath: string | null
  overview: string | null
  genres: { id: number; name: string }[]
  voteAverage: number | null
  voteCount: number | null
  scoreBreakdown: Record<string, number>
  // Cast/crew metadata for detail popper (only for enriched candidates)
  castMembers: CastMember[]
  directors: string[]
  runtimeMinutes: number | null
  tagline: string | null
  // Whether this candidate has been fully enriched with metadata
  isEnriched: boolean
  createdAt: Date
}

export interface DiscoveryRun {
  id: string
  userId: string
  mediaType: MediaType
  runType: 'scheduled' | 'manual'
  candidatesFetched: number
  candidatesFiltered: number
  candidatesScored: number
  candidatesStored: number
  durationMs: number | null
  status: DiscoveryRunStatus
  errorMessage: string | null
  createdAt: Date
}

export interface DiscoveryRequest {
  id: string
  userId: string
  mediaType: MediaType
  tmdbId: number
  title: string
  seerrRequestId: number | null
  seerrMediaId: number | null
  status: DiscoveryRequestStatus
  statusMessage: string | null
  discoveryCandidateId: string | null
  /** discovery = Discovery page; gap_analysis = admin Gap Analysis */
  source: DiscoveryRequestSource
  /** Series only: the seasons asked for. Null or absent = the whole show. */
  seasons?: number[] | null
  /**
   * When it was sent to Seerr, while no answer has said whether Seerr made it
   * (0223). Only meaningful on a pending row; null or absent = nothing to check.
   */
  unconfirmedSince?: Date | null
  /** The Seerr user it was sent as; null or absent = the API key's own user, or unknown. */
  seerrRequestedAs?: number | null
  createdAt: Date
  updatedAt: Date
  /** Joined for the admin scope; absent when the row was fetched another way. */
  requestedByUsername?: string | null
  requestedByDisplayName?: string | null
  /**
   * From the requests list: the viewer's library row for this title, or null
   * when no library in their scope holds it. Absent when fetched another way.
   */
  libraryMediaId?: string | null
  /** That library row's title, beside `libraryMediaId`. */
  libraryTitle?: string | null
}

export interface DiscoveryUser {
  id: string
  username: string
  providerUserId: string
  maxParentalRating: number | null
  discoverEnabled: boolean
  discoverRequestEnabled: boolean
  // For Trakt integration (if user has linked)
  traktAccessToken?: string | null
}

export interface DiscoveryConfig {
  // How many candidates to fetch from each source
  maxCandidatesPerSource: number
  // Maximum total candidates to store (before filtering)
  maxTotalCandidates: number
  // How many candidates to enrich with full metadata (cast, directors, etc.)
  // Only the top N scored candidates get enriched to save API calls
  maxEnrichedCandidates: number
  // Target number of results to display after filtering
  targetDisplayCount: number
  // Minimum vote count for TMDb discover
  minVoteCount: number
  // Minimum vote average for TMDb discover
  minVoteAverage: number
  // Scoring weights
  similarityWeight: number
  popularityWeight: number
  recencyWeight: number
  // Time period for Trakt trending/popular
  traktPeriod: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'all'
  /**
   * Ceiling on how many pool rows are merged into one user's run.
   *
   * The pool only ever grows -- a global fetch adds titles and never removes
   * them -- so an unbounded read makes every run slower than the last while
   * dragging progressively staler titles into the candidate mix. Read
   * popularity-first, so the cap drops the tail rather than a random slice.
   * Comfortably above maxTotalCandidates, since filtering removes a large
   * share before anything is stored.
   */
  maxPoolCandidates: number
  /** Pool rows not re-seen by any global fetch for this long are pruned. */
  poolMaxAgeDays: number
}

export const DEFAULT_DISCOVERY_CONFIG: DiscoveryConfig = {
  maxCandidatesPerSource: 200,   // 10 pages × 20 items per source
  maxTotalCandidates: 1000,      // 5x more for better filter coverage
  maxEnrichedCandidates: 150,    // 2x more with full metadata
  targetDisplayCount: 50,
  minVoteCount: 50,
  minVoteAverage: 5.0,
  // Taste decides; popularity and recency only break ties (F-211). At the old
  // 0.5/0.3/0.2 popularity varied more than taste among every viewer's top 20,
  // so every viewer got the same films; the minimum vote count is popularity's
  // real job here, as a gate.
  similarityWeight: 0.6,
  popularityWeight: 0.1,
  recencyWeight: 0.1,
  traktPeriod: 'weekly',
  maxPoolCandidates: 3000,
  poolMaxAgeDays: 30,
}

export interface RawCandidate {
  tmdbId: number
  imdbId: string | null
  title: string
  originalTitle: string | null
  originalLanguage: string | null
  overview: string | null
  releaseYear: number | null
  posterPath: string | null
  backdropPath: string | null
  genres: { id: number; name: string }[]
  voteAverage: number
  voteCount: number
  popularity: number
  source: DiscoverySource
  /**
   * Which source supplied `popularity`, and therefore what unit it is in.
   *
   * Separate from `source` because they answer different questions and only
   * looked like one field. `source` is provenance of the RECOMMENDATION and
   * drives `calculateSourceScore`; this is provenance of the NUMBER and drives
   * which group `popularityScoresBySource` normalises it inside. They diverge
   * on a pool row that several sources contributed to: the array records every
   * source that ever offered the title, while `popularity` holds whichever one
   * last supplied a figure. See migration 0162.
   *
   * Absent means "the same source that made the recommendation", which is true
   * of every candidate that arrives straight from a fetcher.
   */
  popularitySource?: DiscoverySource
  sourceMediaId?: number
  // Cast/crew metadata
  castMembers?: CastMember[]
  directors?: string[]
  runtimeMinutes?: number | null
  tagline?: string | null
  /**
   * Whether full metadata (cast, crew, runtime, tagline, IMDb id) has already
   * been fetched for this candidate -- set when it arrives from a pool row that
   * a previous run enriched, so enrichMissingData can skip it.
   *
   * Absent means "not known to be enriched" and therefore re-enriches, which is
   * the safe direction: paying for a redundant lookup costs a request, whereas
   * trusting an absent flag would ship cards with no cast.
   */
  isEnriched?: boolean
  /**
   * The shared pool row this candidate came from, when it came from one.
   *
   * Absent for a candidate from a personalized source, which has no pool row.
   * Carried so storeDiscoveryCandidates can populate discovery_candidates
   * .pool_id -- a column added by migration 0098 that nothing ever wrote.
   */
  poolId?: string
}

export interface ScoredCandidate extends RawCandidate {
  finalScore: number
  similarityScore: number
  popularityScore: number
  recencyScore: number
  sourceScore: number
  scoreBreakdown: Record<string, number>
  // Whether this candidate has been fully enriched with metadata
  isEnriched: boolean
}

export interface DiscoveryPipelineResult {
  runId: string
  candidates: ScoredCandidate[]
  candidatesFetched: number
  candidatesFiltered: number
  candidatesScored: number
  candidatesStored: number
  durationMs: number
}

/**
 * Filter options for retrieving discovery candidates
 */
export interface DiscoveryFilterOptions {
  limit?: number
  offset?: number
  // Filter by original language (ISO 639-1 codes, e.g., 'en', 'ko', 'ja')
  languages?: string[]
  // Include content with unknown/NULL language when filtering (default: true)
  includeUnknownLanguage?: boolean
  // Filter by genre IDs
  genreIds?: number[]
  // Filter by year range
  yearStart?: number
  yearEnd?: number
  // Minimum similarity score (0-1)
  minSimilarity?: number
}

// ============================================================================
// Pool Types (Shared Candidate Storage)
// ============================================================================

/**
 * A candidate in the shared discovery pool
 * Contains metadata that can be shared across all users
 */
export interface PoolCandidate {
  id: string
  mediaType: MediaType
  tmdbId: number
  imdbId: string | null
  title: string
  originalTitle: string | null
  originalLanguage: string | null
  releaseYear: number | null
  posterPath: string | null
  backdropPath: string | null
  overview: string | null
  genres: { id: number; name: string }[]
  voteAverage: number | null
  voteCount: number | null
  popularity: number | null
  /** Which source supplied `popularity` (migration 0162). NULL means unknown. */
  popularitySource: GlobalDiscoverySource | null
  // Enrichment data
  castMembers: CastMember[] | null
  directors: string[] | null
  runtimeMinutes: number | null
  tagline: string | null
  isEnriched: boolean
  // Which global sources included this candidate
  sources: GlobalDiscoverySource[]
  createdAt: Date
  updatedAt: Date
}

/**
 * Result of fetching global candidates for the pool
 */
export interface GlobalFetchResult {
  candidates: RawCandidate[]
  sources: {
    tmdbDiscover: number
    traktTrending: number
    traktPopular: number
  }
  totalFetched: number
  uniqueCount: number
}

/**
 * Result of fetching personalized candidates for a user
 */
export interface PersonalizedFetchResult {
  candidates: RawCandidate[]
  sources: {
    tmdbRecommendations: number
    tmdbSimilar: number
    traktRecommendations: number
  }
  totalFetched: number
}
