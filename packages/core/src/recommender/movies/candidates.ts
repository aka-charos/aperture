import { createChildLogger } from '../../lib/logger.js'
import { query } from '../../lib/db.js'
import { numericOrNull } from '../../lib/numeric.js'
import {
  binderFor,
  libraryScopeSql,
  loadConfiguredLibraries,
  resolveLibraryScope,
  type LibraryScope,
} from '../../lib/libraryScope.js'
import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../../lib/ai-provider.js'
import type { Candidate } from '../types.js'
import { embeddingColumnFor, type EmbeddingSpace } from '../centering.js'
import { withoutExcludedIds } from '../watchedExclusion.js'

const logger = createChildLogger('recommender-candidates')

/**
 * What a caller that passed no viewer scope is limited to: the libraries the
 * operator enabled, no parental ceiling -- exactly what this query applied to
 * everyone before viewer scope existed.
 */
async function operatorScope(): Promise<LibraryScope> {
  return resolveLibraryScope({
    libraries: await loadConfiguredLibraries(),
    userLibraryIds: null,
    maxParentalRating: null,
  })
}

/**
 * The pgvector ANN query for the viewer's taste profile, minus the excluded
 * ids. This exact `ORDER BY <=> LIMIT` shape is what lets Postgres use the
 * HNSW index on the embedding table.
 *
 * `excludeIds` always applies. There is deliberately no include-watched switch
 * here: that setting changes what the pipeline puts in the set (dislikes only,
 * rather than watched + dislikes), and a switch at this level also let disliked
 * titles through.
 */
export async function getCandidates(
  tasteProfile: number[],
  /** Never returned. Only the pipeline decides what belongs in it. */
  excludeIds: Set<string>,
  limit: number,
  /** What this viewer may be shown; null limits to the operator's libraries only. */
  scope: LibraryScope | null = null,
  /**
   * Must match the space `tasteProfile` was built in. Defaults to 'raw' so a
   * caller that has not thought about it gets today's behaviour rather than a
   * cross-space comparison; the pipeline resolves it explicitly through
   * resolveEmbeddingSpace and refuses the run if the two cannot be reconciled.
   */
  space: EmbeddingSpace = 'raw'
): Promise<Candidate[]> {
  const modelId = await getActiveEmbeddingModelId()
  if (!modelId) {
    logger.warn('No embedding model configured for candidate generation')
    return []
  }

  const tableName = await getActiveEmbeddingTableName('embeddings')
  // The column holding the vectors to compare against. Resolved from the SPACE
  // THE VIEWER'S STORED PROFILE WAS BUILT IN, never decided here -- see
  // recommender/centering.ts. A raw centroid against centred items is a
  // confident ranking between two different origins.
  const embeddingColumn = embeddingColumnFor(space)
  const vectorStr = `[${tasteProfile.join(',')}]`

  // Fetch enough that the filter below still leaves `limit` rows.
  const queryLimit = limit + excludeIds.size

  // Use pgvector to find similar movies, filtered by the viewer's scope (the
  // libraries the media server lets them see and the operator enabled, and their
  // parental rating) and by model.
  const params: unknown[] = [vectorStr, queryLimit, modelId]
  const inScope = libraryScopeSql(scope ?? (await operatorScope()), 'm', binderFor(params))
  const result = await query<{
    id: string
    title: string
    year: number | null
    genres: string[]
    /** NUMERIC: node-pg hands it over as text ('8.80'). */
    community_rating: string | number | null
    quality_rating: number | null
    quality_rating_sources: string[] | null
    imdb_vote_count: number | null
    similarity: number
  }>(
    `SELECT m.id, m.title, m.year, m.genres, m.community_rating, m.imdb_vote_count,
            m.quality_rating::float8 AS quality_rating, m.quality_rating_sources,
            1 - (e.${embeddingColumn} <=> $1::halfvec) as similarity
     FROM ${tableName} e
     JOIN movies m ON m.id = e.movie_id
     WHERE e.model = $3 AND ${inScope}
     ORDER BY e.${embeddingColumn} <=> $1::halfvec
     LIMIT $2`,
    params
  )

  return withoutExcludedIds(result.rows, excludeIds).slice(0, limit).map((row) => ({
    movieId: row.id,
    id: row.id, // Alias for shared selection algorithm
    title: row.title,
    year: row.year,
    genres: row.genres || [],
    // NUMERIC arrives as text. Read raw, the acclaimed gate's Number.isFinite
    // failed on every title, so the slot never fired (F-203).
    communityRating: numericOrNull(row.community_rating),
    qualityRating: row.quality_rating,
    qualityRatingSources: row.quality_rating_sources,
    voteCount: row.imdb_vote_count,
    similarity: row.similarity,
    // Filled in by scoreCandidates, which needs the whole pool to set the scale.
    normalizedSimilarity: 0,
    novelty: 0,
    ratingScore: 0,
    diversityScore: 0,
    diversityBoost: 0,
    finalScore: 0,
  }))
}
