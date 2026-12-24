/**
 * Job chains: what a valid chain is, when a step may start, and what a run
 * ends as. Pure (no database, no clock), pinned by rules.test.ts (`test:jobs`).
 *
 * A chain is jobs in order, each starting when the one before it ENDS. The
 * runner (runner.ts) asks these functions at every turn, so the rule a test
 * pins is the rule that runs.
 */

import type {
  ChainFailurePolicy,
  ChainRunStatus,
  ChainStepStatus,
  ChainTrigger,
  JobChainStep,
  JobProgress,
  ScheduleType,
} from '@aperture/core/jobs'

/** Most steps one chain may hold. A longer chain is two chains, or a schedule nobody can read. */
export const MAX_CHAIN_STEPS = 12
export const CHAIN_NAME_MAX = 80

export type ChainProblemCode =
  | 'nameRequired'
  | 'nameTooLong'
  | 'noSteps'
  | 'tooManySteps'
  | 'unknownJob'
  | 'duplicateStep'
  | 'manualOnlyScheduled'

/** A refusal: a code the console words in the reader's language, the job it names, and the API's own words. */
export interface ChainProblem {
  code: ChainProblemCode
  job?: string
  message: string
}

export interface CatalogueEntry {
  name: string
  manualOnly?: boolean
}

/**
 * The first thing that makes a chain unstorable, or null.
 *
 * - A job appears once: a chain that syncs twice has no meaning a reader could
 *   guess, and the run history could not say which run was which.
 * - A job the catalogue marks manual-only (the full resets, removing legacy
 *   libraries, the one-off sweeps) never rides a schedule, chain or not: a
 *   cadence for those is exactly what manualOnly forbids. In a manual chain it
 *   is someone pressing Run, as on its own card.
 */
export function chainProblem(
  input: { name: string; steps: JobChainStep[]; scheduleType: ScheduleType },
  catalogue: readonly CatalogueEntry[]
): ChainProblem | null {
  const name = input.name.trim()
  if (name === '') return { code: 'nameRequired', message: 'A chain needs a name' }
  if (name.length > CHAIN_NAME_MAX) {
    return { code: 'nameTooLong', message: `A chain name is at most ${CHAIN_NAME_MAX} characters` }
  }
  if (input.steps.length === 0) return { code: 'noSteps', message: 'A chain needs at least one step' }
  if (input.steps.length > MAX_CHAIN_STEPS) {
    return { code: 'tooManySteps', message: `A chain holds at most ${MAX_CHAIN_STEPS} steps` }
  }

  const seen = new Set<string>()
  for (const step of input.steps) {
    const entry = catalogue.find((j) => j.name === step.job)
    if (!entry) return { code: 'unknownJob', job: step.job, message: `Unknown job: ${step.job}` }
    if (seen.has(step.job)) {
      return { code: 'duplicateStep', job: step.job, message: `${step.job} is in the chain twice` }
    }
    seen.add(step.job)
    if (entry.manualOnly && input.scheduleType !== 'manual') {
      return {
        code: 'manualOnlyScheduled',
        job: step.job,
        message: `${step.job} only runs when someone starts it, so it cannot be in a scheduled chain`,
      }
    }
  }
  return null
}

export interface ChainScheduleFields {
  scheduleType: ScheduleType
  scheduleHour: number | null
  scheduleMinute: number | null
  scheduleDaysOfWeek: number[] | null
  scheduleIntervalHours: number | null
  scheduleIntervalMinutes: number | null
}

/**
 * A schedule with only the fields its type reads, so a stored chain never
 * carries a leftover hour on an interval or a day on a daily run that a later
 * reader could mistake for a setting. Weekly keeps its day set (sorted, at
 * least Sunday), biweekly its first day, as the job dialog sends them.
 */
