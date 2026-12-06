/**
 * Discovery Routes
 * Browse content by person (actors/directors) or studio/network
 */

import type { FastifyPluginAsync } from 'fastify'
import {
  displayRatingSql,
  listPeopleForBrowse,
  resolveTmdbPersonProfileImageUrl,
  findPersonMediaServerItemIdForName,
  pushImageToMediaServer,
  resolveStudioLogo,
  studioLogoColumns,
  unlistedStudioLogo,
  type StudioLogoKind,
  type StudioLogoRow,
} from '@aperture/core'
import { query, queryOne } from '../../lib/db.js'
import { requireAuth, requireAdmin } from '../../plugins/auth.js'
import { scopeClause, viewerScope } from '../../lib/viewerScope.js'
import { discoverSchemas, getPeopleListSchema } from './schemas.js'
import { registerTmdbExternalDetailRoutes } from './tmdbExternalDetail.js'
import { type ContentItem } from './personCredits.js'
import { loadPersonCreditsGap, loadPersonProfile, loadPersonTitles, withBiographyTranslation } from './personPage.js'

interface StudioResponse {
  name: string
  imageUrl: string | null
  /** How the logo is drawn: a media-server tile as it is, a TMDb mark on a plate. */
  imageKind: StudioLogoKind | null
  movies: ContentItem[]
  series: ContentItem[]
  stats: {
    totalMovies: number
    totalSeries: number
  }
}

