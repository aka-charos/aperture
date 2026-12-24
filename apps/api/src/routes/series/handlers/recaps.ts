/**
 * Season recaps for a show (core recaps/, job `find-season-recaps`).
 *
 * GET  /api/series/:id/recaps                  every season with a recap, and whether this viewer sees it covered
 * POST /api/series/:id/recaps/reveal           "I've seen this season": covers lift through it
 * POST /api/series/:id/recaps/:season/report   "wrong video?": an open report, for an admin to rule on
 * DELETE /api/series/:id/recaps/:season/report the reporter withdraws their open report
 *
 * A report changes nothing until an admin rules (core recaps/reports.ts,
 * admin routes in ./recapReports.ts), except that the recap is sent covered,
 * with `reported: true`, to everyone: a wrong recap is usually a spoiler.
 *
 * A recap is never withheld because of the viewer's record: people watch
 * elsewhere. The record only decides the spoiler cover (`covered`, decided
 * here by core `recapCovered`), which the viewer can lift. A recap is left
 * out where this library copy may number seasons differently from TMDb (core
 * `numberingAgrees`), since recaps are stored by TMDb season.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  highestPlayedSeason,
  numberingAgrees,
  openRecapReport,
  readRecapReportFlags,
  readSeasonNumbering,
  readShowRecaps,
  recapCovered,
  recapReportNote,
  recordReveal,
  revealedThrough,
  withdrawRecapReport,
  RECAP_REPORT_NOTE_MAX,
  RECAP_REPORT_REASONS,
  type RecapReportReason,
} from '@aperture/core'
import { queryOne } from '../../../lib/db.js'
import { requireAuth } from '../../../plugins/auth.js'
import { titleInScope } from '../../../lib/viewerScope.js'
import { createChildLogger } from '../../../lib/logger.js'

const logger = createChildLogger('recaps')

const idParam = {
  type: 'object',
  properties: { id: { type: 'string', format: 'uuid' } },
  required: ['id'],
} as const

/** The show's TMDb id when the viewer may open it; null answers like a missing show. */
async function showTmdbId(request: FastifyRequest, id: string): Promise<number | null> {
  if (!(await titleInScope(request, 'series', id))) return null
  const row = await queryOne<{ tmdb_id: string | null }>(`SELECT tmdb_id FROM series WHERE id = $1`, [id])
  const tmdbId = row?.tmdb_id ? Number(row.tmdb_id) : NaN
  return Number.isInteger(tmdbId) && tmdbId > 0 ? tmdbId : null
}

export function registerRecapsHandlers(fastify: FastifyInstance) {
  fastify.get<{ Params: { id: string } }>(
    '/api/series/:id/recaps',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['series'],
        summary: 'Season recaps (YouTube) for a show, with the viewer\'s spoiler covers',
        params: idParam,
      },
    },
    async (request, reply) => {
      const tmdbId = await showTmdbId(request, request.params.id)
      if (tmdbId === null) {
        // No TMDb id means no recaps were ever looked up: an empty list, not an error.
        if (!(await titleInScope(request, 'series', request.params.id))) {
          return reply.status(404).send({ error: 'Series not found' })
        }
        return reply.send({ seasons: [] })
      }
      const userId = request.user!.id
      const [recaps, played, revealed, numbering, reports] = await Promise.all([
        readShowRecaps(tmdbId),
        highestPlayedSeason(userId, tmdbId),
        revealedThrough(userId, tmdbId),
        readSeasonNumbering(tmdbId, request.params.id),
        readRecapReportFlags(tmdbId, userId),
      ])
      return reply.send({
        // Recaps are stored by TMDb season and drawn on this library copy's
        // season: where the two numberings may disagree, none is sent.
        seasons: recaps
          .filter((r) => numberingAgrees({ season: r.season, ...numbering }))
          .map((r) => {
            const flag = reports.get(r.season)
            const reported = flag?.reported === true
            return {
              ...r,
              // A reported recap is covered for everyone until an admin rules, "I've seen it" or not.
              covered: reported || recapCovered(r.season, played, revealed),
              reported,
              reportedByYou: flag?.reportedByYou === true,
            }
          }),
      })
    }
  )

  fastify.post<{ Params: { id: string }; Body: { season: number } }>(
    '/api/series/:id/recaps/reveal',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['series'],
        summary: 'Record that the viewer has seen a show up to a season (lifts recap spoiler covers)',
        params: idParam,
        body: {
          type: 'object',
          properties: { season: { type: 'integer', minimum: 1, maximum: 1000 } },
          required: ['season'],
        },
      },
    },
    async (request, reply) => {
      const tmdbId = await showTmdbId(request, request.params.id)
      if (tmdbId === null) return reply.status(404).send({ error: 'Series not found' })
      await recordReveal(request.user!.id, tmdbId, request.body.season)
      return reply.send({ ok: true })
    }
  )

  const reportParams = {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      season: { type: 'integer', minimum: 1, maximum: 1000 },
    },
    required: ['id', 'season'],
  } as const
  const videoIdProperty = { type: 'string', pattern: '^[A-Za-z0-9_-]{11}$' } as const

  fastify.post<{
    Params: { id: string; season: number }
    Body: { videoId: string; reason: RecapReportReason; note?: string }
  }>(
    '/api/series/:id/recaps/:season/report',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['series'],
        summary: 'Report a season\'s recap as the wrong video, for an admin to confirm or dismiss',
        params: reportParams,
        body: {
          type: 'object',
          properties: {
            videoId: videoIdProperty,
            reason: { type: 'string', enum: [...RECAP_REPORT_REASONS] },
            note: { type: 'string', maxLength: RECAP_REPORT_NOTE_MAX * 2 },
          },
          required: ['videoId', 'reason'],
        },
      },
    },
    async (request, reply) => {
      const tmdbId = await showTmdbId(request, request.params.id)
      if (tmdbId === null) return reply.status(404).send({ error: 'Series not found' })
      const outcome = await openRecapReport({
        tmdbId,
        season: request.params.season,
        videoId: request.body.videoId,
        userId: request.user!.id,
        reason: request.body.reason,
        note: recapReportNote(request.body.note),
      })
      if (outcome === 'reported') {
        logger.info(
          {
            tmdbId,
            season: request.params.season,
            videoId: request.body.videoId,
            reason: request.body.reason,
            userId: request.user!.id,
          },
          'Season recap reported as wrong'
        )
      }
      // An earlier report of theirs on the same video is still a report: the same answer.
      return reply.send({ reported: outcome !== 'notShown' })
    }
  )

  fastify.delete<{ Params: { id: string; season: number }; Querystring: { videoId: string } }>(
    '/api/series/:id/recaps/:season/report',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['series'],
        summary: 'Withdraw the viewer\'s own open report on a season\'s recap',
        params: reportParams,
        querystring: { type: 'object', properties: { videoId: videoIdProperty }, required: ['videoId'] },
      },
    },
    async (request, reply) => {
      const tmdbId = await showTmdbId(request, request.params.id)
      if (tmdbId === null) return reply.status(404).send({ error: 'Series not found' })
      const withdrawn = await withdrawRecapReport({
        tmdbId,
        season: request.params.season,
        videoId: request.query.videoId,
        userId: request.user!.id,
      })
      return reply.send({ withdrawn })
    }
  )
}
