/**
 * Job chain routes: /api/job-chains. Admin only, like every jobs route.
 */

import type { FastifyInstance } from 'fastify'
import {
  createChildLogger,
  formatSchedule,
  getJobProgress,
  nextScheduledRun,
  schedulerTimeZone,
  type ScheduleType,
} from '@aperture/core'
import {
  chainScheduleConfig,
  createJobChain,
  deleteJobChain,
  getJobChain,
  getLastCompletedChainRunStarts,
  getLatestChainRuns,
  listChainRuns,
  listJobChains,
  updateJobChain,
  type JobChain,
  type JobChainInput,
  type JobChainRun,
  type JobChainStep,
} from '@aperture/core/jobs'
import { requireAdmin } from '../../../plugins/auth.js'
import {
  getRegisteredChainSchedule,
  isSchedulerReady,
  refreshChainSchedule,
} from '../../../lib/scheduler.js'
import { jobDefinitions } from '../definitions.js'
import { scheduleInputError } from '../scheduleInput.js'
import {
  CHAIN_NAME_MAX,
  CHAIN_TEMPLATES,
  MAX_CHAIN_STEPS,
  chainOrderAdvice,
  chainProblem,
  normalizeChainSchedule,
  onlySwitchesScheduleOff,
  scheduleFieldsWithoutType,
} from './rules.js'
import { isChainRunning, liveChainRun, startChain, stopChain } from './runner.js'
import { chainSchemas } from './schemas.js'

const logger = createChildLogger('job-chains-api')

interface ChainBody {
  name?: string
  steps?: JobChainStep[]
  scheduleType?: ScheduleType
  scheduleHour?: number | null
  scheduleMinute?: number | null
  scheduleDaysOfWeek?: number[] | null
  scheduleIntervalHours?: number | null
  scheduleIntervalMinutes?: number | null
  isEnabled?: boolean
}

/** A run as the console reads it, the step being worked carrying its job's live progress. */
function runView(run: JobChainRun) {
  return {
    id: run.id,
    trigger: run.trigger,
    status: run.status,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    errorMessage: run.errorMessage,
    steps: run.steps.map((step) => {
      const record = step.status === 'running' && step.jobId ? getJobProgress(step.jobId) : undefined
      return {
        ...step,
        progress: record
          ? {
              overallProgress: record.overallProgress,
              currentStep: record.currentStep,
              queued: record.queued === true,
            }
          : null,
      }
    }),
  }
}

/**
 * The input a body describes on top of a stored chain (or nothing, for a new
 * one). A scheduleType carries the whole schedule, as a job's PATCH does, so
 * fields the type does not read cannot linger from the old one.
 */
function mergeInput(body: ChainBody, current: JobChain | null): JobChainInput {
  const scheduleSource = body.scheduleType !== undefined || !current ? body : current
  const schedule = normalizeChainSchedule({
    scheduleType: scheduleSource.scheduleType ?? 'manual',
    scheduleHour: scheduleSource.scheduleHour ?? null,
    scheduleMinute: scheduleSource.scheduleMinute ?? null,
    scheduleDaysOfWeek: scheduleSource.scheduleDaysOfWeek ?? null,
    scheduleIntervalHours: scheduleSource.scheduleIntervalHours ?? null,
    scheduleIntervalMinutes: scheduleSource.scheduleIntervalMinutes ?? null,
  })
  return {
    name: (body.name ?? current?.name ?? '').trim(),
    steps: body.steps ?? current?.steps ?? [],
    isEnabled: body.isEnabled ?? current?.isEnabled ?? true,
    ...schedule,
  }
}