const discoverRoutes: FastifyPluginAsync = async (fastify) => {
  // Register schemas
  for (const [name, schema] of Object.entries(discoverSchemas)) {
    fastify.addSchema({ $id: name, ...schema })
  }

  registerTmdbExternalDetailRoutes(fastify)

  /**
   * GET /api/discover/people
   * Paginated list of distinct people (actors + directors) in the library
   */
  fastify.get<{
    Querystring: {
      search?: string
      page?: string
      pageSize?: string
      sortBy?: string
      showAll?: string
    }
  }>(
    '/api/discover/people',
    { preHandler: requireAuth, schema: getPeopleListSchema },
    async (request) => {
      const page = Math.max(1, parseInt(request.query.page || '1', 10) || 1)
      const pageSize = Math.min(
        Math.max(1, parseInt(request.query.pageSize || '50', 10) || 50),
        50
      )
      const sortBy = request.query.sortBy === 'credits' ? 'credits' : 'name'
      const search = request.query.search?.trim() || undefined
      const showAll = request.query.showAll === 'true'

      return listPeopleForBrowse({
        scope: await viewerScope(request),
        page,
        pageSize,
        sortBy,
        search,
        showAll,
      })
    }
  )

  /**
   * GET /api/discover/person-profile?name=...
   * TMDb profile image URL for lazy UI fallback (cache-backed).
   */
  fastify.get<{
    Querystring: { name?: string }
  }>(
    '/api/discover/person-profile',
    { preHandler: requireAuth, schema: { tags: ['discovery'] } },
    async (request, reply) => {
      const raw = request.query.name?.trim()
      if (!raw) {
        return reply.status(400).send({ error: 'Missing name query parameter' })
      }
      // Already decoded once by the router; a second decode breaks names with a %.
      const decodedName = raw
      const { imageUrl, tmdbPersonId } = await resolveTmdbPersonProfileImageUrl(decodedName)
      request.log.info(
        {
          route: 'person-profile',
          name: decodedName,
          hasImageUrl: !!imageUrl,
          tmdbPersonId,
        },
        'TMDb person profile fallback lookup'
      )
      return reply.send({ imageUrl })
    }
  )

  /**
   * GET /api/discover/person/:name/credits-gap
   * TMDb combined credits vs visible library (missing titles).
   * `settle=true` as on the profile.
   */
  fastify.get<{
    Params: { name: string }
    Querystring: { showAll?: string; maxMissing?: string; settle?: string }
  }>(
    '/api/discover/person/:name/credits-gap',
    { preHandler: requireAuth, schema: { tags: ['discovery'] } },
    async (request, reply) => {
      // Already decoded once by the router; a second decode breaks names with a %.
      const decodedName = request.params.name
      const showAll = request.query.showAll === 'true'
      const maxMissing = request.query.maxMissing
        ? parseInt(request.query.maxMissing, 10)
        : undefined
      const gap = await loadPersonCreditsGap(await viewerScope(request), decodedName, {
        showAll,
        maxMissing: Number.isFinite(maxMissing) ? maxMissing : undefined,
        settle: request.query.settle === 'true',
      })
      return reply.send(gap)
    }
  )

  /**
   * POST /api/discover/person/:name/push-tmdb-portrait
   * Admin: download TMDb portrait and push Primary image to media server (requires synced personId on actors).
   */
  fastify.post<{ Params: { name: string } }>(
    '/api/discover/person/:name/push-tmdb-portrait',
    { preHandler: [requireAuth, requireAdmin], schema: { tags: ['discovery'] } },
    async (request, reply) => {
      // Already decoded once by the router; a second decode breaks names with a %.
      const decodedName = request.params.name
      const itemId = await findPersonMediaServerItemIdForName(decodedName)
      if (!itemId) {
        return reply.status(400).send({
          error: 'No media server Person item id',
          message:
            'Re-sync movies/series so actors include personId from Jellyfin/Emby, or the name does not match cast entries.',
        })
      }

      const { imageUrl } = await resolveTmdbPersonProfileImageUrl(decodedName)
      if (!imageUrl) {
        return reply.status(404).send({
          error: 'No TMDb profile image',
          message: 'Could not resolve a TMDb portrait for this person.',
        })
      }

      const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30000) })
      if (!imgRes.ok) {
        return reply.status(502).send({ error: 'Failed to download TMDb image' })
      }
      const buf = Buffer.from(await imgRes.arrayBuffer())
      const contentType = imgRes.headers.get('content-type') || 'image/jpeg'
      const result = await pushImageToMediaServer(itemId, 'Primary', buf, contentType)
      if (!result.success) {
        return reply.status(500).send({
          error: result.error || 'Failed to push image to media server',
        })
      }
      return reply.send({ success: true, itemId })
    }
  )

  /**
   * GET /api/discover/person/:name/profile
   * Who the person is: portrait, biography, dates, birthplace. With
   * `quick=true`, the media server's record alone (no TMDb call), so the page
   * can show what it holds before TMDb fills the rest (personPage.ts). With
   * `settle=true`, waits first for the TMDb check an earlier answer said was
   * running (`refreshing`), so the answer carries what it found. `lang` is
   * the language the page is displayed in: the biography's translation into it
   * rides as `overviewTranslation` when one is stored.
   */
  fastify.get<{ Params: { name: string }; Querystring: { quick?: string; settle?: string; lang?: string } }>(
    '/api/discover/person/:name/profile',
    { preHandler: requireAuth, schema: { tags: ['discovery'] } },
    async (request, reply) => {
      // Already decoded once by the router; a second decode breaks names with a %.
      const name = request.params.name
      const quick = request.query.quick === 'true'
      const settle = request.query.settle === 'true'
      const profile = await loadPersonProfile(await viewerScope(request), name, request.log, { quick, settle })
      // The quick answer is the one drawn first: it reads a translation only in
      // the language the page named, never the viewer's settings.
      return reply.send(await withBiographyTranslation(profile, request.query.lang, quick ? null : request.user!.id))
    }
  )

  /**
   * GET /api/discover/person/:name/titles
   * The library's movies and series crediting a person, in any role, with the
   * header counts. Only titles this viewer may open (lib/viewerScope.ts).
   * `settle=true` as on the profile.
   */
  fastify.get<{ Params: { name: string }; Querystring: { settle?: string } }>(
    '/api/discover/person/:name/titles',
    { preHandler: requireAuth, schema: { tags: ['discovery'] } },
    async (request, reply) => {
      // Already decoded once by the router; a second decode breaks names with a %.
      const name = request.params.name
      const settle = request.query.settle === 'true'
      return reply.send(await loadPersonTitles(await viewerScope(request), name, request.log, { settle }))
    }
  )

  /**
   * GET /api/discover/person/:name
   * The profile and the titles in one answer, the shape this route has always
   * had; the person page asks for the two halves separately.
   */
  fastify.get<{ Params: { name: string }; Querystring: { lang?: string } }>(
    '/api/discover/person/:name',
    { preHandler: requireAuth, schema: { tags: ['discovery'] } },
    async (request, reply) => {
      // Already decoded once by the router; a second decode breaks names with a %.
      const name = request.params.name
      const scope = await viewerScope(request)
      const [profile, titles] = await Promise.all([
        loadPersonProfile(scope, name, request.log).then((p) =>
          withBiographyTranslation(p, request.query.lang, request.user!.id)
        ),
        loadPersonTitles(scope, name, request.log),
      ])
      return reply.send({ ...profile, ...titles })
    }
  )

  /**
   * GET /api/discover/studio/:name
   * Get all movies and series from a studio or network
   */
  fastify.get<{ Params: { name: string } }>(
    '/api/discover/studio/:name',
    { preHandler: requireAuth, schema: { tags: ["discovery"] } },
    async (request, reply) => {
      const { name } = request.params
      // Already decoded once by the router; a second decode breaks names with a %.
      const decodedName = name

      // Only titles this viewer may open (lib/viewerScope.ts).
      const studioScope = await viewerScope(request)
      const studioMovieParams: unknown[] = [decodedName]
      const studioSeriesParams: unknown[] = [decodedName]

      // Query movies from this studio
      const movieResults = await query<{
        id: string
        title: string
        year: number | null
        poster_url: string | null
        backdrop_url: string | null
        genres: string[]
        community_rating: number | null
      }>(
        `SELECT 
          m.id,
          m.title,
          m.year,
          m.poster_url,
          m.backdrop_url,
          m.genres,
          ${displayRatingSql('m')} AS community_rating
        FROM movies m
        WHERE EXISTS(
          SELECT 1 FROM jsonb_array_elements(m.studios) AS s
          WHERE s->>'name' ILIKE $1
        ) AND ${scopeClause(studioScope, 'm', studioMovieParams)}
        ORDER BY m.year DESC NULLS LAST, m.title ASC`,
        studioMovieParams
      )

      // Query series from this studio OR network
      const seriesResults = await query<{
        id: string
        title: string
        year: number | null
        poster_url: string | null
        backdrop_url: string | null
        genres: string[]
        community_rating: number | null
      }>(
        `SELECT 
          s.id,
          s.title,
          s.year,
          s.poster_url,
          s.backdrop_url,
          s.genres,
          ${displayRatingSql('s')} AS community_rating
        FROM series s
        WHERE (
          EXISTS(
            SELECT 1 FROM jsonb_array_elements(s.studios) AS st  
            WHERE st->>'name' ILIKE $1
          )
          OR s.network ILIKE $1
        ) AND ${scopeClause(studioScope, 's', studioSeriesParams)}
        ORDER BY s.year DESC NULLS LAST, s.title ASC`,
        studioSeriesParams
      )

      // The logo: the media server's image for this name first, TMDb's
      // otherwise (core resolveStudioLogo). Both kinds of row, since this page
      // serves studios and networks; a row with a logo wins over one without.
      const studioRow = await queryOne<StudioLogoRow>(
        `SELECT ${studioLogoColumns('sn')} FROM studios_networks sn
         WHERE sn.name ILIKE $1
         ORDER BY sn.media_image_type IS NOT NULL DESC, sn.logo_path IS NOT NULL DESC
         LIMIT 1`,
        [decodedName]
      )
      // A name no row has yet (synced since the job last ran) still guesses at
      // the media server's Thumb by name, as this page did before the read.
      const logo = studioRow ? await resolveStudioLogo(studioRow) : unlistedStudioLogo(decodedName)

      const response: StudioResponse = {
        name: decodedName,
        imageUrl: logo?.url ?? null,
        imageKind: logo?.kind ?? null,
        movies: movieResults.rows.map(r => ({
          id: r.id,
          title: r.title,
          year: r.year,
          posterUrl: r.poster_url,
          backdropUrl: r.backdrop_url,
          genres: r.genres || [],
          communityRating: r.community_rating,
        })),
        series: seriesResults.rows.map(r => ({
          id: r.id,
          title: r.title,
          year: r.year,
          posterUrl: r.poster_url,
          backdropUrl: r.backdrop_url,
          genres: r.genres || [],
          communityRating: r.community_rating,
        })),
        stats: {
          totalMovies: movieResults.rows.length,
          totalSeries: seriesResults.rows.length,
        },
      }

      return reply.send(response)
    }
  )
}

export default discoverRoutes
