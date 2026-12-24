import { useEffect, useState } from 'react'

/**
 * How many season recaps wait for an admin's ruling (`GET
 * /api/recap-reports/count`), for the badge on the app bar's Admin button and
 * on the console's Recap reports entry.
 *
 * One poll shared by both, module-level like `activeJobs.ts` for the same
 * reason: the consumers sit in different parts of the tree. Reference-counted,
 * silent while the tab is hidden, asks at once on return. The route is
 * admin-only, so callers pass their admin check and a viewer never polls.
 */

const POLL_MS = 60_000

type Listener = (count: number) => void

const listeners = new Set<Listener>()
let timer: ReturnType<typeof setInterval> | null = null
let latest = 0

async function poll(): Promise<void> {
  if (document.hidden) return
  try {
    const response = await fetch('/api/recap-reports/count', { credentials: 'include' })
    if (!response.ok) return
    const data = (await response.json()) as { count?: number }
    if (listeners.size === 0) return
    latest = typeof data.count === 'number' && data.count > 0 ? data.count : 0
    for (const listener of listeners) listener(latest)
  } catch {
    // One failed request keeps the last count rather than dropping the badge.
  }
}

function onVisibilityChange(): void {
  if (!document.hidden) void poll()
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  listener(latest)
  if (timer === null) {
    void poll()
    timer = setInterval(() => void poll(), POLL_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
      latest = 0
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }
}

/** Ask now (after a ruling), so the badges don't wait a minute to catch up. */
export function refreshRecapReportCount(): void {
  if (listeners.size > 0) void poll()
}

/** `enabled` is the caller's admin check; false subscribes to nothing. */
export function useRecapReportCount(enabled: boolean): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) {
      setCount(0)
      return
    }
    return subscribe(setCount)
  }, [enabled])
  return count
}
