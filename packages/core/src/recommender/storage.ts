import { query, queryOne } from '../lib/db.js'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../lib/ai-provider.js'
import type { Candidate, WatchedMovie } from './types.js'
import type { BlendWeights } from './shared/scoring.js'
import { inputCountsSql, outputCountsSql } from './gateCounts.js'
import { withRunCounts } from './runCountsFallback.js'
import type { TWIN_SHARED_ORDER_NEAREST } from './twinNearShared.js'
import { twinLeadsWithOwnTaste, type OwnStanding } from './shared/explanationPrompt.js'
import type { InterestEvidence } from './shared/interestEvidence.js'
import { filmEvidenceKind } from './shared/evidenceKind.js'

/**
 * Store recommendation candidates using bulk INSERT
 * OPTIMIZED: Uses unnest() for single query instead of N individual INSERTs
 */
/**
 * A reserved-slot pick, recorded on the candidate's score_breakdown so it's
 * possible to tell after the fact which recommendations came from a stated
 * interest rather than from the ranking. Lives in the existing JSONB column,
 * so no migration is needed.
 */
export interface StoredInterestPick {
  interestId: string
  interestText: string
  /**
   * The genres/keywords on the title that say the interest
   * (shared/interestEvidence.ts). Runs from before it hold a
   * `weightedSimilarity` instead: embedding nearness to the phrase, which is
   * not evidence the title is what the viewer asked for.
   */
  evidence: InterestEvidence | null
}

/**
 * A pick borrowed from a taste twin, recorded the same way and for the same
 * reason. Holds the donor's *id* and never their name: the insights panel says
 * "someone with taste like yours", so resolving an identity is not something
 * the read path should be able to do by accident.
 */
export interface StoredTwinPick {
  donorId: string
  affinity: number
  sharedCount: number
  /**
   * Titles both viewers played, nearest to the pick first (twinNearShared.ts).
   * Stored as ids and resolved to titles on read, so a renamed or re-matched
   * film cannot leave a stale name frozen in JSONB.
   *
   * Runs written before `sharedOrder` existed hold the RAREST shared titles
   * here instead, which is why the order is stored beside them.
   */
  sharedIds?: string[]
  /**
   * Raw cosine of each shared title to the pick, aligned with `sharedIds`.
   * Stored rather than recomputed on read so the panel compares it with the
   * evidence rows of the same run, in the same embedding set.
   */
  sharedSimilarities?: number[]
  /** How `sharedIds` was chosen; absent on older runs (rarest-first). */
  sharedOrder?: typeof TWIN_SHARED_ORDER_NEAREST
  /**
   * Where the pick ranked on its own score among the titles that could have
   * been picked (shared/explanationPrompt.ts `OwnStanding`). Stored so every
   * reader — the writer, the refresh, the checker, the banner — uses the same
   * numbers. Absent on older runs.
   */
  ownStanding?: OwnStanding
}

/**
 * The fields of a stored twin pick beyond donor, affinity and count, as
 * written into score_breakdown.twinMatch. One copy for both pipelines.
 */
export function twinMatchExtras(pick: StoredTwinPick): Record<string, unknown> {
  return {
    ...(pick.sharedIds?.length
      ? {
          sharedIds: pick.sharedIds,
          ...(pick.sharedSimilarities?.length ? { sharedSimilarities: pick.sharedSimilarities } : {}),
          ...(pick.sharedOrder ? { sharedOrder: pick.sharedOrder } : {}),
        }
      : {}),
    ...(pick.ownStanding ? { ownStanding: pick.ownStanding } : {}),
    // The writer leads with the viewer's own taste here (F-203); stamped so
    // the checker, the panel and judging read what the writer was told.
    ...(twinLeadsWithOwnTaste({ fromTasteTwin: true, ownStanding: pick.ownStanding }) ? { ownTasteLeads: true } : {}),
  }
}

/**
 * A pick reserved for a widely-acclaimed title. Rating and vote count are the
 * two facts the gate was satisfied by, and they are what the insights panel and
 * the explanation prompt need to say WHY without inventing a taste connection
 * the ranking never made.
 */
export interface StoredAcclaimedPick {
  rating: number
  voteCount: number
}

