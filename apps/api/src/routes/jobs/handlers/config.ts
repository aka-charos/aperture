/**
 * Jobs Configuration Handlers
 */

import type { FastifyInstance } from 'fastify'
import {
  getJobConfig,
  setJobConfig,
  formatSchedule,
  createChildLogger,
  type JobConfig,
  type ScheduleType,
} from '@aperture/core'
import { requireAdmin } from '../../../plugins/auth.js'
import { refreshJobSchedule } from '../../../lib/scheduler.js'
import { jobSchemas } from '../schemas.js'
import { jobDefinitions } from '../definitions.js'
import { runLimitError } from '../runLimit.js'
import { scheduleInputError } from '../scheduleInput.js'

/**
 * Is this a job at all?
 *
 * Against the job catalogue, exactly as run.ts, list.ts and startJob.ts do.
 * This used to ask core's `getValidJobNames()`, which returned the keys of a
 * separate defaults map in another package -- so four correctly registered jobs
 * answered 404 here while working everywhere else.
 */
function isKnownJob(name: string): boolean {
  return jobDefinitions.some((j) => j.name === name)
}

/** The config as both routes return it. */
function toResponseConfig(config: JobConfig) {
  return {
    jobName: config.jobName,
    scheduleType: config.scheduleType,
    scheduleHour: config.scheduleHour,
    scheduleMinute: config.scheduleMinute,
    scheduleDayOfWeek: config.scheduleDayOfWeek,
    scheduleDaysOfWeek: config.scheduleDaysOfWeek,
    scheduleIntervalHours: config.scheduleIntervalHours,
    scheduleIntervalMinutes: config.scheduleIntervalMinutes,
    maxItemsPerRun: config.maxItemsPerRun,
    isEnabled: config.isEnabled,
    formatted: formatSchedule(config),
  }
}

const logger = createChildLogger('jobs-config')

export async function registerConfigHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/jobs/:name/config
   * Get job schedule configuration
   */
  fastify.get<{ Params: { name: string } }>(
    '/api/jobs/:name/config',
    { preHandler: requireAdmin, schema: jobSchemas.getJobConfig },
    async (request, reply) => {
      const { name } = request.params

      if (!isKnownJob(name)) {
        return reply.status(404).send({ error: 'Job not found' })
      }

      const config = await getJobConfig(name)

      return reply.send({ config: toResponseConfig(config) })
    }
  )

  /**
   * PATCH /api/jobs/:name/config
   * Update job schedule configuration
   */
  fastify.patch<{
    Params: { name: string }
    Body: {
      scheduleType?: ScheduleType
      scheduleHour?: number | null
      scheduleMinute?: number | null
      scheduleDayOfWeek?: number | null
      scheduleDaysOfWeek?: number[] | null
      scheduleIntervalHours?: number | null
      scheduleIntervalMinutes?: number | null
      maxItemsPerRun?: number | null
      isEnabled?: boolean
    }
  }>(
    '/api/jobs/:name/config',
    { preHandler: requireAdmin, schema: jobSchemas.updateJobConfig },
    async (request, reply) => {
      const { name } = request.params
      const updates = request.body

      const definition = jobDefinitions.find((j) => j.name === name)
      if (!definition) {
        return reply.status(404).send({ error: 'Job not found' })
      }

      // One check for a job's schedule and a chain's (scheduleInput.ts).
      const scheduleProblem = scheduleInputError(updates)
      if (scheduleProblem) {
        return reply.status(400).send({ error: scheduleProblem })
      }

      // The per-run cap is only accepted for a job that declares one, and only
      // inside its declared range -- see runLimit.ts.
      if (updates.maxItemsPerRun !== undefined) {
        const problem = runLimitError(definition.runLimit, updates.maxItemsPerRun)
        if (problem) {
          return reply.status(400).send({ error: problem })
        }
      }

      try {
        const config = await setJobConfig(name, updates)
        logger.info({ job: name, config: updates }, 'Job config updated')

        // Refresh the scheduler for this job
        try {
          await refreshJobSchedule(name)
        } catch (schedErr) {
          // Saved but not running: say so, or the dialog closes on a schedule
          // the scheduler never took up.
          logger.error({ err: schedErr, job: name }, 'Failed to refresh job schedule')
          return reply.status(503).send({
            error: 'The schedule was saved, but the scheduler could not apply it. Save again to retry.',
          })
        }

        return reply.send({
          config: toResponseConfig(config),
          message: 'Job configuration updated',
        })
      } catch (err) {
        logger.error({ err, job: name }, 'Failed to update job config')
        return reply.status(500).send({ error: 'Failed to update job configuration' })
      }
    }
  )
}
