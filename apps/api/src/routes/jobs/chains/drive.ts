/**
 * The loop that moves one chain run along, step by step. Everything it touches
 * outside itself (the job slots, the progress records, running a job, saving
 * the row, the clock it waits on) comes in as `deps`, so drive.test.ts runs it
 * on fakes; runner.ts hands it the real ones.
 *
 * The decisions are rules.ts's (stepStart, stepOutcome, afterStep,
 * chainRunStatus). What is here is only the order they are asked in.
 */

import type { ChainTrigger, JobChainRunStep, JobProgress } from '@aperture/core/jobs'
import type { LiveChain } from './live.js'
import { afterStep, chainRunStatus, stepOutcome, stepStart, type StepOutcome } from './rules.js'

/** What a step needs from a job's live progress record. */
export type StepRecord = Pick<JobProgress, 'status' | 'startedAt' | 'completedAt' | 'error' | 'queued'>

export interface ChainDeps {
  /** The run occupying a job's slot (state.ts activeJobs), if any. */
  slotHolder: (job: string) => string | undefined
  /** A run's live progress record (core getJobProgress). */
  record: (jobId: string) => StepRecord | undefined
  /** Take a job's slot (state.ts claimJob); false when someone holds it. */
  claim: (job: string, jobId: string) => boolean
  /** Give it back, only if still ours (state.ts releaseJob). */
  release: (job: string, jobId: string) => void
  /** Run the job; rejects on failure (executor.ts runJob). */
  run: (job: string, jobId: string, trigger: ChainTrigger) => Promise<void>
  newJobId: () => string
  /** Write the run's row; must not throw. */
  persist: () => Promise<void>
  /** How long a waiting step sleeps before looking again. */
  pollMs: number
  now: () => Date
  log?: (message: string, data?: Record<string, unknown>) => void
}

/** Sleep, ended early by Stop (live.wake). */
function pause(live: LiveChain, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      live.wake = () => {}
      resolve()
    }
    const timer = setTimeout(finish, ms)
    live.wake = finish
  })
}

export async function driveChain(live: LiveChain, trigger: ChainTrigger, deps: ChainDeps): Promise<void> {
  const { run } = live
  let inputsReadyAt: Date | null = null

  for (let index = 0; index < run.steps.length; index++) {
    if (live.stopRequested) break
    live.current = index
    const step = run.steps[index]

    const outcome = await runStep(live, step, inputsReadyAt, trigger, deps)
    if (outcome === 'stopped') break

    step.status = outcome
    step.completedAt = step.completedAt ?? deps.now().toISOString()
    await deps.persist()
    deps.log?.(`Chain step ${index + 1}/${run.steps.length} ${outcome}: ${step.job}`, {
      step: index + 1,
      job: step.job,
      outcome,
      joined: step.joined,
    })

    inputsReadyAt = new Date(step.completedAt)
    if (afterStep(outcome, step.onFailure) === 'stop') break
  }

  live.current = null
  for (const step of run.steps) {
    if (step.status === 'pending' || step.status === 'waiting') step.status = 'skipped'
  }
  run.status = chainRunStatus(run.steps, live.stopRequested)
  run.completedAt = deps.now()
  const stoppedBy = run.steps.find((s) => s.status === 'failed' && s.onFailure === 'stop')
  run.errorMessage = stoppedBy ? `${stoppedBy.job}: ${stoppedBy.error ?? 'failed'}` : null
  await deps.persist()
}

/**
 * One step, from waiting for its turn to its outcome. 'stopped' means Stop
 * was pressed before the step had an outcome of its own.
 */
async function runStep(
  live: LiveChain,
  step: JobChainRunStep,
  inputsReadyAt: Date | null,
  trigger: ChainTrigger,
  deps: ChainDeps
): Promise<StepOutcome | 'stopped'> {
  for (;;) {
    if (live.stopRequested) return 'stopped'

    const holderId = deps.slotHolder(step.job)
    const holder = holderId ? deps.record(holderId) : undefined
    const decision = stepStart(
      holderId && holder
        ? { startedAt: holder.startedAt, status: holder.status, queued: holder.queued }
        : null,
      inputsReadyAt
    )

    if (decision === 'join' && holderId && holder) {
      step.status = 'running'
      step.jobId = holderId
      step.joined = true
      step.startedAt = holder.startedAt.toISOString()
      await deps.persist()
      return followJoinedRun(live, step, holderId, deps)
    }

    if (decision === 'claim') {
      const jobId = deps.newJobId()
      if (deps.claim(step.job, jobId)) {
        step.status = 'running'
        step.jobId = jobId
        step.joined = false
        step.startedAt = deps.now().toISOString()
        await deps.persist()

        let threw = false
        let error: string | null = null
        try {
          await deps.run(step.job, jobId, trigger)
        } catch (err) {
          threw = true
          error = err instanceof Error ? err.message : 'Job failed'
        } finally {
          deps.release(step.job, jobId)
        }
        const record = deps.record(jobId)
        step.error = error ?? record?.error ?? null
        step.completedAt = (record?.completedAt ?? deps.now()).toISOString()
        return stepOutcome(record?.status, threw)
      }
      // Claimed by someone else in between: their run is looked at next turn.
    }

    if (step.status !== 'waiting') {
      step.status = 'waiting'
      await deps.persist()
    }
    await pause(live, deps.pollMs)
  }
}

/** Waits for a run someone else started to end, and takes its outcome as the step's. */
async function followJoinedRun(
  live: LiveChain,
  step: JobChainRunStep,
  jobId: string,
  deps: ChainDeps
): Promise<StepOutcome | 'stopped'> {
  for (;;) {
    if (live.stopRequested) return 'stopped'
    const record = deps.record(jobId)
    const finished = record && record.status !== 'running' && record.status !== 'pending'
    if (finished || deps.slotHolder(step.job) !== jobId) {
      step.error = record?.error ?? null
      step.completedAt = (record?.completedAt ?? deps.now()).toISOString()
      return stepOutcome(record?.status, false)
    }
    await pause(live, deps.pollMs)
  }
}

/**
 * Stop a running chain: no further step starts, the step the chain started
 * itself is cancelled, and a waiting step stops waiting. A run it JOINED was
 * started by someone else (a schedule, the Run button) and is left alone.
 */
export function requestStop(live: LiveChain, cancel: (jobId: string) => void): void {
  live.stopRequested = true
  const step = live.current === null ? null : live.run.steps[live.current]
  if (step && step.jobId && !step.joined && step.status === 'running') {
    cancel(step.jobId)
  }
  live.wake()
}
