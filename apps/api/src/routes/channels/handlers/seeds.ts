import type { FastifyInstance, FastifyReply } from 'fastify'
import { queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import { titleInScope } from '../../../lib/viewerScope.js'
import type { ChannelMediaType, ChannelRow } from '../types.js'

/** The seed column and library table for each media type. */
const SEED_TARGETS: Record<ChannelMediaType, { column: string; table: 'movies' | 'series' }> = {
  movie: { column: 'example_movie_ids', table: 'movies' },
  series: { column: 'example_series_ids', table: 'series' },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isMediaType(value: unknown): value is ChannelMediaType {
  return value === 'movie' || value === 'series'
}

/** The channel if the caller may change it, else the reply has been sent and null returned. */
async function editableChannel(
  id: string,
  user: SessionUser,
  reply: FastifyReply
): Promise<ChannelRow | null> {
  const channel = await queryOne<ChannelRow>('SELECT * FROM channels WHERE id = $1', [id])
  if (!channel) {
    await reply.status(404).send({ error: 'Channel not found' })
    return null
  }
  if (channel.owner_id !== user.id && !user.isAdmin) {
    await reply.status(403).send({ error: 'Forbidden' })
    return null
  }
  return channel
}

/**
 * Seeds edited one title at a time, from the preview: "use this pick as a seed" adds it, and its
 * undo removes it. The whole-list PUT stays the dialog's; this exists so a preview can promote a
 * pick without the client rebuilding and resending every other field.
 */
export function registerSeedHandlers(fastify: FastifyInstance) {
  /**
   * POST /api/channels/:id/seeds
   * Add one title to the channel's seeds (no-op when it already is one).
   */
  fastify.post<{ Params: { id: string }; Body: { mediaType?: string; itemId?: string } }>(
    '/api/channels/:id/seeds',
    { preHandler: requireAuth, schema: { tags: ['playlists'] } },
    async (request, reply) => {
      const { mediaType, itemId } = request.body ?? {}
      if (!isMediaType(mediaType) || typeof itemId !== 'string' || !UUID.test(itemId)) {
        return reply.status(400).send({ error: 'mediaType (movie or series) and itemId are required' })
      }
      const channel = await editableChannel(request.params.id, request.user as SessionUser, reply)
      if (!channel) return

      const target = SEED_TARGETS[mediaType]
      // A title the caller may not open answers like a missing one.
      if (!(await titleInScope(request, target.table, itemId))) {
        return reply.status(404).send({ error: 'Title not found' })
      }

      // `added` says whether this call made it a seed. The page offers an undo only then: a
      // title that was already a seed is the owner's own pick, and undoing it would delete it.
      const alreadySeed = ((channel[target.column as keyof ChannelRow] as string[] | null) ?? []).some(
        (seedId) => seedId.toLowerCase() === itemId.toLowerCase()
      )
      if (alreadySeed) return reply.send({ channel, added: false })

      const updated = await queryOne<ChannelRow>(
        `UPDATE channels
         SET ${target.column} = CASE
               WHEN $2::uuid = ANY(COALESCE(${target.column}, '{}')) THEN ${target.column}
               ELSE array_append(COALESCE(${target.column}, '{}'), $2::uuid)
             END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [channel.id, itemId]
      )
      return reply.send({ channel: updated, added: true })
    }
  )

  /**
   * DELETE /api/channels/:id/seeds/:mediaType/:itemId
   * Remove one title from the channel's seeds (no-op when it is not one).
   */
  fastify.delete<{ Params: { id: string; mediaType: string; itemId: string } }>(
    '/api/channels/:id/seeds/:mediaType/:itemId',
    { preHandler: requireAuth, schema: { tags: ['playlists'] } },
    async (request, reply) => {
      const { mediaType, itemId } = request.params
      if (!isMediaType(mediaType) || !UUID.test(itemId)) {
        return reply.status(400).send({ error: 'mediaType must be movie or series, itemId a library id' })
      }
      const channel = await editableChannel(request.params.id, request.user as SessionUser, reply)
      if (!channel) return

      const target = SEED_TARGETS[mediaType]
      const updated = await queryOne<ChannelRow>(
        `UPDATE channels
         SET ${target.column} = array_remove(COALESCE(${target.column}, '{}'), $2::uuid),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [channel.id, itemId]
      )
      return reply.send({ channel: updated })
    }
  )
}
