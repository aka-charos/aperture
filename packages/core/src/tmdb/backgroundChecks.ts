/**
 * Checks run behind an answer already given: TMDb asked again about one part
 * of a person's record while the read that started it has answered from the
 * cache (`./person.ts`, rule in `./personCachePolicy.ts`). No database, no
 * TMDb: the caller supplies the work. Pinned by `backgroundChecks.test.ts`.
 *
 * - One check per person and part at a time.
 * - A check that failed (threw, or reported no answer) keeps another for the
 *   same person and part from starting for `backoffMs`, so a person TMDb
 *   cannot answer for is not asked about on every view. Failures are
 *   remembered up to `maxRemembered`, the oldest forgotten first.
 * - `running` and `settle` let a read say a check is under way and a later
 *   read wait for it.
 */

export interface BackgroundChecks {
  /** Start `run` unless a check of this part is running or backing off. Never throws. */
  start(person: string, part: string, run: () => Promise<boolean>): void
  /** Whether any check for this person is running. */
  running(person: string): boolean
  /** Wait at most `timeoutMs` for this person's running checks. Never throws. */
  settle(person: string, timeoutMs: number): Promise<void>
}

export interface BackgroundCheckOptions {
  backoffMs: number
  maxRemembered: number
  now?: () => number
  onError?: (err: unknown, person: string, part: string) => void
}

export function createBackgroundChecks(options: BackgroundCheckOptions): BackgroundChecks {
  const now = options.now ?? Date.now
  /** Running checks, by person, then part. */
  const inFlight = new Map<string, Map<string, Promise<void>>>()
  /** When a check last failed, keyed `<person>\u0000<part>`, oldest first. */
  const failures = new Map<string, number>()

  const remember = (key: string) => {
    failures.delete(key)
    while (failures.size >= Math.max(1, options.maxRemembered)) {
      const oldest = failures.keys().next().value
      if (oldest === undefined) break
      failures.delete(oldest)
    }
    failures.set(key, now())
  }

  return {
    start(person, part, run) {
      const parts = inFlight.get(person)
      if (parts?.has(part)) return
      const key = `${person}\u0000${part}`
      const failedAt = failures.get(key)
      if (failedAt != null && now() - failedAt < options.backoffMs) return

      let check: Promise<void>
      try {
        check = run().then(
          (answered) => {
            if (answered) failures.delete(key)
            else remember(key)
          },
          (err: unknown) => {
            remember(key)
            options.onError?.(err, person, part)
          }
        )
      } catch (err) {
        remember(key)
        options.onError?.(err, person, part)
        return
      }
      const own = parts ?? new Map<string, Promise<void>>()
      own.set(part, check)
      inFlight.set(person, own)
      void check.finally(() => {
        const current = inFlight.get(person)
        if (current?.get(part) !== check) return
        current.delete(part)
        if (current.size === 0) inFlight.delete(person)
      })
    },

    running(person) {
      return (inFlight.get(person)?.size ?? 0) > 0
    },

    async settle(person, timeoutMs) {
      const parts = inFlight.get(person)
      if (!parts || parts.size === 0) return
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        Promise.allSettled([...parts.values()]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        }),
      ])
      if (timer) clearTimeout(timer)
    },
  }
}
