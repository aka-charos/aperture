/**
 * Movie Recommendations Handlers
 */

import type { FastifyInstance } from 'fastify'
import { query, queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import {
  regenerateUserRecommendations,
  getEffectiveAiExplanationSetting,
  refreshExplanations,
  refreshExplanationForPick,
  evidenceSupportsCause,
  NOVELTY_ALIEN_FLOOR,
  blendWeightShares,
  noveltyCounted,
  NOVELTY_PEAK,
  type ExplanationMediaType,
} from '@aperture/core'
import { recommendationSchemas } from '../schemas.js'
import { resolveTwinDonor, resolveTwinShared, twinCameClose, twinLedByOwnTaste } from '../../../lib/twinShared.js'
import { publicScoreBreakdown } from '../../../lib/scoreBreakdown.js'
import { resolveAuthorMatch } from '../../../lib/authorMatch.js'
import { resolveLikedMatch } from '../../../lib/likedMatch.js'
import { withInterestEvidenceOnRead } from '../../../lib/interestEvidenceOnRead.js'
import { RATING_SCALE_EXAMPLES, qualityBasisField } from '../../../lib/qualityRating.js'
import type { MovieRecommendationCandidate, RecommendationRun } from '../types.js'
import { regenerationKey, regenerations, replyToRegenerate } from '../regenerations.js'
import {
  WATCH_HISTORY_TASTE_SQL,
  binderFor,
  displayRatingSql,
  getLibraryScopeForUser,
  libraryScopeSql,
} from '@aperture/core'

export async function registerMovieHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/recommendations/:userId
   * Get user's latest movie recommendations
   */
  fastify.get<{ Params: { userId: string }; Querystring: { runId?: string } }>(
    '/api/recommendations/:userId',
    { preHandler: requireAuth, schema: recommendationSchemas.getMovieRecommendations },
    async (request, reply) => {
      const { userId } = request.params
      const { runId } = request.query
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      let run: RecommendationRun | null

      if (runId) {
        run = await queryOne<RecommendationRun>(
          `SELECT * FROM recommendation_runs WHERE id = $1 AND user_id = $2`,
          [runId, userId]
        )
      } else {
        run = await queryOne<RecommendationRun>(
          `SELECT * FROM recommendation_runs
           WHERE user_id = $1 AND status = 'completed' AND media_type = 'movie'
           ORDER BY created_at DESC
           LIMIT 1`,
          [userId]
        )
      }

      if (!run) {
        return reply.send({
          run: null,
          recommendations: [],
          message: 'No recommendations found',
        })
      }

      // What this account may open NOW (lib/libraryScope.ts): the run can predate
      // a change to their library permission. Resolved for the account whose
      // picks these are, so an admin reading someone else's sees what they would.
      const pickParams: unknown[] = [run.id]
      const inScope = libraryScopeSql(await getLibraryScopeForUser(userId), 'm', binderFor(pickParams))

      const candidates = await query<MovieRecommendationCandidate>(
        `SELECT rc.*,
                json_build_object(
                  'id', m.id,
                  'title', m.title,
                  'year', m.year,
                  'poster_url', m.poster_url,
                  'genres', m.genres,
                  'community_rating', ${displayRatingSql('m')},
                  'overview', m.overview,
                  'runtime_minutes', m.runtime_minutes,
                  'tmdb_id', m.tmdb_id
                ) as movie
         FROM recommendation_candidates rc
         JOIN movies m ON m.id = rc.movie_id
         WHERE rc.run_id = $1 
           AND rc.is_selected = true
           AND rc.movie_id IS NOT NULL
           AND ${inScope}
         ORDER BY rc.selected_rank ASC NULLS LAST`,
        pickParams
      )

      return reply.send({
        run,
        // The twin donor's id stays on the server (lib/scoreBreakdown.ts).
        recommendations: candidates.rows.map((row) => ({
          ...row,
          score_breakdown: publicScoreBreakdown(row.score_breakdown),
        })),
      })
    }
  )

  /**
   * POST /api/recommendations/:userId/regenerate
   * Start regenerating movie recommendations for a user; answers 202 and the
   * page polls the GET below (regenerations.ts). `?sync=true` waits instead.
   */
  fastify.post<{ Params: { userId: string }; Querystring: { sync?: 'true' | 'false' } }>(
    '/api/recommendations/:userId/regenerate',
    { preHandler: requireAuth, schema: recommendationSchemas.regenerateMovieRecommendations },
    async (request, reply) => {
      const { userId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      return replyToRegenerate(reply, {
        userId,
        mediaType: 'movie',
        sync: request.query.sync === 'true',
        log: fastify.log,
        regenerate: regenerateUserRecommendations,
        doneMessage: 'Recommendations regenerated successfully',
      })
    }
  )

  /**
   * GET /api/recommendations/:userId/regenerate
   * How the user's movie regeneration is going: idle, running, done or failed.
   */
  fastify.get<{ Params: { userId: string } }>(
    '/api/recommendations/:userId/regenerate',
    { preHandler: requireAuth, schema: recommendationSchemas.getMovieRegeneration },
    async (request, reply) => {
      const { userId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      return reply.send(regenerations.get(regenerationKey(userId, 'movie')))
    }
  )

  /**
   * POST /api/recommendations/:userId/explanations
   *
   * Rewrite the AI explanations on the user's current recommendations without
   * re-scoring. Lives on the movie handler but covers both media types, the
   * same way the job does — the explanation pass is not media-specific, and
   * splitting it in two would mean two round trips to change one setting's
   * output.
   */
  fastify.post<{ Params: { userId: string }; Body: { mediaType?: ExplanationMediaType } }>(
    '/api/recommendations/:userId/explanations',
    { preHandler: requireAuth, schema: recommendationSchemas.refreshExplanations },
    async (request, reply) => {
      const { userId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      const mediaType = request.body?.mediaType

      try {
        const result = await refreshExplanations({
          userId,
          mediaTypes: mediaType ? [mediaType] : undefined,
        })
        return reply.send({
          message: 'Explanations refreshed',
          runs: result.runs,
          explanations: result.explanations,
          skipped: result.skipped,
          failed: result.failed,
        })
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Unknown error'
        fastify.log.error({ err, userId }, 'Failed to refresh explanations')
        return reply.status(500).send({ error: `Failed to refresh explanations: ${error}` })
      }
    }
  )

  /**
   * POST /api/recommendations/:userId/:mediaType/:itemId/explanation
   *
   * Rewrite the explanation of ONE pick. The route above (and the job behind
   * it) rewrites every pick, which is paid model calls for twenty titles to
   * repair one — this is a single call. Same permission as the route above:
   * the viewer for their own picks, or an admin. Covers both media types for
   * the same reason that route does.
   */
  fastify.post<{ Params: { userId: string; mediaType: ExplanationMediaType; itemId: string } }>(
    '/api/recommendations/:userId/:mediaType/:itemId/explanation',
    { preHandler: requireAuth, schema: recommendationSchemas.refreshPickExplanation },
    async (request, reply) => {
      const { userId, mediaType, itemId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      try {
        const result = await refreshExplanationForPick(userId, mediaType, itemId)
        if (result.status === 'disabled') {
          return reply.status(409).send({ error: 'AI explanations are switched off for this user' })
        }
        if (result.status === 'not-a-pick') {
          return reply.status(404).send({ error: 'This title is not one of the current picks' })
        }
        return reply.send({ status: result.status })
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Unknown error'
        fastify.log.error({ err, userId, mediaType, itemId }, 'Failed to refresh one explanation')
        return reply.status(500).send({ error: `Failed to refresh the explanation: ${error}` })
      }
    }
  )

  /**
   * GET /api/recommendations/:userId/movie/:movieId/insights
   * Get detailed AI recommendation insights for a specific movie
   */
  fastify.get<{ Params: { userId: string; movieId: string } }>(
    '/api/recommendations/:userId/movie/:movieId/insights',
    { preHandler: requireAuth, schema: recommendationSchemas.getMovieInsights },
    async (request, reply) => {
      const { userId, movieId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      // candidate_count is how large a pool this run scored, which is the
      // denominator that makes a rank mean anything ("#340 of 12,451"). Read
      // from the run rather than counted here: the pipeline already recorded
      // what it scored, and that stays true after old runs are thinned.
      // NUMERIC columns arrive as strings, and the weights are nullable for runs
      // predating migration 0147 — see the conversion below, where a null must
      // stay null rather than becoming a confident 0.
      const latestRun = await queryOne<{
        id: string
        candidate_count: number
        similarity_weight: string | null
        novelty_weight: string | null
        rating_weight: string | null
      }>(
        `SELECT id, candidate_count, similarity_weight, novelty_weight, rating_weight
           FROM recommendation_runs
         WHERE user_id = $1 AND status = 'completed' AND media_type = 'movie'
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      )

      if (!latestRun) {
        return reply.send({
          isRecommended: false,
          message: 'No recommendations generated yet',
        })
      }

      // The multipliers this run blended with, as shares that sum to 1.
      //
      // Mapping null to undefined rather than letting Number() see it is the
      // whole correctness of this: Number(null) is 0, not NaN, so three nulls
      // would total zero, take blendWeightShares' equal-thirds branch, and
      // render a confident "33% / 33% / 33%" for a run whose weights were never
      // recorded. Absent has to stay absent.
      const runWeight = (value: string | null) => (value != null ? Number(value) : undefined)
      const runBlendWeights = {
        similarityWeight: runWeight(latestRun.similarity_weight),
        noveltyWeight: runWeight(latestRun.novelty_weight),
        ratingWeight: runWeight(latestRun.rating_weight),
      }
      const scoreWeights = blendWeightShares(runBlendWeights)

      const candidate = await queryOne<{
        id: string
        rank: number
        is_selected: boolean
        final_score: number
        similarity_score: number | null
        normalized_similarity: number | null
        novelty_score: number | null
        rating_score: number | null
        scored_rating: number | string | null
        diversity_score: number | null
        base_score: number | null
        score_breakdown: Record<string, unknown>
        ai_explanation: string | null
      }>(
        `SELECT rc.id, rc.rank, rc.is_selected, rc.final_score,
                rc.similarity_score, rc.normalized_similarity, rc.novelty_score,
                rc.rating_score, rc.scored_rating, rc.diversity_score, rc.base_score,
                rc.score_breakdown, rc.ai_explanation
         FROM recommendation_candidates rc
         WHERE rc.run_id = $1 AND rc.movie_id = $2`,
        [latestRun.id, movieId]
      )

      if (!candidate) {
        return reply.send({
          isRecommended: false,
          message: 'This movie was not considered in your recommendations',
        })
      }

      const evidence = await query<{
        id: string
        similar_movie_id: string
        similarity: number
        evidence_type: string
        judged_connection: number | null
        similar_movie: {
          id: string
          title: string
          year: number | null
          poster_url: string | null
          genres: string[]
        }
      }>(
        `SELECT re.id, re.similar_movie_id, re.similarity, re.evidence_type, re.judged_connection,
                json_build_object(
                  'id', m.id,
                  'title', m.title,
                  'year', m.year,
                  'poster_url', m.poster_url,
                  'genres', m.genres
                ) as similar_movie
         FROM recommendation_evidence re
         JOIN movies m ON m.id = re.similar_movie_id
         WHERE re.candidate_id = $1
         ORDER BY re.similarity DESC
         LIMIT 10`,
        [candidate.id]
      )

      // For a twin pick: films both viewers watched, nearest to this one first
      // (core recommender/twinNearShared.ts), each with the raw cosine the run
      // stored, so the panel can merge them into the evidence row and mark
      // which ones the twin watched too. Empty for older runs, whose stored
      // titles were the rarest shared ones and unrelated to the pick.
      //
      // Resolved on read rather than stored as names, so a re-matched or
      // renamed film can't leave a stale title frozen in the run's JSONB.
      //
      // Who the twin is goes only to a reader connected to them: connection
      // already shows each person the other's whole history, so the name tells
      // them nothing that is not theirs to see. Decided for the account whose
      // picks these are, like everything else here.
      //
      // The two lookups and the genre query below are independent.
      const [twinShared, twinDonor, tasteInsights, authorMatch, likedMatch] = await Promise.all([
        resolveTwinShared(candidate.score_breakdown, 'movies'),
        resolveTwinDonor(candidate.score_breakdown, userId),
        query<{
          genre: string
          watch_count: number
        }>(
          // Taste predicate, not played: this is the viewer's genre affinity,
          // and a favorite is deliberate taste evidence — the same reading
          // taste-profile/builder.ts uses to build the vector this panel explains.
          `SELECT unnest(m.genres) as genre, COUNT(*) as watch_count
           FROM watch_history wh
           JOIN movies m ON m.id = wh.movie_id
           WHERE wh.user_id = $1 AND ${WATCH_HISTORY_TASTE_SQL}
           GROUP BY unnest(m.genres)
           ORDER BY watch_count DESC
           LIMIT 10`,
          [userId]
        ),
        resolveAuthorMatch(candidate.score_breakdown, 'movie'),
        resolveLikedMatch(candidate.score_breakdown),
      ])

      // keywords too: an older interest pick has its evidence checked on read.
      // The rating columns feed qualityBasis. Read as the title page reads them:
      // the shown rating aliased as community_rating (displayRatingSql) beside
      // the stored pair, which storedQualityRating resolves the same way.
      const movie = await queryOne<{
        genres: string[]
        keywords: string[] | null
        quality_rating: string | null
        quality_rating_sources: string[] | null
        community_rating: string | null
      }>(
        `SELECT m.genres, m.keywords, m.quality_rating, m.quality_rating_sources,
                ${displayRatingSql('m')} AS community_rating
           FROM movies m WHERE m.id = $1`,
        [movieId]
      )

      const userGenres = new Set(tasteInsights.rows.map((t) => t.genre))
      const movieGenres = movie?.genres || []
      const matchingGenres = movieGenres.filter((g) => userGenres.has(g))
      const newGenres = movieGenres.filter((g) => !userGenres.has(g))

      // Withheld unless the target user's effective setting allows it, so the
      // toggle governs this surface the same way it governs the NFO plot. Note
      // it is the target's setting, not the viewing admin's.
      const aiExplanation = (await getEffectiveAiExplanationSetting(userId))
        ? candidate.ai_explanation
        : null

      return reply.send({
        isRecommended: true,
        aiExplanation,
        isSelected: candidate.is_selected,
        rank: candidate.rank,
        totalCandidates: latestRun.candidate_count,
        scores: {
          final: Number(candidate.final_score),
          // Explicit null checks, not truthiness: these columns are NUMERIC and
          // pg hands them back as strings, so a stored 0 arrives as '0.0000'
          // and passes a truthy test. That is how a candidate the diversity
          // selector never looked at came to render a confident "Variety 0%".
          similarity: candidate.similarity_score != null ? Number(candidate.similarity_score) : null,
          // The value the blend consumed, as opposed to the raw cosine above.
          // NULL on runs predating migration 0141, which is what the panel
          // branches on to decide whether it can show the arithmetic at all.
          normalizedSimilarity:
            candidate.normalized_similarity != null
              ? Number(candidate.normalized_similarity)
              : null,
          novelty: candidate.novelty_score != null ? Number(candidate.novelty_score) : null,
          rating: candidate.rating_score != null ? Number(candidate.rating_score) : null,
          diversity: candidate.diversity_score != null ? Number(candidate.diversity_score) : null,
          // The blend before franchise/genre/interest preferences moved it.
          base: candidate.base_score != null ? Number(candidate.base_score) : null,
        },
        // The achievable range of each component, so the client can draw a bar
        // that means something without duplicating core's constants. Novelty is
        // the one that matters: its curve floors at NOVELTY_ALIEN_FLOOR, so a
        // bar drawn on 0-100 can never leave its bottom half and an "empty"
        // discovery score renders as nearly half full.
        scoreScales: {
          novelty: { min: NOVELTY_ALIEN_FLOOR, max: NOVELTY_PEAK },
          // Worked examples of the Quality curve for the tooltip.
          rating: RATING_SCALE_EXAMPLES,
        },
        // Which rating the Quality score was computed from, and whether that is
        // still the title's rating (lib/qualityRating.ts). Absent when there is
        // no score or no title row.
        ...qualityBasisField(candidate, movie),
        // How much of the match each component carried. Null for runs written
        // before 0147, which is what the panel branches on to decide whether it
        // can state the arithmetic — the same rule it applies to base.
        scoreWeights,
        // Whether novelty had any part in this run's blend (F-205), decided by
        // the rule the explanation writer uses, so the panel drops its
        // Discovery bar exactly when the explanation drops novelty.
        noveltyCounted: noveltyCounted(runBlendWeights),
        scoreBreakdown: withInterestEvidenceOnRead(publicScoreBreakdown(candidate.score_breakdown), movie),
        twinShared,
        // A director/creator the viewer keeps finishing, and the lift it gave
        // (lib/authorMatch.ts). Absent without a tie.
        ...authorMatch,
        // The liked films it stands close to, and that lift (lib/likedMatch.ts).
        ...likedMatch,
        // Absent, never null, unless the twin is a visible connection.
        ...(twinDonor ? { twinDonor } : {}),
        // Decided server-side: whether this twin pick nearly made the list on
        // its own score. Absent when not a twin pick or the run stored no standing.
        ...twinCameClose(candidate.score_breakdown),
        ...twinLedByOwnTaste(candidate.score_breakdown),
        // The decision-model verdict stays server-side: it is an input to the
        // boolean below, not something the panel should reason about.
        evidence: evidence.rows.map(({ judged_connection: _judged, ...row }) => row),
        // Whether the evidence below is close enough to be called the reason.
        // The rows are the three nearest titles in this viewer's history with
        // no floor applied, so a viewer whose history holds nothing near the
        // pick still gets three of them -- see evidenceSupportsCause, which
        // reads an optional decision-model verdict when one was stored and the
        // cosine bar (hasCausalEvidence) otherwise. Sent as a
        // decided boolean rather than a threshold because the number is a raw
        // cosine tied to the embedding that produced it, and the web app never
        // imports @aperture/core.
        evidenceSupportsCause: evidenceSupportsCause(
          evidence.rows.map((row) => ({
            similarity: row.similarity,
            judgedConnection: row.judged_connection,
          }))
        ),
        genreAnalysis: {
          movieGenres,
          matchingGenres,
          newGenres,
          userTopGenres: tasteInsights.rows.slice(0, 5),
        },
      })
    }
  )
}