/** One prepared row per scored candidate, ready for the bulk INSERT. */
export interface PreparedCandidateRow {
  movieId: string
  rank: number
  isSelected: boolean
  selectedRank: number | null
  finalScore: number
  /**
   * Raw cosine, kept absolute. Comparable between items but NOT with the other
   * score columns, which is why the blend reads normalizedSimilarity instead.
   */
  similarity: number
  /**
   * What the blend actually consumed: `similarity` rescaled against this run's
   * candidate pool. Persisted because a reader showing the raw cosine beside
   * novelty and rating is showing a number on a different scale from the two it
   * sits next to, and from the total it is supposed to explain.
   */
  normalizedSimilarity: number
  novelty: number
  ratingScore: number
  /** The rating ratingScore was computed from; null when the title had none. */
  scoredRating: number | null
  /** null when the diversity selector never looked at this candidate. */
  diversityScore: number | null
  /** The blend before preference affinities moved it. See BaseCandidate. */
  baseScore: number | null
  /** null unless it carries something no column already holds. */
  scoreBreakdown: string | null
}

/**
 * Diversity is measured *relative to what has already been chosen*, so it only
 * exists for candidates the selector actually walked. Two kinds of row never
 * get that far: the thousands that were scored but not picked, and the reserved
 * slot fillers, which are appended after applyDiversityAndSelect has returned.
 *
 * Both kept the 0 they were initialised with, and storing that 0 made the
 * insights panel render a confident "Variety 0%" -- a measurement-looking
 * number for something never measured, on precisely the picks whose whole point
 * is that the ranking did not choose them. selectionScore is the existing mark
 * the selector leaves on everything it ranked, so it decides here too.
 *
 * The column is nullable already; the read path renders null as "n/a".
 */
function measuredDiversity(candidate: Candidate): number | null {
  return candidate.selectionScore !== undefined ? candidate.diversityScore : null
}

/**
 * Shape every scored candidate into a storable row.
 *
 * Pure and exported so the parts a silent regression would hide can be pinned
 * by tests: that nothing is dropped, that ranks stay dense and 1-based, that a
 * selected pick can never go missing, and which rows carry a score_breakdown.
 */
export function buildCandidateRows(
  allCandidates: Candidate[],
  selected: Candidate[],
  selectedRanks?: Map<string, number>,
  interestPicks?: Map<string, StoredInterestPick>,
  twinPicks?: Map<string, StoredTwinPick>,
  acclaimedPicks?: Map<string, StoredAcclaimedPick>
): PreparedCandidateRow[] {
  const selectedIds = new Set(selected.map((s) => s.movieId))

  // Every scored candidate is stored, which is what the series pipeline has
  // always done. Movies kept `allCandidates.slice(0, 100)` and discarded the
  // rest, so the insights panel could only ever explain about a hundred titles
  // per user: every other film was scored and then immediately forgotten, and
  // browsing one reported it had never been considered. See
  // pruneOldRecommendationRuns for what stops this growing without bound.
  const storedIds = new Set(allCandidates.map((c) => c.movieId))

  // Defensive, and almost always empty now the list is complete. A pick
  // missing from this table vanishes from /api/recommendations, which reads
  // the picks back out of it -- worth one Set to make impossible.
  const orphanedPicks = selected.filter((s) => !storedIds.has(s.movieId))

  return [...allCandidates, ...orphanedPicks].map((c, i) => {
    const isSelected = selectedIds.has(c.movieId)
    const interestPick = interestPicks?.get(c.movieId)
    const twinPick = twinPicks?.get(c.movieId)
    const acclaimedPick = acclaimedPicks?.get(c.movieId)

    // Only what no column already holds. similarity, novelty, rating and
    // diversity each have their own column, so copying them into JSONB as well
    // was harmless on a hundred rows and is not on twelve thousand. Matches
    // the series pipeline, which has always left this null for ordinary rows.
    const extras = {
      // The diversity-blended number the selector actually ranked by. Kept out
      // of final_score so that column stays one comparable scale for every
      // row; present only on selected candidates.
      ...(c.selectionScore !== undefined ? { selectionScore: c.selectionScore } : {}),
      ...(interestPick
        ? {
            interestMatch: {
              interestId: interestPick.interestId,
              interestText: interestPick.interestText,
              ...(interestPick.evidence ? { evidence: interestPick.evidence } : {}),
            },
          }
        : {}),
      ...(twinPick
        ? {
            twinMatch: {
              donorId: twinPick.donorId,
              affinity: twinPick.affinity,
              sharedCount: twinPick.sharedCount,
              ...twinMatchExtras(twinPick),
            },
          }
        : {}),
      ...(acclaimedPick
        ? {
            acclaimedMatch: {
              rating: acclaimedPick.rating,
              voteCount: acclaimedPick.voteCount,
            },
          }
        : {}),
      // The author term's tie and lift: base_score and final_score alone cannot
      // say which part of the gap between them was the director.
      ...(c.authorMatch ? { authorMatch: c.authorMatch } : {}),
      // The same for the liked-titles term, applied after it.
      ...(c.likedMatch ? { likedMatch: c.likedMatch } : {}),
    }

    return {
      movieId: c.movieId,
      rank: i + 1,
      isSelected,
      selectedRank: isSelected ? (selectedRanks?.get(c.movieId) ?? null) : null,
      finalScore: c.finalScore,
      similarity: c.similarity,
      normalizedSimilarity: c.normalizedSimilarity,
      novelty: c.novelty,
      ratingScore: c.ratingScore,
      scoredRating: c.scoredRating ?? null,
      diversityScore: measuredDiversity(c),
      // Undefined only if the preference pass never ran, which cannot happen in
      // the pipeline but keeps this pure function total for its tests.
      baseScore: c.baseScore ?? null,
      scoreBreakdown: Object.keys(extras).length > 0 ? JSON.stringify(extras) : null,
    }
  })
}

