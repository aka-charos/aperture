import { createChildLogger } from '../lib/logger.js'
import { condenseLogs } from './logWindow.js'
import { query } from '../lib/db.js'
import { EventEmitter } from 'events'

const logger = createChildLogger('job-progress')

export interface JobProgress {
  jobId: string
  jobName: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
  startedAt: Date
  completedAt?: Date
  currentStep: string
  currentStepIndex: number
  totalSteps: number
  stepProgress: number // 0-100 for current step
  overallProgress: number // 0-100 overall
  itemsProcessed: number
  itemsTotal: number
  currentItem?: string
  logs: LogEntry[]
  error?: string
  result?: Record<string, unknown>
  /**
   * Waiting for its turn behind another job (createQueuedJobProgress), so the
   * console can say Queued from the live record. Absent means not queued.
   */
  queued?: boolean
  /** When the job joined the queue; set only on a record that waited. */
  queuedAt?: Date
}

export interface LogEntry {
  timestamp: Date
  level: 'info' | 'warn' | 'error' | 'debug'
  message: string
  data?: Record<string, unknown>
}

// In-memory store for active jobs
const activeJobs = new Map<string, JobProgress>()

/**
 * Every run someone stopped, kept after its record is evicted. The record goes
 * five minutes after the Stop, and a run still waiting on something then asked
 * `isJobCancelled`, found no record, read "not cancelled" and carried on,
 * beside the run that had since taken its slot. One id per Stop, for the life
 * of the process.
 */
const cancelledJobs = new Set<string>()
const jobEmitter = new EventEmitter()

/**
 * Job ids already reported as having no progress record, so the warning below
 * fires once per run rather than once per item.
 */
const warnedUnknownJobs = new Set<string>()

/**
 * Every function here begins `activeJobs.get(jobId)` and returns when there is
 * no record — which is correct (a completed job is evicted after five minutes,
 * and late calls must not resurrect it) but is also completely silent, and that
 * silence hid a whole job.
 *
 * `generate-title-analysis` never called `createJobProgress`. Nothing else had
 * to be wrong for every symptom to follow at once: `updateJobProgress` and
 * `addLog` became no-ops, so the console showed an empty bar and an empty log;
 * `completeJob` returned before `saveJobRun`, so no `job_runs` row was ever
 * written and the history dialog said "No run history found for this job"; and
 * `isJobCancelled` reduced to `undefined?.status === 'cancelled'`, which is
 * always false, so Stop could not work no matter how often the work polled it.
 * The job ran correctly and reported nothing, for an hour, twice.
 *
 * A registration that must happen and is never checked is a bug waiting for its
 * next job. This makes the omission say so, once, in the container log.
 */
function missingProgress(jobId: string, calledFrom: string): void {
  if (warnedUnknownJobs.has(jobId)) return
  warnedUnknownJobs.add(jobId)
  logger.warn(
    { jobId, calledFrom },
    `${calledFrom} called for a job with no progress record — createJobProgress was never called, so this job reports no progress, writes no job_runs row, and cannot be cancelled`
  )
}

// Increase max listeners for many concurrent subscribers
jobEmitter.setMaxListeners(100)

/** In-memory ceiling per running job. */
const LIVE_LOG_LIMIT = 500
/** What is persisted to job_runs and rendered by the history dialog. */
const STORED_LOG_LIMIT = 300

/**
 * Create a new job progress tracker
 */
export function createJobProgress(jobId: string, jobName: string, totalSteps: number): JobProgress {
  // A job that waited its turn already has a record (createQueuedJobProgress);
  // its log, with how long it waited, carries over into the run's own.
  const previous = activeJobs.get(jobId)
  const carried = previous?.queuedAt ? previous.logs : []
  const progress: JobProgress = {
    jobId,
    jobName,
    status: 'running',
    startedAt: new Date(),
    currentStep: 'Initializing',
    currentStepIndex: 0,
    totalSteps,
    stepProgress: 0,
    overallProgress: 0,
    itemsProcessed: 0,
    itemsTotal: 0,
    logs: carried,
  }

  activeJobs.set(jobId, progress)
  emitProgress(jobId, progress)

  logger.info({ jobId, jobName }, `Job started: ${jobName}`)
  addLog(jobId, 'info', `🚀 Starting job: ${jobName}`)

  return progress
}

