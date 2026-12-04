/**
 * Job chains in the database: jobs run one after another, each starting when
 * the one before it ends.
 *
 * This module only reads and writes. What a valid chain is, when a step may
 * start, and what a run ends as are decided in the API (routes/jobs/chains/
 * rules.ts, pure and tested), because they read the job catalogue, which lives
 * there. The runner that moves a chain along is there too: a step is started
 * the way the Run button starts a job, through the same slot claim.
 */

import { query, queryOne } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { normalizeScheduleDays, type JobConfig, type ScheduleType } from './jobConfig.js'

const logger = createChildLogger('job-chains')

/** What a failed step does to the rest of the chain. A cancelled step always stops it. */
export type ChainFailurePolicy = 'stop' | 'continue'

export interface JobChainStep {
  job: string
  onFailure: ChainFailurePolicy
}

export interface JobChainSchedule {
  scheduleType: ScheduleType
  scheduleHour: number | null
  scheduleMinute: number | null
  /** Every day a weekly schedule fires on; biweekly keeps one. Null when the type takes no day. */
  scheduleDaysOfWeek: number[] | null
  scheduleIntervalHours: number | null
  scheduleIntervalMinutes: number | null
  /** Whether the schedule fires. Run now works either way, as it does for a job. */
  isEnabled: boolean
}

export interface JobChain extends JobChainSchedule {
  id: string
  name: string
  steps: JobChainStep[]
  createdAt: Date
  updatedAt: Date
}

export type JobChainInput = Omit<JobChain, 'id' | 'createdAt' | 'updatedAt'>

export type ChainTrigger = 'scheduled' | 'manual'

export type ChainStepStatus =
  | 'pending'
  | 'waiting'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'skipped'

export type ChainRunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface JobChainRunStep {
  job: string
  onFailure: ChainFailurePolicy
  status: ChainStepStatus
  /** The job run that stood for this step: one the chain started, or one it joined. */
  jobId: string | null
  /** True when the step was a run already in flight that started after its inputs were final. */
  joined: boolean
  startedAt: string | null
  completedAt: string | null
  error: string | null
}

export interface JobChainRun {
  id: string
  chainId: string
  trigger: ChainTrigger
  status: ChainRunStatus
  steps: JobChainRunStep[]
  startedAt: Date
  completedAt: Date | null
  errorMessage: string | null
}

/** Runs kept per chain; older ones are deleted as each new run is recorded. */
export const CHAIN_RUNS_KEPT = 50

const SCHEDULE_TYPES: readonly ScheduleType[] = ['daily', 'weekly', 'biweekly', 'interval', 'manual']
const STEP_STATUSES: readonly ChainStepStatus[] = [
  'pending',
  'waiting',
  'running',
  'completed',
  'failed',
  'cancelled',
  'skipped',
]
const RUN_STATUSES: readonly ChainRunStatus[] = [
  'running',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]

interface ChainRow {
  id: string
  name: string
  steps: unknown
  schedule_type: string
  schedule_hour: number | null
  schedule_minute: number | null
  schedule_days_of_week: number[] | null
  schedule_interval_hours: number | null
  schedule_interval_minutes: number | null
  is_enabled: boolean
  created_at: Date
  updated_at: Date
}

interface RunRow {
  id: string
  chain_id: string
  trigger: string
  status: string
  steps: unknown
  started_at: Date
  completed_at: Date | null
  error_message: string | null
}

const CHAIN_COLUMNS = `id, name, steps, schedule_type, schedule_hour, schedule_minute,
  schedule_days_of_week, schedule_interval_hours, schedule_interval_minutes,
  is_enabled, created_at, updated_at`

const RUN_COLUMNS = `id, chain_id, trigger, status, steps, started_at, completed_at, error_message`

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The stored steps, read defensively: the column is JSONB, so anything that is
 * not a step is dropped rather than handed to the runner. An absent failure
 * policy is `stop`, the safe side.
 */
export function readChainSteps(value: unknown): JobChainStep[] {
  if (!Array.isArray(value)) return []
  const steps: JobChainStep[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.job !== 'string' || entry.job === '') continue
    steps.push({ job: entry.job, onFailure: entry.onFailure === 'continue' ? 'continue' : 'stop' })
  }
  return steps
}

