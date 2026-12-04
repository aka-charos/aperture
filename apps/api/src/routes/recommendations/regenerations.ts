/**
 * A person-initiated regeneration runs in the background; the page polls.
 *
 * A run takes minutes (a full watch-history sync, scoring the whole library,
 * then a model call per batch of explanations), longer than the least patient
 * hop in front of the API (a tunnel or proxy) holds a request open (F-141).
 * Held inside the POST, the button reported a failure while the work went on.
 * So `POST …/regenerate` starts the run and answers 202 at once, and
 * `GET …/regenerate` reports `running`, then `done` or `failed`.
 *
 * - **One run per person and media type.** A second start while one runs joins
 *   it instead of starting another: a reload and a second click, or an admin
 *   and the viewer pressing at once, no longer run the pipeline twice.
 * - **A result waits for its reader.** A finished state is kept for
 *   `REGENERATION_RESULT_TTL_MS`, so a page that was closed mid-run and opened
 *   again learns how it ended; the next start replaces it.
 * - **A run with no picks is a failure.** A run that fails early is stored as
 *   'failed' and returns an empty list rather than throwing; its stored reason
 *   is reported instead of "0 new picks".
 *
 * Process-local: an API restart forgets every run (it also stops the run
 * itself, which is left 'running' in the database). A page polling across a
 * restart then reads `idle` and reloads the list it has.
 */

import type { FastifyBaseLogger, FastifyReply } from 'fastify'

export const REGENERATION_RESULT_TTL_MS = 30 * 60_000

export type RegenerationMediaType = 'movie' | 'series'

export type RegenerationState =
  | { status: 'idle' }
  | { status: 'running'; startedAt: string }
  | { status: 'done'; startedAt: string; finishedAt: string; runId: string; count: number }
  | { status: 'failed'; startedAt: string; finishedAt: string; error: string }

/** What the core regenerate functions return (RegenerateResult). */
export interface RegenerationOutcome {
  runId: string
  count: number
  failure: string | null
}

interface Entry {
  state: Exclude<RegenerationState, { status: 'idle' }>
  finishedAt: number | null
  settled: Promise<RegenerationState>
}

export function regenerationKey(userId: string, mediaType: RegenerationMediaType): string {
  return `${mediaType}:${userId}`
}

export class Regenerations {
  private readonly entries = new Map<string, Entry>()

  constructor(
    private readonly ttlMs = REGENERATION_RESULT_TTL_MS,
    private readonly now: () => number = () => Date.now()
  ) {}

  /**
   * Start `work` under `key`, or join the run already going for it.
   *
   * Never throws and never leaves a rejection unhandled: nothing need await the
   * work, so its failure is recorded on the state. `settled` resolves (never
   * rejects) with the finished state, for a caller that does want to wait.
   */
  start(
    key: string,
    work: () => Promise<RegenerationOutcome>,
    describe: (err: unknown) => string
  ): { joined: boolean; state: RegenerationState; settled: Promise<RegenerationState> } {
    this.prune()
    const existing = this.entries.get(key)
    if (existing?.state.status === 'running') {
      return { joined: true, state: existing.state, settled: existing.settled }
    }

    const startedAt = new Date(this.now()).toISOString()
    const entry: Entry = {
      state: { status: 'running', startedAt },
      finishedAt: null,
      settled: Promise.resolve({ status: 'idle' }),
    }
    this.entries.set(key, entry)

    const finish = (state: Entry['state']): RegenerationState => {
      entry.state = state
      entry.finishedAt = this.now()
      return state
    }
    const finishedAt = () => new Date(this.now()).toISOString()

    entry.settled = Promise.resolve()
      .then(work)
      .then(
        (outcome): RegenerationState =>
          outcome.failure == null
            ? finish({
                status: 'done',
                startedAt,
                finishedAt: finishedAt(),
                runId: outcome.runId,
                count: outcome.count,
              })
            : finish({ status: 'failed', startedAt, finishedAt: finishedAt(), error: outcome.failure })
      )
      .catch((err: unknown) => {
        let error: string
        try {
          error = describe(err)
        } catch {
          error = 'Unknown error'
        }
        return finish({ status: 'failed', startedAt, finishedAt: finishedAt(), error })
      })

    return { joined: false, state: entry.state, settled: entry.settled }
  }

  /** The state for `key`: running, a finished state still kept, or idle. */
  get(key: string): RegenerationState {
    this.prune()
    return this.entries.get(key)?.state ?? { status: 'idle' }
  }

  private prune(): void {
    const now = this.now()
    for (const [key, entry] of this.entries) {
      if (entry.finishedAt != null && now - entry.finishedAt > this.ttlMs) this.entries.delete(key)
    }
  }
}

/** The one registry both media types' routes share. */
export const regenerations = new Regenerations()

/**
 * The POST body for both media types: start (or join) the run, then answer 202
 * with its state, or with `sync`, wait and answer as the route always did (200
 * with the count, 500 with the reason) for an API client written against that.
 */
export async function replyToRegenerate(
  reply: FastifyReply,
  opts: {
    userId: string
    mediaType: RegenerationMediaType
    sync: boolean
    log: FastifyBaseLogger
    regenerate: (userId: string) => Promise<RegenerationOutcome>
    doneMessage: string
  }
) {
  const { userId, mediaType, log } = opts
  const started = regenerations.start(
    regenerationKey(userId, mediaType),
    async () => {
      try {
        const outcome = await opts.regenerate(userId)
        if (outcome.failure != null) {
          log.warn({ userId, mediaType, runId: outcome.runId, failure: outcome.failure }, 'Regeneration produced no list')
        }
        return outcome
      } catch (err) {
        log.error({ err, userId, mediaType }, 'Failed to regenerate recommendations')
        throw err
      }
    },
    (err) => (err instanceof Error ? err.message : 'Unknown error')
  )

  if (opts.sync) {
    const state = await started.settled
    if (state.status === 'done') {
      return reply.send({ message: opts.doneMessage, runId: state.runId, count: state.count })
    }
    const error = state.status === 'failed' ? state.error : 'Unknown error'
    return reply.status(500).send({ error: `Failed to regenerate: ${error}` })
  }

  return reply.status(202).send({ ...started.state, joined: started.joined })
}
