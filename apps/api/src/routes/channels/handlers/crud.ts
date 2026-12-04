import type { FastifyInstance } from 'fastify'
import {
  deleteChannelCollection,
  syncChannelDescription,
  getChannelWebSearchSources,
  listSizeProblem,
  DEFAULT_MIN_ITEMS,
  DEFAULT_MAX_ITEMS,
  MAX_LIST_ITEMS,
} from '@aperture/core'
import { query, queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import { can } from '../../../lib/permissions.js'
import {
  sanitizeMediaTypes,
  type ChannelRow,
  type ChannelCreateBody,
  type ChannelUpdateBody,
  type ChannelOutputType,
} from '../types.js'

/**
 * Why the web switch or size range in a create/update body cannot be saved, as the 400 body:
 * `code` is what the dialog words (`LIST_SIZE_RANGE`, `LIST_SIZE_ORDER`), `error` the API's
 * sentence. Null when both are fine. These routes declare no body schema, so types are checked
 * here: a string "false" must not switch the web search on.
 */
function channelFieldProblem(
  body: { webExpand?: unknown; explainPicks?: unknown; minItems?: unknown; maxItems?: unknown },
  stored?: { min: number | null; max: number | null }
): { error: string; code: string; ceiling?: number } | null {
  if (body.webExpand !== undefined && typeof body.webExpand !== 'boolean') {
    return { error: 'webExpand must be true or false', code: 'INVALID_WEB_EXPAND' }
  }
  if (body.explainPicks !== undefined && typeof body.explainPicks !== 'boolean') {
    return { error: 'explainPicks must be true or false', code: 'INVALID_EXPLAIN_PICKS' }
  }
  const problem = listSizeProblem(body.minItems, body.maxItems, stored)
  if (!problem) return null
  return problem.code === 'range'
    ? { error: problem.message, code: 'LIST_SIZE_RANGE', ceiling: MAX_LIST_ITEMS }
    : { error: problem.message, code: 'LIST_SIZE_ORDER' }
}

export function registerCrudHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/channels
   * List user's channels
   */
  fastify.get<{ Querystring: { outputType?: ChannelOutputType } }>(
    '/api/channels',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const currentUser = request.user as SessionUser
      const { outputType } = request.query

      const params: unknown[] = [currentUser.id]
      let whereClause = 'owner_id = $1'
      if (outputType === 'playlist' || outputType === 'collection') {
        params.push(outputType)
        whereClause += ' AND output_type = $2'
      }

      const result = await query<ChannelRow>(
        `SELECT * FROM channels WHERE ${whereClause} ORDER BY name ASC`,
        params
      )

      // Decided here so the dialog draws the web switch and the size fields without knowing
      // which integrations exist or what the defaults are.
      const webSearch = await getChannelWebSearchSources()
      return reply.send({
        channels: result.rows,
        webSearch,
        listSize: {
          defaultMin: DEFAULT_MIN_ITEMS,
          defaultMax: DEFAULT_MAX_ITEMS,
          ceiling: MAX_LIST_ITEMS,
        },
      })
    }
  )

  /**
   * POST /api/channels
   * Create a new channel
   */
  fastify.post<{ Body: ChannelCreateBody }>(
    '/api/channels',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const currentUser = request.user as SessionUser
      const {
        name,
        description,
        genreFilters,
        textPreferences,
        exampleMovieIds,
        exampleSeriesIds,
        mediaTypes,
        includeSeeds,
        webExpand,
        explainPicks,
        minItems,
        maxItems,
        isPinnedRow,
        outputType,
      } = request.body

      if (!name) {
        return reply.status(400).send({ error: 'Name is required' })
      }

      const fieldProblem = channelFieldProblem({ webExpand, explainPicks, minItems, maxItems })
      if (fieldProblem) return reply.status(400).send(fieldProblem)

      // Collections are server-wide (visible to everyone), so gate their creation behind an
      // admin-granted permission. Playlists (per-user) remain open to any user.
      if (outputType === 'collection' && !can(currentUser, 'collections')) {
        return reply.status(403).send({ error: 'You do not have permission to create collections' })
      }

      const channel = await queryOne<ChannelRow>(
        `INSERT INTO channels (owner_id, name, description, genre_filters, text_preferences, example_movie_ids, example_series_ids, media_types, include_seeds, is_pinned_row, output_type, web_expand, min_items, max_items, explain_picks)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING *`,
        [
          currentUser.id,
          name,
          description || null,
          genreFilters || [],
          textPreferences || null,
          exampleMovieIds || [],
          exampleSeriesIds || [],
          sanitizeMediaTypes(mediaTypes),
          includeSeeds || false,
          isPinnedRow || false,
          outputType === 'collection' ? 'collection' : 'playlist',
          // Absent = on, the behaviour every generate had before the switch.
          webExpand !== false,
          minItems ?? null,
          maxItems ?? null,
          // Absent = on, the behaviour every preview had before the switch.
          explainPicks !== false,
        ]
      )

      return reply.status(201).send({ channel })
    }
  )

  /**
   * GET /api/channels/:id
   * Get channel by ID
   */
  fastify.get<{ Params: { id: string } }>(
    '/api/channels/:id',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const currentUser = request.user as SessionUser

      const channel = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!channel) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      // Check ownership or admin
      if (channel.owner_id !== currentUser.id && !currentUser.isAdmin) {
        // Check if shared with user
        const share = await queryOne(
          `SELECT * FROM channel_shares WHERE channel_id = $1 AND shared_with_user_id = $2`,
          [id, currentUser.id]
        )

        if (!share) {
          return reply.status(403).send({ error: 'Forbidden' })
        }
      }

      return reply.send({ channel })
    }
  )

  /**
   * PUT /api/channels/:id
   * Update channel
   */
  fastify.put<{ Params: { id: string }; Body: ChannelUpdateBody }>(
    '/api/channels/:id',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const currentUser = request.user as SessionUser

      // Check ownership
      const existing = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!existing) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      if (existing.owner_id !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      const {
        name,
        description,
        genreFilters,
        textPreferences,
        exampleMovieIds,
        exampleSeriesIds,
        mediaTypes,
        includeSeeds,
        webExpand,
        explainPicks,
        minItems,
        maxItems,
        isPinnedRow,
        isActive,
      } = request.body

      const fieldProblem = channelFieldProblem(
        { webExpand, explainPicks, minItems, maxItems },
        { min: existing.min_items ?? null, max: existing.max_items ?? null }
      )
      if (fieldProblem) return reply.status(400).send(fieldProblem)

      const updates: string[] = []
      const values: unknown[] = []
      let paramIndex = 1

      if (name !== undefined) {
        updates.push(`name = $${paramIndex++}`)
        values.push(name)
      }
      if (description !== undefined) {
        updates.push(`description = $${paramIndex++}`)
        values.push(description)
      }
      if (genreFilters !== undefined) {
        updates.push(`genre_filters = $${paramIndex++}`)
        values.push(genreFilters)
      }
      if (textPreferences !== undefined) {
        updates.push(`text_preferences = $${paramIndex++}`)
        values.push(textPreferences)
      }
      if (exampleMovieIds !== undefined) {
        updates.push(`example_movie_ids = $${paramIndex++}`)
        values.push(exampleMovieIds)
      }
      if (exampleSeriesIds !== undefined) {
        updates.push(`example_series_ids = $${paramIndex++}`)
        values.push(exampleSeriesIds)
      }
      if (mediaTypes !== undefined) {
        updates.push(`media_types = $${paramIndex++}`)
        values.push(sanitizeMediaTypes(mediaTypes))
      }
      if (includeSeeds !== undefined) {
        updates.push(`include_seeds = $${paramIndex++}`)
        values.push(includeSeeds)
      }
      if (webExpand !== undefined) {
        updates.push(`web_expand = $${paramIndex++}`)
        values.push(webExpand)
      }
      if (explainPicks !== undefined) {
        updates.push(`explain_picks = $${paramIndex++}`)
        values.push(explainPicks)
      }
      if (minItems !== undefined) {
        updates.push(`min_items = $${paramIndex++}`)
        values.push(minItems)
      }
      if (maxItems !== undefined) {
        updates.push(`max_items = $${paramIndex++}`)
        values.push(maxItems)
      }
      if (isPinnedRow !== undefined) {
        updates.push(`is_pinned_row = $${paramIndex++}`)
        values.push(isPinnedRow)
      }
      if (isActive !== undefined) {
        updates.push(`is_active = $${paramIndex++}`)
        values.push(isActive)
      }

      if (updates.length === 0) {
        return reply.status(400).send({ error: 'No fields to update' })
      }

      values.push(id)
      const channel = await queryOne<ChannelRow>(
        `UPDATE channels SET ${updates.join(', ')}, updated_at = NOW()
         WHERE id = $${paramIndex}
         RETURNING *`,
        values
      )

      // Saving a new description is not a generate, so nothing would otherwise carry it to the
      // media server until the next refresh. Metadata only — the item list is left alone. Awaited
      // so the library is already correct when the dialog closes, but never allowed to fail the
      // save (core swallows media-server errors; this catch covers the unexpected).
      if (description !== undefined && description !== existing.description) {
        try {
          await syncChannelDescription(id)
        } catch (err) {
          request.log.error({ err, channelId: id }, 'Failed to push channel description')
        }
      }

      return reply.send({ channel })
    }
  )

  /**
   * DELETE /api/channels/:id
   * Delete channel
   */
  fastify.delete<{ Params: { id: string } }>(
    '/api/channels/:id',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const currentUser = request.user as SessionUser

      const existing = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!existing) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      if (existing.owner_id !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      // Collections are everyone-visible — remove the Box Set from the media server so deleting
      // the config doesn't leave an orphan in the library. Best-effort; never blocks the delete.
      if (existing.output_type === 'collection') {
        try {
          await deleteChannelCollection(id)
        } catch (err) {
          request.log.error({ err, channelId: id }, 'Failed to delete channel collection')
        }
      }

      await query('DELETE FROM channels WHERE id = $1', [id])

      return reply.send({ success: true })
    }
  )
}



