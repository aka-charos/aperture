/**
 * The admin's side of season recap reports (core recaps/reports.ts).
 *
 * GET  /api/recap-reports          every recap with an open report, with who reported it and why
 * GET  /api/recap-reports/count    how many recaps wait for a ruling (the app-bar badge)
 * POST /api/recap-reports/resolve  confirm (reject the video, look again) or dismiss
 *
 * Admin surfaces see every show, so nothing here is narrowed to a viewer's
 * library scope.
 */
import type { FastifyInstance } from 'fastify'
import {
  countOpenRecapReports,
  listOpenRecapReports,
  resolveRecapReports,
  type RecapReportDecision,
} from '@aperture/core'
import { requireAdmin } from '../../../plugins/auth.js'
import { createChildLogger } from '../../../lib/logger.js'

const logger = createChildLogger('recaps')

export function registerRecapReportsHandlers(fastify: FastifyInstance) {
  fastify.get(
    '/api/recap-reports',
    {
      preHandler: requireAdmin,
      schema: { tags: ['series'], summary: 'Season recaps reported as the wrong video, waiting for a ruling' },
    },
    async (_request, reply) => reply.send({ recaps: await listOpenRecapReports() })
  )

  fastify.get(
    '/api/recap-reports/count',
    {
      preHandler: requireAdmin,
      schema: { tags: ['series'], summary: 'How many reported season recaps wait for a ruling' },
    },
    async (_request, reply) => reply.send({ count: await countOpenRecapReports() })
  )

  fastify.post<{ Body: { tmdbId: number; season: number; videoId: string; decision: RecapReportDecision } }>(
    '/api/recap-reports/resolve',
    {
      preHandler: requireAdmin,
      schema: {
        tags: ['series'],
        summary: 'Confirm (the video is never offered for that season again) or dismiss a reported season recap',
        body: {
          type: 'object',
          properties: {
            tmdbId: { type: 'integer', minimum: 1 },
            season: { type: 'integer', minimum: 1, maximum: 1000 },
            videoId: { type: 'string', pattern: '^[A-Za-z0-9_-]{11}$' },
            decision: { type: 'string', enum: ['confirm', 'dismiss'] },
          },
          required: ['tmdbId', 'season', 'videoId', 'decision'],
        },
      },
    },
    async (request, reply) => {
      const outcome = await resolveRecapReports({ ...request.body, adminId: request.user!.id })
      if (outcome === 'nothingOpen') {
        // Someone else ruled first, the reporters withdrew, or the season shows another video now.
        return reply.status(409).send({ error: 'This recap has no open report any more', code: 'RECAP_REPORT_CLOSED' })
      }
      logger.info({ ...request.body, adminId: request.user!.id, outcome }, 'Season recap report resolved')
      return reply.send({ outcome })
    }
  )
}
