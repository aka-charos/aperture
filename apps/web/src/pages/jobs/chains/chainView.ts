/**
 * How a chain card reads its steps. Pure, pinned by chainView.test.ts.
 */
import type { ChainRun, ChainRunStep, ChainStep, ChainStepStatus, JobChain } from './types'

export type StepTone = 'success' | 'error' | 'warning' | 'running' | 'waiting' | 'muted'

/** A step as the card draws it: its job, and how its run (if any) went. */
export interface DisplayStep extends ChainStep {
  status: ChainStepStatus | null
  run: ChainRunStep | null
}

/**
 * The colour a step's chip takes. A failure the chain carried on past is a
 * warning, not an error: the chain did what it was told.
 */
export function stepTone(status: ChainStepStatus | null, onFailure: ChainStep['onFailure']): StepTone {
  switch (status) {
    case 'completed':
      return 'success'
    case 'failed':
      return onFailure === 'continue' ? 'warning' : 'error'
    case 'cancelled':
      return 'warning'
    case 'running':
      return 'running'
    case 'waiting':
      return 'waiting'
    default:
      return 'muted'
  }
}

function sameJobs(a: readonly ChainStep[], b: readonly ChainStep[]): boolean {
  return a.length === b.length && a.every((step, i) => step.job === b[i].job)
}

/**
 * The steps a card shows. A running chain shows its run as it goes. An idle
 * one shows its steps with the last run's outcomes, but only while the steps
 * are still the ones that run had: after an edit, an old outcome would sit on
 * the wrong job.
 */
export function displaySteps(chain: Pick<JobChain, 'steps' | 'run'>): DisplayStep[] {
  const run = chain.run
  if (run && (run.status === 'running' || sameJobs(run.steps, chain.steps))) {
    return run.steps.map((step) => ({ job: step.job, onFailure: step.onFailure, status: step.status, run: step }))
  }
  return chain.steps.map((step) => ({ ...step, status: null, run: null }))
}

/** The step a running chain is on (working or waiting for its turn), or null. */
export function currentStepIndex(run: ChainRun | null): number | null {
  if (!run || run.status !== 'running') return null
  const index = run.steps.findIndex((s) => s.status === 'running' || s.status === 'waiting')
  return index === -1 ? null : index
}

/** Steps of a finished run that failed while the chain carried on. */
export function failedCarriedOn(run: ChainRun | null): number {
  if (!run) return 0
  return run.steps.filter((s) => s.status === 'failed' && s.onFailure === 'continue').length
}

/** The step that ended a run early (a failure that stopped it, or a cancel), or null. */
export function stoppingStep(run: ChainRun | null): ChainRunStep | null {
  if (!run) return null
  return (
    run.steps.find(
      (s) => s.status === 'cancelled' || (s.status === 'failed' && s.onFailure === 'stop')
    ) ?? null
  )
}

/** Moves a step in a draft's list, for the editor's drag and drop. */
export function moveStep<T>(steps: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= steps.length || to >= steps.length) return [...steps]
  const next = [...steps]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

export type ChipColor = 'success' | 'error' | 'warning' | 'primary' | 'default'

/** A step chip's colour, one table for the card and the history dialog. */
export const TONE_CHIP_COLOR: Record<StepTone, ChipColor> = {
  success: 'success',
  error: 'error',
  warning: 'warning',
  running: 'primary',
  waiting: 'primary',
  muted: 'default',
}

/** A run's status chip colour. */
export const RUN_CHIP_COLOR: Record<ChainRun['status'], ChipColor> = {
  running: 'primary',
  completed: 'success',
  failed: 'error',
  cancelled: 'warning',
  interrupted: 'default',
}

/**
 * Where a chain is: idle, starting (asked to run, its run not recorded yet, so
 * there is nothing to stop), or running. The list says `running` from the
 * moment a start is asked for, before the run row exists, and its `run` is
 * still the previous one then.
 */
export function chainPhase(chain: Pick<JobChain, 'running' | 'run'>): 'idle' | 'starting' | 'running' {
  if (!chain.running) return 'idle'
  return chain.run?.status === 'running' ? 'running' : 'starting'
}
