/**
 * Settings card for the self-hosted fastCRW retrieval service.
 *
 * This is the search-and-scrape half of title analysis: CRW runs a metasearch
 * through its bundled SearXNG and returns each result already scraped to clean
 * markdown, which the Title Analysis model then writes from. The writing model
 * is configured separately, on the AI page.
 *
 * The field most likely to be wrong is the base URL, because CRW ships its own
 * compose project and therefore usually sits on a different Docker network than
 * Aperture — so its service name will not resolve and the published host port is
 * what works. The helper text says so, and Test is a real one-result search
 * rather than a health ping, because the documented failure mode (bare
 * container, no search backend) passes a health check.
 */
import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Box,
  Typography,
  Card,
  CardContent,
  TextField,
  Button,
  InputAdornment,
  IconButton,
  Alert,
  Chip,
  CircularProgress,
  Link,
  Switch,
  FormControlLabel,
  Stack,
  MenuItem,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import SaveIcon from '@mui/icons-material/Save'
import SyncIcon from '@mui/icons-material/Sync'
import { SourceWeedingNote } from '../../../components/SourceWeedingNote'

type RetrievalMode = 'crw' | 'grounding'

const SEARCH_ENGINES = ['google', 'duckduckgo', 'bing'] as const
const DEFAULT_ENGINES = ['google', 'duckduckgo', 'bing']
const ENGINE_SLOTS = [0, 1, 2]

/**
 * Three ordered dropdowns rather than a multi-select, because ORDER is the
 * whole meaning here and a multi-select has none — it hands back values in
 * option order, not click order. With only three engines, naming the slots is
 * clearer than any drag affordance would be.
 *
 * Blanks and repeats are dropped rather than blocked: leaving slot 2 empty and
 * filling slot 3 is an obvious thing to do while rearranging, and it means
 * exactly what it looks like.
 */
function orderedEngines(slots: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const slot of slots) {
    if (!slot || seen.has(slot)) continue
    seen.add(slot)
    out.push(slot)
  }
  return out.length > 0 ? out : DEFAULT_ENGINES
}

interface CrwPublicConfig {
  enabled: boolean
  baseUrl: string
  hasApiKey: boolean
  maxResults: number
  curatedMaxResults: number
  /** Absent on an older API; read as the server's default. */
  interviewMaxResults?: number
  curatedSites: string[]
  maxContentChars: number
  timeoutMs: number
  pageTimeoutMs?: number
  sourceBudgetChars: number
  analysisMaxOutputTokens: number
  searchEngines?: string[]
  /** Absent on an older API; read as on, which is what the server does. */
  assistantSearch?: boolean
  retrievalMode: RetrievalMode
}

/** Ranges the server decides and sends, so the card never hardcodes them. */
interface CrwLimits {
  interviewMaxResults?: { max: number; default: number }
}

interface Readiness {
  ready: boolean
  reason: string | null
}

interface TestResult {
  success: boolean
  message: string
}

