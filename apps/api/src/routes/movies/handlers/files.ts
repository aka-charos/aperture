/**
 * GET /api/movies/:id/files — the title's files as the media server holds them
 * now: size, container, subtitles, and (admins only) the folder. Read live
 * when the title page's file popover opens (lib/mediaFileInfo.ts).
 */
import type { FastifyInstance } from 'fastify'
import { getMediaServerApiKey, getMediaServerProvider } from '@aperture/core'
import { queryOne } from '../../../lib/db.js'
import { requireAuth } from '../../../plugins/auth.js'
import { titleInScope } from '../../../lib/viewerScope.js'
import { mediaFileInfoPayload } from '../../../lib/mediaFileInfo.js'

export function registerFilesHandler(fastify: FastifyInstance) {
  fastify.get<{ Params: { id: string } }>(
    '/api/movies/:id/files',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['movies'],
        summary: 'Movie files: size, container, subtitles (folder for admins)',
        params: {
          type: 'object',
          properties: { id: { type: 'string', format: 'uuid' } },
          required: ['id'],
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params

      // A title in a library this viewer may not open answers exactly like one
      // that does not exist (lib/viewerScope.ts).
      if (!(await titleInScope(request, 'movies', id))) {
        return reply.status(404).send({ error: 'Movie not found' })
      }

      const row = await queryOne<{ provider_item_id: string; path: string | null }>(
        `SELECT provider_item_id, path FROM movies WHERE id = $1`,
        [id]
      )
      if (!row) {
        return reply.status(404).send({ error: 'Movie not found' })
      }

      const apiKey = await getMediaServerApiKey()
      if (!apiKey) {
        return reply.status(503).send({ error: 'Media server is not configured' })
      }

      try {
        const provider = await getMediaServerProvider()
        const files = await provider.getItemMediaFiles(apiKey, row.provider_item_id)
        return reply.send(
          mediaFileInfoPayload({
            mediaType: 'movies',
            files,
            isAdmin: request.user!.isAdmin,
            storedPath: row.path,
          })
        )
      } catch (err) {
        // Still an answer: what the sync stored about where it lives, flagged
        // so the popover says the server could not be read.
        request.log.warn({ err, movieId: id }, 'Media server file read failed')
        return reply.send(
          mediaFileInfoPayload({
            mediaType: 'movies',
            files: [],
            isAdmin: request.user!.isAdmin,
            storedPath: row.path,
            unreachable: true,
          })
        )
      }
    }
  )
}