function readRunSteps(value: unknown): JobChainRunStep[] {
  if (!Array.isArray(value)) return []
  const steps: JobChainRunStep[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.job !== 'string') continue
    const text = (v: unknown): string | null => (typeof v === 'string' ? v : null)
    steps.push({
      job: entry.job,
      onFailure: entry.onFailure === 'continue' ? 'continue' : 'stop',
      status: STEP_STATUSES.includes(entry.status as ChainStepStatus)
        ? (entry.status as ChainStepStatus)
        : 'pending',
      jobId: text(entry.jobId),
      joined: entry.joined === true,
      startedAt: text(entry.startedAt),
      completedAt: text(entry.completedAt),
      error: text(entry.error),
    })
  }
  return steps
}

function rowToChain(row: ChainRow): JobChain {
  return {
    id: row.id,
    name: row.name,
    steps: readChainSteps(row.steps),
    scheduleType: SCHEDULE_TYPES.includes(row.schedule_type as ScheduleType)
      ? (row.schedule_type as ScheduleType)
      : 'manual',
    scheduleHour: row.schedule_hour,
    scheduleMinute: row.schedule_minute,
    scheduleDaysOfWeek: row.schedule_days_of_week,
    scheduleIntervalHours: row.schedule_interval_hours,
    scheduleIntervalMinutes: row.schedule_interval_minutes,
    isEnabled: row.is_enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function rowToRun(row: RunRow): JobChainRun {
  return {
    id: row.id,
    chainId: row.chain_id,
    trigger: row.trigger === 'scheduled' ? 'scheduled' : 'manual',
    status: RUN_STATUSES.includes(row.status as ChainRunStatus)
      ? (row.status as ChainRunStatus)
      : 'interrupted',
    steps: readRunSteps(row.steps),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    errorMessage: row.error_message,
  }
}

/**
 * A chain's schedule as the job scheduler's own type, so the cron expression,
 * the next-run prediction and the biweekly rule are the same functions a job
 * uses (scheduleToCron, nextScheduledRun, isBiweeklyRunDue). `jobName` is a
 * label for logs only; it is never looked up in job_config.
 */
export function chainScheduleConfig(chain: JobChain): JobConfig {
  const days = chain.scheduleDaysOfWeek
  return {
    jobName: `chain:${chain.id}`,
    scheduleType: chain.scheduleType,
    scheduleHour: chain.scheduleHour,
    scheduleMinute: chain.scheduleMinute,
    scheduleDayOfWeek: days && days.length > 0 ? days[0] : null,
    scheduleDaysOfWeek: days,
    scheduleIntervalHours: chain.scheduleIntervalHours,
    scheduleIntervalMinutes: chain.scheduleIntervalMinutes,
    maxItemsPerRun: null,
    isEnabled: chain.isEnabled,
    updatedAt: chain.updatedAt,
  }
}

function writeParams(input: JobChainInput): unknown[] {
  return [
    input.name,
    JSON.stringify(input.steps.map((s) => ({ job: s.job, onFailure: s.onFailure }))),
    input.scheduleType,
    input.scheduleHour,
    input.scheduleMinute,
    normalizeScheduleDays(input.scheduleDaysOfWeek, input.scheduleType),
    input.scheduleIntervalHours,
    input.scheduleIntervalMinutes,
    input.isEnabled,
  ]
}

export async function listJobChains(): Promise<JobChain[]> {
  const result = await query<ChainRow>(
    `SELECT ${CHAIN_COLUMNS} FROM job_chains ORDER BY created_at, id`
  )
  return result.rows.map(rowToChain)
}

export async function getJobChain(id: string): Promise<JobChain | null> {
  const row = await queryOne<ChainRow>(`SELECT ${CHAIN_COLUMNS} FROM job_chains WHERE id = $1`, [id])
  return row ? rowToChain(row) : null
}

export async function createJobChain(input: JobChainInput): Promise<JobChain> {
  const row = await queryOne<ChainRow>(
    `INSERT INTO job_chains (name, steps, schedule_type, schedule_hour, schedule_minute,
                             schedule_days_of_week, schedule_interval_hours,
                             schedule_interval_minutes, is_enabled)
     VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${CHAIN_COLUMNS}`,
    writeParams(input)
  )
  if (!row) throw new Error('Failed to create job chain')
  logger.info({ chainId: row.id, name: input.name, steps: input.steps.length }, 'Job chain created')
  return rowToChain(row)
}

/** Replaces every field; the route merges a partial edit onto the stored chain first. Null when gone. */
export async function updateJobChain(id: string, input: JobChainInput): Promise<JobChain | null> {
  const row = await queryOne<ChainRow>(
    `UPDATE job_chains
        SET name = $1, steps = $2::jsonb, schedule_type = $3, schedule_hour = $4,
            schedule_minute = $5, schedule_days_of_week = $6, schedule_interval_hours = $7,
            schedule_interval_minutes = $8, is_enabled = $9, updated_at = NOW()
      WHERE id = $10
      RETURNING ${CHAIN_COLUMNS}`,
    [...writeParams(input), id]
  )
  if (row) logger.info({ chainId: id, name: input.name }, 'Job chain updated')
  return row ? rowToChain(row) : null
}

export async function deleteJobChain(id: string): Promise<boolean> {
  const result = await query(`DELETE FROM job_chains WHERE id = $1`, [id])
  const deleted = (result.rowCount ?? 0) > 0
  if (deleted) logger.info({ chainId: id }, 'Job chain deleted')
  return deleted
}

/** Records a new run, and trims the chain's history to CHAIN_RUNS_KEPT. */
export async function insertChainRun(
  chainId: string,
  trigger: ChainTrigger,
  steps: JobChainRunStep[]
): Promise<JobChainRun> {
  const row = await queryOne<RunRow>(
    `INSERT INTO job_chain_runs (chain_id, trigger, status, steps)
     VALUES ($1, $2, 'running', $3::jsonb)
     RETURNING ${RUN_COLUMNS}`,
    [chainId, trigger, JSON.stringify(steps)]
  )
  if (!row) throw new Error('Failed to record job chain run')

  await query(
    `DELETE FROM job_chain_runs
      WHERE chain_id = $1
        AND id NOT IN (SELECT id FROM job_chain_runs WHERE chain_id = $1
                        ORDER BY started_at DESC LIMIT $2)`,
    [chainId, CHAIN_RUNS_KEPT]
  ).catch((err) => logger.warn({ err, chainId }, 'Could not trim job chain run history'))

  return rowToRun(row)
}

/**
 * Writes a run's state. A row a restore removed, or one deleted with its
 * chain, updates nothing, which is the right answer for both.
 */
export async function saveChainRun(run: JobChainRun): Promise<void> {
  await query(
    `UPDATE job_chain_runs
        SET status = $2, steps = $3::jsonb, completed_at = $4, error_message = $5
      WHERE id = $1`,
    [run.id, run.status, JSON.stringify(run.steps), run.completedAt, run.errorMessage]
  )
}

export async function listChainRuns(chainId: string, limit = 20): Promise<JobChainRun[]> {
  const result = await query<RunRow>(
    `SELECT ${RUN_COLUMNS} FROM job_chain_runs
      WHERE chain_id = $1
      ORDER BY started_at DESC
      LIMIT $2`,
    [chainId, limit]
  )
  return result.rows.map(rowToRun)
}

/** Each chain's newest run, by chain id. */
export async function getLatestChainRuns(): Promise<Map<string, JobChainRun>> {
  const result = await query<RunRow>(
    `SELECT DISTINCT ON (chain_id) ${RUN_COLUMNS}
       FROM job_chain_runs
      ORDER BY chain_id, started_at DESC`
  )
  return new Map(result.rows.map((row) => [row.chain_id, rowToRun(row)]))
}

/**
 * When each chain's last COMPLETED run started: what the biweekly rule reads,
 * as getLastCompletedRunStarts is for a job.
 */
export async function getLastCompletedChainRunStarts(chainIds: string[]): Promise<Map<string, Date>> {
  if (chainIds.length === 0) return new Map()
  const result = await query<{ chain_id: string; started_at: Date }>(
    `SELECT chain_id, MAX(started_at) AS started_at FROM job_chain_runs
      WHERE chain_id = ANY($1::uuid[]) AND status = 'completed'
      GROUP BY chain_id`,
    [chainIds]
  )
  return new Map(result.rows.map((row) => [row.chain_id, row.started_at]))
}

/**
 * Closes runs left `running` by a process that is gone (a restart, or a
 * restored database holding the backup's rows). A run this process is still
 * moving along is named in `liveRunIds` and left alone.
 */
export async function closeInterruptedChainRuns(liveRunIds: string[] = []): Promise<number> {
  const result = await query(
    `UPDATE job_chain_runs
        SET status = 'interrupted', completed_at = COALESCE(completed_at, NOW()),
            error_message = COALESCE(error_message, 'The server restarted while this chain was running')
      WHERE status = 'running' AND NOT (id = ANY($1::uuid[]))`,
    [liveRunIds]
  )
  const closed = result.rowCount ?? 0
  if (closed > 0) logger.info({ closed }, 'Closed job chain runs a restart interrupted')
  return closed
}
