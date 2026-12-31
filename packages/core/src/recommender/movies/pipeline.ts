// Re-organized pipeline - imports from modular files
import { createChildLogger } from '../../lib/logger.js'
import { queryOne } from '../../lib/db.js'
import {
  isCenteringReady,
  resolveEmbeddingSpace,
  type EmbeddingSpace,
} from '../centering.js'
import {
  generateExplanations,
  storeExplanations,
  type MovieForExplanation,
} from './explanations.js'
import {
  createJobProgress,
  updateJobProgress,
  setJobStep,
  addLog,
  completeJob,
  failJob,
  isJobCancelled,
} from '../../jobs/progress.js'
import { randomUUID } from 'crypto'
import { STOPPED_RUN_REASON, explanationStop } from '../shared/stoppedRun.js'

// Import from modular files
import { loadConfigForUser } from '../config.js'
import { getRecommendationConfig } from '../../lib/recommendationConfig.js'
import { refreshTasteSynopsis } from '../../lib/tasteSynopsisRefresh.js'
import { getWatchHistory, getEvidencePool, getPlayedFilms, buildTasteProfile as buildLegacyTasteProfile, getUserMovieRatings, getDislikedMovieIds } from './taste.js'
import { getCandidates } from './candidates.js'
import { withoutExcludedIds } from '../watchedExclusion.js'
import { loadInterestMatchIndex } from '../interestMatches.js'
import { getLibraryScopeForUser } from '../../lib/libraryScope.js'
import { loadRecommendationRecipients } from '../recipients.js'
import { scoreCandidates } from './scoring.js'
import { ensureQualityRatings } from '../../ratings/qualityRatings.js'
import { applyDiversityAndSelect } from './selection.js'
import {
  storeCandidates,
  storeEvidence,
  finalizeRun,
  createRecommendationRun,
  clearAllRecommendations,
  getMovieOverviews,
  hasCompletedRun,
  readRunFailure,
  type RegenerateResult,
  type StoredTwinPick,
  type StoredAcclaimedPick,
} from '../storage.js'
import { syncWatchHistoryForUser } from './sync.js'
import {
  shouldRegenerateRecommendations,
  pruneOldRecommendationRuns,
  RECOMMENDATION_RUNS_TO_KEEP,
} from '../activityGate.js'

// New taste profile system
import {
  getUserTasteProfile,
  storeTasteProfile as storeNewTasteProfile,
  getFranchiseAffinityMap,
  getUserGenreWeights,
  buildGenreWeightMap,
  genreAffinityFromWeights,
  getUserCustomInterests,
  detectAndUpdateFranchises,
} from '../../taste-profile/index.js'
import { getItemFranchises } from '../../taste-profile/franchise.js'
import { loadAuthorIndex, loadCandidatePeople } from '../authorRecord.js'
import { applyAuthorLifts } from '../shared/authorAffinity.js'
import { applyLikedLifts } from '../shared/likedLists.js'
import { loadLikedSupport } from '../likedListsLoad.js'
import { DEFAULT_MIN_FRANCHISE_ITEMS, DEFAULT_MIN_FRANCHISE_SIZE } from '../../taste-profile/types.js'
import {
  applyPreferenceAdjustment,
  DEFAULT_PREFERENCE_DIMENSION_WEIGHTS,
  type PreferenceDimensionWeights,
  buildGenreFamiliarity,
  buildTwinIndex,
  computeReservedInterestSlots,
  computeReservedTwinSlots,
  computeReservedAcclaimedSlots,
  isAcclaimed,
  pickAcclaimedSlotFillers,
  pickInterestSlotFillers,
  pickTwinSlotFillers,
  twinsBeyondOwnRanking,
  summarizeScoreComponents,
  EVIDENCE_HISTORY_LIMIT,
  type InterestCandidateMatch,
  type InterestMatchIndex,
  type TwinDonor,
  type TwinIndex,
} from '../shared/index.js'
import { getWatchedGenreCounts } from '../genreFamiliarity.js'
import { getDonorWatchedIds, getTwinPairs } from '../twinAffinity.js'
import { getWatchedYears, summarizeEraFit } from '../eraDiagnostics.js'
import { getEffectiveAiExplanationSetting } from '../../lib/userSettings.js'

// Re-export types
export * from '../types.js'

// Re-export functions for backwards compatibility
export { loadConfig } from '../config.js'
export { getWatchHistory, buildTasteProfile as buildLegacyTasteProfile, getUserMovieRatings, getDislikedMovieIds } from './taste.js'
// Also export as original names for backwards compatibility
export { buildTasteProfile } from './taste.js'
export { getCandidates } from './candidates.js'
export { scoreCandidates } from './scoring.js'
export { applyDiversityAndSelect } from './selection.js'
export {
  storeCandidates,
  storeEvidence,
  finalizeRun,
  clearUserRecommendations,
  clearAllRecommendations,
} from '../storage.js'

import type { User, Candidate, PipelineConfig } from '../types.js'
import { eraAffinityFor, loadEraAffinities, summarizeEraAffinities } from '../eraAffinity.js'
import { judgeRunEvidence } from '../judgeEvidence.js'
import { findNearestSharedTitles, storedSharedFields } from '../twinNearShared.js'
import { noveltyForExplanation, ownStandingAt } from '../shared/explanationPrompt.js'

const logger = createChildLogger('recommender')

export interface GenerateRecommendationsOptions {
  /**
   * Skip the whole pipeline when no input has moved since the last completed
   * run (see recommender/activityGate.ts). Off by default so every existing
   * caller keeps today's behaviour — only the scheduled all-users job opts in,
   * since a person who pressed "regenerate" is asking for work to happen.
   */
  skipIfUnchanged?: boolean
  /**
   * The instance-wide taste-twin index, already thresholded.
   *
   * Passed in by the batch callers because the acceptance bar is derived from
   * the spread of every pair on the instance, so building it per user would
   * recompute the identical matrix once per viewer. Omitted by the single-user
   * paths, which build their own.
   */
  twinIndex?: TwinIndex
  /**
   * Polled between the pipeline's own paid steps so an admin's Stop reaches
   * inside a single user's run rather than only between users. The batch
   * callers pass one; the single-user paths do not, because there is no job to
   * cancel.
   */
  shouldCancel?: () => boolean
}

/**
 * Build the taste-twin index once for a whole batch.
 *
 * The acceptance bar comes from the spread of every pair on the instance, so
 * the matrix is identical for every user in the loop and computing it per user
 * would repeat the same query once per viewer.
 *
 * Always returns an index, never undefined: an empty one means "nobody has a
 * twin", which is what the per-user path should see after a failure here. The
 * alternative -- returning undefined -- would send all eighteen users down the
 * per-user build path and retry the failing query once each.
 */
async function buildBatchTwinIndex(): Promise<TwinIndex> {
  try {
    const config = await getRecommendationConfig()
    if (config.movie.twinMaxSlots <= 0) return new Map()
    return buildTwinIndex(await getTwinPairs('movie'), config.movie.twinThresholdK)
  } catch (err) {
    logger.warn({ err }, 'Failed to build the taste twin index, running without twin slots')
    return new Map()
  }
}

