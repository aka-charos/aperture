import type { JobProgress } from './types'

/**
 * The live progress the cards draw, one entry per job NAME. Pure, pinned by
 * `liveProgress.test.ts`.
 *
 * Two runs of one job can overlap here: a stopped run's stream stays open for a
 * second and its entry is cleared six seconds later, while the job can be
 * started again within one. So the entry belongs to the newest run, and an
 * older one may neither overwrite nor clear it.
 */
export type LiveProgress = ReadonlyMap<string, JobProgress>

export function withProgress(live: LiveProgress, progress: JobProgress, jobName: string): Map<string, JobProgress> {
  const shown = live.get(jobName)
  if (shown && shown.jobId !== progress.jobId && shown.startedAt > progress.startedAt) return new Map(live)
  return new Map(live).set(jobName, progress)
}

/** Clears a finished run's entry, unless a newer run has taken its place. */
export function withoutRun(live: LiveProgress, jobName: string, jobId: string): Map<string, JobProgress> {
  const next = new Map(live)
  if (next.get(jobName)?.jobId === jobId) next.delete(jobName)
  return next
}