// A typed 0 is a value, not a blank: `parseInt('0') || fallback` returned the
// fallback, so "0 switches it off" on the criticism and interview counts could
// never be saved. Only an unreadable entry takes the fallback.
const clampInt = (raw: string, min: number, max: number, fallback: number) => {
  const n = parseInt(raw, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** The interview count to save, or nothing when the field holds no number. */
function interviewPayload(
  raw: string,
  limit: { max: number; default: number } | undefined
): { interviewMaxResults?: number } {
  if (limit) return { interviewMaxResults: clampInt(raw, 0, limit.max, limit.default) }
  const n = parseInt(raw, 10)
  return Number.isFinite(n) ? { interviewMaxResults: Math.max(0, n) } : {}
}

export function CrwConfigSection() {
  const { t } = useTranslation()
  const [config, setConfig] = useState<CrwPublicConfig | null>(null)
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<TestResult | null>(null)

  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>('crw')
  const [enabled, setEnabled] = useState(false)
  const [assistantSearch, setAssistantSearch] = useState(true)
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [maxResults, setMaxResults] = useState('6')
  const [curatedMaxResults, setCuratedMaxResults] = useState('4')
  const [interviewMaxResults, setInterviewMaxResults] = useState('')
  const [limits, setLimits] = useState<CrwLimits>({})
  const [curatedSites, setCuratedSites] = useState<string[]>([])
  const [siteDraft, setSiteDraft] = useState('')
  const [siteError, setSiteError] = useState<string | null>(null)


  const [sourceBudgetChars, setSourceBudgetChars] = useState('16000')
  const [analysisMaxOutputTokens, setAnalysisMaxOutputTokens] = useState('8000')
  const [maxContentChars, setMaxContentChars] = useState('12000')
  const [timeoutSeconds, setTimeoutSeconds] = useState('180')
  const [pageTimeoutSeconds, setPageTimeoutSeconds] = useState('45')
  const [engineSlots, setEngineSlots] = useState<string[]>(DEFAULT_ENGINES)
  const [hasChanges, setHasChanges] = useState(false)

  // Sync every field from a server config — on load and after save, so a clamped
  // value shows the persisted number rather than what was typed.
  const applyConfig = useCallback((c: CrwPublicConfig) => {
    setConfig(c)
    setRetrievalMode(c.retrievalMode ?? 'crw')
    setEnabled(!!c.enabled)
    setAssistantSearch(c.assistantSearch !== false)
    setBaseUrl(c.baseUrl ?? '')
    setApiKey('')
    setMaxResults(String(c.maxResults ?? 6))
    setCuratedMaxResults(String(c.curatedMaxResults ?? 4))
    setInterviewMaxResults(c.interviewMaxResults == null ? '' : String(c.interviewMaxResults))
    setCuratedSites(c.curatedSites ?? [])
    setSourceBudgetChars(String(c.sourceBudgetChars ?? 16000))
    setAnalysisMaxOutputTokens(String(c.analysisMaxOutputTokens ?? 8000))
    setMaxContentChars(String(c.maxContentChars ?? 12000))
    setTimeoutSeconds(String(Math.round((c.timeoutMs ?? 180000) / 1000)))
    setPageTimeoutSeconds(String(Math.round((c.pageTimeoutMs ?? 45000) / 1000)))
    // Padded to three so a saved two-engine cascade still renders an empty
    // third slot to add to, rather than no slot at all.
    setEngineSlots([...(c.searchEngines ?? DEFAULT_ENGINES), '', '', ''].slice(0, 3))
    setHasChanges(false)
  }, [])

  const fetchConfig = useCallback(async () => {
    try {
      const response = await fetch('/api/settings/crw', { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        applyConfig(data.config)
        setReadiness(data.readiness ?? null)
        // Only the GET carries them; they do not change on a save.
        setLimits(data.limits ?? {})
      }
    } catch {
      setError(t('settingsCrw.loadError'))
    } finally {
      setLoading(false)
    }
  }, [t, applyConfig])

  useEffect(() => {
    fetchConfig()
  }, [fetchConfig])

  const markChanged = useCallback(() => setHasChanges(true), [])

  /**
   * Turn what somebody typed into what a `site:` operator takes.
   *
   * A hand copy of core's `sanitizeCuratedSites` for ONE entry, because the
   * web bundle never imports @aperture/core. It exists so a pasted
   * "https://www.rogerebert.com/" is accepted here rather than refused by the
   * route - pasting from the address bar is the normal way to add a site, and
   * `site:https://…` matches nothing at all, silently.
   */
  const cleanSite = (raw: string): string =>
    raw
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/+$/, '')

  const addSite = useCallback(() => {
    const site = cleanSite(siteDraft)
    const host = site.split('/')[0]
    if (!site || /\s/.test(site) || !host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
      setSiteError(t('settingsCrw.curatedSitesInvalid'))
      return
    }
    if (curatedSites.includes(site)) {
      setSiteError(t('settingsCrw.curatedSitesDuplicate'))
      return
    }
    setCuratedSites((prev) => [...prev, site])
    setSiteDraft('')
    setSiteError(null)
    markChanged()
  }, [siteDraft, curatedSites, t, markChanged])

  const removeSite = useCallback(
    (site: string) => {
      setCuratedSites((prev) => prev.filter((entry) => entry !== site))
      markChanged()
    },
    [markChanged]
  )

  const buildPayload = () => ({
    retrievalMode,
    enabled,
    baseUrl: baseUrl.trim(),
    // Omitted rather than blank when untouched: the server reads an explicit
    // empty string as "clear the key", which is the only way to remove one.
    ...(apiKey ? { apiKey } : {}),
    maxResults: clampInt(maxResults, 1, 20, 6),
    // Floor of 0: unlike maxResults, 0 is meaningful here and switches the
    // second search off.
    curatedMaxResults: clampInt(curatedMaxResults, 0, 20, 4),
    // 0 switches the interview search off too. The ceiling and default come
    // from the server; without them the value goes as typed and the server
    // validates it.
    ...interviewPayload(interviewMaxResults, limits.interviewMaxResults),
    curatedSites,
    sourceBudgetChars: clampInt(sourceBudgetChars, 2000, 200000, 16000),
    // 0 is meaningful - "no ceiling" - so it skips the range rather than being
    // clamped up to the minimum.
    analysisMaxOutputTokens:
      analysisMaxOutputTokens.trim() === '0'
        ? 0
        : clampInt(analysisMaxOutputTokens, 512, 128000, 8000),
    maxContentChars: clampInt(maxContentChars, 1000, 100000, 12000),
    timeoutMs: clampInt(timeoutSeconds, 5, 300, 180) * 1000,
    // 60 is the service's own ceiling: it refuses a larger per-page budget.
    pageTimeoutMs: clampInt(pageTimeoutSeconds, 5, 60, 45) * 1000,
    searchEngines: orderedEngines(engineSlots),
    assistantSearch,
  })

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setSuccess(null)
    setTestResult(null)
    try {
      const response = await fetch('/api/settings/crw', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(buildPayload()),
      })
      if (response.ok) {
        const data = await response.json()
        applyConfig(data.config)
        setReadiness(data.readiness ?? null)
        setSuccess(t('settingsCrw.saved'))
        setTimeout(() => setSuccess(null), 3000)
      } else {
        const err = await response.json().catch(() => ({}))
        setError(err.error || t('settingsCrw.errSave'))
      }
    } catch {
      setError(t('settingsCrw.errConnect'))
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    setError(null)
    try {
      const response = await fetch('/api/settings/crw/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ baseUrl: baseUrl.trim() || undefined, apiKey: apiKey || undefined }),
      })
      const result = await response.json().catch(() => ({}))
      if (result.success) {
        setTestResult({
          success: true,
          message: t('settingsCrw.testSuccess', { count: result.resultCount ?? 0 }),
        })
      } else {
        setTestResult({ success: false, message: result.error || t('settingsCrw.testFailed') })
      }
    } catch {
      setTestResult({ success: false, message: t('settingsCrw.errConnect') })
    } finally {
      setTesting(false)
    }
  }

  if (loading) {
    return (
      <Card sx={{ height: '100%' }}>
        <CardContent>
          <Box display="flex" justifyContent="center" py={4}>
            <CircularProgress />
          </Box>
        </CardContent>
      </Card>
    )
  }

  const configured = !!config?.baseUrl

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Box display="flex" alignItems="center" gap={2} mb={2}>
          <Box
            sx={{
              width: 28,
              height: 28,
              borderRadius: 1,
              bgcolor: '#7c4dff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'white',
              fontWeight: 700,
              fontSize: '0.85rem',
            }}
          >
            C
          </Box>
          <Typography variant="h6" fontWeight={600}>
            {t('settingsCrw.title')}
          </Typography>
          {configured && enabled && (
            <Chip
              icon={<CheckCircleIcon />}
              label={t('settingsCrw.chipEnabled')}
              color="success"
              size="small"
            />
          )}
          {configured && !enabled && (
            <Chip label={t('settingsCrw.chipDisabled')} color="warning" size="small" />
          )}
        </Box>

        <Typography variant="body2" color="text.secondary" mb={3}>
          {t('settingsCrw.description')}{' '}
          <Link href="https://github.com/us/crw" target="_blank" rel="noopener">
            {t('settingsCrw.learnMoreLink')}
          </Link>
        </Typography>

        <SourceWeedingNote sx={{ mb: 2 }} />

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {success && (
          <Alert severity="success" sx={{ mb: 2 }}>
            {success}
          </Alert>
        )}
        {testResult && (
          <Alert severity={testResult.success ? 'success' : 'error'} sx={{ mb: 2 }}>
            {testResult.message}
          </Alert>
        )}

        <Stack spacing={2}>
          <Box>
            <Typography variant="subtitle2" fontWeight={600} gutterBottom>
              {t('settingsCrw.modeLabel')}
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={retrievalMode}
              onChange={(_e, value: RetrievalMode | null) => {
                // Null arrives when the active button is clicked again;
                // there is no "neither" here, so keep the current mode.
                if (!value) return
                setRetrievalMode(value)
                markChanged()
              }}
            >
              <ToggleButton value="crw">{t('settingsCrw.modeCrw')}</ToggleButton>
              <ToggleButton value="grounding">{t('settingsCrw.modeGrounding')}</ToggleButton>
            </ToggleButtonGroup>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
              {retrievalMode === 'crw'
                ? t('settingsCrw.modeCrwHelp')
                : t('settingsCrw.modeGroundingHelp')}
            </Typography>
          </Box>

          {/* Both modes fail the same way from a job log — every title erroring
              — while their fixes live on different settings pages, so say which
              half is missing before a batch is started. */}
          {readiness && !readiness.ready && readiness.reason && (
            <Alert severity="warning">{readiness.reason}</Alert>
          )}

          {retrievalMode === 'grounding' && (
            <Alert severity="info">{t('settingsCrw.groundingNotice')}</Alert>
          )}

          <FormControlLabel
            id="crw-enabled"
            control={
              <Switch
                checked={enabled}
                onChange={(e) => {
                  setEnabled(e.target.checked)
                  markChanged()
                }}
              />
            }
            label={t('settingsCrw.enabledLabel')}
          />

          <FormControlLabel
            id="crw-assistant-search"
            control={
              <Switch
                checked={assistantSearch}
                onChange={(e) => {
                  setAssistantSearch(e.target.checked)
                  markChanged()
                }}
              />
            }
            label={
              <Box>
                <Typography variant="body2">{t('settingsCrw.assistantSearchLabel')}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('settingsCrw.assistantSearchHelp')}
                </Typography>
              </Box>
            }
          />

          <TextField
            id="crw-base-url"
            fullWidth
            label={t('settingsCrw.baseUrlLabel')}
            value={baseUrl}
            onChange={(e) => {
              setBaseUrl(e.target.value)
              markChanged()
            }}
            placeholder="http://host.docker.internal:3000"
            helperText={t('settingsCrw.baseUrlHelp')}
          />

          <TextField
            id="crw-api-key"
            autoComplete="off"
            fullWidth
            label={t('settingsCrw.apiKeyLabel')}
            type={showApiKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value)
              markChanged()
            }}
            placeholder={config?.hasApiKey ? '••••••••' : ''}
            helperText={t('settingsCrw.apiKeyHelp')}
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton onClick={() => setShowApiKey((v) => !v)} edge="end" size="small">
                      {showApiKey ? <VisibilityOffIcon /> : <VisibilityIcon />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />

          <Box>
            <Box display="flex" gap={2} flexWrap="wrap">
              {ENGINE_SLOTS.map((slot) => (
                <TextField
                  key={slot}
                  select
                  label={t(`settingsCrw.engineSlot${slot + 1}Label`)}
                  value={engineSlots[slot] ?? ''}
                  onChange={(e) => {
                    setEngineSlots((prev) => {
                      const next = [...prev]
                      next[slot] = e.target.value
                      return next
                    })
                    markChanged()
                  }}
                  sx={{ flex: '1 1 160px' }}
                >
                  <MenuItem value="">
                    <em>{t('settingsCrw.engineNone')}</em>
                  </MenuItem>
                  {SEARCH_ENGINES.map((engine) => (
                    <MenuItem key={engine} value={engine}>
                      {engine}
                    </MenuItem>
                  ))}
                </TextField>
              ))}
            </Box>
            <Typography variant="caption" color="text.secondary">
              {t('settingsCrw.enginesHelp')}
            </Typography>
          </Box>

          <Box>
            <Typography variant="subtitle2" gutterBottom>
              {t('settingsCrw.curatedSitesLabel')}
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" mb={1}>
              {t('settingsCrw.curatedSitesHelp')}
            </Typography>
            <Box display="flex" gap={1} flexWrap="wrap" mb={1.5}>
              {curatedSites.map((site) => (
                <Chip key={site} label={site} size="small" onDelete={() => removeSite(site)} />
              ))}
              {curatedSites.length === 0 && (
                <Typography variant="caption" color="text.secondary">
                  {t('settingsCrw.curatedSitesEmpty')}
                </Typography>
              )}
            </Box>
            <Box display="flex" gap={1} alignItems="flex-start">
              <TextField
                label={t('settingsCrw.curatedSitesAddLabel')}
                placeholder="rogerebert.com"
                value={siteDraft}
                onChange={(e) => {
                  setSiteDraft(e.target.value)
                  setSiteError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addSite()
                  }
                }}
                error={!!siteError}
                helperText={siteError ?? t('settingsCrw.curatedSitesAddHelp')}
                size="small"
                sx={{ flex: '1 1 260px' }}
              />
              <Button onClick={addSite} disabled={!siteDraft.trim()} sx={{ mt: 0.5 }}>
                {t('settingsCrw.curatedSitesAdd')}
              </Button>
            </Box>
          </Box>

          <Box display="flex" gap={2} flexWrap="wrap">
            <TextField
              label={t('settingsCrw.maxResultsLabel')}
              type="number"
              value={maxResults}
              onChange={(e) => {
                setMaxResults(e.target.value)
                markChanged()
              }}
              helperText={t('settingsCrw.maxResultsHelp')}
              sx={{ flex: '1 1 160px' }}
            />
            <TextField
              label={t('settingsCrw.curatedMaxResultsLabel')}
              type="number"
              value={curatedMaxResults}
              onChange={(e) => {
                setCuratedMaxResults(e.target.value)
                markChanged()
              }}
              helperText={t('settingsCrw.curatedMaxResultsHelp')}
              sx={{ flex: '1 1 160px' }}
            />
            <TextField
              label={t('settingsCrw.interviewMaxResultsLabel')}
              type="number"
              value={interviewMaxResults}
              onChange={(e) => {
                setInterviewMaxResults(e.target.value)
                markChanged()
              }}
              helperText={t('settingsCrw.interviewMaxResultsHelp', {
                max: limits.interviewMaxResults?.max ?? '',
              })}
              sx={{ flex: '1 1 160px' }}
            />
            <TextField
              id="crw-page-timeout"
              label={t('settingsCrw.pageTimeoutLabel')}
              type="number"
              value={pageTimeoutSeconds}
              onChange={(e) => {
                setPageTimeoutSeconds(e.target.value)
                markChanged()
              }}
              helperText={t('settingsCrw.pageTimeoutHelp')}
              sx={{ flex: '1 1 160px' }}
            />
            <TextField
              label={t('settingsCrw.timeoutLabel')}
              type="number"
              value={timeoutSeconds}
              onChange={(e) => {
                setTimeoutSeconds(e.target.value)
                markChanged()
              }}
              helperText={t('settingsCrw.timeoutHelp')}
              sx={{ flex: '1 1 160px' }}
            />
          </Box>

          <TextField
            id="crw-source-budget"
            fullWidth
            label={t('settingsCrw.sourceBudgetLabel')}
            type="number"
            value={sourceBudgetChars}
            onChange={(e) => {
              setSourceBudgetChars(e.target.value)
              markChanged()
            }}
            helperText={t('settingsCrw.sourceBudgetHelp')}
          />

          <TextField
            id="crw-analysis-output"
            fullWidth
            label={t('settingsCrw.analysisOutputLabel')}
            type="number"
            value={analysisMaxOutputTokens}
            onChange={(e) => {
              setAnalysisMaxOutputTokens(e.target.value)
              markChanged()
            }}
            helperText={t('settingsCrw.analysisOutputHelp')}
          />

          <TextField
            fullWidth
            label={t('settingsCrw.maxContentLabel')}
            type="number"
            value={maxContentChars}
            onChange={(e) => {
              setMaxContentChars(e.target.value)
              markChanged()
            }}
            helperText={t('settingsCrw.maxContentHelp')}
          />

          <Box display="flex" gap={2}>
            <Button
              variant="contained"
              startIcon={saving ? <CircularProgress size={16} /> : <SaveIcon />}
              onClick={handleSave}
              disabled={saving || !hasChanges}
            >
              {t('settingsCrw.save')}
            </Button>
            <Button
              variant="outlined"
              startIcon={testing ? <CircularProgress size={16} /> : <SyncIcon />}
              onClick={handleTest}
              disabled={testing || !baseUrl.trim()}
            >
              {t('settingsCrw.test')}
            </Button>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  )
}