/**
 * A record for a job that must wait its turn before it starts: it shows as
 * Queued (`queued`) and can be cancelled while it waits. The job's own
 * createJobProgress later replaces it and keeps its log.
 */
export function createQueuedJobProgress(jobId: string, jobName: string, waitingStep: string): JobProgress {
  const now = new Date()
  const progress: JobProgress = {
    jobId,
    jobName,
    status: 'running',
    startedAt: now,
    currentStep: waitingStep,
    currentStepIndex: 0,
    totalSteps: 1,
    stepProgress: 0,
    overallProgress: 0,
    itemsProcessed: 0,
    itemsTotal: 0,
    logs: [],
    queued: true,
    queuedAt: now,
  }
  activeJobs.set(jobId, progress)
  logger.info({ jobId, jobName }, `Job queued: ${jobName}`)
  addLog(jobId, 'info', `⏳ Queued: ${waitingStep}`)
  return progress
}

/** The queued job got its turn: no longer Queued, and the log says how long it waited. */
export function startQueuedJob(jobId: string): void {
  const progress = activeJobs.get(jobId)
  if (!progress?.queued || !progress.queuedAt) return
  progress.queued = false
  const seconds = Math.round((Date.now() - progress.queuedAt.getTime()) / 1000)
  const waited = seconds < 120 ? `${seconds}s` : `${Math.round(seconds / 60)} min`
  addLog(jobId, 'info', `▶️ Its turn came after waiting ${waited}`)
}

/**
 * Update job step
 */
export function setJobStep(jobId: string, stepIndex: number, stepName: string, itemsTotal = 0): void {
  const progress = activeJobs.get(jobId)
  if (!progress) return

  progress.currentStepIndex = stepIndex
  progress.currentStep = stepName
  progress.stepProgress = 0
  progress.itemsProcessed = 0
  progress.itemsTotal = itemsTotal
  progress.currentItem = undefined

  // Calculate overall progress based on steps (guard against division by zero)
  progress.overallProgress = progress.totalSteps > 0
    ? Math.round((stepIndex / progress.totalSteps) * 100)
    : 0

  emitProgress(jobId, progress)
  addLog(jobId, 'info', `📍 Step ${stepIndex + 1}/${progress.totalSteps}: ${stepName}`)
}

/**
 * Update item progress within a step
 */
export function updateJobProgress(
  jobId: string,
  itemsProcessed: number,
  itemsTotal?: number,
  currentItem?: string
): void {
  const progress = activeJobs.get(jobId)
  if (!progress) return missingProgress(jobId, 'updateJobProgress')

  progress.itemsProcessed = itemsProcessed
  if (itemsTotal !== undefined) {
    progress.itemsTotal = itemsTotal
  }
  if (currentItem !== undefined) {
    progress.currentItem = currentItem
  }

  // Calculate step progress (guard against division by zero)
  if (progress.itemsTotal > 0) {
    progress.stepProgress = Math.round((itemsProcessed / progress.itemsTotal) * 100)
  } else {
    progress.stepProgress = 0
  }

  // Calculate overall progress (step progress contributes to overall)
  // Guard against division by zero
  if (progress.totalSteps > 0) {
    const stepContribution = 100 / progress.totalSteps
    const stepProgressContribution = (progress.stepProgress / 100) * stepContribution
    progress.overallProgress = Math.round(
      (progress.currentStepIndex / progress.totalSteps) * 100 + stepProgressContribution
    )
  } else {
    progress.overallProgress = 0
  }

  // Ensure overallProgress is never NaN or negative
  if (isNaN(progress.overallProgress) || progress.overallProgress < 0) {
    progress.overallProgress = 0
  }

  emitProgress(jobId, progress)
}

/**
 * Add a log entry
 */
export function addLog(
  jobId: string,
  level: LogEntry['level'],
  message: string,
  data?: Record<string, unknown>
): void {
  const progress = activeJobs.get(jobId)
  if (!progress) return missingProgress(jobId, 'addLog')

  const entry: LogEntry = {
    timestamp: new Date(),
    level,
    message,
    data,
  }

  progress.logs.push(entry)

  // Bounded to protect memory, but head-and-tail rather than tail-only: for a
  // job that logs two lines per unit of work, a pure tail drops the line saying
  // what the run set out to do and keeps the most repetitive stretch of it.
  if (progress.logs.length > LIVE_LOG_LIMIT) {
    progress.logs = condenseLogs(progress.logs, LIVE_LOG_LIMIT)
  }

  // Also log to console
  const logFn = level === 'error' ? logger.error : level === 'warn' ? logger.warn : logger.info
  logFn.call(logger, { jobId, ...data }, message)

  emitProgress(jobId, progress)
}

