/**
 * Movie Detail Handler
 * 
 * GET /api/movies/:id - Get movie by ID with full metadata
 */
import type { FastifyInstance } from 'fastify'
import { getStudioLogos, resolveLocalizedSynopsis, type StudioLogo } from '@aperture/core'
import { queryOne } from '../../../lib/db.js'
import { requireAuth } from '../../../plugins/auth.js'
import { titleInScope } from '../../../lib/viewerScope.js'
import { qualityRatingFields } from '../../../lib/qualityRating.js'
import { getMovieSchema } from '../schemas.js'
import type { MovieDetailRow } from '../types.js'

export function registerDetailHandler(fastify: FastifyInstance) {
  fastify.get<{ Params: { id: string }; Querystring: { lang?: string }; Reply: MovieDetailRow }>(
    '/api/movies/:id',
    {
      preHandler: requireAuth,
      schema: getMovieSchema,
    },
    async (request, reply) => {
      const { id } = request.params

      // A title in a library this viewer may not open answers exactly like one
      // that does not exist (lib/viewerScope.ts).
      if (!(await titleInScope(request, 'movies', id))) {
        return reply.status(404).send({ error: 'Movie not found' } as never)
      }

      const movie = await queryOne<MovieDetailRow>(
        `SELECT id, provider_item_id, title, original_title, year, genres, overview,
                community_rating, runtime_minutes, poster_url, backdrop_url, created_at, updated_at, date_added, path,
                actors, directors, writers, cinematographers, composers, editors, studios,
                imdb_id, tmdb_id, keywords, collection_id, collection_name,
                rt_critic_score, rt_audience_score, rt_consensus, metacritic_score, awards_summary,
                languages, production_countries, plot_full, letterboxd_score, mdblist_score, streaming_providers,
                tmdb_rating, tmdb_vote_count, imdb_rating, imdb_vote_count,
                quality_rating::float8 AS quality_rating, quality_rating_sources
         FROM movies WHERE id = $1`,
        [id]
      )

      if (!movie) {
        return reply.status(404).send({ error: 'Movie not found' } as never)
      }

      // A machine translation of the synopsis into the language the page is
      // shown in, when one exists for the text the title carries now. Null
      // otherwise, and never an error (core translation/store.ts).
      //
      // Logos for the studios the info card lists, looked up alongside. Never
      // an error: a failed lookup costs the logos, not the page.
      const studioNames = (movie.studios ?? []).map((st) => (typeof st === 'string' ? st : st.name))
      const [localized_synopsis, studio_logos] = await Promise.all([
        resolveLocalizedSynopsis('movie', id, request.query.lang, request.user!.id),
        getStudioLogos(studioNames, 'studio').then(
          (logos) => Object.fromEntries(logos) as Record<string, StudioLogo>,
          (err: unknown) => {
            request.log.warn({ err, movieId: id }, 'Studio logo lookup failed')
            return {} as Record<string, StudioLogo>
          }
        ),
      ])

      // The unified rating recommendations score on, for the headline: the
      // pair stored on the row, read the way the scorer reads it (F-167).
      // The file's location on the media server is for admins only: for
      // anyone else the key is not sent at all.
      const { path, ...shown } = movie
      return reply.send({
        ...shown,
        ...(request.user!.isAdmin ? { path } : {}),
        localized_synopsis,
        studio_logos,
        ...qualityRatingFields(movie),
      })
    }
  )
}
