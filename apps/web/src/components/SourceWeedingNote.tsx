/**
 * States, where title analysis is set up (the Title Analysis card, fastCRW),
 * that a title with pages to spare also asks the decision model which
 * retrieved pages to keep. That is another call per title, switched on another
 * page, so without this it showed up only as usage of a model nobody had
 * pointed here.
 *
 * Everything is decided by the API (`sourceWeeding` on the Decision model
 * route, the same answer the job's log line uses): whether it runs (never in
 * grounding mode), which model, and whether OpenRouter bills it. This draws it,
 * and draws nothing while it loads, when it is off, or when the read fails.
 * Read again when the tab regains focus, so a change made on the Decision
 * model page shows on return.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Link } from '@mui/material'

interface SourceWeedingStatus {
  state: 'on' | 'unavailable' | 'off'
  model: string
  metered: boolean
}

const DECISION_MODEL_PATH = '/admin/ai/decision-model'

function readStatus(value: unknown): SourceWeedingStatus | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<SourceWeedingStatus>
  if (v.state !== 'on' && v.state !== 'unavailable' && v.state !== 'off') return null
  return { state: v.state, model: typeof v.model === 'string' ? v.model : '', metered: v.metered === true }
}

export function SourceWeedingNote({ sx }: { sx?: object }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<SourceWeedingStatus | null>(null)

  const load = useCallback((signal: AbortSignal) => {
    fetch('/api/settings/decision-model', { credentials: 'include', signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!signal.aborted && data) setStatus(readStatus(data.sourceWeeding))
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    let controller = new AbortController()
    load(controller.signal)
    const reload = () => {
      if (document.visibilityState !== 'visible') return
      controller.abort()
      controller = new AbortController()
      load(controller.signal)
    }
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    return () => {
      controller.abort()
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [load])

  if (!status || status.state === 'off') return null

  const message =
    status.state === 'unavailable'
      ? t('settingsAiSetup.sourceWeedingUnavailable')
      : t(status.metered ? 'settingsAiSetup.sourceWeedingOn' : 'settingsAiSetup.sourceWeedingOnFree', {
          model: status.model,
        })
  return (
    <Alert severity={status.state === 'on' ? 'info' : 'warning'} sx={sx}>
      {message}{' '}
      <Link component={RouterLink} to={DECISION_MODEL_PATH}>
        {t('settingsAiSetup.sourceWeedingLink')}
      </Link>
    </Alert>
  )
}
