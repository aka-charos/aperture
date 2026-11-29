/**
 * States, where title analysis is set up (the Title Analysis card, fastCRW),
 * that each analysis also asks the decision model which retrieved pages to
 * keep. That is a second paid call per title, switched on another page, so
 * without this it showed up only as usage of a model nobody had pointed here.
 *
 * The state is decided by the API (`sourceWeeding` on the Decision model
 * route): this draws it, and draws nothing while it loads, when it is off, or
 * when the read fails.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Link } from '@mui/material'

type SourceWeedingState = 'on' | 'unavailable' | 'off'

const DECISION_MODEL_PATH = '/admin/ai/decision-model'

export function SourceWeedingNote({ sx }: { sx?: object }) {
  const { t } = useTranslation()
  const [state, setState] = useState<SourceWeedingState | null>(null)
  const [model, setModel] = useState('')

  useEffect(() => {
    let live = true
    fetch('/api/settings/decision-model', { credentials: 'include' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!live || !data) return
        setState(data.sourceWeeding ?? null)
        setModel(data.config?.model ?? '')
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  if (state !== 'on' && state !== 'unavailable') return null

  const settings = (
    <Link component={RouterLink} to={DECISION_MODEL_PATH}>
      {t('settingsAiSetup.sourceWeedingLink')}
    </Link>
  )
  return (
    <Alert severity={state === 'on' ? 'info' : 'warning'} sx={sx}>
      {state === 'on'
        ? t('settingsAiSetup.sourceWeedingOn', { model })
        : t('settingsAiSetup.sourceWeedingUnavailable')}{' '}
      {settings}
    </Alert>
  )
}
