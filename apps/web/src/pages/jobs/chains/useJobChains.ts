import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ChainAdvice,
  ChainDraft,
  ChainLimits,
  ChainProblem,
  ChainRun,
  ChainStep,
  ChainTemplate,
  JobChain,
} from './types'

/** Poll while a chain runs, so each step's state follows; slowly otherwise. */
const RUNNING_POLL_MS = 4000
const IDLE_POLL_MS = 30000

/**
 * A refusal from a chain route: the server's words, its code when it has one,
 * and the chain's id when the chain was saved even so (a create whose schedule
 * the scheduler could not apply), so a retry edits that chain.
 */
export class ChainRequestError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly job?: string,
    readonly id?: string
  ) {
    super(message)
  }
}

async function send<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  })
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string
    code?: string
    job?: string
    id?: string
  }
  if (!response.ok) {
    throw new ChainRequestError(
      body.error || `Request failed (${response.status})`,
      body.code,
      body.job,
      body.id
    )
  }
  return body
}

export interface UseJobChainsReturn {
  chains: JobChain[]
  templates: ChainTemplate[]
  limits: ChainLimits | null
  loading: boolean
  /** The list could not be read. Cleared by the next read that works. */
  loadError: string | null
  /** An action was refused (run, stop, save from the card, delete). Stays until dismissed. */
  error: string | null
  setError: (message: string | null) => void
  refresh: () => Promise<void>
  createChain: (draft: ChainDraft) => Promise<void>
  updateChain: (id: string, patch: Partial<ChainDraft>) => Promise<void>
  deleteChain: (id: string) => Promise<void>
  runChain: (id: string) => Promise<void>
  stopChain: (id: string) => Promise<void>
  checkChain: (
    draft: Pick<ChainDraft, 'name' | 'steps' | 'scheduleType'>,
    signal?: AbortSignal
  ) => Promise<{ problem: ChainProblem | null; advice: ChainAdvice[] }>
  fetchRuns: (id: string) => Promise<ChainRun[]>
}

export function useJobChains(): UseJobChainsReturn {
  const [chains, setChains] = useState<JobChain[]>([])
  const [templates, setTemplates] = useState<ChainTemplate[]>([])
  const [limits, setLimits] = useState<ChainLimits | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const anyRunning = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const data = await send<{ chains: JobChain[]; templates: ChainTemplate[]; limits: ChainLimits }>(
        '/api/job-chains'
      )
      setChains(data.chains)
      setTemplates(data.templates)
      setLimits(data.limits)
      anyRunning.current = data.chains.some((c) => c.running)
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const tick = async () => {
      await refresh()
      if (stopped) return
      timer = setTimeout(tick, anyRunning.current ? RUNNING_POLL_MS : IDLE_POLL_MS)
    }
    void tick()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [refresh])

  const createChain = async (draft: ChainDraft) => {
    await send('/api/job-chains', { method: 'POST', body: JSON.stringify(draft) })
    await refresh()
  }

  const updateChain = async (id: string, patch: Partial<ChainDraft>) => {
    await send(`/api/job-chains/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
    await refresh()
  }

  const deleteChain = async (id: string) => {
    await send(`/api/job-chains/${id}`, { method: 'DELETE' })
    await refresh()
  }

  const runChain = async (id: string) => {
    await send(`/api/job-chains/${id}/run`, { method: 'POST' })
    anyRunning.current = true
    await refresh()
  }

  const stopChain = async (id: string) => {
    await send(`/api/job-chains/${id}/stop`, { method: 'POST' })
    await refresh()
  }

  // Stable, so the editor's check effect reruns on the draft, not on every poll.
  const checkChain = useCallback(
    (
      draft: { name: string; steps: ChainStep[]; scheduleType: ChainDraft['scheduleType'] },
      signal?: AbortSignal
    ) =>
      send<{ problem: ChainProblem | null; advice: ChainAdvice[] }>('/api/job-chains/check', {
        method: 'POST',
        body: JSON.stringify(draft),
        signal,
      }),
    []
  )

  const fetchRuns = useCallback(
    async (id: string) => (await send<{ runs: ChainRun[] }>(`/api/job-chains/${id}/runs`)).runs,
    []
  )

  return {
    chains,
    templates,
    limits,
    loading,
    loadError,
    error,
    setError,
    refresh,
    createChain,
    updateChain,
    deleteChain,
    runChain,
    stopChain,
    checkChain,
    fetchRuns,
  }
}