const TERMINAL_STATUSES: JobProgress['status'][] = ['completed', 'failed', 'cancelled']

/**
 * Has this job already finished, one way or another?
 *
 * Reaching a terminal status is a one-way door, because arriving there is what
 * writes the `job_runs` row. A second transition would file a second row for
 * the same run and overwrite `job_config.last_run_status` with the later
 * answer.
 *
 * The case that matters is cancellation. A job only stops when its own code
 * polls `isJobCancelled`, and several never do — so the work carries on and
 * calls `completeJob` at the end, which used to flip a cancelled job back to
 * 'completed' and leave the admin looking at a job that ignored them and then
 * claimed success. Cancel is the last resort when something is stuck; it has to
 * hold even when the work underneath it does not stop.
 */
function hasFinished(progress: JobProgress): boolean {
  return TERMINAL_STATUSES.includes(progress.status)
}

/**
 * Complete a job successfully
 */
export function completeJob(jobId: string, result?: Record<string, unknown>): void {
  const progress = activeJobs.get(jobId)
  if (!progress) return missingProgress(jobId, 'completeJob')
  if (hasFinished(progress)) {
    logger.warn(
      { jobId, jobName: progress.jobName, status: progress.status },
      'Ignoring completion for a job that has already finished'
    )
    return
  }

  progress.status = 'completed'
  progress.completedAt = new Date()
  progress.overallProgress = 100
  progress.stepProgress = 100
  progress.result = result

  const duration = progress.completedAt.getTime() - progress.startedAt.getTime()
  addLog(jobId, 'info', `✅ Job completed in ${(duration / 1000).toFixed(1)}s`, result)

  emitProgress(jobId, progress)

  // Save to database
  saveJobRun(progress).catch((err) => {
    logger.error({ err, jobId }, 'Failed to save job run to database')
  })

  // Keep completed jobs for 5 minutes for UI to fetch results
  setTimeout(() => {
    activeJobs.delete(jobId)
  }, 5 * 60 * 1000)
}

/**
 * Fail a job
 */
export function failJob(jobId: string, error: string): void {
  const progress = activeJobs.get(jobId)
  if (!progress) return missingProgress(jobId, 'failJob')
  // Same one-way door as completeJob. This also covers the double-report path:
  // a core function that fails its own job and rethrows reaches the executor's
  // catch, which fails it again.
  if (hasFinished(progress)) {
    logger.warn(
      { jobId, jobName: progress.jobName, status: progress.status, error },
      'Ignoring failure for a job that has already finished'
    )
    return
  }

  progress.status = 'failed'
  progress.completedAt = new Date()
  progress.error = error

  addLog(jobId, 'error', `❌ Job failed: ${error}`)

  emitProgress(jobId, progress)

  // Save to database
  saveJobRun(progress).catch((err) => {
    logger.error({ err, jobId }, 'Failed to save job run to database')
  })

  // Keep failed jobs for 10 minutes
  setTimeout(() => {
    activeJobs.delete(jobId)
  }, 10 * 60 * 1000)
}

/**
 * Cancel a running job
 */
export function cancelJob(jobId: string): boolean {
  const progress = activeJobs.get(jobId)
  if (!progress) return false
  if (progress.status !== 'running') return false

  progress.status = 'cancelled'
  progress.completedAt = new Date()
  cancelledJobs.add(jobId)

  const duration = progress.completedAt.getTime() - progress.startedAt.getTime()
  addLog(jobId, 'warn', `🛑 Job cancelled after ${(duration / 1000).toFixed(1)}s`)

  emitProgress(jobId, progress)

  // Save to database
  saveJobRun(progress).catch((err) => {
    logger.error({ err, jobId }, 'Failed to save job run to database')
  })

  // Keep cancelled jobs for 5 minutes
  setTimeout(() => {
    activeJobs.delete(jobId)
  }, 5 * 60 * 1000)

  return true
}

/**
 * Check if a job has been cancelled
 * Jobs can call this periodically to gracefully exit
 */
export function isJobCancelled(jobId: string): boolean {
  return cancelledJobs.has(jobId)
}

/**
 * Get current job progress
 */
