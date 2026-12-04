/**
 * Series Recommendations Handlers
 */

import type { FastifyInstance } from 'fastify'
import { query, queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import {
  regenerateUserSeriesRecommendations,
  getEffectiveAiExplanationSetting,
  evidenceSupportsCause,
  NOVELTY_ALIEN_FLOOR,
  blendWeightShares,
  noveltyCounted,
  NOVELTY_PEAK,
} from '@aperture/core'
import { recommendationSchemas } from '../schemas.js'
import { resolveTwinDonor, resolveTwinShared, twinCameClose, twinLedByOwnTaste } from '../../../lib/twinShared.js'
import { publicScoreBreakdown } from '../../../lib/scoreBreakdown.js'
import { resolveAuthorMatch } from '../../../lib/authorMatch.js'
import { withInterestEvidenceOnRead } from '../../../lib/interestEvidenceOnRead.js'
import { RATING_SCALE_EXAMPLES, qualityBasisField } from '../../../lib/qualityRating.js'
import type { SeriesRecommendationCandidate, RecommendationRun } from '../types.js'
import { regenerationKey, regenerations, replyToRegenerate } from '../regenerations.js'
import {
  WATCH_HISTORY_TASTE_SQL,
  binderFor,
  displayRatingSql,
  getLibraryScopeForUser,
  libraryScopeSql,
} from '@aperture/core'

export async function registerSeriesHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/recommendations/:userId/series
   * Get user's latest series recommendations
   */
  fastify.get<{ Params: { userId: string }; Querystring: { runId?: string } }>(
    '/api/recommendations/:userId/series',
    { preHandler: requireAuth, schema: recommendationSchemas.getSeriesRecommendations },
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
           WHERE user_id = $1 AND status = 'completed' AND media_type = 'series'
           ORDER BY created_at DESC
           LIMIT 1`,
          [userId]
        )
      }

      if (!run) {
        return reply.send({
          run: null,
          recommendations: [],
          message: 'No series recommendations found',
        })
      }

      // What this account may open NOW (lib/libraryScope.ts): the run can predate
      // a change to their library permission. Resolved for the account whose
      // picks these are, so an admin reading someone else's sees what they would.
      const pickParams: unknown[] = [run.id]
      const inScope = libraryScopeSql(await getLibraryScopeForUser(userId), 's', binderFor(pickParams))

      const candidates = await query<SeriesRecommendationCandidate>(
        `SELECT rc.*,
                json_build_object(
                  'id', s.id,
                  'title', s.title,
                  'year', s.year,
                  'poster_url', s.poster_url,
                  'genres', s.genres,
                  'community_rating', ${displayRatingSql('s')},
                  'overview', s.overview,
                  'total_seasons', s.total_seasons,
                  'total_episodes', s.total_episodes,
                  'tmdb_id', s.tmdb_id
                ) as series
         FROM recommendation_candidates rc
         JOIN series s ON s.id = rc.series_id
         WHERE rc.run_id = $1 
           AND rc.is_selected = true
           AND rc.series_id IS NOT NULL
           AND ${inScope}
         ORDER BY rc.selected_rank ASC`,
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
   * POST /api/recommendations/:userId/series/regenerate
   * Start regenerating series recommendations for a user; answers 202 and the
   * page polls the GET below (regenerations.ts). `?sync=true` waits instead.
   */
  fastify.post<{ Params: { userId: string }; Querystring: { sync?: 'true' | 'false' } }>(
    '/api/recommendations/:userId/series/regenerate',
    { preHandler: requireAuth, schema: recommendationSchemas.regenerateSeriesRecommendations },
    async (request, reply) => {
      const { userId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      return replyToRegenerate(reply, {
        userId,
        mediaType: 'series',
        sync: request.query.sync === 'true',
        log: fastify.log,
        regenerate: regenerateUserSeriesRecommendations,
        doneMessage: 'Series recommendations regenerated successfully',
      })
    }
  )

  /**
   * GET /api/recommendations/:userId/series/regenerate
   * How the user's series regeneration is going: idle, running, done or failed.
   */
  fastify.get<{ Params: { userId: string } }>(
    '/api/recommendations/:userId/series/regenerate',
    { preHandler: requireAuth, schema: recommendationSchemas.getSeriesRegeneration },
    async (request, reply) => {
      const { userId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      return reply.send(regenerations.get(regenerationKey(userId, 'series')))
    }
  )

  /**
   * GET /api/recommendations/:userId/series/:seriesId/insights
   * Get detailed AI recommendation insights for a specific series
   */
  fastify.get<{ Params: { userId: string; seriesId: string } }>(
    '/api/recommendations/:userId/series/:seriesId/insights',
    { preHandler: requireAuth, schema: recommendationSchemas.getSeriesInsights },
    async (request, reply) => {
      const { userId, seriesId } = request.params
      const currentUser = request.user as SessionUser

      if (userId !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      // See the movie handler: the denominator behind "#340 of 512", read off
      // the run rather than counted, so it survives old runs being thinned.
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
         WHERE user_id = $1 AND status = 'completed' AND media_type = 'series'
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      )

      if (!latestRun) {
        return reply.send({
          isRecommended: false,
          message: 'No series recommendations generated yet',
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
         WHERE rc.run_id = $1 AND rc.series_id = $2`,
        [latestRun.id, seriesId]
      )

      if (!candidate) {
        return reply.send({
          isRecommended: false,
          message: 'This series was not considered in your recommendations',
        })
      }

      const evidence = await query<{
        id: string
        similar_series_id: string
        similarity: number
        evidence_type: string
        judged_connection: number | null
        similar_series: {
          id: string
          title: string
          year: number | null
          poster_url: string | null
          genres: string[]
        }
      }>(
        `SELECT re.id, re.similar_series_id, re.similarity, re.evidence_type, re.judged_connection,
                json_build_object(
                  'id', s.id,
                  'title', s.title,
                  'year', s.year,
                  'poster_url', s.poster_url,
                  'genres', s.genres
                ) as similar_series
         FROM recommendation_evidence re
         JOIN series s ON s.id = re.similar_series_id
         WHERE re.candidate_id = $1 AND re.similar_series_id IS NOT NULL
         ORDER BY re.similarity DESC
         LIMIT 10`,
        [candidate.id]
      )

      // For a twin pick: shows both viewers watched, nearest to this one, each
      // with the similarity the run stored, so the panel merges them into the
      // evidence row. The twin's name goes only to a connected reader. Mirrors
      // the movie handler, including running the three lookups together;
      // see lib/twinShared.ts.
      const [twinShared, twinDonor, tasteInsights, authorMatch] = await Promise.all([
        resolveTwinShared(candidate.score_breakdown, 'series'),
        resolveTwinDonor(candidate.score_breakdown, userId),
        query<{
          genre: string
          watch_count: number
        }>(
          // Taste predicate, mirroring the movie handler: a favorite is taste
          // evidence, which is what this panel's genre affinity is measuring.
          `SELECT unnest(s.genres) as genre, COUNT(DISTINCT s.id) as watch_count
           FROM watch_history wh
           JOIN episodes e ON e.id = wh.episode_id
           JOIN series s ON s.id = e.series_id
           WHERE wh.user_id = $1 AND wh.media_type = 'episode'
             AND ${WATCH_HISTORY_TASTE_SQL}
           GROUP BY unnest(s.genres)
           ORDER BY watch_count DESC
           LIMIT 10`,
          [userId]
        ),
        resolveAuthorMatch(candidate.score_breakdown, 'series'),
      ])

      // keywords too: an older interest pick has its evidence checked on read.
      // The rating columns feed qualityBasis. Read as the title page reads them:
      // the shown rating aliased as community_rating (displayRatingSql) beside
      // the stored pair, which storedQualityRating resolves the same way.
      const targetSeries = await queryOne<{
        genres: string[]
        keywords: string[] | null
        quality_rating: string | null
        quality_rating_sources: string[] | null
        community_rating: string | null
      }>(
        `SELECT s.genres, s.keywords, s.quality_rating, s.quality_rating_sources,
                ${displayRatingSql('s')} AS community_rating
           FROM series s WHERE s.id = $1`,
        [seriesId]
      )

      const userGenres = new Set(tasteInsights.rows.map((t) => t.genre))
      const seriesGenres = targetSeries?.genres || []
      const matchingGenres = seriesGenres.filter((g) => userGenres.has(g))
      const newGenres = seriesGenres.filter((g) => !userGenres.has(g))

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
          // Explicit null checks, not truthiness — see the movie handler: these
          // are NUMERIC columns that pg returns as strings, so a stored 0 is
          // truthy and renders as a measured 0% rather than "n/a".
          similarity: candidate.similarity_score != null ? Number(candidate.similarity_score) : null,
          // See the movie handler: this is what the blend consumed, the raw
          // cosine above is not, and NULL means the run predates 0141.
          normalizedSimilarity:
            candidate.normalized_similarity != null
              ? Number(candidate.normalized_similarity)
              : null,
          novelty: candidate.novelty_score != null ? Number(candidate.novelty_score) : null,
          rating: candidate.rating_score != null ? Number(candidate.rating_score) : null,
          diversity: candidate.diversity_score != null ? Number(candidate.diversity_score) : null,
          base: candidate.base_score != null ? Number(candidate.base_score) : null,
        },
        scoreScales: {
          novelty: { min: NOVELTY_ALIEN_FLOOR, max: NOVELTY_PEAK },
          // Worked examples of the Quality curve for the tooltip.
          rating: RATING_SCALE_EXAMPLES,
        },
        // See the movie handler.
        ...qualityBasisField(candidate, targetSeries),
        // How much of the match each component carried. Null for runs written
        // before 0147, which is what the panel branches on to decide whether it
        // can state the arithmetic — the same rule it applies to base.
        scoreWeights,
        // Whether novelty had any part in this run's blend (F-205), decided by
        // the rule the explanation writer uses, so the panel drops its
        // Discovery bar exactly when the explanation drops novelty.
        noveltyCounted: noveltyCounted(runBlendWeights),
        scoreBreakdown: withInterestEvidenceOnRead(publicScoreBreakdown(candidate.score_breakdown), targetSeries),
        twinShared,
        // A director/creator the viewer keeps finishing, and the lift it gave
        // (lib/authorMatch.ts). Absent without a tie.
        ...authorMatch,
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
          mediaGenres: seriesGenres,
          matchingGenres,
          newGenres,
          userTopGenres: tasteInsights.rows.slice(0, 5),
        },
      })
    }
  )
}