/** Why a body cannot be stored, in the shape every refusal here takes. */
function refusal(input: JobChainInput, body: ChainBody) {
  // A schedule is replaced whole, so its fields come with their type; a lone
  // hour or minute would otherwise be dropped while the route answered 200.
  if (scheduleFieldsWithoutType({ ...body })) {
    return {
      error: 'Send scheduleType with the schedule fields: a schedule is replaced whole',
      code: 'schedule',
    }
  }
  const scheduleError = scheduleInputError(body)
  if (scheduleError) return { error: scheduleError, code: 'schedule' }
  if (onlySwitchesScheduleOff({ ...body })) return null
  const problem = chainProblem(input, jobDefinitions)
  return problem ? { error: problem.message, code: problem.code, job: problem.job } : null
}

/** Applies a saved chain to the scheduler; false when it could not (the route answers 503). */
async function applySchedule(chainId: string): Promise<boolean> {
  try {
    await refreshChainSchedule(chainId)
    return true
  } catch (err) {
    logger.error({ err, chainId }, 'Failed to apply job chain schedule')
    return false
  }
}

/**
 * The chain is stored but its schedule is not running. A create answers it
 * with the new chain's `id`, so a retry PATCHes that chain rather than
 * creating a second one.
 */
const SCHEDULE_NOT_APPLIED =
  'The chain was saved, but the scheduler could not apply its schedule. Save again to retry.'