export function getJobProgress(jobId: string): JobProgress | undefined {
  return activeJobs.get(jobId)
}

/**
 * Get all active jobs
 */
export function getAllJobProgress(): JobProgress[] {
  return Array.from(activeJobs.values())
}

/**
 * Subscribe to job progress updates
 */
export function subscribeToJob(jobId: string, callback: (progress: JobProgress) => void): () => void {
  const handler = (progress: JobProgress) => {
    if (progress.jobId === jobId) {
      callback(progress)
    }
  }

  jobEmitter.on('progress', handler)

  // Return unsubscribe function
  return () => {
    jobEmitter.off('progress', handler)
  }
}

/**
 * Subscribe to all job updates
 */
export function subscribeToAllJobs(callback: (progress: JobProgress) => void): () => void {
  jobEmitter.on('progress', callback)
  return () => {
    jobEmitter.off('progress', callback)
  }
}

function emitProgress(jobId: string, progress: JobProgress): void {
  jobEmitter.emit('progress', { ...progress })
}

/**
 * Helper to create a progress-aware async iterator
 */
export async function* withProgress<T>(
  jobId: string,
  items: T[],
  getLabel: (item: T) => string
): AsyncGenerator<{ item: T; index: number }> {
  const total = items.length
  updateJobProgress(jobId, 0, total)

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    updateJobProgress(jobId, i, total, getLabel(item))
    yield { item, index: i }
    updateJobProgress(jobId, i + 1, total)
  }
}

// ===== Database persistence for job runs =====

export interface JobRunRecord {
  id: string
  job_name: string
  status: 'completed' | 'failed' | 'cancelled'
  started_at: Date
  completed_at: Date
  duration_ms: number
  items_processed: number
  items_total: number
  error_message: string | null
  metadata: Record<string, unknown>
  created_at: Date
}

/**
 * Save a job run to the database
 */
async function saveJobRun(progress: JobProgress): Promise<void> {
  const completedAt = progress.completedAt || new Date()
  const durationMs = completedAt.getTime() - progress.startedAt.getTime()

  // Build metadata with result and logs
  const metadata = {
    ...progress.result,
    // What the history dialog renders. Head-and-tail for the reason above, and
    // roomier than the old 100 because a long run is two entries per item and
    // this is a JSONB column measured in kilobytes, not a hot path.
    logs: condenseLogs(progress.logs, STORED_LOG_LIMIT),
  }

  // Insert into job_runs table
  await query(
    `INSERT INTO job_runs (job_name, status, started_at, completed_at, duration_ms, items_processed, items_total, error_message, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      progress.jobName,
      progress.status,
      progress.startedAt,
      completedAt,
      durationMs,
      progress.itemsProcessed,
      progress.itemsTotal,
      progress.error || null,
      JSON.stringify(metadata),
    ]
  )

  // Update job_config with last run info
  await query(
    `UPDATE job_config
     SET last_run_at = $1, last_run_status = $2, last_run_duration_ms = $3, updated_at = NOW()
     WHERE job_name = $4`,
    [completedAt, progress.status, durationMs, progress.jobName]
  )

  logger.info({ jobName: progress.jobName, status: progress.status, durationMs }, 'Job run saved to database')
}

/**
 * Get job run history from database
 */
export async function getJobRunHistory(
  jobName?: string,
  limit = 50
): Promise<JobRunRecord[]> {
  let sql = `
    SELECT id, job_name, status, started_at, completed_at, duration_ms, 
           items_processed, items_total, error_message, metadata, created_at
    FROM job_runs
  `
  const params: unknown[] = []

  if (jobName) {
    sql += ` WHERE job_name = $1`
    params.push(jobName)
  }

  sql += ` ORDER BY started_at DESC LIMIT $${params.length + 1}`
  params.push(limit)

  const result = await query<JobRunRecord>(sql, params)
  return result.rows
}

/**
 * Get the last run for each job type
 */
export async function getLastJobRuns(): Promise<Map<string, JobRunRecord>> {
  const result = await query<JobRunRecord>(`
    SELECT DISTINCT ON (job_name) 
           id, job_name, status, started_at, completed_at, duration_ms,
           items_processed, items_total, error_message, metadata, created_at
    FROM job_runs
    ORDER BY job_name, started_at DESC
  `)

  const map = new Map<string, JobRunRecord>()
  for (const row of result.rows) {
    map.set(row.job_name, row)
  }
  return map
}

