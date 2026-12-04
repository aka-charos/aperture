/**
 * Starts and stops job chains: each step starts when the one before it ends.
 *
 * A step is started exactly the way the Run button starts a job (claimJob, then
 * runJob with the chain's trigger), so everything a job already guarantees
 * holds inside a chain too: one run of a job at a time, the media-server jobs
 * taking turns, the per-run item cap, the legacy-library switch, the job's own
 * progress record and history row. A scheduled chain passes 'scheduled' to its
 * steps, so the recommendation activity gate behaves as it does for the job on
 * its own timer; Run now passes 'manual'.
 *
 * The loop itself is drive.ts (tested on fakes); this module hands it the real
 * job slots, progress records and executor. The live state is in this process
 * (live.ts). Each change is also written to the run's row, and a row this
 * process is not moving (a restart) is closed as interrupted at boot (core
 * closeInterruptedChainRuns).
 */

import { randomUUID } from 'crypto'
import { cancelJob, createChildLogger, getJobProgress, subscribeToAllJobs } from '@aperture/core'
import {
  getJobChain,
  insertChainRun,
  saveChainRun,
  type ChainTrigger,
  type JobChainRun,
  type JobChainRunStep,
} from '@aperture/core/jobs'
import { activeJobs, claimJob, releaseJob, runTriggers } from '../state.js'
import { runJob } from '../executor.js'
import { jobDefinitions } from '../definitions.js'
import { chainProblem } from './rules.js'
import { driveChain, requestStop, type ChainDeps } from './drive.js'
import { isChainRunning, liveChains, startingChains, type LiveChain } from './live.js'

export { isChainRunning, liveChainRun, liveChainRunIds } from './live.js'

const logger = createChildLogger('job-chains')

/**
 * The longest a waiting step goes without looking at its job's slot again. A
 * run ending wakes it sooner (onRunEnded); the poll covers what sends no
 * event, such as a cancelled run that finishes winding down.
 */
export const CHAIN_POLL_MS = 3000

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled'])

async function persist(run: JobChainRun): Promise<void> {
  try {
    await saveChainRun(run)
  } catch (err) {
    // The live state is what moves the chain; a missed write shows a stale
    // row until the next one, never a stopped chain.
    logger.warn({ err, runId: run.id }, 'Could not save job chain run')
  }
}

function realDeps(run: JobChainRun): ChainDeps {
  return {
    slotHolder: (job) => activeJobs.get(job),
    record: (jobId) => getJobProgress(jobId),
    trigger: (jobId) => runTriggers.get(jobId),
    claim: (job, jobId) => claimJob(job, jobId).ok,
    release: releaseJob,
    run: (job, jobId, trigger) => runJob(job, jobId, trigger),
    cancel: (jobId) => cancelJob(jobId),
    newJobId: randomUUID,
    persist: () => persist(run),
    pollMs: CHAIN_POLL_MS,
    // A run's terminal status is emitted just before its slot is released
    // (the executor's finally), so look again on the next turn of the loop.
    onRunEnded: (wake) =>
      subscribeToAllJobs((progress) => {
        if (TERMINAL_STATUSES.has(progress.status)) setImmediate(wake)
      }),
    now: () => new Date(),
    log: (message, data) => logger.info({ chainId: run.chainId, runId: run.id, ...data }, `⛓️ ${message}`),
  }
}

export type StartChainResult =
  | { ok: true; runId: string; done: Promise<void> }
  | { ok: false; status: 404 | 409; error: string }

/**
 * Start a chain in the background. `done` settles when the run ends (never
 * rejects); the scheduler awaits it, the route does not.
 */
export async function startChain(chainId: string, trigger: ChainTrigger): Promise<StartChainResult> {
  if (isChainRunning(chainId)) {
    return { ok: false, status: 409, error: 'Chain is already running' }
  }
  startingChains.add(chainId)
  try {
    const chain = await getJobChain(chainId)
    if (!chain) return { ok: false, status: 404, error: 'Chain not found' }
    if (chain.steps.length === 0) return { ok: false, status: 409, error: 'Chain has no steps' }
    // A chain the catalogue no longer fits (a job removed or renamed, or one
    // now manual-only in a scheduled chain) does not run, from its schedule or
    // from Run now; the card says why and the editor can fix it.
    const problem = chainProblem(chain, jobDefinitions)
    if (problem) return { ok: false, status: 409, error: problem.message }

    const steps: JobChainRunStep[] = chain.steps.map((s) => ({
      job: s.job,
      onFailure: s.onFailure,
      status: 'pending',
      jobId: null,
      joined: false,
      startedAt: null,
      completedAt: null,
      error: null,
    }))
    const run = await insertChainRun(chain.id, trigger, steps)
    const live: LiveChain = { run, stopRequested: false, current: null, wake: () => {} }
    liveChains.set(chainId, live)

    logger.info(
      { chainId, runId: run.id, trigger, steps: steps.map((s) => s.job) },
      `⛓️ Chain started: ${chain.name}`
    )

    const done = driveChain(live, trigger, realDeps(run))
      .then(() => {
        logger.info({ chainId, runId: run.id, status: run.status }, `⛓️ Chain finished: ${run.status}`)
      })
      .catch((err) => {
        // Nothing in driveChain should throw (every step's failure is caught);
        // this is the last word for one that does, so the run is not left running.
        logger.error({ err, chainId, runId: run.id }, 'Chain run crashed')
        live.run.status = 'failed'
        live.run.completedAt = new Date()
        live.run.errorMessage = err instanceof Error ? err.message : 'Chain run crashed'
        return persist(live.run)
      })
      .finally(() => {
        liveChains.delete(chainId)
      })

    return { ok: true, runId: run.id, done }
  } finally {
    startingChains.delete(chainId)
  }
}

/**
 * Stop a running chain: no further step starts, and the step it started itself
 * is cancelled. A run it JOINED was started by someone else (a schedule, the
 * Run button) and is left alone; the chain just stops waiting for it.
 */
export function stopChain(chainId: string): { ok: true } | { ok: false; status: 400; error: string } {
  const live = liveChains.get(chainId)
  if (!live) return { ok: false, status: 400, error: 'Chain is not running' }

  requestStop(live)
  logger.info({ chainId, runId: live.run.id }, '🛑 Chain stop requested')
  return { ok: true }
}
