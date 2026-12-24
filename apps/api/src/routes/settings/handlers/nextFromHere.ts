import type { FastifyInstance } from 'fastify'
import {
  clearModelOrders,
  createChildLogger,
  getHouseholdLibraryScope,
  getNextSummarySizeLimits,
  getUseModelOrder,
  modelOrderCoverage,
  setNextSummarySize,
  setUseModelOrder,
} from '@aperture/core'
import { requireAdmin } from '../../../plugins/auth.js'

const logger = createChildLogger('next-from-here-settings')

const SETTINGS_RESPONSE = {
  type: 'object',
  properties: {
    value: { type: 'integer' },
    default: { type: 'integer' },
    min: { type: 'integer' },
    max: { type: 'integer' },
    modelOrder: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        coverage: {
          type: 'object',
          nullable: true,
          properties: {
            total: { type: 'integer' },
            ordered: { type: 'integer' },
            byModel: {
              type: 'array',
              items: { type: 'object', properties: { model: { type: 'string' }, titles: { type: 'integer' } } },
            },
          },
        },
      },
    },
  },
} as const

/**
 * Next from here's two settings: how many suggestions a title's own page shows,
 * and whether the orders a language model made are used, with how many titles
 * have one and which model made them; and the removal of one model's orders.
 * The size's limits travel with the value, decided in core
 * (`nextFromHere/summarySize.ts`), so the console holds no copy of them; a
 * value outside them is refused, never clamped.
 */
export function registerNextFromHereSettingsHandlers(fastify: FastifyInstance) {
  /** The settings, and the counts when they can be read: a count is no reason to refuse a setting. */
  const settings = async () => {
    const [size, enabled, coverage] = await Promise.all([
      getNextSummarySizeLimits(),
      getUseModelOrder(),
      getHouseholdLibraryScope()
        .then(modelOrderCoverage)
        .catch((err: unknown) => {
          logger.warn({ err }, 'Could not count the titles a model has ordered')
          return null
        }),
    ])
    return { ...size, modelOrder: { enabled, coverage } }
  }

  fastify.get(
    '/api/settings/next-from-here',
    {
      preHandler: requireAdmin,
      schema: {
        tags: ['settings'],
        summary: "Suggestions shown on a title's page, and the stored model orders",
        response: { 200: SETTINGS_RESPONSE },
      },
    },
    settings
  )

  fastify.patch<{ Body: { summarySize?: number; useModelOrder?: boolean } }>(
    '/api/settings/next-from-here',
    {
      preHandler: requireAdmin,
      schema: {
        tags: ['settings'],
        summary: "Set how many suggestions a title's page shows, or whether the stored model orders are used",
        body: {
          type: 'object',
          minProperties: 1,
          properties: { summarySize: { type: 'integer' }, useModelOrder: { type: 'boolean' } },
        },
        response: { 200: SETTINGS_RESPONSE },
      },
    },
    async (request, reply) => {
      const { summarySize, useModelOrder } = request.body
      try {
        if (summarySize !== undefined) await setNextSummarySize(summarySize)
      } catch (err) {
        if (err instanceof RangeError) return reply.status(400).send({ error: err.message })
        throw err
      }
      if (useModelOrder !== undefined) await setUseModelOrder(useModelOrder)
      return settings()
    }
  )

  fastify.delete<{ Querystring: { model: string } }>(
    '/api/settings/next-from-here/orders',
    {
      preHandler: requireAdmin,
      schema: {
        tags: ['settings'],
        summary: "Remove one model's stored orders, so those titles list by similarity and are asked again",
        querystring: {
          type: 'object',
          required: ['model'],
          properties: { model: { type: 'string', minLength: 1 } },
        },
        response: { 200: SETTINGS_RESPONSE },
      },
    },
    async (request) => {
      const cleared = await clearModelOrders(request.query.model)
      logger.info({ model: request.query.model, cleared }, "Removed a model's Next from here orders")
      return settings()
    }
  )
}
