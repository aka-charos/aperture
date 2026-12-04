/**
 * Job chains as GET /api/job-chains sends them. Mirrors the API by hand (the
 * bundle never imports core); the rules behind every decided field are in
 * apps/api/src/routes/jobs/chains/rules.ts.
 */
import type { JobSchedule } from '../types'

export type ChainFailurePolicy = 'stop' | 'continue'

export interface ChainStep {
  job: string
  onFailure: ChainFailurePolicy
}

export type ChainStepStatus =
  | 'pending'
  | 'waiting'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'skipped'

export type ChainRunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface ChainRunStep extends ChainStep {
  status: ChainStepStatus
  jobId: string | null
  /** A run already in flight stood for this step. */
  joined: boolean
  startedAt: string | null
  completedAt: string | null
  error: string | null
  /** The job's live progress while the step runs. */
  progress?: { overallProgress: number; currentStep: string; queued: boolean } | null
}

export interface ChainRun {
  id: string
  trigger: 'scheduled' | 'manual'
  status: ChainRunStatus
  startedAt: string
  completedAt: string | null
  errorMessage: string | null
  steps: ChainRunStep[]
}

export type ChainProblemCode =
  | 'nameRequired'
  | 'nameTooLong'
  | 'noSteps'
  | 'tooManySteps'
  | 'unknownJob'
  | 'duplicateStep'
  | 'manualOnlyScheduled'

export interface ChainProblem {
  code: ChainProblemCode
  job?: string
  message: string
}

export interface ChainAdvice {
  job: string
  readsFrom: string[]
}

export interface JobChain {
  id: string
  name: string
  steps: ChainStep[]
  schedule: JobSchedule
  advice: ChainAdvice[]
  /** A stored chain the job catalogue no longer fits. */
  problem: ChainProblem | null
  running: boolean
  /** The running run, else the newest. */
  run: ChainRun | null
}

export interface ChainTemplate {
  id: string
  steps: ChainStep[]
}

export interface ChainLimits {
  maxSteps: number
  nameMax: number
}

/** What a create or edit sends. */
export interface ChainDraft {
  name: string
  steps: ChainStep[]
  scheduleType: JobSchedule['type']
  scheduleHour: number | null
  scheduleMinute: number | null
  scheduleDaysOfWeek: number[] | null
  scheduleIntervalHours?: number
  scheduleIntervalMinutes?: number
  isEnabled?: boolean
}