/**
 * Generate recommendations for a user
 *
 * `runId` is null when the activity gate skipped the user: no run row is
 * written at all, because /api/recommendations serves the newest *completed*
 * run and an empty one would blank the page.
 */
export async function generateRecommendationsForUser(
  user: User,
  configOverrides: Partial<PipelineConfig> = {},
  options: GenerateRecommendationsOptions = {}
): Promise<{
  runId: string | null
  recommendations: Candidate[]
  skipped?: boolean
  /** Stop cut it short: the viewer keeps the list they had. */
  stopped?: boolean
}> {
  // Load user-specific config (applies user overrides if enabled, falls back to admin defaults)
  const dbConfig = await loadConfigForUser(user.id, 'movie')
  const cfg = { ...dbConfig, ...configOverrides }
  const startTime = Date.now()

  logger.info({ userId: user.id, username: user.username }, '🎬 Starting recommendation generation')

  // 0a. Only a kind this viewer can see. The job loops already select by this
  // (recipients.ts), but the regenerate button and the admin's per-user actions
  // come straight here. Returning before a run row exists, as the activity gate
  // does, so the page keeps whatever it last showed.
  const scope = user.scope ?? (await getLibraryScopeForUser(user.id))
  if (!scope.hasMovies) {
    logger.info(
      { userId: user.id, username: user.username },
      '⏭️ No movie library in scope for this user, skipping movie recommendations'
    )
    return { runId: null, recommendations: [], skipped: true }
  }

  // 0. Sync watch history from media server to ensure we have latest data.
  // Ahead of both the activity gate and the run record: the gate reads
  // watch_history, so syncing after it would judge the user on stale data and
  // skip someone who watched something this morning.
  if (user.providerUserId) {
    logger.info({ userId: user.id }, '🔄 Syncing watch history before recommendations (full sync)...')
    try {
      // Use full sync to catch any items that may have been missed by delta syncs
      await syncWatchHistoryForUser(user.id, user.providerUserId, true)
      logger.info({ userId: user.id }, '✅ Watch history synced')
    } catch (err) {
      logger.warn({ err, userId: user.id }, '⚠️ Watch history sync failed, continuing with existing data')
    }
  }

  // 0b. Nothing changed since last time? Then the answer would be the same one
  // already stored, and generating it again costs a full retrieval pass plus an
  // LLM call per batch of explanations.
  if (options.skipIfUnchanged) {
    const decision = await shouldRegenerateRecommendations(user.id, 'movie')
    if (!decision.regenerate) {
      logger.info(
        { userId: user.id, username: user.username, lastRunAt: decision.lastRunAt },
        '⏭️ No new activity since last run, keeping existing recommendations'
      )
      return { runId: null, recommendations: [], skipped: true }
    }
    logger.info(
      {
        userId: user.id,
        reason: decision.reason,
        changedAt: decision.changedAt,
        countChange: decision.countChange,
      },
      `🔎 Regenerating: ${decision.reason}`
    )
  }

  // Create recommendation run record
  const runId = await createRecommendationRun(user.id)
  logger.info({ runId }, '📝 Created recommendation run record')

  try {
    // 1. Get user's recommendation preferences
    const userPrefs = await queryOne<{ include_watched: boolean; dislike_behavior: string }>(
      `SELECT include_watched, COALESCE(dislike_behavior, 'exclude') as dislike_behavior FROM user_preferences WHERE user_id = $1`,
      [user.id]
    )
    const includeWatched = userPrefs?.include_watched ?? false
    const dislikeBehavior = userPrefs?.dislike_behavior ?? 'exclude'
    logger.info(
      { userId: user.id, includeWatched, dislikeBehavior },
      `📋 User preferences: include_watched=${includeWatched}, dislike_behavior=${dislikeBehavior}`
    )

    // 2. Get user's watch history and ratings (now from synced data)
    logger.info({ userId: user.id }, '📊 Fetching watch history and ratings...')
    // The whole played history, read once for the run: the fallback centroid,
    // the evidence pool and the explanation writer all decide settled
    // favourites from it. Caught here so a failed read surfaces where it is
    // awaited, never as an unhandled rejection.
    const playedFilms = getPlayedFilms(user.id)
    playedFilms.catch(() => undefined)
    const [watched, userRatings, dislikedIds] = await Promise.all([
      getWatchHistory(user.id, cfg.recentWatchLimit, playedFilms),
      getUserMovieRatings(user.id),
      dislikeBehavior === 'exclude' ? getDislikedMovieIds(user.id) : Promise.resolve(new Set<string>()),
    ])
    logger.info(
      { userId: user.id, watchedCount: watched.length, ratingsCount: userRatings.size, dislikedCount: dislikedIds.size },
      `Found ${watched.length} watched movies, ${userRatings.size} ratings, ${dislikedIds.size} disliked`
    )

    if (watched.length === 0) {
      logger.warn(
        { userId: user.id },
        '⚠️ User has no watch history - cannot generate recommendations'
      )
      // Not 'completed': see the note on finalizeRun's status at the bottom of
      // this function. An empty run marked completed becomes the newest one the
      // API will serve and blanks whatever the user already had.
      await finalizeRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'No watch history for this user'
      )
      return { runId, recommendations: [] }
    }

    // 2. Get or build taste profile using the new persistent system
    logger.info({ userId: user.id }, '🧠 Getting taste profile...')
    
    // Try to get stored profile first (will rebuild if stale)
    const storedProfile = await getUserTasteProfile(user.id, 'movie')
    let tasteProfile: number[] | null = storedProfile?.embedding || null
    // Which space that centroid lives in. The legacy fallback below builds from
    // raw item vectors, so it stays 'raw'; a stored profile says for itself.
    let profileSpace: EmbeddingSpace = storedProfile?.embeddingSpace ?? 'raw'
    
    // If no stored profile or missing embedding, build using legacy method as fallback
    if (!tasteProfile) {
      logger.info({ userId: user.id }, '📊 No stored profile, building from watch history...')
      tasteProfile = await buildLegacyTasteProfile(watched, userRatings.size > 0 ? userRatings : undefined)
      
      if (tasteProfile) {
        // Get current embedding model to store with profile
        const { getActiveEmbeddingModelId } = await import('../../lib/ai-provider.js')
        const currentModelId = await getActiveEmbeddingModelId()
        
        // Store in new system with embedding model info. buildLegacyTasteProfile
        // reads the raw column, so this centroid is raw whatever the centred
        // column currently holds.
        profileSpace = 'raw'
        await storeNewTasteProfile(user.id, 'movie', tasteProfile, currentModelId || undefined, 'raw')
        // Also detect franchises. 'merge', never the default 'reset': a reset
        // deletes franchises the viewer set by hand, which only the viewer's
        // own "Reset All" may do. A stored profile without a vector also lands
        // here, so its thresholds are the viewer's when it has them.
        await detectAndUpdateFranchises(user.id, 'movie', {
          mode: 'merge',
          minFranchiseItems: storedProfile?.minFranchiseItems ?? DEFAULT_MIN_FRANCHISE_ITEMS,
          minFranchiseSize: storedProfile?.minFranchiseSize ?? DEFAULT_MIN_FRANCHISE_SIZE,
        })
        logger.info({ userId: user.id }, '💾 Stored new taste profile and detected franchises')
      }
    } else {
      logger.info({ userId: user.id }, '✅ Using stored taste profile')
    }

    if (!tasteProfile) {
      logger.warn(
        { userId: user.id },
        '⚠️ Could not build taste profile - movies may be missing embeddings'
      )
      await finalizeRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'Could not build taste profile (movies may be missing embeddings)'
      )
      return { runId, recommendations: [] }
    }

    // No legacy copy in user_preferences.taste_embedding any more, as the
    // series mirror stopped writing its own in F-156: nothing has read the
    // column since F-106, and the write stamped user_preferences.updated_at
    // just after the run row was created, so the activity gate's preferences
    // signal (shared by both media types) fired on every viewer's next movie
    // AND series run. The gate could never skip anyone.

    // 2b. Rewrite the Watcher Identity if the profile above moved under it.
    //
    // Here rather than beside the explanation pass, because getUserTasteContext
    // reads taste_synopsis and unshifts it to the top of the explanation prompt:
    // written now, this run's explanations use the fresh one. It is also after
    // the early returns above, so a run about to fail for want of a profile does
    // not pay for a paragraph describing it.
    const synopsisOutcome = await refreshTasteSynopsis(user.id, 'movie', {
      shouldCancel: options.shouldCancel,
    })
    if (synopsisOutcome !== 'current') {
      logger.info({ userId: user.id, outcome: synopsisOutcome }, '🪞 Watcher Identity checked')
    }

    // 3. Get candidate movies (optionally including watched based on user preference)
    logger.info(
      { userId: user.id, maxCandidates: cfg.maxCandidates, includeWatched },
      `🔍 Finding candidate movies using vector similarity (${includeWatched ? 'including' : 'excluding'} watched)...`
    )

    // Get ALL watched movie IDs for filtering (not just the ones used for taste profile)
    // Also exclude disliked movies if dislike_behavior is 'exclude'
    // Includes duplicate library copies that share TMDb/IMDb IDs with watched titles
    // Two different exclusions, applied at two different stages.
    //
    // `excludeIds` is enforced at RETRIEVAL: these titles are never fetched,
    // never scored and never stored. Right for watched titles, of which a real
    // viewer has thousands -- scoring them would cost a recommendation_candidates
    // row each for nothing that reads them. It is enforced whatever include_watched
    // says: that setting only decides what goes in, so with it on the set holds
    // the dislikes alone and watched titles stay eligible.
    //
    // `selectionExcludeIds` is enforced at SELECTION: the title is retrieved,
    // scored and stored like any other, and is simply never picked. That is what
    // favorites need. Excluding them at retrieval meant a hearted film had no
    // candidate row, so MovieInsights returned null and its match, discovery and
    // quality bars silently disappeared at the next run -- the user had marked it
    // as something they cared about and got less information about it as a
    // result. There are tens of favorites, not thousands, so scoring them is
    // cheap, and a favorite still spends no recommendation slot.
    let excludeIds: Set<string>
    const selectionExcludeIds = new Set<string>()
    if (includeWatched) {
      // Only exclude disliked movies (not watched ones)
      excludeIds = new Set(dislikedIds)
    } else {
      const { getExpandedWatchedMovieIds, getExpandedFavoritedMovieIds } = await import(
        '../watchedExclusion.js'
      )
      excludeIds = await getExpandedWatchedMovieIds(user.id)
      // Favorites stay taste input and stay scored, but are not offered back as
      // discoveries; see getExpandedFavoritedMovieIds for why this isn't part of
      // "watched".
      const favoritedIds = await getExpandedFavoritedMovieIds(user.id)
      for (const favoritedId of favoritedIds) {
        selectionExcludeIds.add(favoritedId)
      }
      for (const dislikedId of dislikedIds) {
        excludeIds.add(dislikedId)
      }
      logger.info(
        {
          userId: user.id,
          excludeTotal: excludeIds.size,
          favoritedCount: favoritedIds.size,
          dislikedCount: dislikedIds.size,
        },
        `📋 Excluding ${excludeIds.size} movies from retrieval (watched + disliked) and ${selectionExcludeIds.size} from selection only (favorited)`
      )
    }

    // Resolve the space BOTH sides of the coming comparison will be in. A
    // centroid built in one space and items fetched from another is not a
    // degraded ranking, it is a cosine between two different origins -- so this
    // refuses rather than falling back, and the fix is to rebuild the profile.
    const retrievalSpace = resolveEmbeddingSpace(
      profileSpace,
      await isCenteringReady('movie')
    )
    if (!retrievalSpace) {
      logger.warn(
        { userId: user.id, profileSpace },
        '⚠️ Taste profile is mean-centred but the centred column is not usable - rebuild taste profiles'
      )
      await finalizeRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'Taste profile space does not match available embeddings; run rebuild-taste-profiles'
      )
      return { runId, recommendations: [] }
    }

    // The candidates carry the stored unified rating (F-167); compute it for
    // any film not computed yet -- a title synced since the last refresh, or
    // the whole library on the first run after the column arrived -- so this
    // run scores on it rather than on the fallback. One EXISTS check when
    // nothing is pending; never throws.
    await ensureQualityRatings('movie')

    // One taste centroid. Retrieval by several taste clusters was measured
    // and removed (F-206, taste-profile/tasteCentroid.ts).
    const candidates: Candidate[] = await getCandidates(
      tasteProfile,
      excludeIds,
      cfg.maxCandidates,
      scope,
      retrievalSpace
    )

    logger.info(
      { userId: user.id, candidateCount: candidates.length },
      `Found ${candidates.length} candidate movies`
    )

    if (candidates.length === 0) {
      logger.warn(
        { userId: user.id },
        '⚠️ No candidate movies found - may need to sync movies or generate embeddings'
      )
      await finalizeRun(
        runId,
        0,
        0,
        Date.now() - startTime,
        'failed',
        'No candidate movies found (library may need syncing or embedding)'
      )
      return { runId, recommendations: [] }
    }

    // 4. Score and rank candidates
    logger.info({ userId: user.id }, '📈 Scoring and ranking candidates...')
    logger.info(
      {
        weights: {
          similarity: cfg.similarityWeight,
          novelty: cfg.noveltyWeight,
          rating: cfg.ratingWeight,
          diversity: cfg.diversityWeight,
        },
      },
      'Using scoring weights'
    )
    // Genre familiarity is a per-run constant, resolved once from the user's
    // whole history rather than from the 50 favourites the novelty term used to
    // read (see genreFamiliarity.ts).
    //
    // Built and scored even at novelty weight 0 (the movie default since
    // F-205): one query and a few lookups per title, and the stored
    // novelty_score is what lets a later evaluation weigh turning it back on.
    const genreFamiliarity = buildGenreFamiliarity(
      await getWatchedGenreCounts(user.id, 'movie')
    )

    // blendWeights are cfg's, corrected for how much of its range each term
    // actually uses. They are what the blend consumed, so they are what the run
    // records and what the insights panel multiplies back out.
    const { candidates: scoredCandidates, weights: blendWeights } = scoreCandidates(
      candidates,
      genreFamiliarity,
      cfg
    )

    // 4.5 Apply franchise, genre, and custom interest preference adjustments
    logger.info({ userId: user.id }, '🎯 Applying preference adjustments (franchise, genre, custom interests)...')
    let franchiseSignalCount = 0
    let genreSignalCount = 0
    let interestSignalCount = 0
    let eraSignalCount = 0

    // Custom interests are matched against each candidate's own genres and
    // TMDb keywords (recommender/interestMatches.ts), one query per run, so a
    // slot and an affinity both rest on a tag a reader can check rather than
    // on how near the embedded phrase sat. Fails open: any problem here leaves
    // every affinity neutral, exactly as a user with no interests would score.
    let interestIndex: InterestMatchIndex | null = null
    try {
      const customInterests = await getUserCustomInterests(user.id)
      if (customInterests.length > 0) {
        interestIndex = await loadInterestMatchIndex(
          'movie',
          customInterests.map((interest) => ({
            interestId: interest.id,
            interestText: interest.interestText,
            weight: interest.weight,
            embedding: interest.embedding,
            embeddingModel: interest.embeddingModel,
          })),
          candidates.map((candidate) => candidate.id)
        )
      }
    } catch (err) {
      logger.warn({ err, userId: user.id }, 'Custom interest matching failed, continuing without it')
    }

    // Taste twins: a bounded few picks borrowed from viewers whose watch history
    // overlaps this user's far more than chance (recommender/twinAffinity.ts).
    // Same reasoning as the interest slots below -- the signal is sparse, so it
    // earns reserved slots rather than a weight it could never win on. Fails
    // open: no twins means no slots and a pipeline identical to today's.
    let twins: TwinDonor[] = []
    let donorWatched = new Map<string, Set<string>>()
    if (cfg.twinMaxSlots > 0) {
      try {
        const twinIndex =
          options.twinIndex ?? buildTwinIndex(await getTwinPairs('movie'), cfg.twinThresholdK)
        twins = twinIndex.get(user.id) ?? []
        if (twins.length > 0) {
          donorWatched = await getDonorWatchedIds(
            twins.map((twin) => twin.donorId),
            'movie'
          )
        }
      } catch (err) {
        // No half-loaded twins: a twin whose watch list failed to load would
        // otherwise be judged on an empty list and logged as adding nothing.
        twins = []
        donorWatched = new Map()
        logger.warn({ err, userId: user.id }, 'Taste twin lookup failed, continuing without it')
      }
    }

    // Franchise and genre preferences are resolved up front rather than inside
    // the loop. Asking per candidate meant 2-3 sequential round trips for every
    // item in the library -- ~29k per user at a 12.5k-title library, and
    // getGenreAffinity re-issued the byte-identical `WHERE user_id = $1` query
    // every single iteration to get back the same handful of rows. Three
    // queries now, and the loop below is pure CPU.
    // Era affinity joins them: one query for the viewer's decades, one for the
    // library's. Loaded even when the dimension is switched off, because the
    // summary is worth logging either way -- it is two GROUP BYs, and knowing a
    // viewer seeks the 2000s at 1.46x is exactly what tells an admin whether
    // raising the weight is worth doing.
    // The author term's two reads ride along: who made each candidate, and the
    // viewer's record of who made what (shared/authorAffinity.ts, F-202).
    // So does what the viewer's liked films point at (shared/likedLists.ts, F-236).
    const [candidateFranchises, franchiseAffinities, genreWeights, eraAffinities, candidatePeople, authorIndex, liked] =
      await Promise.all([
        getItemFranchises(
          scoredCandidates.map((candidate) => candidate.id),
          'movie'
        ),
        getFranchiseAffinityMap(user.id, 'movie'),
        getUserGenreWeights(user.id),
        loadEraAffinities(user.id),
        cfg.authorWeight > 0
          ? loadCandidatePeople(scoredCandidates.map((candidate) => candidate.id), 'movie')
          : Promise.resolve(new Map<string, string[]>()),
        cfg.authorWeight > 0 ? loadAuthorIndex(user.id, 'movie') : Promise.resolve(new Map()),
        cfg.likedWeight > 0 ? loadLikedSupport(user.id) : null,
      ])
    const genreWeightMap = buildGenreWeightMap(genreWeights)
    const preferenceWeights: PreferenceDimensionWeights = {
      ...DEFAULT_PREFERENCE_DIMENSION_WEIGHTS,
      era: cfg.eraWeight,
    }

    for (const candidate of scoredCandidates) {
      // Franchise affinity: 0 (avoid) - 0.5 (neutral) - 1 (loved)
      const franchiseName = candidateFranchises.get(candidate.id) ?? null
      const franchiseAffinity = franchiseName
        ? franchiseAffinities.get(franchiseName) ?? 0.5
        : 0.5

      // Genre affinity: 0 (avoid) - 0.5 (neutral) - 1 (loved)
      const genreAffinity = genreAffinityFromWeights(genreWeightMap, candidate.genres || [])

      // Custom interest affinity: 0.5 (no match) - 1 (strong match)
      const interestAffinity = interestIndex?.best.get(candidate.id)?.affinity ?? 0.5

      // Decade affinity: 0 (avoids this era) - 0.5 (neutral) - 1 (seeks it out).
      // Neutral for a title with no usable year, which is a gap in our metadata
      // rather than a fact about the viewer.
      const eraAffinity = eraAffinityFor(eraAffinities, candidate.year)

      // Nudge the score toward 1 or 0 based on preference affinities, bounded to [0,1]
      //
      // The pre-nudge value is kept rather than discarded: it is the number the
      // three stored score components actually blend to, so it is what lets the
      // insights panel show this adjustment as a step instead of leaving an
      // unexplained gap between the components and the match.
      const originalScore = candidate.finalScore
      candidate.baseScore = originalScore
      candidate.finalScore = applyPreferenceAdjustment(
        originalScore,
        {
          franchise: franchiseAffinity,
          genre: genreAffinity,
          interest: interestAffinity,
          era: eraAffinity,
        },
        cfg.preferenceStrength,
        preferenceWeights
      )

      if (franchiseAffinity !== 0.5) {
        franchiseSignalCount++
        logger.debug(
          { title: candidate.title, franchiseName, franchiseAffinity: franchiseAffinity.toFixed(2) },
          'Applied franchise preference'
        )
      }
      if (genreAffinity !== 0.5) {
        genreSignalCount++
      }
      if (interestAffinity !== 0.5) {
        interestSignalCount++
        logger.debug(
          { title: candidate.title, interestAffinity: interestAffinity.toFixed(2) },
          'Applied custom interest preference'
        )
      }
      if (eraAffinity !== 0.5) eraSignalCount++
    }

    // The author term, after the nudge so its lift is exactly what the setting
    // says and the panel can show it as its own step. Stored on the candidate,
    // which is what storeCandidates and the explanation writer read.
    const authorMatches = applyAuthorLifts(scoredCandidates, candidatePeople, authorIndex, cfg.authorWeight)
    for (const candidate of scoredCandidates) {
      const match = authorMatches.get(candidate.id)
      if (match) candidate.authorMatch = match
    }

    // Films high on the lists of films the viewer liked. After the author term,
    // as it was measured, and stored beside it.
    const likedMatches = liked
      ? applyLikedLifts(scoredCandidates, liked.support, cfg.likedWeight, liked.likedFilms)
      : new Map()
    for (const candidate of scoredCandidates) {
      const match = likedMatches.get(candidate.id)
      if (match) candidate.likedMatch = match
    }

    // Re-sort after applying preference adjustments
    scoredCandidates.sort((a, b) => b.finalScore - a.finalScore)

    logger.info(
      {
        userId: user.id,
        franchiseSignalCount,
        genreSignalCount,
        interestSignalCount,
        eraSignalCount,
        // Logged whether or not the dimension is switched on: it is what tells
        // an admin whether raising eraWeight would do anything for this viewer.
        eraWeight: cfg.eraWeight,
        era: summarizeEraAffinities(eraAffinities),
        authorWeight: cfg.authorWeight,
        authorPeople: authorIndex.size,
        authorLifted: authorMatches.size,
        likedWeight: cfg.likedWeight,
        likedFilms: liked?.likedFilms ?? 0,
        likedLifted: likedMatches.size,
      },
      `Applied ${franchiseSignalCount} franchise, ${genreSignalCount} genre, ${interestSignalCount} interest, ${eraSignalCount} era preference adjustments`
    )

    // What each scoring term actually contributed to the ordering. A weight only
    // controls influence if the terms it weighs have comparable spread, and
    // nothing verified that -- which is how a novelty term whose entire range
    // was three discrete values came to outweigh similarity while carrying half
    // its configured weight. `influenceAtTop` is the number to read: it asks
    // among the contenders, where `influence` (the whole pool) reads on target
    // while the top is decided differently (F-205).
    logger.info(
      {
        userId: user.id,
        mediaType: 'movie',
        genresKnown: genreFamiliarity.size,
        weights: {
          similarity: cfg.similarityWeight,
          novelty: cfg.noveltyWeight,
          rating: cfg.ratingWeight,
        },
        // What the blend really used. The gap between these and the configured
        // weights above is the correction; `influence` below is computed from
        // these, or it would describe a blend that did not happen.
        effectiveWeights: {
          similarity: blendWeights.similarityWeight,
          novelty: blendWeights.noveltyWeight,
          rating: blendWeights.ratingWeight,
        },
        ...summarizeScoreComponents(scoredCandidates, blendWeights),
      },
      'SCORE-DIAG'
    )

    // Log top candidates
    const top5 = scoredCandidates.slice(0, 5)
    for (const c of top5) {
      logger.info(
        {
          title: c.title,
          year: c.year,
          similarity: c.similarity.toFixed(3),
          novelty: c.novelty.toFixed(3),
          rating: c.ratingScore.toFixed(3),
          finalScore: c.finalScore.toFixed(3),
        },
        `🎯 Top candidate: ${c.title}`
      )
    }

    // 5. Apply diversity boost and select final recommendations
    // The viewer's own diversity setting, else the admin's (loadConfigForUser).
    const effectiveDiversityWeight = cfg.diversityWeight

    logger.info(
      { userId: user.id, targetCount: cfg.selectedCount, diversityWeight: effectiveDiversityWeight },
      '🎲 Applying diversity and selecting final recommendations...'
    )
    // Hand a bounded few of the picks to the user's stated interests. The
    // preference multiplier alone can never surface anything -- it closes at
    // most 11.5% of a candidate's gap to 1.0 (see shared/interestSlots.ts) --
    // so the slots come out of selectedCount rather than trying to out-score
    // the ranking. Zero interests means zero slots and an unchanged pipeline.
    const reservedInterestSlots = computeReservedInterestSlots(
      cfg.selectedCount,
      interestIndex?.byInterest.length ?? 0,
      cfg.interestMaxSlots
    )

    // Everything scored is stored; only this narrower list may be picked. A
    // favorite therefore keeps its candidate row -- and its insights panel --
    // while never spending one of the ~20 slots on a title already found.
    const selectableCandidates =
      selectionExcludeIds.size > 0
        ? scoredCandidates.filter((candidate) => !selectionExcludeIds.has(candidate.movieId))
        : scoredCandidates

    // A twin keeps its slot only when it adds a title the viewer's own ranking
    // would not reach; otherwise the slot goes back to the ranked list (F-209).
    const { kept: contributingTwins, dropped: relabellingTwins } = twinsBeyondOwnRanking(
      selectableCandidates,
      twins,
      donorWatched,
      cfg.selectedCount
    )
    if (relabellingTwins.length > 0) {
      logger.info(
        {
          dropped: relabellingTwins.length,
          kept: contributingTwins.length,
          bestRanks: relabellingTwins.map((d) => d.bestRank),
        },
        "Twin slots handed back to the ranked list: these twins add nothing the viewer's own ranking does not reach"
      )
    }
    // Measured against what interests left behind, so the two slot features can
    // never over-reserve between them however they are configured.
    const reservedTwinSlots = computeReservedTwinSlots(
      cfg.selectedCount - reservedInterestSlots,
      contributingTwins.length,
      cfg.twinMaxSlots
    )

    // Acclaimed titles: the third and last claim on the budget, so it can only
    // ever spend what the other two left. The gate is rating AND vote count --
    // see shared/acclaimedSlots.ts for why a vote count belongs here and
    // nowhere near the score.
    const acclaimedEligible =
      cfg.acclaimedMaxSlots > 0
        ? selectableCandidates.filter((candidate) =>
            isAcclaimed(
              candidate.communityRating,
              candidate.voteCount,
              cfg.acclaimedMinRating,
              cfg.acclaimedMinVotes
            )
          )
        : []

    const reservedAcclaimedSlots = computeReservedAcclaimedSlots(
      cfg.selectedCount - reservedInterestSlots - reservedTwinSlots,
      acclaimedEligible.length,
      cfg.acclaimedMaxSlots
    )

    const { selected } = await applyDiversityAndSelect(
      selectableCandidates,
      cfg.selectedCount - reservedInterestSlots - reservedTwinSlots - reservedAcclaimedSlots,
      effectiveDiversityWeight
    )

    // Fillers carry the same finalScore as everything else: the selector
    // writes its redundancy-penalised ranking to `selectionScore` and leaves
    // finalScore alone, so slot fillers and diversity picks are directly
    // comparable. (It used to overwrite finalScore, which is what made the
    // "% Match" badge report a number that meant something different depending
    // on how the item got picked.)
    const interestFillers = interestIndex
      ? pickInterestSlotFillers(selected, selectableCandidates, interestIndex, reservedInterestSlots)
      : []

    const interestPicks = new Map<string, InterestCandidateMatch>()
    for (const filler of interestFillers) {
      interestPicks.set(filler.candidate.movieId, filler.match)
      logger.info(
        { title: filler.candidate.title, interest: filler.match.interestText },
        `⭐ Reserved slot for interest "${filler.match.interestText}": ${filler.candidate.title}`
      )
    }
    if (reservedInterestSlots > interestFillers.length) {
      logger.info(
        { reserved: reservedInterestSlots, filled: interestFillers.length },
        'Some reserved interest slots had no qualifying match and were left unused'
      )
    }

    // After the interest fillers so their picks are already spoken for: a title
    // must not occupy both an interest slot and a twin slot.
    const twinFillers = pickTwinSlotFillers(
      [...selected, ...interestFillers.map((f) => f.candidate)],
      selectableCandidates,
      contributingTwins,
      donorWatched,
      reservedTwinSlots
    )

    // What each twin pick shows beside it: titles both viewers played, nearest
    // to the pick -- not the rarest ones the pair was matched on, which are an
    // arbitrary slice of a tie and unrelated to the pick (twinNearShared.ts).
    const nearestShared = await findNearestSharedTitles(
      'movie',
      user.id,
      twinFillers.map((filler) => ({
        itemId: filler.candidate.movieId,
        donorId: filler.twin.donorId,
      }))
    )

    const twinPicks = new Map<string, StoredTwinPick>()
    for (const filler of twinFillers) {
      twinPicks.set(filler.candidate.movieId, {
        donorId: filler.twin.donorId,
        affinity: filler.twin.affinity,
        sharedCount: filler.twin.sharedCount,
        ...storedSharedFields(nearestShared?.get(filler.candidate.movieId)),
      })
      logger.info(
        {
          title: filler.candidate.title,
          affinity: filler.twin.affinity,
          shared: filler.twin.sharedCount,
        },
        `👥 Reserved slot for a taste twin: ${filler.candidate.title}`
      )
    }
    if (reservedTwinSlots > twinFillers.length) {
      logger.info(
        { reserved: reservedTwinSlots, filled: twinFillers.length },
        'Some reserved twin slots had no qualifying candidate and were left unused'
      )
    }

    // Last, so anything already spoken for by the ranking, an interest or a
    // twin is not counted twice.
    const acclaimedFillers = pickAcclaimedSlotFillers(
      [...selected, ...interestFillers.map((f) => f.candidate), ...twinFillers.map((f) => f.candidate)],
      acclaimedEligible,
      reservedAcclaimedSlots
    )

    const acclaimedPicks = new Map<string, StoredAcclaimedPick>()
    for (const filler of acclaimedFillers) {
      acclaimedPicks.set(filler.movieId, {
        rating: filler.communityRating ?? 0,
        voteCount: filler.voteCount ?? 0,
      })
      logger.info(
        { title: filler.title, rating: filler.communityRating, votes: filler.voteCount },
        `🏆 Reserved slot for an acclaimed title: ${filler.title}`
      )
    }
    if (reservedAcclaimedSlots > acclaimedFillers.length) {
      logger.info(
        { reserved: reservedAcclaimedSlots, filled: acclaimedFillers.length },
        'Some reserved acclaimed slots had no qualifying candidate and were left unused'
      )
    }

    const selectedWithSlots = [
      ...selected,
      ...interestFillers.map((f) => f.candidate),
      ...twinFillers.map((f) => f.candidate),
      ...acclaimedFillers,
    ]

    const finalSelected = withoutExcludedIds(
      selectedWithSlots.map((candidate) => ({ ...candidate, id: candidate.movieId })),
      excludeIds
    )

    if (finalSelected.length < selectedWithSlots.length) {
      logger.info(
        {
          userId: user.id,
          removed: selectedWithSlots.length - finalSelected.length,
        },
        'Filtered excluded movies from final recommendations (safety net)'
      )
    }

    // Each twin pick's own standing: its rank among the titles that could have
    // been picked (selectableCandidates, finalScore order, favourites already
    // out), against the final list. Stored on twinMatch so the explanation,
    // refresh, checker and banner all read the same numbers.
    for (const [movieId, pick] of twinPicks) {
      pick.ownStanding = ownStandingAt(
        selectableCandidates.findIndex((c) => c.movieId === movieId),
        selectableCandidates.length,
        finalSelected.length
      )
    }

    const finalSelectedRanks = new Map<string, number>()
    finalSelected.forEach((candidate, index) => {
      finalSelectedRanks.set(candidate.movieId, index + 1)
    })

    // Log selected movies
    logger.info(
      { userId: user.id, selectedCount: finalSelected.length },
      `Selected ${finalSelected.length} movies for recommendation:`
    )
    for (let i = 0; i < Math.min(finalSelected.length, 10); i++) {
      const s = finalSelected[i]
      logger.info(
        {
          rank: i + 1,
          title: s.title,
          year: s.year,
          genres: s.genres.join(', '),
          finalScore: s.finalScore.toFixed(3),
        },
        `  ${i + 1}. ${s.title} (${s.year}) - Score: ${s.finalScore.toFixed(3)}`
      )
    }

    // Nothing scores or filters on release year, so whether the picks track the
    // user's era at all is an open question rather than a designed behaviour.
    // Read `unfamiliarShare` against `poolUnfamiliarShare`: the pool is
    // effectively the library's own era mix, so a much smaller share among the
    // picks means the embedding is carrying era implicitly and an explicit term
    // would be redundant. Similar shares mean there is no era signal.
    logger.info(
      {
        userId: user.id,
        mediaType: 'movie',
        ...summarizeEraFit(
          await getWatchedYears(user.id, 'movie'),
          scoredCandidates.map((c) => c.year),
          finalSelected.map((c) => c.year)
        ),
      },
      'ERA-DIAG'
    )

    // 6. Store results
    logger.info({ runId }, '💾 Storing candidates and evidence...')
    await storeCandidates(
      runId,
      scoredCandidates,
      finalSelected,
      finalSelectedRanks,
      interestPicks,
      twinPicks,
      acclaimedPicks
    )
    // Deliberately NOT `watched`: that list is capped at recentWatchLimit
    // (default 50, favourites-first) because it builds a centroid, and reusing
    // it here searched 1.4% of a real viewer's history for the titles the
    // explanation is then built from. See shared/evidencePool.ts. Played films
    // only: evidence is presented as their watch history, and a bookmark is
    // not one (getEvidencePool, F-201).
    const evidencePool = await getEvidencePool(user.id, EVIDENCE_HISTORY_LIMIT, playedFilms)
    await storeEvidence(runId, finalSelected, evidencePool)

    // 6b. Optional: a decision model's verdict on whether that evidence is a
    // real reason. Before the explanations, because the same verdict picks the
    // heading in their prompt; outside the explanation gate, because the
    // insights panel reads it too. Off unless configured, and never throws —
    // every failure leaves the pick on the cosine bar. See judgeEvidence.ts.
    await judgeRunEvidence(runId, 'movie', { shouldCancel: options.shouldCancel })

    // 7. Generate AI explanations for selected recommendations
    //
    // Gated on the same setting that decides whether anyone will ever read them.
    // Without this the run pays for a text-generation call whose only output is
    // a column nothing renders. Turning the setting back on takes effect from
    // the next run: past runs stay unexplained rather than being backfilled.
    let cutShort = false
    if (!(await getEffectiveAiExplanationSetting(user.id))) {
      logger.info({ runId }, '⏭️ AI explanations disabled for this user, skipping generation')
    } else {
      logger.info({ runId }, '🤖 Generating AI explanations...')
      try {
        // Fetch overviews for selected movies
        const movieOverviews = await getMovieOverviews(finalSelected.map((s) => s.movieId))

        // Prepare data for explanation generation
        const moviesForExplanation: MovieForExplanation[] = finalSelected.map((s) => ({
          movieId: s.movieId,
          title: s.title,
          year: s.year,
          genres: s.genres,
          overview: movieOverviews.get(s.movieId) || null,
          similarity: s.similarity,
          normalizedSimilarity: s.normalizedSimilarity,
          // Null when this run gave novelty no weight: the writer must not
          // credit a term the score never read.
          novelty: noveltyForExplanation(s.novelty, blendWeights),
          ratingScore: s.ratingScore,
          // Non-null only for reserved interest slots, so the explanation
          // credits what actually put the film here instead of inventing a
          // watch-history justification for it.
          interestText: interestPicks.get(s.movieId)?.interestText ?? null,
          interestEvidence: interestPicks.get(s.movieId)?.evidence ?? null,
          // Same idea for a borrowed pick: the reason is a like-minded viewer,
          // not the ranking. A flag, never the donor's identity.
          fromTasteTwin: twinPicks.has(s.movieId),
          // What the two of them have both watched. This is the actual reason a
          // borrowed pick is in the list, and without it the model explains the
          // film from the similarity evidence -- which is the ranking that did
          // not choose it.
          twinSharedIds: twinPicks.get(s.movieId)?.sharedIds,
          ownStanding: twinPicks.get(s.movieId)?.ownStanding,
          fromAcclaimed: acclaimedPicks.has(s.movieId),
          // A director the viewer keeps finishing, stated as a fact (F-202).
          authorMatch: s.authorMatch ?? null,
          // The liked films it stands close to, when that is part of why (F-236).
          likedMatch: s.likedMatch ?? null,
        }))

        // Generate explanations using embedding-based evidence
        // The explanations are the only paid part of a run and they go out in
        // batches, so this is the seam where Stop saves real money. A pick whose
        // inputs are unchanged since its last explanation reuses that text
        // (shared/explanationReuse.ts): a regenerate mostly lands on the picks
        // it had before, and rewording them was most of its cost.
        // What a Stop here may leave behind: shared/stoppedRun.ts.
        const stop = explanationStop(
          options.shouldCancel ? await hasCompletedRun(user.id, 'movie') : false,
          options.shouldCancel
        )
        const explanations = await generateExplanations(
          runId,
          user.id,
          moviesForExplanation,
          stop.shouldCancel,
          { reuse: true, playedFilms }
        )
        cutShort = stop.cutShort(explanations.length, finalSelected.length)
        await storeExplanations(runId, user.id, explanations)
        logger.info({ runId, count: explanations.length }, '✅ AI explanations stored')
      } catch (explanationError) {
        // Don't fail the whole run if explanations fail
        logger.warn(
          { runId, error: explanationError },
          '⚠️ Failed to generate explanations, continuing without'
        )
      }
    }

    const duration = Date.now() - startTime
    if (cutShort) {
      await finalizeRun(
        runId,
        scoredCandidates.length,
        finalSelected.length,
        duration,
        'failed',
        STOPPED_RUN_REASON,
        blendWeights
      )
      logger.info({ userId: user.id, runId }, '⏹️ Stopped before the explanations were written; the earlier list stays')
      return { runId, recommendations: [], stopped: true }
    }
    // 'completed' is reserved for a run that actually produced picks, because
    // /api/recommendations serves the newest completed run and nothing else.
    // The early returns above therefore finalize as 'failed' with a reason: a
    // transient condition like a missing embedding model would otherwise write
    // an empty completed run for every user at once and blank every page,
    // while the good picks from last week sat one row further down.
    await finalizeRun(
      runId,
      scoredCandidates.length,
      finalSelected.length,
      duration,
      'completed',
      undefined,
      blendWeights
    )

    // Housekeeping, after this run is safely marked completed so the prefix we
    // keep is guaranteed to include it.
    await pruneOldRecommendationRuns(user.id, 'movie', RECOMMENDATION_RUNS_TO_KEEP)

    logger.info(
      {
        userId: user.id,
        username: user.username,
        candidates: scoredCandidates.length,
        selected: finalSelected.length,
        duration,
      },
      `🎉 Recommendations complete for ${user.username}: ${finalSelected.length} picks in ${duration}ms`
    )

    return { runId, recommendations: finalSelected }
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    logger.error({ userId: user.id, err }, `❌ Recommendation generation failed: ${error}`)
    await finalizeRun(runId, 0, 0, Date.now() - startTime, 'failed', error)
    throw err
  }
}