export function normalizeChainSchedule(input: ChainScheduleFields): ChainScheduleFields {
  const none = {
    scheduleHour: null,
    scheduleMinute: null,
    scheduleDaysOfWeek: null,
    scheduleIntervalHours: null,
    scheduleIntervalMinutes: null,
  }
  const minute = input.scheduleMinute ?? 0
  const hour = input.scheduleHour ?? 0
  const days = [...new Set(input.scheduleDaysOfWeek ?? [])].sort((a, b) => a - b)
  switch (input.scheduleType) {
    case 'manual':
      return { scheduleType: 'manual', ...none }
    case 'daily':
      return { ...none, scheduleType: 'daily', scheduleHour: hour, scheduleMinute: minute }
    case 'weekly':
      return {
        ...none,
        scheduleType: 'weekly',
        scheduleHour: hour,
        scheduleMinute: minute,
        scheduleDaysOfWeek: days.length > 0 ? days : [0],
      }
    case 'biweekly':
      return {
        ...none,
        scheduleType: 'biweekly',
        scheduleHour: hour,
        scheduleMinute: minute,
        scheduleDaysOfWeek: [days[0] ?? 0],
      }
    case 'interval':
      // A sub-hour interval runs on the quarter or half hour whatever the minute says.
      return input.scheduleIntervalMinutes != null
        ? { ...none, scheduleType: 'interval', scheduleIntervalMinutes: input.scheduleIntervalMinutes }
        : {
            ...none,
            scheduleType: 'interval',
            scheduleMinute: minute,
            scheduleIntervalHours: input.scheduleIntervalHours ?? 1,
          }
    default:
      return { scheduleType: 'manual', ...none }
  }
}

/** What occupies a step's job slot when its turn comes, read off the live progress record. */
export interface StepHolder {
  startedAt: Date
  status: JobProgress['status']
  /** Waiting for its media-server turn: its work has not started yet. */
  queued?: boolean
  /** What started that run (state.ts runTriggers); absent when unknown. */
  trigger?: ChainTrigger
}

export type StepStart = 'claim' | 'join' | 'wait'

/**
 * Whether a step starts its own run, counts a run already in flight as its
 * own, or waits for that run to finish and then starts a fresh one.
 *
 * `inputsReadyAt` is when the step before it ended (null for the first step,
 * which follows nothing). A run that started at or after that moment read
 * everything the previous step wrote, so it can stand for this step; one that
 * started earlier may have missed it, so the chain waits it out and runs the
 * job again. A queued run has not started its work, so whenever it does, it is
 * after. A run already cancelled, failed or finished is winding down and stands
 * for nothing: wait for its slot.
 *
 * A chain someone started (Run now, `manual`) joins only a run someone started
 * too. The trigger decides whether the recommendation runs consult the
 * activity gate, so a scheduled run may skip users that a person pressing Run
 * now expects to be done; such a run, or one whose trigger is unknown, is
 * waited out and the job run again. A scheduled chain may join either: a
 * manual run does at least the work a scheduled one would.
 */
export function stepStart(
  holder: StepHolder | null,
  inputsReadyAt: Date | null,
  chainTrigger: ChainTrigger
): StepStart {
  if (!holder) return 'claim'
  if (holder.status !== 'running' && holder.status !== 'pending') return 'wait'
  if (chainTrigger === 'manual' && holder.trigger !== 'manual') return 'wait'
  if (inputsReadyAt === null || holder.queued === true) return 'join'
  return holder.startedAt.getTime() >= inputsReadyAt.getTime() ? 'join' : 'wait'
}

export type StepOutcome = Extract<ChainStepStatus, 'completed' | 'failed' | 'cancelled'>

/**
 * How a step's run ended. A throw is a failure whatever the record says; with
 * no record at all (a job that never made one) a run that returned is taken
 * as done, the executor's own reading.
 */
export function stepOutcome(status: JobProgress['status'] | undefined, threw: boolean): StepOutcome {
  if (threw || status === 'failed') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  return 'completed'
}

/** Whether the chain goes on after a step. Cancelled always stops; a failure stops unless the step says carry on. */
export function afterStep(outcome: StepOutcome, onFailure: ChainFailurePolicy): 'next' | 'stop' {
  if (outcome === 'completed') return 'next'
  if (outcome === 'failed' && onFailure === 'continue') return 'next'
  return 'stop'
}

/**
 * What a finished run is called. Stopped by a person, or a step cancelled:
 * cancelled. A failure that stopped the chain: failed. Everything else,
 * including a carry-on step that failed, completed (the step shows it).
 */
export function chainRunStatus(
  steps: ReadonlyArray<{ status: ChainStepStatus; onFailure: ChainFailurePolicy }>,
  stoppedByPerson: boolean
): Exclude<ChainRunStatus, 'running' | 'interrupted'> {
  if (stoppedByPerson || steps.some((s) => s.status === 'cancelled')) return 'cancelled'
  if (steps.some((s) => s.status === 'failed' && s.onFailure === 'stop')) return 'failed'
  return 'completed'
}

