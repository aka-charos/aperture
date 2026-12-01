/**
 * Channel previews run in the background; the page polls for the answer.
 *
 * A preview can take minutes (web searches, a structuring pass, a model call per eight picks),
 * longer than the least patient hop in front of the API (a tunnel or proxy) holds a request
 * open. So `POST …/preview` starts the build and answers at once with an id, and
 * `GET …/preview/:previewId` reports `running`, `done` with the result, or `failed`.
 *
 * Process-local: an API restart forgets every run, and a poll for a forgotten id is a 404 the
 * page reports as a failure. A run is readable only under the key it was started with (the
 * caller and the channel), so one person cannot read another's preview by guessing an id.
 * Finished runs are kept for `PREVIEW_RESULT_TTL_MS`, then dropped on the next start or read.
 */
import { randomUUID } from 'node:crypto'

export const PREVIEW_RESULT_TTL_MS = 10 * 60_000

export type PreviewRun<T> =
  | { status: 'running' }
  | { status: 'done'; result: T }
  | { status: 'failed'; error: string }

interface Entry<T> {
  key: string
  run: PreviewRun<T>
  finishedAt: number | null
}

export class PreviewRuns<T> {
  private readonly entries = new Map<string, Entry<T>>()

  constructor(
    private readonly ttlMs = PREVIEW_RESULT_TTL_MS,
    private readonly now: () => number = () => Date.now()
  ) {}

  /**
   * Start `work` under `key`, or join the run already going for it (a second click, another
   * tab). Never throws and never leaves a rejection unhandled: nothing awaits the work, so a
   * failure is recorded on the run instead.
   */
  start(key: string, work: () => Promise<T>, describe: (err: unknown) => string): { id: string; joined: boolean } {
    this.prune()
    for (const [id, entry] of this.entries) {
      if (entry.key === key && entry.run.status === 'running') return { id, joined: true }
    }
    const id = randomUUID()
    const entry: Entry<T> = { key, run: { status: 'running' }, finishedAt: null }
    this.entries.set(id, entry)
    let pending: Promise<T>
    try {
      pending = work()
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

  /** The run, if it exists and was started under `key`; null otherwise (unknown, expired, not theirs). */
  get(id: string, key: string): PreviewRun<T> | null {
    this.prune()
    const entry = this.entries.get(id)
    if (!entry || entry.key !== key) return null
    return entry.run
  }

  private prune(): void {
    const now = this.now()
    for (const [id, entry] of this.entries) {
      if (entry.finishedAt !== null && now - entry.finishedAt > this.ttlMs) this.entries.delete(id)
    }
  }
}