export async function storeCandidates(
  runId: string,
  allCandidates: Candidate[],
  selected: Candidate[],
  selectedRanks?: Map<string, number>,
  interestPicks?: Map<string, StoredInterestPick>,
  twinPicks?: Map<string, StoredTwinPick>,
  acclaimedPicks?: Map<string, StoredAcclaimedPick>
): Promise<void> {
  const data = buildCandidateRows(
    allCandidates,
    selected,
    selectedRanks,
    interestPicks,
    twinPicks,
    acclaimedPicks
  )

  if (data.length === 0) return

  // One statement per run was fine while this stored a hundred rows. The pool
  // is now the user's whole unwatched library, so an unbounded statement would
  // serialise tens of thousands of rows across ten arrays on the wire at once.
  // Chunking keeps that bounded without giving up the unnest bulk insert.
  const CHUNK_SIZE = 5000

  for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
    const chunk = data.slice(offset, offset + CHUNK_SIZE)

    await query(
      `INSERT INTO recommendation_candidates
       (run_id, movie_id, rank, is_selected, selected_rank, final_score, similarity_score, normalized_similarity, novelty_score, rating_score, scored_rating, diversity_score, base_score, score_breakdown)
       SELECT $1, movie_id, rank, is_selected, selected_rank, final_score, similarity_score, normalized_similarity, novelty_score, rating_score, scored_rating, diversity_score, base_score,
              -- qualified: score_breakdown is also the name of the target column,
              -- and t. leaves nothing resting on scoping rules. NULL for every
              -- row that carries nothing a column doesn't already hold, which is
              -- almost all of them; the column itself is NOT NULL.
              COALESCE(t.score_breakdown, '{}'::jsonb)
       FROM unnest(
         $2::uuid[], $3::int[], $4::boolean[], $5::int[], $6::real[],
         $7::real[], $8::real[], $9::real[], $10::real[], $11::real[], $12::real[], $13::jsonb[],
         $14::float8[]
       ) AS t(movie_id, rank, is_selected, selected_rank, final_score, similarity_score, normalized_similarity, novelty_score, rating_score, diversity_score, base_score, score_breakdown, scored_rating)`,
      [
        runId,
        chunk.map((d) => d.movieId),
        chunk.map((d) => d.rank),
        chunk.map((d) => d.isSelected),
        chunk.map((d) => d.selectedRank),
        chunk.map((d) => d.finalScore),
        chunk.map((d) => d.similarity),
        chunk.map((d) => d.normalizedSimilarity),
        chunk.map((d) => d.novelty),
        chunk.map((d) => d.ratingScore),
        chunk.map((d) => d.diversityScore),
        chunk.map((d) => d.baseScore),
        chunk.map((d) => d.scoreBreakdown),
        chunk.map((d) => d.scoredRating),
      ]
    )
  }
}

/**
 * Store recommendation evidence
 * OPTIMIZED: Uses a single query to find all evidence, then bulk INSERT
 */