/**
 * Which job reads what another job writes, as [writer, reader]. Advice only:
 * a reader placed before its writer in one chain is pointed out, never
 * refused, because someone may mean it (a sync that should run on yesterday's
 * enrichment). Pairs name only jobs a test finds in the catalogue.
 */
export const JOB_FEEDS: ReadonlyArray<readonly [string, string]> = [
  // The library syncs write the rows everything else reads.
  ['sync-movies', 'enrich-metadata'],
  ['sync-series', 'enrich-metadata'],
  ['sync-movies', 'enrich-mdblist'],
  ['sync-series', 'enrich-mdblist'],
  ['sync-movies', 'enrich-studio-logos'],
  ['sync-series', 'enrich-studio-logos'],
  ['sync-movies', 'refresh-ratings'],
  ['sync-series', 'refresh-ratings'],
  ['sync-movies', 'generate-movie-embeddings'],
  ['sync-series', 'generate-series-embeddings'],
  ['sync-movies', 'translate-title-synopses'],
  ['sync-series', 'translate-title-synopses'],
  ['sync-movies', 'generate-title-analysis'],
  ['sync-series', 'generate-title-analysis'],
  ['sync-movies', 'refresh-library-gaps'],
  ['sync-series', 'refresh-series-gaps'],
  ['sync-users', 'sync-movie-watch-history'],
  ['sync-users', 'sync-series-watch-history'],
  // The embedded text includes enriched fields (keywords, crew, the full plot),
  // and the full plot is also what synopsis translation translates.
  ['enrich-metadata', 'generate-movie-embeddings'],
  ['enrich-metadata', 'generate-series-embeddings'],
  ['enrich-metadata', 'translate-title-synopses'],
  ['generate-movie-embeddings', 'refresh-embedding-centering'],
  ['generate-series-embeddings', 'refresh-embedding-centering'],
  ['generate-movie-embeddings', 'rebuild-taste-profiles'],
  ['generate-series-embeddings', 'rebuild-taste-profiles'],
  ['refresh-embedding-centering', 'rebuild-taste-profiles'],
  ['sync-movie-watch-history', 'rebuild-taste-profiles'],
  ['sync-series-watch-history', 'rebuild-taste-profiles'],
  // A recommendation run reads the vectors, the history, the profiles and the
  // ratings the quality term scores.
  ['generate-movie-embeddings', 'generate-movie-recommendations'],
  ['generate-series-embeddings', 'generate-series-recommendations'],
  ['sync-movie-watch-history', 'generate-movie-recommendations'],
  ['sync-series-watch-history', 'generate-series-recommendations'],
  ['rebuild-taste-profiles', 'generate-movie-recommendations'],
  ['rebuild-taste-profiles', 'generate-series-recommendations'],
  ['rebuild-taste-profiles', 'generate-discovery-suggestions'],
  ['enrich-metadata', 'generate-movie-recommendations'],
  ['enrich-metadata', 'generate-series-recommendations'],
  ['enrich-mdblist', 'generate-movie-recommendations'],
  ['enrich-mdblist', 'generate-series-recommendations'],
  ['refresh-ratings', 'generate-movie-recommendations'],
  ['refresh-ratings', 'generate-series-recommendations'],
  // What the recommendation runs feed.
  ['generate-movie-recommendations', 'sync-movie-libraries'],
  ['generate-series-recommendations', 'sync-series-libraries'],
  ['generate-movie-recommendations', 'sync-home-sections'],
  ['generate-series-recommendations', 'sync-home-sections'],
  ['generate-movie-recommendations', 'refresh-recommendation-explanations'],
  ['generate-series-recommendations', 'refresh-recommendation-explanations'],
  ['generate-movie-recommendations', 'check-recommendation-explanations'],
  ['generate-series-recommendations', 'check-recommendation-explanations'],
  ['generate-movie-recommendations', 'refresh-assistant-suggestions'],
  ['refresh-top-picks', 'sync-home-sections'],
  ['refresh-top-picks', 'auto-request-top-picks'],
  // The exclusion set is rebuilt from request status at the start of a run.
  ['reconcile-discovery-requests', 'generate-discovery-suggestions'],
  // Next from here compares the titles nearest by embedding.
  ['generate-movie-embeddings', 'order-next-from-here'],
  ['generate-series-embeddings', 'order-next-from-here'],
  ['generate-title-analysis', 'link-analysis-mentions'],
  ['generate-title-analysis', 'translate-title-analyses'],
  ['link-analysis-mentions', 'refresh-analysis-people'],
  // The biographies it translates are the ones that job fetches.
  ['refresh-analysis-people', 'translate-person-biographies'],
]

