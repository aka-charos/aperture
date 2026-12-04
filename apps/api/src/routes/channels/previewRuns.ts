/**
 * Channel previews run in the background; the page polls for the answer.
 *
 * A preview can take minutes (web searches, a structuring pass, a model call per eight picks),
 * longer than the least patient hop in front of the API (a tunnel or proxy) holds a request
 * open. So `POST …/preview` starts the build and answers at once with an id, and
 * `GET …/preview/:previewId` reports `running` (with the list so far, once there is one),
 * `done` with the result, or `failed`.
 *
 * - **Partial results.** The work may `publish` the list before it is finished (the one-line
 *   reasons come last and slowest), so the page can show it while the rest is written.
 * - **A result waits for its reader.** Closing the preview, or leaving the page, does not stop
 *   the build: the next start for the same person and channel picks up the running build, or
 *   its finished result if nobody has read it yet. Only a finished result that was read once
 *   (or `fresh`) starts a new build.
 * - **Only a build of the channel as it is now.** A start names the channel's version (its
 *   `updated_at`); a build of an older version (the list was edited, a seed added) is never
 *   handed to it, though whoever polls it by id still gets its answer.
 * - **A dismissed preview stays dismissed.** Closing a preview that was on screen `discard`s
 *   its run, so the next start builds anew even though the reasons were still being written.
 *
 * Process-local: an API restart forgets every run, and a poll for a forgotten id is a 404 the
 * page reports as a failure. A run is readable only under the key it was started with (the
 * caller and the channel), so one person cannot read another's preview by guessing an id.
 * Finished runs are kept for `PREVIEW_RESULT_TTL_MS`, then dropped on the next start or read.
 */
import { randomUUID } from 'node:crypto'

export const PREVIEW_RESULT_TTL_MS = 30 * 60_000

export type PreviewRun<T> =
  | { status: 'running'; partial?: T }
  | { status: 'done'; result: T }
  | { status: 'failed'; error: string }

interface Entry<T> {
  key: string
  run: PreviewRun<T>
  finishedAt: number | null
  /** A finished run read once, dismissed, or replaced by a fresh start: never handed to a new start. */
  delivered: boolean
  /** The channel version it was started for; a start for another version never joins it. */
  stamp: string
}

export class PreviewRuns<T> {
  private readonly entries = new Map<string, Entry<T>>()

  constructor(
    private readonly ttlMs = PREVIEW_RESULT_TTL_MS,
    private readonly now: () => number = () => Date.now()
  ) {}

  /**
   * Start `work` under `key`, or pick up the run already there for it: one still running, or
   * one finished that nobody has read, of the same `stamp` (channel version). `fresh` always
   * starts a new build (Regenerate); a run it replaces, or one of another version, keeps going
   * but is never handed out again.
   *
   * Never throws and never leaves a rejection unhandled: nothing awaits the work, so a failure
   * is recorded on the run instead.
   */
  start(
    key: string,
    work: (publish: (partial: T) => void) => Promise<T>,
    describe: (err: unknown) => string,
    opts: { fresh?: boolean; stamp?: string } = {}
  ): { id: string; joined: boolean } {
    this.prune()
    const stamp = opts.stamp ?? ''
    for (const [id, entry] of this.entries) {
      if (entry.key !== key || entry.delivered) continue
      if (opts.fresh || entry.stamp !== stamp) {
        entry.delivered = true
        continue
      }
      return { id, joined: true }
    }

    const id = randomUUID()
    const entry: Entry<T> = { key, run: { status: 'running' }, finishedAt: null, delivered: false, stamp }
    this.entries.set(id, entry)
    const publish = (partial: T) => {
      if (entry.run.status === 'running') entry.run = { status: 'running', partial }
    }
    let pending: Promise<T>
    try {
      pending = work(publish)
    } catch (err) {
      pending = Promise.reject(err)
    }
    pending.then(
      (result) => {
        entry.run = { status: 'done', result }
        entry.finishedAt = this.now()
      },
      (err: unknown) => {
        entry.run = { status: 'failed', error: describe(err) }
        entry.finishedAt = this.now()
      }
    )
    return { id, joined: false }
  }

  /**
   * The run, if it exists and was started under `key`; null otherwise (unknown, expired, not
   * theirs). Reading a finished run marks it delivered.
   */
  get(id: string, key: string): PreviewRun<T> | null {
    this.prune()
    const entry = this.entries.get(id)
    if (!entry || entry.key !== key) return null
    if (entry.run.status !== 'running') entry.delivered = true
    return entry.run
  }

  /**
   * The person closed this preview: never hand the run to a later start. Polling it by id still
   * works. False when there is no such run under `key`.
   */
  discard(id: string, key: string): boolean {
    const entry = this.entries.get(id)
    if (!entry || entry.key !== key) return false
    entry.delivered = true
    return true
  }

  private prune(): void {
    const now = this.now()
    for (const [id, entry] of this.entries) {
      if (entry.finishedAt !== null && now - entry.finishedAt > this.ttlMs) this.entries.delete(id)
    }
  }
}