/**
 * Generate recommendations for all enabled users
 */
/**
 * `skipIfUnchanged` defaults to OFF, and the scheduler opts in.
 *
 * It used to be hardcoded on here, which made the Jobs console Run button --
 * unambiguously someone asking for the work -- silently do nothing for every
 * user whose inputs had not moved. Worse, a skip writes no run row at all, so
 * the operator got a green tick and no change. A code deploy is not one of the
 * gate's signals, so after shipping anything that alters what a run stores,
 * pressing Run was the obvious remedy and was the one thing that could not
 * work.
 *
 * Defaulting off is also the safer direction: an unwanted regeneration costs
 * compute, an unwanted skip costs correctness and says nothing.
 */
export async function generateRecommendationsForAllUsers(
  jobId?: string,
  options: { skipIfUnchanged?: boolean } = {}
): Promise<{
  success: number
  failed: number
  /** Users left alone because no input had changed since their last run */
  skipped: number
  totalRecommendations: number
  jobId: string
}> {
  const actualJobId = jobId || crypto.randomUUID()

  // Initialize job progress
  createJobProgress(actualJobId, 'generate-movie-recommendations', 2)

  try {
    setJobStep(actualJobId, 0, 'Finding enabled users')
    addLog(actualJobId, 'info', '🔍 Finding enabled users...')

    // Recommendations on, and at least one movie library the media server lets
    // them see (recipients.ts).
    const result = { rows: await loadRecommendationRecipients('movies') }

    const totalUsers = result.rows.length

    if (totalUsers === 0) {
      addLog(actualJobId, 'warn', '⚠️ No enabled users found')
      completeJob(actualJobId, { success: 0, failed: 0, skipped: 0, totalRecommendations: 0 })
      return { success: 0, failed: 0, skipped: 0, totalRecommendations: 0, jobId: actualJobId }
    }

    addLog(actualJobId, 'info', `👥 Found ${totalUsers} enabled user(s)`)
    setJobStep(actualJobId, 1, 'Generating recommendations', totalUsers)

    let success = 0
    let failed = 0
    let skipped = 0
    let totalRecommendations = 0

    const twinIndex = await buildBatchTwinIndex()

    // Cancellation is cooperative -- cancelJob only sets the status and files
    // the job_runs row, so a loop that never asks keeps running to completion.
    // This one is minutes long and every user costs a batch of paid
    // explanation calls, which is how a cancelled run came to keep scoring
    // alongside its own replacement.
    const shouldCancel = () => isJobCancelled(actualJobId)
    let cancelled = false

    for (let i = 0; i < result.rows.length; i++) {
      if (shouldCancel()) {
        cancelled = true
        addLog(actualJobId, 'warn', `⏹️ Cancelled after ${i} of ${totalUsers} user(s)`)
        break
      }

      const user = result.rows[i]

      try {
        addLog(actualJobId, 'info', `🎬 Generating recommendations for ${user.username}...`)

        const recResult = await generateRecommendationsForUser(
          {
            id: user.id,
            username: user.username,
            providerUserId: user.provider_user_id,
            maxParentalRating: user.max_parental_rating,
            scope: user.scope,
          },
          {},
          // The scheduled sweep is the one caller that should do nothing when
          // nothing changed; every manual path is someone asking for work.
          { skipIfUnchanged: options.skipIfUnchanged ?? false, twinIndex, shouldCancel }
        )

        if (recResult.skipped) {
          skipped++
          addLog(actualJobId, 'info', `⏭️ ${user.username}: no new activity, keeping existing picks`)
        } else if (recResult.stopped) {
          addLog(actualJobId, 'info', `⏹️ ${user.username}: stopped before the explanations were written, keeping existing picks`)
        } else {
          success++
          totalRecommendations += recResult.recommendations.length
          addLog(
            actualJobId,
            'info',
            `✅ Generated ${recResult.recommendations.length} recommendations for ${user.username}`
          )
        }
        updateJobProgress(
          actualJobId,
          i + 1,
          totalUsers,
          `${success}/${totalUsers} users (${totalRecommendations} recommendations, ${skipped} unchanged)`
        )
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Unknown error'
        logger.error({ err, userId: user.id }, 'Failed to generate recommendations')
        addLog(actualJobId, 'error', `❌ Failed for ${user.username}: ${errorMsg}`)
        failed++
        updateJobProgress(
          actualJobId,
          i + 1,
          totalUsers,
          `${success}/${totalUsers} users (${failed} failed)`
        )
      }
    }

    const finalResult = { success, failed, skipped, totalRecommendations, jobId: actualJobId }

    if (cancelled) {
      addLog(
        actualJobId,
        'warn',
        `⏹️ Stopped early: ${success} of ${totalUsers} user(s) done, ${totalRecommendations} recommendations kept`
      )
    } else if (failed > 0) {
      addLog(
        actualJobId,
        'warn',
        `⚠️ Completed with ${failed} failure(s): ${success} succeeded, ${failed} failed, ${skipped} unchanged, ${totalRecommendations} total recommendations`
      )
    } else {
      addLog(actualJobId, 'info', `🎉 All ${success + skipped} user(s) processed successfully! ${totalRecommendations} total recommendations, ${skipped} left unchanged`)
    }

    // A cancelled run must not complete over itself: cancelJob has already
    // filed the job_runs row, and completing on top of a terminal status is
    // ignored with a warning.
    if (!cancelled) completeJob(actualJobId, finalResult)
    return finalResult
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    addLog(actualJobId, 'error', `❌ Job failed: ${error}`)
    failJob(actualJobId, error)
    throw err
  }
}

