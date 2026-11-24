/**
 * Movie Watch Stats Handler
 * 
 * GET /api/movies/:id/watch-stats - Get comprehensive watch statistics for a movie
 */
import type { FastifyInstance } from 'fastify'
import { WATCH_HISTORY_PLAYED_SQL, getHouseholdReach } from '@aperture/core'
import { queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import { titleInScope, viewerScope } from '../../../lib/viewerScope.js'
import {
  audienceLabel,
  watcherAudienceFor,
  fetchMovieAudience,
} from '../../../lib/watcherVisibility.js'
import { watchStatsSchema } from '../schemas.js'

export function registerWatchStatsHandler(fastify: FastifyInstance) {
  fastify.get<{ Params: { id: string } }>(
    '/api/movies/:id/watch-stats',
    {
      preHandler: requireAuth,
      schema: watchStatsSchema,
    },
    async (request, reply) => {
      const { id } = request.params

      // A title in a library this viewer may not open answers exactly like one
      // that does not exist (lib/viewerScope.ts).
      if (!(await titleInScope(request, 'movies', id))) {
        return reply.status(404).send({ error: 'Movie not found' } as never)
      }
      const currentUser = request.user as SessionUser

      // Get watch history stats
      const watchStats = await queryOne<{
        total_watchers: string
        total_plays: string
        favorites_count: string
        first_watched: Date | null
        last_watched: Date | null
      }>(
        // "Watched" is played, not "has a row": favoriting an unwatched film
        // writes one, so the counter used to include people who had only
        // bookmarked it — and the named list beside it then said their name.
        // favorites_count keeps counting every favorite, which is its own
        // question; it is a FILTER rather than a WHERE for exactly that reason.
        `SELECT
          COUNT(DISTINCT wh.user_id) FILTER (WHERE ${WATCH_HISTORY_PLAYED_SQL}) as total_watchers,
          COALESCE(SUM(wh.play_count) FILTER (WHERE ${WATCH_HISTORY_PLAYED_SQL}), 0) as total_plays,
          COUNT(DISTINCT CASE WHEN wh.is_favorite THEN wh.user_id END) as favorites_count,
          MIN(wh.last_played_at) FILTER (WHERE ${WATCH_HISTORY_PLAYED_SQL}) as first_watched,
          MAX(wh.last_played_at) FILTER (WHERE ${WATCH_HISTORY_PLAYED_SQL}) as last_watched
         FROM watch_history wh
         WHERE wh.movie_id = $1`,
        [id]
      )

      // Get user ratings stats
      const ratingStats = await queryOne<{
        avg_rating: string | null
        rating_count: string
        rating_distribution: string
      }>(
        `SELECT 
          AVG(rating)::numeric(3,1) as avg_rating,
          COUNT(*) as rating_count,
          json_object_agg(rating, count) as rating_distribution
         FROM (
           SELECT rating, COUNT(*) as count 
           FROM user_ratings 
           WHERE movie_id = $1 
           GROUP BY rating
         ) r`,
        [id]
      )

      const watchers = parseInt(watchStats?.total_watchers || '0', 10)

      // Names ride the same response as the counts, decided here rather than
      // filtered in the client: a viewer with no visibility never receives them.
      // Favoriters by the same rule, as their own list: bookmarks included, so
      // the names behind the favorites counter are the people it counts.
      const audience = await watcherAudienceFor(currentUser)
      const [named, reach] = await Promise.all([
        fetchMovieAudience(id, audience),
        viewerScope(request).then((scope) => getHouseholdReach('movie', id, scope)),
      ])
      const watcherList = named?.watchers
      const favoriterList = named?.favoriters

      return reply.send({
        totalWatchers: watchers,
        ...(watcherList ? { watchers: watcherList, watcherAudience: audienceLabel(audience) } : {}),
        totalPlays: parseInt(watchStats?.total_plays || '0', 10),
        favoritesCount: parseInt(watchStats?.favorites_count || '0', 10),
        ...(favoriterList ? { favoriters: favoriterList } : {}),
        firstWatched: watchStats?.first_watched || null,
        lastWatched: watchStats?.last_watched || null,
        // User ratings
        averageUserRating: ratingStats?.avg_rating ? parseFloat(ratingStats.avg_rating) : null,
        totalRatings: parseInt(ratingStats?.rating_count || '0', 10),
        // A level, never a share of users: beside the count, a share gives away
        // how many accounts exist (core watching/householdReach.ts).
        ...(reach ? { householdReach: reach } : {}),
      })
    }
  )
}