export async function storeEvidence(
  runId: string,
  selected: Candidate[],
  watched: WatchedMovie[]
): Promise<void> {
  if (selected.length === 0 || watched.length === 0) return

  // Get candidate IDs
  const candidateResult = await query<{ id: string; movie_id: string }>(
    `SELECT id, movie_id FROM recommendation_candidates WHERE run_id = $1 AND is_selected = true`,
    [runId]
  )

  const candidateMap = new Map(candidateResult.rows.map((r) => [r.movie_id, r.id]))

  // Create a map of watched movies for fast lookup
  const watchedMap = new Map(watched.map((w) => [w.movieId, w]))
  const watchedIds = watched.map((w) => w.movieId)

  // Get active embedding model
  const modelId = await getActiveEmbeddingModelId()
  if (!modelId) {
    // Skip evidence storage if no embedding model configured
    return
  }

  // Get the embedding table name
  const tableName = await getActiveEmbeddingTableName('embeddings')

  // Get all evidence in a single query using LATERAL join
  // This finds the top 3 similar watched movies for each selected movie in one query
  //
  // The self-match exclusion is load-bearing: a title can sit in both sets at
  // once (favorites are taste input), and without it the pick matched itself at
  // cosine 1.0, took the top slot of only three, and told the explanation model
  // -- which is instructed to use this data and not invent connections -- that
  // the film's closest relative in the user's history was itself.
  const selectedIds = selected.map((s) => s.movieId)
  const evidenceResult = await query<{
    selected_movie_id: string
    similar_movie_id: string
    similarity: number
  }>(
    `SELECT selected_movie_id, similar_movie_id, similarity
     FROM unnest($1::uuid[]) AS sel(selected_movie_id)
     CROSS JOIN LATERAL (
       SELECT e2.movie_id as similar_movie_id, 
              1 - (e2.embedding <=> e1.embedding) as similarity
       FROM ${tableName} e1
       JOIN ${tableName} e2 ON e2.movie_id = ANY($2) AND e2.model = $3
         AND e2.movie_id <> sel.selected_movie_id
       WHERE e1.movie_id = sel.selected_movie_id AND e1.model = $3
       ORDER BY e2.embedding <=> e1.embedding
       LIMIT 3
     ) AS evidence`,
    [selectedIds, watchedIds, modelId]
  )

  if (evidenceResult.rows.length === 0) return

  // Prepare bulk insert data
  const evidenceToInsert: {
    candidateId: string
    similarMovieId: string
    similarity: number
    evidenceType: string
  }[] = []

  for (const ev of evidenceResult.rows) {
    const candidateId = candidateMap.get(ev.selected_movie_id)
    if (!candidateId) continue

    // "Rewatched" only at the rewatch rule, never at two plays (evidenceKind.ts).
    const evidenceType = filmEvidenceKind(watchedMap.get(ev.similar_movie_id))

    evidenceToInsert.push({
      candidateId,
      similarMovieId: ev.similar_movie_id,
      similarity: ev.similarity,
      evidenceType,
    })
  }

  // Bulk INSERT all evidence records
  if (evidenceToInsert.length > 0) {
    await query(
      `INSERT INTO recommendation_evidence (candidate_id, similar_movie_id, similarity, evidence_type)
       SELECT candidate_id, similar_movie_id, similarity, evidence_type
       FROM unnest($1::uuid[], $2::uuid[], $3::real[], $4::text[])
         AS t(candidate_id, similar_movie_id, similarity, evidence_type)`,
      [
        evidenceToInsert.map((e) => e.candidateId),
        evidenceToInsert.map((e) => e.similarMovieId),
        evidenceToInsert.map((e) => e.similarity),
        evidenceToInsert.map((e) => e.evidenceType),
      ]
    )
  }
}

/**
 * `weights` records the blend this run actually used, so the insights panel can
 * show the reader the multipliers rather than asking them to take 63% on faith.
 *
 * It has to come from the run rather than from current config for two separate
 * reasons, either of which alone would be enough: weights are resolved per user
 * by loadConfigForUser, and an admin can move a slider at any time. Reading
 * today's global config against a stored run would repeat exactly the mistake
 * migration 0141 fixed -- showing a number beside a score it did not produce.
 *
 * Optional, and NULL on the failure paths, which never produced picks to
 * explain. The panel treats absent weights the way it treats an absent
 * base_score: it omits the arithmetic rather than implying one it cannot show.
 */
export async function finalizeRun(
  runId: string,
  candidateCount: number,
  selectedCount: number,
  durationMs: number,
  status: 'completed' | 'failed',
  errorMessage?: string,
  weights?: BlendWeights
): Promise<void> {
  await withRunCounts((withCounts) =>
    query(
      `UPDATE recommendation_runs
       SET candidate_count = $2, selected_count = $3, duration_ms = $4, status = $5, error_message = $6, completed_at = NOW(),
           similarity_weight = $7, novelty_weight = $8, rating_weight = $9
           ${withCounts ? `, output_counts = ${outputCountsSql('$1')}` : ''}
       WHERE id = $1`,
      [
        runId,
        candidateCount,
        selectedCount,
        durationMs,
        status,
        errorMessage || null,
        weights?.similarityWeight ?? null,
        weights?.noveltyWeight ?? null,
        weights?.ratingWeight ?? null,
      ]
    )
  )
}

