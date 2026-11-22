import { createChildLogger } from '../../lib/logger.js'
import { query } from '../../lib/db.js'
import { getMovieEmbeddings } from './embeddings.js'
import { averageEmbeddings } from '../shared/index.js'
import { WATCH_HISTORY_PLAYED_SQL, WATCH_HISTORY_TASTE_SQL } from '../watchedExclusion.js'
import { BOOKMARK_WEIGHT, isFilmRewatch, settledFavoriteIds } from '../../taste-profile/favoriteStanding.js'
import { isDislikedRating, LIKED_RATING_MIN, DISLIKED_MOVIE_IDS_SQL } from '../ratingBands.js'
import type { WatchedMovie } from '../types.js'

const logger = createChildLogger('recommender-taste')

export interface UserRating {
  movieId: string
  rating: number
}

export async function getUserMovieRatings(userId: string): Promise<Map<string, number>> {
  const result = await query<{ movie_id: string; rating: number }>(
    `SELECT movie_id, rating FROM user_ratings WHERE user_id = $1 AND movie_id IS NOT NULL`,
    [userId]
  )
  return new Map(result.rows.map((r) => [r.movie_id, r.rating]))
}

export async function getDislikedMovieIds(userId: string): Promise<Set<string>> {
  // Movies rated 1-3, and any other library copy of them
  const result = await query<{ id: string }>(DISLIKED_MOVIE_IDS_SQL, [userId])
  return new Set(result.rows.map((r) => r.id))
}

/**
 * getPlayedFilms' answer, or the promise of it, shared by the readers of one
 * run so the whole played history is read once (fallback centroid, evidence
 * pool, the explanation writer's viewer block).
 */
export type PlayedFilms = WatchedMovie[] | Promise<WatchedMovie[]>

/**
 * Every film the viewer PLAYED, with `isFavorite` meaning a SETTLED favourite
 * (taste-profile/favoriteStanding.ts). Narrow rows on purpose: callers sort and
 * cut, and the settled test needs the whole played history, since "titles
 * played since" counted inside a top-N list comes out too low (F-201).
 */
export async function getPlayedFilms(userId: string, now: number = Date.now()): Promise<WatchedMovie[]> {
  const result = await query<{
    movie_id: string
    last_played_at: Date | null
    play_count: number
    is_favorite: boolean
  }>(
    `SELECT wh.movie_id, wh.last_played_at, wh.play_count, wh.is_favorite
     FROM watch_history wh
     WHERE wh.user_id = $1
       AND wh.movie_id IS NOT NULL
       AND ${WATCH_HISTORY_PLAYED_SQL}`,
    [userId]
  )

  const settled = settledFavoriteIds(
    result.rows.map((row) => ({
      id: row.movie_id,
      isFavorite: row.is_favorite === true,
      played: true,
      rewatched: isFilmRewatch(row.play_count),
      lastPlayedAt: row.last_played_at,
    })),
    now
  )

  return result.rows.map((row) => ({
    movieId: row.movie_id,
    lastPlayedAt: row.last_played_at,
    playCount: row.play_count,
    isFavorite: settled.has(row.movie_id),
    played: true,
  }))
}

/**
 * Settled favourites first, then most played, then most recent; ends on the
 * id so the order is total (the explanation viewer block is part of each
 * explanation's reuse fingerprint).
 */
export function byFavoriteThenPlays(a: WatchedMovie, b: WatchedMovie): number {
  return (
    Number(b.isFavorite) - Number(a.isFavorite) ||
    b.playCount - a.playCount ||
    (b.lastPlayedAt?.getTime() ?? 0) - (a.lastPlayedAt?.getTime() ?? 0) ||
    (a.movieId < b.movieId ? -1 : a.movieId > b.movieId ? 1 : 0)
  )
}

/**
 * The taste population (`played OR is_favorite`) for the legacy fallback
 * centroid, favourites first. `isFavorite` is a SETTLED favourite and
 * `played: false` marks a bookmark, so the fallback weighs them by the same
 * rule as the builder (F-201). Settled is decided over the whole played
 * history (getPlayedFilms), not over this LIMITed list.
 */
