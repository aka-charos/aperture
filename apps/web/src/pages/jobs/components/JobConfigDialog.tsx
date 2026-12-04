import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  FormControl,
  FormControlLabel,
  FormLabel,
  Switch,
  Stack,
  TextField,
  Alert,
  CircularProgress,
} from '@mui/material'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import type { ScheduleType, JobSchedule, JobRunLimit } from '../types'
import { formatJobName } from '../constants'
import type { UpdateJobConfigParams } from '../hooks/useJobsData'
import {
  parseMinute,
  scheduleFormMinuteInvalid,
  scheduleFormState,
  scheduleSavePayload,
  type ScheduleFormState,
} from '../scheduleForm'
import { describeSchedule, scheduleTextValues } from '../scheduleText'
import { ScheduleFields } from './ScheduleFields'

type JobConfigSaveParams = UpdateJobConfigParams & {
  scheduleType: ScheduleType
  isEnabled: boolean
}

interface JobConfigDialogProps {
  open: boolean
  onClose: () => void
  jobName: string
  currentSchedule: JobSchedule | null | undefined
  manualOnly?: boolean
  /** Present when the job's per-run item cap is configurable. */
  runLimit?: JobRunLimit | null
  onSave: (schedule: JobConfigSaveParams) => Promise<void>
}

const INITIAL_FORM: ScheduleFormState = {
  type: 'daily',
  hour: 3,
  minuteText: '0',
  daysOfWeek: [0],
  dayOfWeek: 0,
  intervalMinutes: 360,
}

