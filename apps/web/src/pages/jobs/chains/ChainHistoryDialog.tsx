import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material'
import { formatJobDurationMsOrDash, formatJobName } from '../constants'
import { stepTone, type StepTone } from './chainView'
import type { ChainRun, JobChain } from './types'
import type { UseJobChainsReturn } from './useJobChains'

const RUN_COLOR: Record<ChainRun['status'], 'success' | 'error' | 'warning' | 'primary' | 'default'> = {
  running: 'primary',
  completed: 'success',
  failed: 'error',
  cancelled: 'warning',
  interrupted: 'default',
}

const TONE_COLOR: Record<StepTone, 'success' | 'error' | 'warning' | 'primary' | 'default'> = {
  success: 'success',
  error: 'error',
  warning: 'warning',
  running: 'primary',
  waiting: 'primary',
  muted: 'default',
}

interface ChainHistoryDialogProps {
  chain: JobChain | null
  fetchRuns: UseJobChainsReturn['fetchRuns']
  onClose: () => void
}

export function ChainHistoryDialog({ chain, fetchRuns, onClose }: ChainHistoryDialogProps) {
  const { t, i18n } = useTranslation()
  const [runs, setRuns] = useState<ChainRun[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!chain) return
    let current = true
    setRuns(null)
    setError(null)
    fetchRuns(chain.id)
      .then((result) => current && setRuns(result))
      .catch((err: unknown) => current && setError(err instanceof Error ? err.message : String(err)))
    return () => {
      current = false
    }
  }, [chain, fetchRuns])

  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })

  return (
    <Dialog open={chain != null} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('admin.jobsPage.chains.historyTitle', { name: chain?.name ?? '' })}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        {!error && runs === null && (
          <Box display="flex" justifyContent="center" py={4}>
            <CircularProgress size={28} />
          </Box>
        )}
        {runs?.length === 0 && (
          <Typography color="text.secondary" py={2}>
            {t('admin.jobsPage.chains.historyEmpty')}
          </Typography>
        )}
        <Stack spacing={1.5} divider={<Box sx={{ borderTop: 1, borderColor: 'divider' }} />}>
          {runs?.map((run) => {
            const duration = run.completedAt
              ? Date.parse(run.completedAt) - Date.parse(run.startedAt)
              : null
            return (
              <Box key={run.id}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap mb={1}>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={RUN_COLOR[run.status]}
                    label={t(`admin.jobsPage.chains.runStatus.${run.status}`)}
                  />
                  <Typography variant="body2">{when(run.startedAt)}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t(`admin.jobsPage.chains.trigger.${run.trigger}`)}
                    {' · '}
                    {formatJobDurationMsOrDash(duration, t)}
                  </Typography>
                </Stack>
                <Box display="flex" flexWrap="wrap" gap={0.5}>
                  {run.steps.map((step, index) => {
                    const stepDuration =
                      step.startedAt && step.completedAt
                        ? Date.parse(step.completedAt) - Date.parse(step.startedAt)
                        : null
                    return (
                      <Chip
                        key={`${step.job}-${index}`}
                        size="small"
                        variant="outlined"
                        color={TONE_COLOR[stepTone(step.status, step.onFailure)]}
                        label={`${index + 1}. ${formatJobName(step.job, t)} · ${t(
                          `admin.jobsPage.chains.stepStatus.${step.status}`
                        )}${stepDuration != null ? ` · ${formatJobDurationMsOrDash(stepDuration, t)}` : ''}`}
                        title={step.error ?? undefined}
                        sx={{ opacity: step.status === 'skipped' ? 0.6 : 1 }}
                      />
                    )
                  })}
                </Box>
                {run.errorMessage && (
                  <Typography variant="caption" color="error" component="p" mt={0.75}>
                    {run.errorMessage}
                  </Typography>
                )}
              </Box>
            )
          })}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </DialogActions>
    </Dialog>
  )
}