export async function createRecommendationRun(userId: string): Promise<string> {
  // input_counts in the same statement that fixes created_at: see gateCounts.ts.
  const run = await withRunCounts((withCounts) =>
    queryOne<{ id: string }>(
      `INSERT INTO recommendation_runs (user_id, run_type, status, media_type${withCounts ? ', input_counts' : ''})
       VALUES ($1, 'scheduled', 'running', 'movie'${withCounts ? `, ${inputCountsSql('movie', '$1')}` : ''})
       RETURNING id`,
      [userId]
    )
  )

  if (!run) {
    throw new Error('Failed to create recommendation run')
  }

  return run.id
}

/**
 * Clear one user's MOVIE recommendation data, and nothing else.
 *
 * Scoped two ways, both of which used to be wrong. It must not touch series
 * runs: the movie Regenerate button calls this, and an unfiltered delete
 * emptied the series tab as a side effect of asking for new films. And it must
 * not touch `user_preferences`, which is not a recommendation table at all --
 * that one row holds both Watcher Identities (`taste_synopsis` and
 * `series_taste_synopsis`), the user's excluded libraries and per-user
 * algorithm settings in `settings`, `include_watched`, `dislike_behavior`,
 * their preferred/excluded genres and their similarity-graph preferences. So a
 * single press of Regenerate silently reset all of it, and the identities read
 * as "never generated" days later with nothing in the logs.
 *
 * The comment it deleted under -- "clear taste profile" -- has not been true
 * for a long time: the taste profile lives in `user_taste_profiles` and is
 * rebuilt by `getUserTasteProfile`, while `taste_embedding` and
 * `series_taste_embedding` on this row are dead leftovers: no reader since
 * F-106, no writer since F-156 (each run's write stamped the row and defeated
 * the activity gate). The delete cleared nothing a regenerate
 * needed cleared; its entire effect was collateral.
 *
 * Candidates and evidence go with the runs by `ON DELETE CASCADE` (0013), the
 * same way `clearUserSeriesRecommendations` relies on it.
 */
export async function clearUserRecommendations(userId: string): Promise<void> {
  await query(`DELETE FROM recommendation_runs WHERE user_id = $1 AND media_type = 'movie'`, [
    userId,
  ])
}

/** What a person-initiated regeneration produced (both media types). */
export interface RegenerateResult {
  runId: string
  /** Picks the new run stored; 0 when it failed. */
  count: number
  /**
   * Why the run produced no list (its stored error), or null when it completed.
   * A run that fails early is finalized 'failed' and returns no picks rather
   * than throwing, so without this a caller reported it as "0 new picks".
   */
  failure: string | null
}

/** Whether the viewer has a list of this kind already: the page serves the newest completed run. */
export async function hasCompletedRun(userId: string, mediaType: 'movie' | 'series'): Promise<boolean> {
  const row = await queryOne<{ found: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM recommendation_runs
        WHERE user_id = $1 AND media_type = $2 AND status = 'completed'
     ) AS found`,
    [userId, mediaType]
  )
  return row?.found === true
}

/** The stored outcome of one run: null when it completed, else its reason. */
export async function readRunFailure(runId: string): Promise<string | null> {
  const run = await queryOne<{ status: string; error_message: string | null }>(
    `SELECT status, error_message FROM recommendation_runs WHERE id = $1`,
    [runId]
  )
  if (run?.status === 'completed') return null
  return run?.error_message ?? 'The run did not complete'
}

/**
 * Clear every user's movie recommendation data (the full-reset job).
 *
 * Movie-scoped and preferences-preserving for the same reasons as
 * `clearUserRecommendations`, and mirroring `clearAllSeriesRecommendations`:
 * the series full reset has always cleared series runs alone, so the movie one
 * blanking series runs and every user's identity and settings besides was the
 * asymmetric half.
 */
export async function clearAllRecommendations(): Promise<void> {
  await query(`DELETE FROM recommendation_runs WHERE media_type = 'movie'`)
}

export async function getMovieOverviews(movieIds: string[]): Promise<Map<string, string>> {
  if (movieIds.length === 0) return new Map()

  const result = await query<{ id: string; overview: string | null }>(
    `SELECT id, overview FROM movies WHERE id = ANY($1)`,
    [movieIds]
  )

  const map = new Map<string, string>()
  for (const row of result.rows) {
    if (row.overview) {
      map.set(row.id, row.overview)
    }
  }
  return map
}

