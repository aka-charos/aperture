/**
 * Conversation management handlers
 */
import type { FastifyInstance } from 'fastify'
import { query, queryOne } from '../../../lib/db.js'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import { requireCapability } from '../../../lib/permissions.js'
import type { ConversationRow, MessageRow } from '../types.js'
import { isTurnActive, stopTurn } from '../helpers/activeTurns.js'
import { stripLeakedToolMarkup } from '../helpers/leakedToolMarkup.js'

/**
 * A saved answer as the reader sees it. Answers saved before F-204 may hold a
 * tool call the model wrote as text; it is not shown, and the stored row is
 * left as it was.
 */
function withoutLeakedMarkup(row: MessageRow): MessageRow {
  if (row.role !== 'assistant') return row
  const parts = row.parts?.flatMap((part) => {
    if (typeof part !== 'object' || part === null) return [part]
    const record = part as { type?: unknown; text?: unknown }
    if (record.type !== 'text' || typeof record.text !== 'string') return [part]
    const text = stripLeakedToolMarkup(record.text)
    if (text === record.text) return [part]
    return text.trim() ? [{ ...record, text }] : []
  })
  return { ...row, content: stripLeakedToolMarkup(row.content ?? ''), parts: parts ?? null }
}
import { suggestNextReplies } from '../nextReplies.js'
import { withInferenceContext } from '@aperture/core'

/** The longest title a conversation may be renamed to. */
export const CONVERSATION_TITLE_MAX = 200

/**
 * A title is a short string: anything else (another type, a megabyte of text)
 * used to be stored as sent. Automatic titles are about 50 characters.
 */
export const renameConversationSchema = {
  tags: ['ai-assistant'],
  body: {
    type: 'object' as const,
    required: ['title'] as string[],
    properties: { title: { type: 'string' as const, minLength: 1, maxLength: CONVERSATION_TITLE_MAX } },
  },
}

/** Creating takes the same title rules; the title is optional ('New Chat'). */
export const createConversationSchema = {
  tags: ['ai-assistant'],
  body: {
    type: 'object' as const,
    properties: { title: { type: 'string' as const, minLength: 1, maxLength: CONVERSATION_TITLE_MAX } },
  },
}

