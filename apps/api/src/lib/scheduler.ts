/**
 * Job Scheduler Service
 * 
 * Uses node-cron to automatically run jobs based on their configured schedules.
 * Schedules are stored in the database and can be modified via the admin UI.
 */

import cron, { ScheduledTask } from 'node-cron'
import { createChildLogger } from './logger.js'
import {
  getAllJobConfigs,
  scheduleToCron,
  formatSchedule,
  isScheduledRunDue,
  schedulerTimeZone,
  type JobConfig,
} from '@aperture/core'
import {
  chainScheduleConfig,
  getJobChain,
  getLastCompletedChainRunStarts,
  isBiweeklyRunDue,
  listJobChains,
  type JobChain,
} from '@aperture/core/jobs'

const logger = createChildLogger('scheduler')

// Track active cron tasks with their cron expressions
interface ScheduledJob {
  task: ScheduledTask
  cronExpression: string
  schedule: string // Human-readable
  /** The config the task was built from, so readers see what actually runs. */
  config: JobConfig
}
const scheduledTasks: Map<string, ScheduledJob> = new Map()
/** Job chains' tasks, by chain id: a separate map so a chain id never meets a job name. */
const scheduledChains: Map<string, ScheduledJob> = new Map()

/** Whether initializeScheduler has registered the tasks (false at boot until it has). */
let schedulerReady = false

/**
 * Until the scheduler has started, no task is registered yet, so a reader of
 * getRegisteredSchedule would see nothing scheduled at all; it falls back to
 * the saved schedule instead (the jobs list does).
 */
export function isSchedulerReady(): boolean {
  return schedulerReady
}

// Job execution function - will be set by the jobs routes
let jobExecutor: ((jobName: string) => Promise<void>) | null = null

/**
 * Set the job executor function (called from jobs routes)
 */
export function setJobExecutor(executor: (jobName: string) => Promise<void>): void {
  jobExecutor = executor
}

// Starts a chain from its schedule; set by the jobs routes (routes/jobs/chains/runner.ts).
let chainExecutor: ((chainId: string) => Promise<void>) | null = null

export function setChainExecutor(executor: (chainId: string) => Promise<void>): void {
  chainExecutor = executor
}

/**
 * Schedule a single job based on its configuration
 */
function scheduleJob(config: JobConfig): void {
  const cronExpression = scheduleToCron(config)
  const humanSchedule = formatSchedule(config)
  
  // Stop existing task if any
  const existingJob = scheduledTasks.get(config.jobName)
  if (existingJob) {
    existingJob.task.stop()
    scheduledTasks.delete(config.jobName)
  }

  // Don't schedule if manual only, disabled, or no cron expression
  if (!cronExpression) {
    logger.debug({ job: config.jobName, reason: config.scheduleType }, 'Job not scheduled (manual/disabled)')
    return
  }

  // Validate cron expression
  if (!cron.validate(cronExpression)) {
    logger.error({ job: config.jobName, cron: cronExpression }, 'Invalid cron expression')
    return
  }

  // Create scheduled task
  const task = cron.schedule(cronExpression, async () => {
    // A biweekly job carries a weekly cron expression, because cron cannot say
    // "every other week"; this is where the off-week firing is dropped. Only
    // the scheduled path is gated — a manual run through the jobs route is
    // someone explicitly asking for the work.
    const { due, lastRunAt } = await isScheduledRunDue(config.jobName, config.scheduleType)
    if (!due) {
      logger.info(
        { job: config.jobName, schedule: humanSchedule, lastRunAt },
        `⏭️ Skipping ${config.jobName}: already ran this fortnight`
      )
      return
    }

    logger.info({ job: config.jobName, schedule: humanSchedule }, `⏰ Scheduled job starting: ${config.jobName}`)

    if (!jobExecutor) {
      logger.error({ job: config.jobName }, 'Job executor not set - cannot run scheduled job')
      return
    }

    try {
      await jobExecutor(config.jobName)
      logger.info({ job: config.jobName }, `✅ Scheduled job completed: ${config.jobName}`)
    } catch (err) {
      logger.error({ err, job: config.jobName }, `❌ Scheduled job failed: ${config.jobName}`)
    }
  }, {
    // The same zone the jobs list works the next run out in.
    timezone: schedulerTimeZone(),
    scheduled: true,
  })

  scheduledTasks.set(config.jobName, {
    task,
    cronExpression,
    schedule: humanSchedule,
    config,
  })
  logger.info({ job: config.jobName, cron: cronExpression, schedule: humanSchedule }, `📅 Job scheduled: ${config.jobName} (${humanSchedule})`)
}

function stopChainTask(chainId: string): void {
  const existing = scheduledChains.get(chainId)
  if (existing) {
    existing.task.stop()
    scheduledChains.delete(chainId)
  }
}

/**
 * Schedule a job chain from its stored schedule, with the job scheduler's own
 * functions (scheduleToCron, the biweekly rule), so a chain at 03:00 fires
 * exactly as a job at 03:00 would.
 */