export async function registerChainHandlers(fastify: FastifyInstance) {
  /**
   * GET /api/job-chains
   */
  fastify.get(
    '/api/job-chains',
    { preHandler: requireAdmin, schema: chainSchemas.listChains },
    async (_request, reply) => {
      const [chains, latest] = await Promise.all([listJobChains(), getLatestChainRuns()])
      const now = new Date()
      const timeZone = schedulerTimeZone()
      const schedulerReady = isSchedulerReady()

      // The next run is the schedule node-cron runs, as for a job (list.ts).
      const registered = new Map(
        chains.map((chain) => [
          chain.id,
          schedulerReady ? getRegisteredChainSchedule(chain.id) : chainScheduleConfig(chain),
        ])
      )
      const biweekly = chains
        .filter((c) => registered.get(c.id)?.scheduleType === 'biweekly')
        .map((c) => c.id)
      const lastCompleted = await getLastCompletedChainRunStarts(biweekly).catch(
        () => new Map<string, Date>()
      )

      return reply.send({
        chains: chains.map((chain) => {
          const config = chainScheduleConfig(chain)
          const running = registered.get(chain.id)
          const nextRunAt = running
            ? nextScheduledRun(running, {
                now,
                timeZone,
                lastCompletedAt: lastCompleted.get(chain.id) ?? null,
              })
            : null
          const live = liveChainRun(chain.id)
          const run = live ?? latest.get(chain.id) ?? null
          return {
            id: chain.id,
            name: chain.name,
            steps: chain.steps,
            schedule: {
              type: chain.scheduleType,
              hour: chain.scheduleHour,
              minute: chain.scheduleMinute,
              dayOfWeek: chain.scheduleDaysOfWeek?.[0] ?? null,
              daysOfWeek: chain.scheduleDaysOfWeek,
              intervalHours: chain.scheduleIntervalHours,
              intervalMinutes: chain.scheduleIntervalMinutes,
              isEnabled: chain.isEnabled,
              formatted: formatSchedule(config),
              nextRunAt: nextRunAt?.toISOString() ?? null,
              timeZone,
            },
            advice: chainOrderAdvice(chain.steps.map((s) => s.job)),
            // A stored chain the catalogue no longer fits (a job renamed or
            // removed since it was saved): said here, and its run would fail
            // at that step.
            problem: chainProblem(chain, jobDefinitions),
            running: isChainRunning(chain.id),
            run: run ? runView(run) : null,
          }
        }),
        templates: CHAIN_TEMPLATES,
        limits: { maxSteps: MAX_CHAIN_STEPS, nameMax: CHAIN_NAME_MAX },
      })
    }
  )

  /**
   * POST /api/job-chains/check
   */
  fastify.post<{ Body: { name?: string; steps: JobChainStep[]; scheduleType: ScheduleType } }>(
    '/api/job-chains/check',
    { preHandler: requireAdmin, schema: chainSchemas.checkChain },
    async (request, reply) => {
      const { name = '', steps, scheduleType } = request.body
      const problem = chainProblem({ name, steps, scheduleType }, jobDefinitions)
      return reply.send({ problem, advice: chainOrderAdvice(steps.map((s) => s.job)) })
    }
  )

  /**
   * POST /api/job-chains
   */
  fastify.post<{ Body: ChainBody }>(
    '/api/job-chains',
    { preHandler: requireAdmin, schema: chainSchemas.createChain },
    async (request, reply) => {
      const input = mergeInput(request.body, null)
      const refused = refusal(input, request.body)
      if (refused) return reply.status(400).send(refused)

      const chain = await createJobChain(input)
      if (!(await applySchedule(chain.id))) {
        return reply.status(503).send({ error: SCHEDULE_NOT_APPLIED, id: chain.id })
      }
      return reply.status(201).send({ id: chain.id })
    }
  )

  /**
   * PATCH /api/job-chains/:id
   */
  fastify.patch<{ Params: { id: string }; Body: ChainBody }>(
    '/api/job-chains/:id',
    { preHandler: requireAdmin, schema: chainSchemas.updateChain },
    async (request, reply) => {
      const current = await getJobChain(request.params.id)
      if (!current) return reply.status(404).send({ error: 'Chain not found' })

      const input = mergeInput(request.body, current)
      const refused = refusal(input, request.body)
      if (refused) return reply.status(400).send(refused)

      const chain = await updateJobChain(current.id, input)
      if (!chain) return reply.status(404).send({ error: 'Chain not found' })
      if (!(await applySchedule(chain.id))) {
        return reply.status(503).send({ error: SCHEDULE_NOT_APPLIED })
      }
      return reply.send({ id: chain.id })
    }
  )

  /**
   * DELETE /api/job-chains/:id
   */
  fastify.delete<{ Params: { id: string } }>(
    '/api/job-chains/:id',
    { preHandler: requireAdmin, schema: chainSchemas.deleteChain },
    async (request, reply) => {
      const { id } = request.params
      if (isChainRunning(id)) {
        return reply.status(409).send({ error: 'Stop the chain before deleting it', code: 'running' })
      }
      const deleted = await deleteJobChain(id)
      if (!deleted) return reply.status(404).send({ error: 'Chain not found' })
      // Deleted rows have no schedule to apply; a failure here only leaves a
      // task that finds no chain when it fires.
      await applySchedule(id)
      return reply.send({ ok: true })
    }
  )

  /**
   * POST /api/job-chains/:id/run
   */
  fastify.post<{ Params: { id: string } }>(
    '/api/job-chains/:id/run',
    { preHandler: requireAdmin, schema: chainSchemas.runChain },
    async (request, reply) => {
      const started = await startChain(request.params.id, 'manual')
      if (!started.ok) return reply.status(started.status).send({ error: started.error })
      return reply.status(202).send({ runId: started.runId })
    }
  )

  /**
   * POST /api/job-chains/:id/stop
   */
  fastify.post<{ Params: { id: string } }>(
    '/api/job-chains/:id/stop',
    { preHandler: requireAdmin, schema: chainSchemas.stopChain },
    async (request, reply) => {
      const stopped = stopChain(request.params.id)
      if (!stopped.ok) return reply.status(stopped.status).send({ error: stopped.error })
      return reply.send({ ok: true })
    }
  )

  /**
   * GET /api/job-chains/:id/runs
   */
  fastify.get<{ Params: { id: string }; Querystring: { limit?: number } }>(
    '/api/job-chains/:id/runs',
    { preHandler: requireAdmin, schema: chainSchemas.chainRuns },
    async (request, reply) => {
      const { id } = request.params
      const runs = await listChainRuns(id, request.query.limit ?? 20)
      // The run this process is moving is fresher than its row.
      const live = liveChainRun(id)
      return reply.send({
        runs: runs.map((run) => runView(live && live.id === run.id ? live : run)),
      })
    }
  )
}