/** A step placed before jobs whose output it reads. */
export interface ChainAdvice {
  job: string
  /** The jobs it reads from that come later in the chain, in chain order. */
  readsFrom: string[]
}

export function chainOrderAdvice(jobs: readonly string[]): ChainAdvice[] {
  const advice: ChainAdvice[] = []
  jobs.forEach((job, index) => {
    const readsFrom = jobs.filter(
      (other, otherIndex) =>
        otherIndex > index && JOB_FEEDS.some(([writer, reader]) => writer === other && reader === job)
    )
    if (readsFrom.length > 0) advice.push({ job, readsFrom })
  })
  return advice
}

/**
 * Starting points the empty Chains tab offers. Names and descriptions are the
 * console's strings (`admin.jobsPage.chains.templates.<id>`); a template opens
 * in the editor as a manual chain, because a cadence is the operator's to pick.
 */
export interface ChainTemplate {
  id: string
  steps: JobChainStep[]
}

const step = (job: string, onFailure: ChainFailurePolicy = 'stop'): JobChainStep => ({ job, onFailure })

export const CHAIN_TEMPLATES: readonly ChainTemplate[] = [
  {
    id: 'movieLibrary',
    steps: [
      step('sync-movies'),
      step('enrich-metadata'),
      // MDBList's daily quota runs out; nothing after it here reads what it writes.
      step('enrich-mdblist', 'continue'),
      step('generate-movie-embeddings'),
      step('translate-title-synopses'),
    ],
  },
  {
    id: 'seriesLibrary',
    steps: [
      step('sync-series'),
      step('enrich-metadata'),
      step('enrich-mdblist', 'continue'),
      step('generate-series-embeddings'),
      step('translate-title-synopses'),
    ],
  },
  {
    id: 'recommendations',
    steps: [
      step('sync-movie-watch-history'),
      step('sync-series-watch-history'),
      step('refresh-ratings', 'continue'),
      step('generate-movie-recommendations', 'continue'),
      step('generate-series-recommendations', 'continue'),
      step('sync-home-sections'),
    ],
  },
  {
    id: 'topPicks',
    steps: [step('refresh-top-picks'), step('sync-home-sections')],
  },
  {
    id: 'discovery',
    steps: [step('reconcile-discovery-requests'), step('generate-discovery-suggestions')],
  },
  {
    id: 'titleAnalysis',
    steps: [
      step('generate-title-analysis'),
      step('link-analysis-mentions', 'continue'),
      step('refresh-analysis-people', 'continue'),
      step('translate-person-biographies', 'continue'),
      step('translate-title-analyses'),
    ],
  },
]

/** The schedule fields a chain body may carry beside scheduleType. */
export const CHAIN_SCHEDULE_FIELDS = [
  'scheduleHour',
  'scheduleMinute',
  'scheduleDaysOfWeek',
  'scheduleIntervalHours',
  'scheduleIntervalMinutes',
] as const

/**
 * A body naming schedule fields without scheduleType. A schedule is replaced
 * whole (its type says which fields it reads), so such a body is refused
 * rather than answered 200 with the fields dropped.
 */
export function scheduleFieldsWithoutType(body: Record<string, unknown>): boolean {
  return body.scheduleType === undefined && CHAIN_SCHEDULE_FIELDS.some((field) => body[field] !== undefined)
}

/**
 * A body that only switches the schedule off. Accepted on a chain the job
 * catalogue no longer fits, so a broken chain can always be stopped from
 * firing; its steps are fixed in the editor, which re-checks the whole chain.
 */
export function onlySwitchesScheduleOff(body: Record<string, unknown>): boolean {
  const keys = Object.keys(body).filter((key) => body[key] !== undefined)
  return body.isEnabled === false && keys.every((key) => key === 'isEnabled')
}
