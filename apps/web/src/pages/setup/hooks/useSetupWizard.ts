import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import { useTranslation } from 'react-i18next'
import {
  STEP_ORDER_IDS,
  DEFAULT_TOP_PICKS,
  DEFAULT_MEDIA_SERVER_TYPES,
} from '../constants'
import { SETUP_JOB_DEFINITIONS } from '../setupJobDefinitions'
import type {
  SetupStepId,
  SetupProgress,
  LibraryConfig,
  TopPicksConfig,
  MediaServerType,
  SetupWizardContext,
  SetupUser,
  DiscoveredServer,
  JobProgress,
  AIConfig,
  AIFunctionConfig,
  AIProviderOption,
  AIModelOption,
  AIFunction,
} from '../types'
import { adminTime } from '@/lib/adminFormat'

export function useSetupWizard(): SetupWizardContext {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { status, markComplete } = useSetupStatus()

  // Navigation state
  const [activeStep, setActiveStep] = useState(0)
  const [progress, setProgress] = useState<SetupProgress | null>(null)

  // Media Server state
  const [mediaServerTypes, setMediaServerTypes] = useState<MediaServerType[]>([])
  const [discoveredServers, setDiscoveredServers] = useState<DiscoveredServer[]>([])
  const [discoveringServers, setDiscoveringServers] = useState(false)
  const [serverType, setServerType] = useState<string>('emby')
  const [serverUrl, setServerUrl] = useState('')
  const [serverApiKey, setServerApiKey] = useState('')
  const [serverName, setServerName] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  // Existing media server config (masked API key for display)
  const [existingMediaServer, setExistingMediaServer] = useState<{
    type: string
    baseUrl: string
    maskedApiKey: string
  } | null>(null)

  // Libraries
  const [libraries, setLibraries] = useState<LibraryConfig[]>([])
  const [loadingLibraries, setLoadingLibraries] = useState(false)

  // Users state
  const [setupUsers, setSetupUsers] = useState<SetupUser[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [usersError, setUsersError] = useState<string | null>(null)
  const [setupCompleteForUsers, setSetupCompleteForUsers] = useState(false)

  // AI Configuration state (multi-provider)
  const [aiConfig, setAiConfig] = useState<AIConfig>({})
  const [aiProviders, setAiProviders] = useState<AIProviderOption[]>([])
  const [loadingAIConfig, setLoadingAIConfig] = useState(false)
  const [aiTestResults, setAiTestResults] = useState<Record<AIFunction, boolean | null>>({
    embeddings: null,
    chat: null,
    textGeneration: null,
  })

  // Top Picks
  const [topPicks, setTopPicks] = useState<TopPicksConfig>(DEFAULT_TOP_PICKS)

  // UI state
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [testSuccess, setTestSuccess] = useState(false)
  // Set when the tested server identifies itself as a different type than the one selected
  const [detectedServerType, setDetectedServerType] = useState<string | null>(null)
  const [runningJobs, setRunningJobs] = useState(false)
  const [jobLogs, setJobLogs] = useState<string[]>([])
  const [jobsProgress, setJobsProgress] = useState<JobProgress[]>([])
  const [currentJobIndex, setCurrentJobIndex] = useState(-1)

  const initialJobs = useMemo(
    () =>
      SETUP_JOB_DEFINITIONS.map((def) => ({
        id: def.id,
        name: t(def.nameKey),
        description: t(def.descriptionKey),
      })),
    [t]
  )

  const stepId = useMemo(() => STEP_ORDER_IDS[activeStep] ?? 'mediaServer', [activeStep])

  const goToStep = useCallback((targetStepId: SetupStepId) => {
    setActiveStep(STEP_ORDER_IDS.findIndex((id) => id === targetStepId))
  }, [])

  // Redirect if setup is already complete AND user is not an admin
  useEffect(() => {
    if (status && !status.canAccessSetup) {
      navigate('/login')
    }
  }, [status, navigate])

  // Fetch media server types
  useEffect(() => {
    fetch('/api/setup/media-server-types')
      .then((res) => res.json())
      .then((data) => setMediaServerTypes(data.types || []))
      .catch(() => setMediaServerTypes(DEFAULT_MEDIA_SERVER_TYPES))
  }, [])

  // Fetch existing AI config and available providers
  useEffect(() => {
    // Fetch AI providers
    fetch('/api/settings/ai/providers', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (data.providers) {
          setAiProviders(data.providers)
        }
      })
      .catch(() => {
        // Ignore errors - will use defaults
      })

    // Fetch existing AI config
    fetch('/api/settings/ai', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (data) {
          setAiConfig(data)
          // Mark functions with existing config as tested
          const newTestResults: Record<AIFunction, boolean | null> = {
            embeddings: data.embeddings?.provider ? true : null,
            chat: data.chat?.provider ? true : null,
            textGeneration: data.textGeneration?.provider ? true : null,
          }
          setAiTestResults(newTestResults)
        }
      })
      .catch(() => {
        // Ignore errors
      })
  }, [])

  // During initial setup, always use bundled default images
  // (there's no authenticated user yet, and no custom images could have been uploaded)
  // Custom image fetching is only needed post-setup in the admin settings

  // Fetch setup progress + snapshot (resumable)
  useEffect(() => {
    if (!status?.canAccessSetup) return

    fetch('/api/setup/progress', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (data?.progress) setProgress(data.progress)
        if (data?.snapshot?.libraries) setLibraries(data.snapshot.libraries)
        if (data?.snapshot?.topPicks) setTopPicks((tp) => ({ ...tp, ...data.snapshot.topPicks }))

        // Set existing media server config if configured
        const ms = data?.snapshot?.mediaServer
        // The key itself never reaches the browser; the server sends whether
        // one is saved and its last four characters.
        if (ms?.isConfigured && ms.type && ms.baseUrl && ms.hasApiKey) {
          setExistingMediaServer({
            type: ms.type,
            baseUrl: ms.baseUrl,
            maskedApiKey: ms.apiKeyHint ?? '••••',
          })
          setServerType(ms.type)
          setServerUrl(ms.baseUrl)
          setTestSuccess(true) // Already validated if it exists
        }

        const completed = new Set<string>((data?.progress?.completedSteps ?? []) as string[])
        const firstIncompleteIdx = STEP_ORDER_IDS.findIndex((id) => !completed.has(id))
        setActiveStep(firstIncompleteIdx === -1 ? STEP_ORDER_IDS.length - 1 : firstIncompleteIdx)
      })
      .catch(() => {
        // non-fatal
      })
  }, [status?.canAccessSetup])

  // Fetch last job runs when navigating to the jobs step (to restore state after refresh)
  useEffect(() => {
    if (stepId !== 'initialJobs' || jobsProgress.length > 0) return

    fetch('/api/setup/jobs/last-runs', { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (!data.lastRuns || Object.keys(data.lastRuns).length === 0) return

        // Check if all jobs have run recently (within last 24 hours)
        const lastRuns = data.lastRuns as Record<string, {
          status: string
          completedAt: string
          itemsProcessed: number
          itemsTotal: number
          error?: string
          result?: Record<string, unknown>
          logs?: Array<{ timestamp: string; level: string; message: string }>
        }>

        // Build job progress from last runs (all jobs, including optional ones)
        const restoredProgress: JobProgress[] = initialJobs.map((job) => {
          const lastRun = lastRuns[job.id]
          if (lastRun) {
            return {
              id: job.id,
              name: job.name,
              description: job.description,
              status: lastRun.status as 'completed' | 'failed',
              progress: lastRun.status === 'completed' ? 100 : undefined,
              itemsProcessed: lastRun.itemsProcessed,
              itemsTotal: lastRun.itemsTotal,
              error: lastRun.error,
              result: lastRun.result,
            }
          }
          return {
            id: job.id,
            name: job.name,
            description: job.description,
            status: 'pending' as const,
          }
        })

        // Only restore if at least one job has run
        const hasRun = restoredProgress.some((j) => j.status !== 'pending' && j.status !== 'skipped')
        if (hasRun) {
          setJobsProgress(restoredProgress)

          // Restore logs from last runs
          const restoredLogs: string[] = [t('setup.jobs.logRestoredHeader')]
          for (const job of initialJobs) {
            const lastRun = lastRuns[job.id]
            if (lastRun) {
              const completedAt = adminTime(lastRun.completedAt, 'seconds')
              const statusIcon = lastRun.status === 'completed' ? '✓' : '✗'
              restoredLogs.push(`[${completedAt}] ${statusIcon} ${job.name}: ${lastRun.status}`)
              
              // Add any logs from the run
              if (lastRun.logs && Array.isArray(lastRun.logs)) {
                for (const log of lastRun.logs.slice(-10)) { // Last 10 logs per job
                  const time = adminTime(log.timestamp, 'seconds')
                  const levelIcon = log.level === 'error' ? '✗' : log.level === 'warn' ? '⚠' : '•'
                  restoredLogs.push(`  [${time}] ${levelIcon} ${log.message}`)
                }
              }
            }
          }
          setJobLogs(restoredLogs)
        }
      })
      .catch(() => {
        // non-fatal
      })
  }, [stepId, jobsProgress.length, initialJobs, t])

  const updateProgress = useCallback(
    async (opts: { currentStep?: SetupStepId | null; completedStep?: SetupStepId }) => {
      try {
        await fetch('/api/setup/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(opts),
        })
        if (opts.completedStep) {
          setProgress((p) => {
            const prev = p?.completedSteps ?? []
            return {
              completedSteps: Array.from(new Set([...prev, opts.completedStep!])),
              currentStep: opts.completedStep!,
            }
          })
        }
      } catch {
        // non-fatal
      }
    },
    []
  )

  // Media Server handlers
  const discoverServers = useCallback(async () => {
    setDiscoveringServers(true)
    setError('')
    try {
      const response = await fetch('/api/setup/discover-servers', { credentials: 'include' })
      const data = await response.json()
      setDiscoveredServers(data.servers || [])
      if (data.servers?.length === 0) {
        setError('No servers found on network. You can still enter the server details manually.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery failed')
      setDiscoveredServers([])
    } finally {
      setDiscoveringServers(false)
    }
  }, [])

  const selectDiscoveredServer = useCallback((server: DiscoveredServer) => {
    setServerType(server.type)
    setServerUrl(server.address)
    setServerName(server.name)
    setTestSuccess(false)
    setDetectedServerType(null)
    setError('')
  }, [])

  const handleTestMediaServer = useCallback(async () => {
    setTesting(true)
    setError('')
    setTestSuccess(false)
    setDetectedServerType(null)

    try {
      const response = await fetch('/api/setup/media-server/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: serverType,
          baseUrl: serverUrl,
          apiKey: serverApiKey,
        }),
      })

      const data = await response.json()

      setDetectedServerType(data.typeMismatch && data.detectedType ? data.detectedType : null)

      if (data.success) {
        setTestSuccess(true)
        setServerName(data.serverName || '')
      } else {
        setError(data.error || 'Connection test failed')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed')
    } finally {
      setTesting(false)
    }
  }, [serverType, serverUrl, serverApiKey])

  const handleSaveMediaServer = useCallback(async () => {
    // If using existing config and no new values entered, just continue
    if (existingMediaServer && !serverApiKey) {
      await updateProgress({ completedStep: 'mediaServer' })
      goToStep('mediaLibraries')
      return
    }

    setSaving(true)
    setError('')

    try {
      const response = await fetch('/api/setup/media-server', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: serverType,
          baseUrl: serverUrl,
          apiKey: serverApiKey,
        }),
      })

      const data = await response.json()

      if (data.success || response.ok) {
        await updateProgress({ completedStep: 'mediaServer' })
        goToStep('mediaLibraries')
      } else {
        setError(data.error || 'Failed to save configuration')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save configuration')
    } finally {
      setSaving(false)
    }
  }, [serverType, serverUrl, serverApiKey, existingMediaServer, updateProgress, goToStep])

  // Libraries handlers
  const loadLibraries = useCallback(async () => {
    setLoadingLibraries(true)
    setError('')
    try {
      const res = await fetch('/api/setup/libraries', { credentials: 'include' })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Failed to fetch libraries')
      setLibraries(data.libraries || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch libraries')
    } finally {
      setLoadingLibraries(false)
    }
  }, [])

  const saveLibraries = useCallback(async () => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/setup/libraries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          libraries: libraries.map((l) => ({ providerLibraryId: l.providerLibraryId, isEnabled: l.isEnabled })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Failed to save libraries')
      setLibraries(data.libraries || libraries)
      await updateProgress({ completedStep: 'mediaLibraries' })
      // Straight on to users: the paths, output format and mount checks that
      // used to follow were all for legacy library output, which a new install
      // starts without (F-142) and which lives in Admin → Output format.
      goToStep('users')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save libraries')
    } finally {
      setSaving(false)
    }
  }, [libraries, updateProgress, goToStep])

  // Users handlers
  const fetchSetupUsers = useCallback(async () => {
    setLoadingUsers(true)
    setUsersError(null)
    setSetupCompleteForUsers(false)

    try {
      const res = await fetch('/api/setup/users', { credentials: 'include' })
      const data = await res.json()

      if (res.status === 403) {
        // Setup is complete - show friendly message
        setSetupCompleteForUsers(true)
        setUsersError(data.error || 'Setup is complete. Manage users in Admin → Users.')
        return
      }

      if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch users')
      }

      const users = data.users as SetupUser[]
      setSetupUsers(users)

      // Auto-import admin users with recommendations on
      const adminUsers = users.filter((u) => u.isAdmin && !u.isImported)
      for (const adminUser of adminUsers) {
        try {
          const importRes = await fetch('/api/setup/users/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              providerUserId: adminUser.providerUserId,
              recommendationsEnabled: true,
            }),
          })
          if (importRes.ok) {
            const importData = await importRes.json()
            // Update local state with the imported user
            setSetupUsers((prev) =>
              prev.map((u) =>
                u.providerUserId === adminUser.providerUserId
                  ? {
                      ...u,
                      apertureUserId: importData.user?.id || null,
                      isImported: true,
                      isEnabled: true,
                      recommendationsEnabled: true,
                    }
                  : u
              )
            )
          }
        } catch {
          // Non-fatal - admin can manually enable later
        }
      }
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to fetch users')
    } finally {
      setLoadingUsers(false)
    }
  }, [])

  const importAndEnableUser = useCallback(
    async (providerUserId: string, recommendationsEnabled: boolean) => {
      setUsersError(null)
      try {
        const res = await fetch('/api/setup/users/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ providerUserId, recommendationsEnabled }),
        })

        if (res.status === 403) {
          const data = await res.json()
          setSetupCompleteForUsers(true)
          setUsersError(data.error || 'Setup is complete.')
          return
        }

        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Failed to import user')

        // Update local state
        setSetupUsers((prev) =>
          prev.map((u) =>
            u.providerUserId === providerUserId
              ? {
                  ...u,
                  apertureUserId: data.user?.id || u.apertureUserId,
                  isImported: true,
                  isEnabled: recommendationsEnabled,
                  recommendationsEnabled,
                }
              : u
          )
        )
      } catch (err) {
        setUsersError(err instanceof Error ? err.message : 'Failed to import user')
      }
    },
    []
  )

  const toggleUserRecommendations = useCallback(
    async (providerUserId: string, enabled: boolean) => {
      const user = setupUsers.find((u) => u.providerUserId === providerUserId)
      if (!user) return

      if (!user.isImported) {
        // Need to import first
        await importAndEnableUser(providerUserId, enabled)
        return
      }

      setUsersError(null)
      try {
        const res = await fetch('/api/setup/users/enable', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ apertureUserId: user.apertureUserId, recommendationsEnabled: enabled }),
        })

        if (res.status === 403) {
          const data = await res.json()
          setSetupCompleteForUsers(true)
          setUsersError(data.error || 'Setup is complete.')
          return
        }

        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Failed to update user')

        // The server derives access from the switch here (the wizard has no
        // access control of its own), so take both from what it saved.
        setSetupUsers((prev) =>
          prev.map((u) =>
            u.providerUserId === providerUserId
              ? {
                  ...u,
                  recommendationsEnabled: data.user?.recommendations_enabled ?? enabled,
                  isEnabled: data.user?.is_enabled ?? enabled,
                }
              : u
          )
        )
      } catch (err) {
        setUsersError(err instanceof Error ? err.message : 'Failed to update user')
      }
    },
    [setupUsers, importAndEnableUser]
  )

  // AI Configuration handlers (multi-provider)
  const loadAIConfig = useCallback(async () => {
    setLoadingAIConfig(true)
    try {
      const res = await fetch('/api/settings/ai', { credentials: 'include' })
      const data = await res.json()
      if (data) {
        setAiConfig(data)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI config')
    } finally {
      setLoadingAIConfig(false)
    }
  }, [])

  const loadAIProviders = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/ai/providers', { credentials: 'include' })
      const data = await res.json()
      if (data.providers) {
        setAiProviders(data.providers)
      }
    } catch {
      // Non-fatal
    }
  }, [])

  const setAIFunctionConfig = useCallback((fn: AIFunction, config: AIFunctionConfig | null) => {
    setAiConfig((prev) => ({
      ...prev,
      [fn]: config,
    }))
    // Reset test result when config changes
    setAiTestResults((prev) => ({
      ...prev,
      [fn]: null,
    }))
  }, [])

  const testAIConnection = useCallback(async (fn: AIFunction): Promise<boolean> => {
    setTesting(true)
    setError('')

    try {
      const config = aiConfig[fn]
      if (!config?.provider) {
        setError(`No provider configured for ${fn}`)
        return false
      }

      const response = await fetch('/api/settings/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          function: fn,
          provider: config,
        }),
      })

      const data = await response.json()

      if (data.success) {
        setAiTestResults((prev) => ({
          ...prev,
          [fn]: true,
        }))
        return true
      } else {
        setError(data.error || `${fn} connection test failed`)
        setAiTestResults((prev) => ({
          ...prev,
          [fn]: false,
        }))
        return false
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `${fn} connection test failed`)
      setAiTestResults((prev) => ({
        ...prev,
        [fn]: false,
      }))
      return false
    } finally {
      setTesting(false)
    }
  }, [aiConfig])

  const saveAIConfig = useCallback(async () => {
    // Check if at least embeddings is configured (required for recommendations)
    if (!aiConfig.embeddings?.provider) {
      setError('At minimum, Embeddings must be configured for AI recommendations to work')
      return
    }

    setSaving(true)
    setError('')

    try {
      const response = await fetch('/api/settings/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(aiConfig),
      })

      const data = await response.json()

      if (response.ok) {
        await updateProgress({ completedStep: 'aiSetup' })
        goToStep('initialJobs')
      } else {
        setError(data.error || 'Failed to save AI configuration')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save AI configuration')
    } finally {
      setSaving(false)
    }
  }, [aiConfig, updateProgress, goToStep])

  const getModelsForProvider = useCallback(async (providerId: string, fn: AIFunction): Promise<AIModelOption[]> => {
    try {
      const res = await fetch(`/api/settings/ai/models?provider=${providerId}&function=${fn}`, { credentials: 'include' })
      const data = await res.json()
      return data.models || []
    } catch {
      return []
    }
  }, [])

  // Top Picks handlers
  const saveTopPicks = useCallback(async () => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/setup/top-picks-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // Only the switch: the library, collection and playlist choices are
        // legacy output, left at their stored values for Admin → Top Picks.
        body: JSON.stringify({ isEnabled: topPicks.isEnabled }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Failed to save Top Picks config')
      setTopPicks((tp) => ({ ...tp, ...data }))
      await updateProgress({ completedStep: 'topPicks' })
      goToStep('aiSetup')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Top Picks config')
    } finally {
      setSaving(false)
    }
  }, [topPicks, updateProgress, goToStep])

  // Jobs handlers - track which logs we've already shown (use ref to persist across renders)
  const lastLogIndexRef = useRef(0)

  const runJobAndWait = useCallback(async (jobIndex: number, jobs: Array<{ id: string; name: string; description: string }>) => {
    const job = jobs[jobIndex]
    if (!job) throw new Error(`Invalid job index: ${jobIndex}`)

    setCurrentJobIndex(jobIndex)
    lastLogIndexRef.current = 0

    // Mark job as running
    setJobsProgress((prev) =>
      prev.map((j, i) => (i === jobIndex ? { ...j, status: 'running' as const, message: t('setup.jobs.statusStarting') } : j))
    )
    setJobLogs((l) => [
      ...l,
      `[${adminTime(new Date(), 'seconds')}] ${t('setup.jobs.startingLogLine', { name: job.name })}`,
    ])

    // Use setup-specific endpoint that doesn't require auth (only works before setup is complete)
    const startRes = await fetch(`/api/setup/jobs/${job.id}/run`, { method: 'POST', credentials: 'include' })
    const startData = await startRes.json()
    if (!startRes.ok) {
      const errorMsg = startData?.error || `Failed to start ${job.name}`
      setJobsProgress((prev) =>
        prev.map((j, i) => (i === jobIndex ? { ...j, status: 'failed' as const, error: errorMsg } : j))
      )
      setJobLogs((l) => [...l, `[${adminTime(new Date(), 'seconds')}] ✗ ERROR: ${errorMsg}`])
      throw new Error(errorMsg)
    }

    const jobId = startData.jobId as string

    // Poll for progress
     
    while (true) {
      const pRes = await fetch(`/api/setup/jobs/progress/${jobId}`, { credentials: 'include' })
      const p = await pRes.json()
      if (!pRes.ok) {
        const errorMsg = p?.error || `Failed to fetch progress for ${job.name}`
        setJobsProgress((prev) =>
          prev.map((j, i) => (i === jobIndex ? { ...j, status: 'failed' as const, error: errorMsg } : j))
        )
        throw new Error(errorMsg)
      }

      // Build status message with counts
      let statusMessage = p.currentStep || t('setup.jobs.statusProcessing')
      if (p.itemsTotal > 0) {
        statusMessage = `${p.currentStep || t('setup.jobs.statusProcessingShort')}: ${p.itemsProcessed || 0}/${p.itemsTotal}`
        if (p.currentItem) {
          statusMessage += ` - ${p.currentItem}`
        }
      }

      // Update progress with detailed info
      setJobsProgress((prev) =>
        prev.map((j, i) =>
          i === jobIndex
            ? {
                ...j,
                progress: p.overallProgress ?? p.stepProgress ?? 0,
                message: statusMessage,
                currentStep: p.currentStep,
                itemsProcessed: p.itemsProcessed,
                itemsTotal: p.itemsTotal,
                currentItem: p.currentItem,
              }
            : j
        )
      )

      // Add new logs from the API - always append new entries
      if (p.logs && Array.isArray(p.logs)) {
        const newLogsCount = p.logs.length
        if (newLogsCount > lastLogIndexRef.current) {
          const newLogs = p.logs.slice(lastLogIndexRef.current)
          lastLogIndexRef.current = newLogsCount

          const formattedLogs = newLogs.map((log: { timestamp: string; level: string; message: string }) => {
            const time = adminTime(log.timestamp, 'seconds')
            const levelIcon =
              log.level === 'error' ? '✗' : log.level === 'warn' ? '⚠' : log.level === 'debug' ? '○' : '•'
            return `[${time}] ${levelIcon} ${log.message}`
          })

          if (formattedLogs.length > 0) {
            setJobLogs((prevLogs) => [...prevLogs, ...formattedLogs])
          }
        }
      }

      if (p.status !== 'running') {
        if (p.status === 'failed') {
          const errorMsg = p.error || 'Unknown error'
          setJobsProgress((prev) =>
            prev.map((j, i) => (i === jobIndex ? { ...j, status: 'failed' as const, error: errorMsg } : j))
          )
          setJobLogs((l) => [...l, `[${adminTime(new Date(), 'seconds')}] ✗ FAILED: ${errorMsg}`])
          throw new Error(`${job.name} failed: ${errorMsg}`)
        }

        // Completed - add summary and store result for per-user display
        const summary = p.result
          ? Object.entries(p.result)
              .filter(([k]) => k !== 'users' && k !== 'jobId') // Exclude users array from summary
              .map(([k, v]) => `${k}: ${v}`)
              .join(', ')
          : ''

        setJobsProgress((prev) =>
          prev.map((j, i) =>
            i === jobIndex
              ? { 
                  ...j, 
                  status: 'completed' as const, 
                  progress: 100, 
                  itemsProcessed: p.itemsTotal, 
                  itemsTotal: p.itemsTotal,
                  result: p.result, // Store full result including per-user data
                }
              : j
          )
        )
        setJobLogs((l) => [
          ...l,
          `[${adminTime(new Date(), 'seconds')}] ✓ Completed: ${job.name}${summary ? ` (${summary})` : ''}`,
        ])
        return
      }

      await new Promise((r) => setTimeout(r, 500)) // Poll every 500ms for more responsive log updates
    }
  }, [t])

  const runInitialJobs = useCallback(async () => {
    // No auth required - setup endpoint only works before setup is complete
    // Initialize job progress for all jobs
    setJobsProgress(
      initialJobs.map((job) => ({
        id: job.id,
        name: job.name,
        description: job.description,
        status: 'pending' as const,
      }))
    )
    setCurrentJobIndex(-1)
    setRunningJobs(true)
    setError('')
    setJobLogs([`[${adminTime(new Date(), 'seconds')}] ${t('setup.jobs.logStartingBatch')}`])

    try {
      for (let i = 0; i < initialJobs.length; i++) {
        await runJobAndWait(i, initialJobs)
      }
      setJobLogs((l) => [...l, `[${adminTime(new Date(), 'seconds')}] ${t('setup.jobs.logAllComplete')}`])
      await updateProgress({ completedStep: 'initialJobs' })
      goToStep('complete')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('setup.jobs.errRunInitial'))
      setJobLogs((l) => [
        ...l,
        `[${adminTime(new Date(), 'seconds')}] ${t('setup.jobs.logSetupFailed', {
          message: err instanceof Error ? err.message : t('setup.jobs.unknownError'),
        })}`,
      ])
    } finally {
      setRunningJobs(false)
      setCurrentJobIndex(-1)
    }
  }, [runJobAndWait, updateProgress, goToStep, initialJobs, t])

  // Run a single job by ID (for re-running completed or failed jobs)
  const runSingleJob = useCallback(async (jobId: string) => {
    // Use jobsProgress to find the job (it contains the current list of jobs)
    const jobIndex = jobsProgress.findIndex((j) => j.id === jobId)
    if (jobIndex === -1) {
      setError(`Unknown job: ${jobId}`)
      return
    }

    const job = jobsProgress[jobIndex]
    setRunningJobs(true)
    setError('')
    setJobLogs((l) => [...l, `[${adminTime(new Date(), 'seconds')}] Re-running: ${job.name}...`])

    // Reset this job's status to pending first
    setJobsProgress((prev) =>
      prev.map((j, i) => (i === jobIndex ? { ...j, status: 'pending' as const, error: undefined, progress: undefined } : j))
    )

    // Build a minimal job object for runJobAndWait
    const jobsForRunner = jobsProgress.map((j) => ({ id: j.id, name: j.name, description: j.description }))

    try {
      await runJobAndWait(jobIndex, jobsForRunner)
      setJobLogs((l) => [...l, `[${adminTime(new Date(), 'seconds')}] ✓ Re-run complete: ${job.name}`])
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to re-run ${job.name}`)
      setJobLogs((l) => [...l, `[${adminTime(new Date(), 'seconds')}] ✗ Re-run failed: ${err instanceof Error ? err.message : 'Unknown error'}`])
    } finally {
      setRunningJobs(false)
      setCurrentJobIndex(-1)
    }
  }, [runJobAndWait, jobsProgress])

  // Complete handler
  const handleCompleteSetup = useCallback(async () => {
    setSaving(true)
    setError('')

    // Check if this is an admin re-running setup (setup was already complete)
    const isAdminRerun = status && !status.needsSetup && status.isAdmin

    try {
      const response = await fetch('/api/setup/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({}),
      })

      const data = await response.json()

      if (data.success || response.ok) {
        markComplete()
        // Navigate appropriately based on whether this is admin re-run or initial setup
        if (isAdminRerun) {
          navigate('/admin')
        } else {
          navigate('/login')
        }
      } else {
        setError(data.error || 'Failed to complete setup')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to complete setup')
    } finally {
      setSaving(false)
    }
  }, [markComplete, navigate, status])

  return {
    // State
    activeStep,
    progress,
    stepId,
    mediaServerTypes,
    discoveredServers,
    discoveringServers,
    serverType,
    serverUrl,
    serverApiKey,
    serverName,
    showApiKey,
    existingMediaServer,
    libraries,
    loadingLibraries,
    setupUsers,
    loadingUsers,
    usersError,
    setupCompleteForUsers,
    aiConfig,
    aiProviders,
    loadingAIConfig,
    topPicks,
    testing,
    saving,
    error,
    testSuccess,
    detectedServerType,
    aiTestResults,
    runningJobs,
    jobLogs,
    jobsProgress,
    currentJobIndex,

    // Actions
    setActiveStep,
    goToStep,
    discoverServers,
    selectDiscoveredServer,
    setServerType: (type: string) => {
      setServerType(type)
      setTestSuccess(false)
      setDetectedServerType(null)
    },
    setServerUrl: (url: string) => {
      setServerUrl(url)
      setTestSuccess(false)
      setDetectedServerType(null)
    },
    setServerApiKey: (key: string) => {
      setServerApiKey(key)
      setTestSuccess(false)
      setDetectedServerType(null)
    },
    setShowApiKey,
    handleTestMediaServer,
    handleSaveMediaServer,
    setLibraries,
    loadLibraries,
    saveLibraries,
    fetchSetupUsers,
    importAndEnableUser,
    toggleUserRecommendations,
    loadAIConfig,
    loadAIProviders,
    setAIFunctionConfig,
    testAIConnection,
    saveAIConfig,
    getModelsForProvider,
    setTopPicks,
    saveTopPicks,
    runInitialJobs,
    runSingleJob,
    handleCompleteSetup,
    updateProgress,
  }
}