export async function getWatchHistory(
  userId: string,
  limit: number,
  /** The run's one read of getPlayedFilms, when the caller already has it. */
  playedFilms?: PlayedFilms
): Promise<WatchedMovie[]> {
  // Get ALL watch history up to limit, using a smarter ordering:
  // - Watched films first, favourites first among them; bookmarks after
  // - Then by a combination of play count and recency
  // This ensures we capture the full breadth of user's taste
  const result = await query<{
    movie_id: string
    last_played_at: Date | null
    play_count: number
    is_favorite: boolean
    played: boolean
  }>(
    `SELECT movie_id, last_played_at, play_count, is_favorite, played
     FROM watch_history wh
     WHERE wh.user_id = $1
       AND wh.movie_id IS NOT NULL
       AND (${WATCH_HISTORY_TASTE_SQL})
     ORDER BY
       -- Watched films before bookmarks: favourites-first alone let a viewer's
       -- unplayed favourites fill the whole LIMIT, so the centroid held no film
       -- they had watched (F-201).
       COALESCE(${WATCH_HISTORY_PLAYED_SQL}, false) DESC,
       is_favorite DESC,
       play_count DESC,
       last_played_at DESC NULLS LAST
     LIMIT $2`,
    [userId, limit]
  )

  const settled = result.rows.some((row) => row.is_favorite && row.played)
    ? new Set((await (playedFilms ?? getPlayedFilms(userId))).filter((film) => film.isFavorite).map((film) => film.movieId))
    : new Set<string>()

  return result.rows.map((row) => ({
    movieId: row.movie_id,
    lastPlayedAt: row.last_played_at,
    playCount: row.play_count,
    isFavorite: settled.has(row.movie_id),
    played: row.played === true,
  }))
}

/**
 * The films an explanation may present as "in their watch history": films the
 * viewer PLAYED, never bookmarks (F-201).
 *
 * getWatchHistory above is the taste population (`played OR is_favorite`),
 * right for a centroid and wrong for a reason: an unwatched favourite reached
 * the prompt as "a favorite of theirs" under "closest in their watch history",
 * and the writer told viewers about the pleasure a film they had never seen
 * gave them. It also had no media-type filter, so episode rows used up its
 * LIMIT.
 *
 * `isFavorite` is a SETTLED favourite only: a film still carrying the bookmark
 * flag a few titles after it was watched is not called a favourite.
 */
export async function getEvidencePool(
  userId: string,
  limit: number,
  /** The run's one read of getPlayedFilms, when the caller already has it. */
  playedFilms?: PlayedFilms
): Promise<WatchedMovie[]> {
  // Copied before sorting: a shared read must reach every caller unsorted.
  return [...(await (playedFilms ?? getPlayedFilms(userId)))].sort(byFavoriteThenPlays).slice(0, limit)
}