/**
 * Clear and rebuild recommendations for all users (admin function)
 */
export async function clearAndRebuildAllRecommendations(existingJobId?: string): Promise<{
  cleared: number
  success: number
  failed: number
  jobId: string
}> {
  const jobId = existingJobId || randomUUID()
  createJobProgress(jobId, 'full-reset-movie-recommendations', 3)

  try {
    // Step 1: Count existing
    setJobStep(jobId, 0, 'Counting existing recommendations')
    const countResult = await queryOne<{ count: string }>(
      'SELECT COUNT(*) FROM recommendation_runs'
    )
    const existingCount = parseInt(countResult?.count || '0', 10)
    addLog(jobId, 'info', `📊 Found ${existingCount} existing recommendation runs`)

    // Step 2: Clear all
    setJobStep(jobId, 1, 'Clearing all recommendations')
    addLog(jobId, 'info', '🗑️ Clearing all recommendation data...')
    await clearAllRecommendations()
    addLog(jobId, 'info', '✅ All recommendations cleared')

    // Step 3: Regenerate for all users
    setJobStep(jobId, 2, 'Regenerating recommendations')
    // The same population as the scheduled job: without it the reset generates
    // movie recommendations for people who cannot see a movie library.
    const users = await loadRecommendationRecipients('movies')
    addLog(jobId, 'info', `👥 Regenerating for ${users.length} enabled user(s)`)

    let success = 0
    let failed = 0

    const twinIndex = await buildBatchTwinIndex()

    // Cancellation is cooperative -- cancelJob only sets the status and files
    // the job_runs row, so a loop that never asks keeps running to completion.
    // This one is minutes long and every user costs a batch of paid
    // explanation calls, which is how a cancelled run came to keep scoring
    // alongside its own replacement.
    const shouldCancel = () => isJobCancelled(jobId)
    let cancelled = false

    for (let i = 0; i < users.length; i++) {
      if (shouldCancel()) {
        cancelled = true
        addLog(jobId, 'warn', `⏹️ Cancelled after ${i} of ${users.length} user(s)`)
        break
      }

      const user = users[i]
      updateJobProgress(jobId, i, users.length, user.username)

      try {
        addLog(jobId, 'info', `🧠 Generating for ${user.username}...`)
        await generateRecommendationsForUser(
          {
            id: user.id,
            username: user.username,
            providerUserId: user.provider_user_id,
            maxParentalRating: user.max_parental_rating,
            scope: user.scope,
          },
          {},
          { twinIndex, shouldCancel }
        )
        success++
        addLog(jobId, 'info', `✅ Done: ${user.username}`)
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Unknown error'
        addLog(jobId, 'error', `❌ ${user.username}: ${error}`)
        failed++
      }
    }

    if (!cancelled) updateJobProgress(jobId, users.length, users.length)
    const finalResult = { cleared: existingCount, success, failed, jobId }
    // A cancelled run must not complete over itself: cancelJob has already
    // filed the job_runs row, and completing on top of a terminal status is
    // ignored with a warning.
    if (!cancelled) completeJob(jobId, finalResult)
    return finalResult
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    addLog(jobId, 'error', `❌ Job failed: ${error}`)
    failJob(jobId, error)
    throw err
  }
}