export function JobConfigDialog({
  open,
  onClose,
  jobName,
  currentSchedule,
  manualOnly = false,
  runLimit = null,
  onSave,
}: JobConfigDialogProps) {
  const { t, i18n } = useTranslation()
  const [form, setForm] = useState<ScheduleFormState>(INITIAL_FORM)
  const [isEnabled, setIsEnabled] = useState<boolean>(true)
  // Text, not a number: blank is a real answer ("use the job's default") and a
  // number input cannot hold it.
  const [runLimitText, setRunLimitText] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [initialized, setInitialized] = useState(false)

  useEffect(() => {
    if (open && !initialized && currentSchedule) {
      // Read the way the scheduler reads it, so the form opens on what runs.
      const stored = scheduleTextValues(currentSchedule)
      setForm(scheduleFormState(stored))
      setIsEnabled(stored.isEnabled)
      setRunLimitText(
        currentSchedule.maxItemsPerRun != null ? String(currentSchedule.maxItemsPerRun) : ''
      )
      setInitialized(true)
    }
    if (!open) {
      setInitialized(false)
      setError(null)
    }
  }, [open, initialized, currentSchedule])

  // Shown, edited and sent back as it is (scheduleForm.ts says why).
  const minuteInvalid = scheduleFormMinuteInvalid(form, isEnabled)
  const minute = parseMinute(form.minuteText) ?? currentSchedule?.minute ?? 0

  // The cap as it will be saved: null for blank, a number when valid, and
  // undefined when the text is not an acceptable value (Save is then disabled).
  // Refused rather than clamped, matching the API: a clamped number is a
  // setting nobody typed.
  const parsedRunLimit = useMemo((): number | null | undefined => {
    if (!runLimit) return null
    const text = runLimitText.trim()
    if (text === '') return null
    if (!/^\d+$/.test(text)) return undefined
    const value = Number(text)
    return value >= runLimit.min && value <= runLimit.max ? value : undefined
  }, [runLimit, runLimitText])
  const runLimitInvalid = runLimit != null && parsedRunLimit === undefined

  const handleSave = async () => {
    setSaving(true)
    setError(null)

    try {
      // The schedule fields come from the one payload builder the chain editor
      // also uses; the minute falls back to the stored one, never to :00.
      const payload: JobConfigSaveParams = {
        ...scheduleSavePayload(form, currentSchedule?.minute ?? 0),
        isEnabled,
      }
      if (runLimit && parsedRunLimit !== undefined) {
        payload.maxItemsPerRun = parsedRunLimit
      }

      await onSave(payload)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.jobsPage.ui.configFailedSave'))
    } finally {
      setSaving(false)
    }
  }

  const getPreviewText = (): string => {
    if (manualOnly) return t('admin.jobsPage.ui.configPreviewManualOnly')
    return describeSchedule(
      {
        type: form.type,
        isEnabled,
        hour: form.hour,
        minute,
        daysOfWeek: form.daysOfWeek,
        dayOfWeek: form.dayOfWeek,
        intervalMinutes: form.intervalMinutes,
      },
      t,
      i18n.language
    )
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>
        {t('admin.jobsPage.ui.configTitle', { name: formatJobName(jobName, t) })}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ mt: 1 }}>
          {manualOnly && (
            <Alert
              severity="warning"
              icon={<WarningAmberIcon />}
              sx={{
                '& .MuiAlert-message': { width: '100%' },
              }}
            >
              <Typography variant="subtitle2" fontWeight={600} gutterBottom>
                {t('admin.jobsPage.ui.configManualOnlyTitle')}
              </Typography>
              <Typography variant="body2">{t('admin.jobsPage.ui.configManualOnlyBody')}</Typography>
            </Alert>
          )}

          <FormControlLabel
            disabled={manualOnly}
            control={
              <Switch
                checked={manualOnly ? false : isEnabled}
                onChange={(e) => setIsEnabled(e.target.checked)}
                color="primary"
              />
            }
            label={
              <Typography variant="body1" fontWeight={500} color={manualOnly ? 'text.disabled' : 'text.primary'}>
                {t('admin.jobsPage.ui.configEnableScheduling')}
              </Typography>
            }
          />

          <ScheduleFields
            value={form}
            onChange={setForm}
            enabled={isEnabled}
            manualOnly={manualOnly}
            timeZone={currentSchedule?.timeZone}
          />

          {runLimit && (
            <FormControl fullWidth>
              <FormLabel sx={{ mb: 1, fontWeight: 500 }}>
                {t('admin.jobsPage.ui.configRunLimit', { context: runLimit.unit })}
              </FormLabel>
              <TextField
                value={runLimitText}
                onChange={(e) => setRunLimitText(e.target.value)}
                size="small"
                placeholder={String(runLimit.default)}
                error={runLimitInvalid}
                helperText={
                  runLimitInvalid
                    ? t('admin.jobsPage.ui.configRunLimitInvalid', {
                        min: runLimit.min,
                        max: runLimit.max,
                      })
                    : t('admin.jobsPage.ui.configRunLimitHint', {
                        context: runLimit.unit,
                        default: runLimit.default,
                      })
                }
                slotProps={{
                  htmlInput: {
                    inputMode: 'numeric',
                    'aria-label': t('admin.jobsPage.ui.configRunLimit', { context: runLimit.unit }),
                  },
                }}
              />
            </FormControl>
          )}

          <Box
            sx={{
              p: 2,
              borderRadius: 2,
              bgcolor: 'action.hover',
            }}
          >
            <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
              {t('admin.jobsPage.ui.schedulePreview')}
            </Typography>
            <Typography variant="body1" fontWeight={500}>
              {getPreviewText()}
            </Typography>
            {runLimit && parsedRunLimit !== undefined && (
              <Typography variant="body2" color="text.secondary" mt={0.5}>
                {t('admin.jobsPage.ui.runLimitCaption', {
                  context: runLimit.unit,
                  count: parsedRunLimit ?? runLimit.default,
                })}
              </Typography>
            )}
          </Box>

          {error && (
            <Alert severity="error" onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          {t('common.cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={saving || runLimitInvalid || minuteInvalid}
          startIcon={saving ? <CircularProgress size={16} /> : null}
        >
          {saving ? t('admin.common.saving') : t('common.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
