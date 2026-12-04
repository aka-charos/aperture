import type { FastifyInstance } from 'fastify'
import { query, queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import {
  updateChannelPlaylist,
  updateChannelCollection,
  buildChannelPlan,
  displayRatingSql,
  generateChannelPickReasons,
  getMediaServerProvider,
  getMediaServerApiKey,
  type ChannelRecommendation,
} from '@aperture/core'
import type { ChannelRow } from '../types.js'
import { PreviewRuns } from '../previewRuns.js'

/**
 * Hydrate collection item IDs (media-server provider item ids) into the same rich shape the
 * playlist view returns. getCollectionItems only yields ids, so we look the titles up in our own
 * DB and preserve the collection's order. playlistItemId mirrors the item id so the shared view
 * dialog can remove a collection member by that id.
 *
 * Both tables are searched: a channel with series in its media types writes series items into the
 * collection, and a movies-only lookup would silently drop them from the view.
 */
async function hydrateCollectionItems(providerItemIds: string[]) {
  if (providerItemIds.length === 0) return []

  const result = await query<{
    provider_item_id: string
    title: string
    year: number | null
    poster_url: string | null
    runtime: number | null
  }>(
    `SELECT provider_item_id, title, year, poster_url, runtime_minutes AS runtime
     FROM movies WHERE provider_item_id = ANY($1)
     UNION ALL
     SELECT provider_item_id, title, year, poster_url, NULL AS runtime
     FROM series WHERE provider_item_id = ANY($1)`,
    [providerItemIds]
  )

  const byId = new Map(result.rows.map((m) => [m.provider_item_id, m]))
  return providerItemIds
    .map((pid) => byId.get(pid))
    .filter((m): m is NonNullable<typeof m> => m !== undefined)
    .map((m) => ({
      id: m.provider_item_id,
      playlistItemId: m.provider_item_id,
      title: m.title,
      year: m.year,
      posterUrl: m.poster_url,
      runtime: m.runtime,
    }))
}

/**
 * Add everything the preview cards show beyond the id/title/year buildChannelItems carries:
 * artwork, synopsis, community rating and genres, looked up by Aperture id in the table each
 * item's media type points at. Order is preserved — a preview is a proposal for the exact order
 * that gets written.
 */
async function hydratePreviewItems(recommendations: ChannelRecommendation[]) {
  if (recommendations.length === 0) return []

  const movieIds = recommendations.filter((r) => r.mediaType === 'movie').map((r) => r.itemId)
  const seriesIds = recommendations.filter((r) => r.mediaType === 'series').map((r) => r.itemId)

  const result = await query<{
    id: string
    poster_url: string | null
    runtime: number | null
    overview: string | null
    community_rating: string | number | null
    genres: string[] | null
  }>(
    `SELECT id, poster_url, runtime_minutes AS runtime, overview, ${displayRatingSql()} AS community_rating, genres
     FROM movies WHERE id = ANY($1)
     UNION ALL
     SELECT id, poster_url, NULL AS runtime, overview, ${displayRatingSql()} AS community_rating, genres
     FROM series WHERE id = ANY($2)`,
    [movieIds, seriesIds]
  )

  const byId = new Map(result.rows.map((r) => [r.id, r]))
  return recommendations.map((rec) => {
    const row = byId.get(rec.itemId)
    return {
      // The media server speaks provider item ids; that is also what comes back on confirm.
      id: rec.providerItemId,
      itemId: rec.itemId,
      mediaType: rec.mediaType,
      title: rec.title,
      year: rec.year,
      posterUrl: row?.poster_url ?? null,
      runtime: row?.runtime ?? null,
      overview: row?.overview ?? null,
      // NUMERIC comes back as a string from pg; the card wants a number to format.
      rating: row?.community_rating != null ? Number(row.community_rating) : null,
      genres: row?.genres ?? [],
      isSeed: !!rec.isSeed,
      fromWeb: !!rec.fromWeb,
    }
  })
}

/**
 * Attach a one-line "why this is here" to each generated pick.
 *
 * Seeds are excluded: the user chose those by name and the card already badges them, so asking a
 * model to justify them would spend tokens explaining their own choice back to them. Failing open
 * is deliberate — no writing model configured, or a provider that errors, costs the notes and
 * nothing else.
 */
type HydratedPreviewItem = Awaited<ReturnType<typeof hydratePreviewItems>>[number]

async function attachPreviewReasons(
  channelId: string,
  items: HydratedPreviewItem[]
): Promise<Array<HydratedPreviewItem & { reason?: string }>> {
  const generated = items.filter((item) => !item.isSeed)
  if (generated.length === 0) return items

  const reasons = await generateChannelPickReasons(
    channelId,
    generated.map(({ itemId, title, year, overview, fromWeb }) => ({ itemId, title, year, overview, fromWeb }))
  )

  if (reasons.size === 0) return items
  return items.map((item) => {
    const reason = reasons.get(item.itemId)
    return reason ? { ...item, reason } : item
  })
}

interface PreviewResult {
  items: Array<HydratedPreviewItem & { reason?: string }>
  listSize: { min: number; max: number }
  generated: number
  fromWeb: number
  belowMinimum: boolean
  webSearch: string
  /** The web searches that ran, and the tags library picks were kept to. */
  webQueries: string[]
  themeKeywords: string[]
  /** True while the one-line reasons are still being written (a published partial). */
  reasonsPending: boolean
}

/**
 * Build what a generate would write, with what the dialog needs to explain it. Runs in the
 * background (`previewRuns`), so its length is never bounded by a proxy's patience. The list is
 * published as soon as it exists; the reasons, the slowest part, follow in the final result.
 */
async function buildPreview(
  channelId: string,
  publish: (partial: PreviewResult) => void
): Promise<PreviewResult> {
  // Same options a manual generate uses, so the preview is what would actually be written.
  const plan = await buildChannelPlan(channelId, { webExpand: true })
  const hydrated = await hydratePreviewItems(plan.items)
  // Decided here: the dialog words these, it never compares counts itself.
  const facts = {
    listSize: plan.listSize,
    generated: plan.generated,
    fromWeb: plan.fromWeb,
    belowMinimum: plan.generated < plan.listSize.min,
    webSearch: plan.webSearch,
    webQueries: plan.webQueries,
    themeKeywords: plan.themeKeywords,
  }
  // The owner can switch the reasons off per list (channels.explain_picks, absent = on): the list
  // is then final as built, with no model calls after it.
  const explain = await queryOne<{ explain_picks: boolean | null }>(
    'SELECT explain_picks FROM channels WHERE id = $1',
    [channelId]
  )
  if (explain?.explain_picks === false) return { items: hydrated, ...facts, reasonsPending: false }

  publish({ items: hydrated, ...facts, reasonsPending: true })
  // Costs one short model call per 8 picks. Worth it: without a rationale the preview asks the
  // owner to approve a ranked list whose ranking they cannot see.
  const items = await attachPreviewReasons(channelId, hydrated)
  return { items, ...facts, reasonsPending: false }
}

const previewRuns = new PreviewRuns<PreviewResult>()

/** Who may read a run: the person who started it, for that channel. */
const previewKey = (userId: string, channelId: string) => `${userId}:${channelId}`

/** The channel's version: every edit (the dialog, a seed from the preview) restamps `updated_at`. */
const channelVersion = (channel: ChannelRow) => new Date(channel.updated_at).toISOString()

export function registerPlaylistHandlers(fastify: FastifyInstance) {
  /**
   * POST /api/channels/:id/preview
   * Compute what a generate would write, without touching the media server.
   */
  fastify.post<{ Params: { id: string }; Body?: { fresh?: unknown } }>(
    '/api/channels/:id/preview',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const currentUser = request.user as SessionUser

      const channel = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!channel) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      if (channel.owner_id !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      // Started, not awaited: the page polls the GET below. A start for the same person and
      // channel picks up the build already running, or its result if nobody has read it (the
      // preview was closed, or the page left, while it built); `fresh` (Regenerate) never does.
      const { id: previewId, joined } = previewRuns.start(
        previewKey(currentUser.id, id),
        (publish) => buildPreview(id, publish),
        (err) => {
          request.log.error({ err, channelId: id }, 'Failed to preview channel output')
          return 'Failed to build the preview'
        },
        // A build of the channel as it was before an edit is never handed out again.
        { fresh: request.body?.fresh === true, stamp: channelVersion(channel) }
      )
      return reply.status(202).send({ previewId, joined })
    }
  )

  /**
   * GET /api/channels/:id/preview/:previewId
   * Poll a preview started above: `running`, `done` with the list, or `failed`. A run the API
   * no longer knows (restarted, expired) or that another person started is a 404.
   */
  fastify.get<{ Params: { id: string; previewId: string } }>(
    '/api/channels/:id/preview/:previewId',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id, previewId } = request.params
      const currentUser = request.user as SessionUser
      const run = previewRuns.get(previewId, previewKey(currentUser.id, id))
      if (!run) {
        return reply.status(404).send({ error: 'Preview not found; start it again' })
      }
      if (run.status === 'done') return reply.send({ status: 'done', ...run.result })
      return reply.send(run)
    }
  )

  /**
   * DELETE /api/channels/:id/preview/:previewId
   * The person closed a preview that was on screen: the next start builds anew rather than
   * handing it back. The build itself is not stopped.
   */
  fastify.delete<{ Params: { id: string; previewId: string } }>(
    '/api/channels/:id/preview/:previewId',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id, previewId } = request.params
      const currentUser = request.user as SessionUser
      if (!previewRuns.discard(previewId, previewKey(currentUser.id, id))) {
        return reply.status(404).send({ error: 'Preview not found' })
      }
      return reply.status(204).send()
    }
  )

  /**
   * POST /api/channels/:id/generate
   * Generate/refresh playlist for channel. An itemIds body writes exactly that list (the set the
   * user approved in the preview dialog) instead of sampling a fresh one.
   */
  fastify.post<{ Params: { id: string }; Body?: { itemIds?: string[] } }>(
    '/api/channels/:id/generate',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const currentUser = request.user as SessionUser
      const approvedItemIds = request.body?.itemIds

      const channel = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!channel) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      if (channel.owner_id !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      try {
        // Manual generate always attempts web-search expansion (no-op unless the Web Search
        // role is configured), except when the caller already approved a list. Generate once and
        // use the written item count for the message.
        const opts = approvedItemIds?.length
          ? { itemIds: approvedItemIds }
          : { webExpand: true }

        if (channel.output_type === 'collection') {
          const { collectionId, itemCount } = await updateChannelCollection(id, opts)
          return reply.send({
            collectionId,
            itemCount,
            message: `Collection updated with ${itemCount} items`,
          })
        }

        const { playlistId, itemCount } = await updateChannelPlaylist(id, opts)
        return reply.send({
          playlistId,
          itemCount,
          message: `Playlist updated with ${itemCount} items`,
        })
      } catch (err) {
        request.log.error({ err, channelId: id }, 'Failed to generate channel output')
        return reply.status(500).send({ error: 'Failed to generate playlist' })
      }
    }
  )

  /**
   * GET /api/channels/:id/items
   * Get playlist items for a channel
   */
  fastify.get<{ Params: { id: string } }>(
    '/api/channels/:id/items',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const currentUser = request.user as SessionUser

      const channel = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!channel) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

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

      const apiKey = await getMediaServerApiKey()
      if (!apiKey) {
        return reply.status(500).send({ error: 'Media server API key not configured' })
      }

      try {
        const provider = await getMediaServerProvider()

        if (channel.output_type === 'collection') {
          if (!channel.collection_id) {
            return reply.send({ items: [], message: 'No collection generated yet' })
          }
          const ids = await provider.getCollectionItems(apiKey, channel.collection_id)
          const items = await hydrateCollectionItems(ids)
          return reply.send({ items, collectionId: channel.collection_id })
        }

        if (!channel.playlist_id) {
          return reply.send({ items: [], message: 'No playlist generated yet' })
        }
        const items = await provider.getPlaylistItems(apiKey, channel.playlist_id)
        return reply.send({ items, playlistId: channel.playlist_id })
      } catch (err) {
        request.log.error({ err, channelId: id }, 'Failed to get channel items')
        return reply.status(500).send({ error: 'Failed to get playlist items' })
      }
    }
  )

  /**
   * DELETE /api/channels/:id/items/:entryId
   * Remove an item from the playlist
   */
  fastify.delete<{ Params: { id: string; entryId: string } }>(
    '/api/channels/:id/items/:entryId',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id, entryId } = request.params
      const currentUser = request.user as SessionUser

      const channel = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!channel) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      if (channel.owner_id !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      const apiKey = await getMediaServerApiKey()
      if (!apiKey) {
        return reply.status(500).send({ error: 'Media server API key not configured' })
      }

      try {
        const provider = await getMediaServerProvider()

        if (channel.output_type === 'collection') {
          if (!channel.collection_id) {
            return reply.status(400).send({ error: 'No collection exists for this channel' })
          }
          await provider.removeCollectionItems(apiKey, channel.collection_id, [entryId])
        } else {
          if (!channel.playlist_id) {
            return reply.status(400).send({ error: 'No playlist exists for this channel' })
          }
          await provider.removePlaylistItems(apiKey, channel.playlist_id, [entryId])
        }

        return reply.send({ success: true })
      } catch (err) {
        request.log.error({ err, channelId: id, entryId }, 'Failed to remove channel item')
        return reply.status(500).send({ error: 'Failed to remove item' })
      }
    }
  )

  /**
   * POST /api/channels/:id/items
   * Add items to the playlist
   */
  fastify.post<{ Params: { id: string }; Body: { itemIds: string[] } }>(
    '/api/channels/:id/items',
    { preHandler: requireAuth, schema: { tags: ["playlists"] } },
    async (request, reply) => {
      const { id } = request.params
      const { itemIds } = request.body
      const currentUser = request.user as SessionUser

      const channel = await queryOne<ChannelRow>(`SELECT * FROM channels WHERE id = $1`, [id])

      if (!channel) {
        return reply.status(404).send({ error: 'Channel not found' })
      }

      if (channel.owner_id !== currentUser.id && !currentUser.isAdmin) {
        return reply.status(403).send({ error: 'Forbidden' })
      }

      if (!itemIds || itemIds.length === 0) {
        return reply.status(400).send({ error: 'No items provided' })
      }

      const apiKey = await getMediaServerApiKey()
      if (!apiKey) {
        return reply.status(500).send({ error: 'Media server API key not configured' })
      }

      try {
        const provider = await getMediaServerProvider()

        if (channel.output_type === 'collection') {
          if (!channel.collection_id) {
            return reply.status(400).send({ error: 'No collection exists for this channel' })
          }
          await provider.addCollectionItems(apiKey, channel.collection_id, itemIds)
        } else {
          if (!channel.playlist_id) {
            return reply.status(400).send({ error: 'No playlist exists for this channel' })
          }
          await provider.addPlaylistItems(apiKey, channel.playlist_id, itemIds)
        }

        return reply.send({ success: true, addedCount: itemIds.length })
      } catch (err) {
        request.log.error({ err, channelId: id, itemIds }, 'Failed to add channel items')
        return reply.status(500).send({ error: 'Failed to add items' })
      }
    }
  )
}