function scheduleChain(chain: JobChain): void {
  stopChainTask(chain.id)
  const config = chainScheduleConfig(chain)
  const cronExpression = scheduleToCron(config)
  if (!cronExpression) return
  if (!cron.validate(cronExpression)) {
    logger.error({ chainId: chain.id, cron: cronExpression }, 'Invalid cron expression for job chain')
    return
  }
  const humanSchedule = formatSchedule(config)

  const task = cron.schedule(
    cronExpression,
    async () => {
      if (config.scheduleType === 'biweekly') {
        let lastRunAt: Date | null = null
        try {
          lastRunAt = (await getLastCompletedChainRunStarts([chain.id])).get(chain.id) ?? null
        } catch (err) {
          // Fail open, as a job's biweekly check does.
          logger.warn({ err, chainId: chain.id }, 'Could not read chain history for biweekly check, running anyway')
        }
        if (!isBiweeklyRunDue(lastRunAt)) {
          logger.info({ chainId: chain.id, lastRunAt }, `⏭️ Skipping chain ${chain.name}: already ran this fortnight`)
          return
        }
      }
      if (!chainExecutor) {
        logger.error({ chainId: chain.id }, 'Chain executor not set - cannot run scheduled chain')
        return
      }
      logger.info({ chainId: chain.id, schedule: humanSchedule }, `⏰ Scheduled chain starting: ${chain.name}`)
      try {
        await chainExecutor(chain.id)
      } catch (err) {
        logger.error({ err, chainId: chain.id }, `❌ Scheduled chain failed: ${chain.name}`)
      }
    },
    { timezone: schedulerTimeZone(), scheduled: true }
  )

  scheduledChains.set(chain.id, { task, cronExpression, schedule: humanSchedule, config })
  logger.info(
    { chainId: chain.id, cron: cronExpression, schedule: humanSchedule },
    `📅 Chain scheduled: ${chain.name} (${humanSchedule})`
  )
}

/** The schedule node-cron is running for a chain, or null (manual, off, gone, not applied). */
export function getRegisteredChainSchedule(chainId: string): JobConfig | null {
  return scheduledChains.get(chainId)?.config ?? null
}

/** Re-read one chain and (re)schedule it; a deleted chain loses its task. Throws on a database failure. */
export async function refreshChainSchedule(chainId: string): Promise<void> {
  const chain = await getJobChain(chainId)
  if (!chain) {
    stopChainTask(chainId)
    return
  }
  scheduleChain(chain)
}

/**
 * Every chain's task. A failure here (the table missing on a database whose
 * migrations have not run) is logged and costs the chains only: the jobs'
 * own schedules are already registered.
 */
async function initializeChainSchedules(): Promise<void> {
  try {
    const chains = await listJobChains()
    for (const chain of chains) scheduleChain(chain)
    logger.info({ chains: chains.length, scheduled: scheduledChains.size }, '📅 Job chains scheduled')
  } catch (err) {
    logger.error({ err }, 'Could not load job chains; their schedules are not running')
  }
}

/**
 * The schedule node-cron is actually running for a job, or null when it runs
 * none (manual, switched off, an invalid expression, or a refresh that failed).
 * The jobs list works the next run out from this, not from the saved row, so
 * it never promises a firing the scheduler does not have.
 */
export function getRegisteredSchedule(jobName: string): JobConfig | null {
  return scheduledTasks.get(jobName)?.config ?? null
}

/**
 * Initialize the scheduler with all job configurations
 */
export async function initializeScheduler(): Promise<void> {
  logger.info('🚀 Initializing job scheduler...')

  try {
    const configs = await getAllJobConfigs()
    
    let scheduled = 0
    let manual = 0
    let disabled = 0

    for (const config of configs) {
      if (!config.isEnabled) {
        disabled++
        continue
      }
      if (config.scheduleType === 'manual') {
        manual++
        continue
      }
      
      scheduleJob(config)
      scheduled++
    }

    await initializeChainSchedules()

    schedulerReady = true
    logger.info(
      { scheduled, manual, disabled, total: configs.length },
      `📅 Scheduler initialized: ${scheduled} scheduled, ${manual} manual-only, ${disabled} disabled`
    )
  } catch (err) {
    logger.error({ err }, 'Failed to initialize scheduler')
    throw err
  }
}

/**
 * Refresh a single job's schedule (call after config update)
 */
export async function refreshJobSchedule(jobName: string): Promise<void> {
  const configs = await getAllJobConfigs()
  const config = configs.find(c => c.jobName === jobName)
  
  if (!config) {
    // Job doesn't exist, stop any existing task
    const existingJob = scheduledTasks.get(jobName)
    if (existingJob) {
      existingJob.task.stop()
      scheduledTasks.delete(jobName)
    }
    return
  }

  scheduleJob(config)
  logger.info({ job: jobName }, `🔄 Job schedule refreshed: ${jobName}`)
}

/**
 * Refresh all job schedules (call after bulk config changes)
 */
export async function refreshAllSchedules(): Promise<void> {
  logger.info('🔄 Refreshing all job schedules...')
  
  // Stop all existing tasks
  for (const [jobName, job] of scheduledTasks) {
    job.task.stop()
    scheduledTasks.delete(jobName)
  }
  for (const chainId of [...scheduledChains.keys()]) stopChainTask(chainId)

  // Re-initialize
  await initializeScheduler()
}

/**
 * Stop the scheduler (for graceful shutdown)
 */
export function stopScheduler(): void {
  logger.info('🛑 Stopping job scheduler...')
  
  for (const [jobName, job] of scheduledTasks) {
    job.task.stop()
    logger.debug({ job: jobName }, 'Stopped scheduled task')
  }
  
  scheduledTasks.clear()
  for (const chainId of [...scheduledChains.keys()]) stopChainTask(chainId)
  schedulerReady = false
  logger.info('✅ Scheduler stopped')
}

/**
 * Get scheduler status for monitoring
 */
export function getSchedulerStatus(): {
  isRunning: boolean
  scheduledJobs: Array<{ jobName: string; cronExpression: string; schedule: string }>
} {
  const scheduledJobs = Array.from(scheduledTasks.entries()).map(([jobName, job]) => ({
    jobName,
    cronExpression: job.cronExpression,
    schedule: job.schedule,
  }))

  return {
    isRunning: scheduledTasks.size > 0,
    scheduledJobs,
  }
}

