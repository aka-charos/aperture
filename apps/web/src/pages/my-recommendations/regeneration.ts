/**
 * Following a regeneration the server runs in the background.
 *
 * The POST answers 202 at once and the run takes minutes (median ~3, longest
 * ~7 for movies), so the page asks GET on the same path every
 * `REGENERATION_POLL_MS` until the run is done or failed. The current list
 * stays on screen throughout: the server serves the newest completed run, so
 * the new one replaces it only when it is finished.
 *
 * The state shape mirrors apps/api routes/recommendations/regenerations.ts by
 * hand (the bundle never imports server code).
 */

export type RegenerationMediaType = 'movies' | 'series'

export type RegenerationStatus =
  | { status: 'idle' }
  | { status: 'running'; startedAt: string }
  | { status: 'done'; startedAt: string; finishedAt: string; runId: string; count: number }
  | { status: 'failed'; startedAt: string; finishedAt: string; error: string }

export const REGENERATION_POLL_MS = 4_000

/** Past this, stop asking: well beyond the longest measured run. */
export const REGENERATION_GIVE_UP_MS = 20 * 60_000

export function regenerationPath(userId: string, mediaType: RegenerationMediaType): string {
  return mediaType === 'movies'
    ? `/api/recommendations/${userId}/regenerate`
    : `/api/recommendations/${userId}/series/regenerate`
}

export type PollStep =
  | { next: 'wait' }
  | { next: 'done'; count: number }
  | { next: 'failed'; error: string }
  /** The server no longer knows the run (it restarted), or it ran past the give-up time. */
  | { next: 'lost' }

/**
 * What one answer means while following a run. `answer` is null when the poll
 * itself failed (a dropped connection, a proxy error): that says nothing about
 * the run, so the page keeps asking until the give-up time.
 */
export function pollStep(answer: RegenerationStatus | null, elapsedMs: number): PollStep {
  if (answer?.status === 'done') return { next: 'done', count: answer.count }
  if (answer?.status === 'failed') return { next: 'failed', error: answer.error }
  // Idle while following means the server forgot the run: an API restart.
  if (answer?.status === 'idle') return { next: 'lost' }
  return elapsedMs > REGENERATION_GIVE_UP_MS ? { next: 'lost' } : { next: 'wait' }
}