/**
 * Regenerate recommendations for a single user (user-initiated).
 *
 * Nothing is cleared first. The page serves the newest COMPLETED run, so the
 * new run replaces the old list the moment it completes, and until then the
 * viewer keeps the list they had. Clearing first (as this did) blanked the
 * page for the minutes a run takes, and a run that failed left nothing at
 * all, which is exactly what keeping failed runs out of 'completed' exists to
 * prevent. Old runs are pruned by the run itself (pruneOldRecommendationRuns),
 * and reused explanations live in their own table, so the clear removed
 * nothing a regeneration needed gone.
 */
export async function regenerateUserRecommendations(userId: string): Promise<RegenerateResult> {
  // Get user info
  const user = await queryOne<{
    id: string
    username: string
    provider_user_id: string
    max_parental_rating: number | null
  }>('SELECT id, username, provider_user_id, max_parental_rating FROM users WHERE id = $1', [
    userId,
  ])

  if (!user) {
    throw new Error('User not found')
  }

  logger.info({ userId, username: user.username }, '🔄 User-initiated recommendation regeneration')

  const result = await generateRecommendationsForUser({
    id: user.id,
    username: user.username,
    providerUserId: user.provider_user_id,
    maxParentalRating: user.max_parental_rating,
  })

  if (!result.runId) {
    // This path never opts into the activity gate, so a null run id means the
    // account cannot see any movie library. Said plainly rather than widened, so
    // the caller's contract stays a plain string.
    throw new Error('This account has no movie library to recommend from')
  }

  return {
    runId: result.runId,
    count: result.recommendations.length,
    failure: await readRunFailure(result.runId),
  }
}