export async function buildTasteProfile(
  watched: WatchedMovie[],
  userRatings?: Map<string, number>
): Promise<number[] | null> {
  const embeddings: number[][] = []
  const weights: number[] = []

  // Get movie ratings and genres for additional context
  const movieIds = watched.map((w) => w.movieId)
  const movieDataResult = await query<{
    id: string
    community_rating: number | null
    genres: string[]
  }>(`SELECT id, community_rating, genres FROM movies WHERE id = ANY($1)`, [movieIds])
  const movieData = new Map(movieDataResult.rows.map((r) => [r.id, r]))

  // One round trip for the whole history, not one per title. The loop below
  // still walks `watched` in its own order, because the position weight
  // depends on it.
  const embeddingsById = await getMovieEmbeddings(movieIds)

  // Calculate stats for normalization
  const maxPlayCount = Math.max(...watched.map((w) => w.playCount), 1)
  const favoriteCount = watched.filter((w) => w.isFavorite).length
  const totalMovies = watched.length
  const ratedCount = userRatings ? [...userRatings.values()].filter((r) => r >= 7).length : 0

  logger.debug(
    {
      totalMovies,
      favoriteCount,
      maxPlayCount,
      ratedCount,
    },
    'Building taste profile from watch history'
  )

  for (let i = 0; i < watched.length; i++) {
    const movie = watched[i]
    const emb = embeddingsById.get(movie.movieId)
    if (emb) {
      // A title the viewer rated 1-3 is left out of the vector entirely. It used
      // to enter at weight 0.2, under a comment saying it should not shape
      // recommendations much -- but 0.2 still shapes them TOWARD the thing they
      // disliked, because a weighted mean cannot express the opposite.
      // See recommender/ratingBands.ts.
      const rating = userRatings?.get(movie.movieId)
      if (isDislikedRating(rating)) {
        logger.debug(
          { movieId: movie.movieId, userRating: rating },
          "Excluded a disliked title from the taste vector"
        )
        continue
      }

      embeddings.push(emb)

      // Balanced multi-factor weighting
      // Goal: capture full breadth of taste without over-weighting any single factor
      let weight = 1.0

      // 1. Position weight - slight preference for movies that appear earlier
      // (already sorted by favorites, play count, recency)
      // Very gentle decay so we don't ignore movies at the end
      const positionFactor = 1 - (i / totalMovies) * 0.3 // Range: 0.7 to 1.0
      weight *= positionFactor

      // A bookmark (favourited, never played) is taste evidence a little below
      // a watch: the same rule as the taste-profile builder
      // (favoriteStanding.ts, F-201). It gets no play-count boost (0 plays)
      // and no favourite boost (only a settled favourite does).
      if (movie.played === false) {
        weight *= BOOKMARK_WEIGHT
      }

      // 2. Play count - normalized logarithmic boost
      // Prevents a single rewatched movie from dominating
      // Cap at 5 to avoid inflated counts from Emby's playback tracking skewing results
      if (movie.playCount > 1) {
        const effectivePlayCount = Math.min(movie.playCount, 5)
        const effectiveMaxPlayCount = Math.min(maxPlayCount, 5)
        const normalizedPlayCount = Math.log2(effectivePlayCount + 1) / Math.log2(effectiveMaxPlayCount + 1)
        weight *= 1 + normalizedPlayCount * 0.4 // Up to 40% boost for most rewatched
      }

      // 3. Favorite boost - meaningful but not overwhelming
      // If user has many favorites, reduce individual favorite weight.
      // isFavorite is a SETTLED favourite (getWatchHistory).
      if (movie.isFavorite) {
        const favoriteBoost = favoriteCount > 20 ? 1.3 : favoriteCount > 10 ? 1.5 : 1.8
        weight *= favoriteBoost
      }

      // 4. User rating boost - explicit user ratings are the strongest signal
      // Ratings 4-6 are neutral; anything at or below DISLIKED_RATING_MAX never
      // reached this point.
      if (rating !== undefined && rating >= LIKED_RATING_MIN) {
        // 7 = 1.2x, 8 = 1.4x, 9 = 1.6x, 10 = 1.8x. The old comment here claimed
        // "Rating 7 = 1.4x" and was wrong about its own arithmetic.
        const ratingBoost = 1 + (rating - 6) * 0.2
        weight *= ratingBoost
        logger.debug({ movieId: movie.movieId, userRating: rating, ratingBoost }, 'Applied high rating boost')
      }

      // 5. Community rating influence - slight boost for critically acclaimed choices
      const data = movieData.get(movie.movieId)
      if (data?.community_rating && data.community_rating >= 7.5) {
        weight *= 1 + (data.community_rating - 7) * 0.05 // Max ~15% boost for 10-rated films
      }

      weights.push(weight)
    }
  }

  if (embeddings.length === 0) {
    return null
  }

  // Normalize weights to prevent any single movie from having outsized influence
  const totalWeight = weights.reduce((a, b) => a + b, 0)
  const avgWeight = totalWeight / weights.length
  const normalizedWeights = weights.map((w) => {
    // Cap any weight at 3x the average to ensure diversity
    return Math.min(w, avgWeight * 3)
  })

  logger.debug(
    {
      embeddingCount: embeddings.length,
      totalWeight: totalWeight.toFixed(2),
      avgWeight: avgWeight.toFixed(2),
      topWeights: normalizedWeights.slice(0, 5).map((w) => w.toFixed(2)),
    },
    'Taste profile weights calculated'
  )

  return averageEmbeddings(embeddings, normalizedWeights)
}

export async function storeTasteProfile(userId: string, embedding: number[]): Promise<void> {
  const vectorStr = `[${embedding.join(',')}]`

  await query(
    `INSERT INTO user_preferences (user_id, taste_embedding, taste_embedding_updated_at)
     VALUES ($1, $2::halfvec, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       taste_embedding = EXCLUDED.taste_embedding,
       taste_embedding_updated_at = NOW()`,
    [userId, vectorStr]
  )
}