export function registerConversationHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/assistant/conversations
   * List user's conversations
   */
  fastify.get('/api/assistant/conversations', { preHandler: [requireAuth, requireCapability('assistant')], schema: { tags: ["ai-assistant"] } }, async (request, reply) => {
    const user = request.user as SessionUser

    const conversations = await query<ConversationRow>(
      `SELECT id, title, created_at, updated_at
       FROM assistant_conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 50`,
      [user.id]
    )

    return reply.send({ conversations: conversations.rows })
  })

  /**
   * POST /api/assistant/conversations
   * Create a new conversation
   */
  fastify.post<{ Body: { title?: string } }>(
    '/api/assistant/conversations',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: createConversationSchema },
    async (request, reply) => {
      const user = request.user as SessionUser
      const title = request.body?.title?.trim() || 'New Chat'

      const conversation = await queryOne<ConversationRow>(
        `INSERT INTO assistant_conversations (user_id, title)
         VALUES ($1, $2)
         RETURNING id, title, created_at, updated_at`,
        [user.id, title]
      )

      return reply.status(201).send({ conversation })
    }
  )

  /**
   * GET /api/assistant/conversations/:id
   * Get a conversation with its messages
   */
  fastify.get<{ Params: { id: string } }>(
    '/api/assistant/conversations/:id',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: { tags: ["ai-assistant"] } },
    async (request, reply) => {
      try {
        const user = request.user as SessionUser
        const { id } = request.params

        const conversation = await queryOne<ConversationRow>(
          `SELECT id, title, created_at, updated_at
           FROM assistant_conversations
           WHERE id = $1 AND user_id = $2`,
          [id, user.id]
        )

        if (!conversation) {
          return reply.status(404).send({ error: 'Conversation not found' })
        }

        const messages = await query<MessageRow>(
          `SELECT id, role, content, tool_invocations, parts, created_at
           FROM assistant_messages
           WHERE conversation_id = $1
           ORDER BY created_at ASC`,
          [id]
        )

        return reply.send({
          conversation,
          messages: messages.rows.map(withoutLeakedMarkup).map((m) => ({
            ...m,
            toolInvocations: m.tool_invocations || undefined,
          })),
          // A turn can be running with nobody watching: the chat runtime is
          // destroyed when the reader switches conversations, and a discovery
          // turn takes minutes. Without this the conversation looks finished —
          // the question is here, no answer, no sign one is coming.
          generating: isTurnActive(id),
        })
      } catch (err) {
        request.log.error({ err }, 'Failed to fetch conversation')
        return reply.status(500).send({ error: 'Failed to fetch conversation' })
      }
    }
  )

  /**
   * PATCH /api/assistant/conversations/:id
   * Update conversation (title)
   */
  fastify.patch<{ Params: { id: string }; Body: { title: string } }>(
    '/api/assistant/conversations/:id',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: renameConversationSchema },
    async (request, reply) => {
      const user = request.user as SessionUser
      const { id } = request.params
      const title = request.body.title.trim()
      if (!title) {
        return reply.status(400).send({ error: 'Title is required' })
      }

      const conversation = await queryOne<ConversationRow>(
        `UPDATE assistant_conversations
         SET title = $1, updated_at = NOW()
         WHERE id = $2 AND user_id = $3
         RETURNING id, title, created_at, updated_at`,
        [title, id, user.id]
      )

      if (!conversation) {
        return reply.status(404).send({ error: 'Conversation not found' })
      }

      return reply.send({ conversation })
    }
  )

  /**
   * DELETE /api/assistant/conversations/:id
   * Delete a conversation
   */
  fastify.delete<{ Params: { id: string } }>(
    '/api/assistant/conversations/:id',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: { tags: ["ai-assistant"] } },
    async (request, reply) => {
      const user = request.user as SessionUser
      const { id } = request.params

      const result = await query(
        `DELETE FROM assistant_conversations
         WHERE id = $1 AND user_id = $2`,
        [id, user.id]
      )

      if (result.rowCount === 0) {
        return reply.status(404).send({ error: 'Conversation not found' })
      }

      return reply.status(204).send()
    }
  )

  /**
   * POST /api/assistant/conversations/:id/stop
   * End the turn running in this conversation: its model calls stop, and what
   * was written so far is saved (handlers/chat.ts). Only the conversation's
   * own user can stop it; nothing running and someone else's turn both answer
   * `{ stopped: false }`, so the reply says nothing about other accounts.
   */
  fastify.post<{ Params: { id: string } }>(
    '/api/assistant/conversations/:id/stop',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: { tags: ["ai-assistant"] } },
    async (request, reply) => {
      const user = request.user as SessionUser
      return reply.send({ stopped: stopTurn(request.params.id, user.id) })
    }
  )

  /**
   * POST /api/assistant/conversations/:id/suggestions
   * Up to three short messages the reader might send next, for the latest
   * answer (../nextReplies.ts). Writes nothing; a POST because it spends a
   * model call. Any failure answers an empty list: the suggestions are an
   * extra, and the reader is shown nothing rather than an error.
   */
  fastify.post<{ Params: { id: string } }>(
    '/api/assistant/conversations/:id/suggestions',
    {
      preHandler: [requireAuth, requireCapability('assistant')],
      schema: { tags: ['ai-assistant'], summary: 'Suggested next replies for the latest answer' },
    },
    async (request, reply) => {
      const user = request.user as SessionUser
      const { id } = request.params
      const owned = await queryOne<{ id: string }>(
        `SELECT id FROM assistant_conversations WHERE id = $1 AND user_id = $2`,
        [id, user.id]
      ).catch(() => null)
      if (!owned) return reply.status(404).send({ error: 'Conversation not found' })
      // An answer still being written is not the latest answer yet.
      if (isTurnActive(id)) return reply.send({ suggestions: [] })
      try {
        const suggestions = await withInferenceContext(
          { feature: 'assistant.nextReplies', sessionId: id, userId: user.id },
          () => suggestNextReplies(id, user.id)
        )
        return reply.send({ suggestions })
      } catch (err) {
        request.log.warn({ err, conversationId: id }, 'Suggested replies not written')
        return reply.send({ suggestions: [] })
      }
    }
  )

  /**
   * POST /api/assistant/conversations/:id/messages
   * Add messages to a conversation (for saving chat history)
   */
  fastify.post<{
    Params: { id: string }
    Body: {
      messages: Array<{
        role: string
        content: string
        toolInvocations?: unknown[]
        // The same answer as a sequence rather than two flattened columns; see
        // migration 0158. Optional, because a client that does not send it must
        // keep saving perfectly usable rows.
        parts?: unknown[]
      }>
    }
  }>(
    '/api/assistant/conversations/:id/messages',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: { tags: ["ai-assistant"] } },
    async (request, reply) => {
      const user = request.user as SessionUser
      const { id } = request.params
      const { messages } = request.body

      // Verify ownership
      const conversation = await queryOne<{ id: string }>(
        `SELECT id FROM assistant_conversations WHERE id = $1 AND user_id = $2`,
        [id, user.id]
      )

      if (!conversation) {
        return reply.status(404).send({ error: 'Conversation not found' })
      }

      // Insert messages
      for (const msg of messages) {
        await query(
          `INSERT INTO assistant_messages (conversation_id, role, content, tool_invocations, parts)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            id,
            msg.role,
            msg.content,
            msg.toolInvocations ? JSON.stringify(msg.toolInvocations) : null,
            // An empty array is as good as absent and would only make a row
            // claim an order it does not have.
            msg.parts?.length ? JSON.stringify(msg.parts) : null,
          ]
        )
      }

      // Update conversation title from first user message if still "New Chat"
      const existingConvo = await queryOne<{ title: string }>(
        `SELECT title FROM assistant_conversations WHERE id = $1`,
        [id]
      )

      if (existingConvo?.title === 'New Chat') {
        const firstUserMsg = messages.find((m) => m.role === 'user')
        if (firstUserMsg) {
          const newTitle =
            firstUserMsg.content.substring(0, 50) + (firstUserMsg.content.length > 50 ? '...' : '')
          await query(
            `UPDATE assistant_conversations SET title = $1, updated_at = NOW() WHERE id = $2`,
            [newTitle, id]
          )
        }
      } else {
        await query(`UPDATE assistant_conversations SET updated_at = NOW() WHERE id = $1`, [id])
      }

      return reply.status(201).send({ success: true })
    }
  )
}

