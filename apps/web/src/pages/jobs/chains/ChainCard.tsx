import { Fragment, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Paper,
  Stack,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import StopIcon from '@mui/icons-material/Stop'
import EditIcon from '@mui/icons-material/Edit'
import HistoryIcon from '@mui/icons-material/History'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import CheckIcon from '@mui/icons-material/Check'
import CloseIcon from '@mui/icons-material/Close'
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty'
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked'
import RemoveIcon from '@mui/icons-material/Remove'
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import { formatJobName, formatRelativePastTime } from '../constants'
import { jobConsoleLink } from '../registry'
import { describeStoredSchedule, nextRunText } from '../scheduleText'
import {
  TONE_CHIP_COLOR,
  chainPhase,
  currentStepIndex,
  displaySteps,
  failedCarriedOn,
  stepTone,
  stoppingStep,
  type DisplayStep,
  type StepTone,
} from './chainView'
import type { JobChain } from './types'

function toneIcon(tone: StepTone, status: DisplayStep['status']): ReactElement {
  switch (tone) {
    case 'success':
      return <CheckIcon fontSize="small" />
    case 'error':
      return <CloseIcon fontSize="small" />
    case 'warning':
      return <ErrorOutlineIcon fontSize="small" />
    case 'running':
      return <CircularProgress size={14} thickness={5} />
    case 'waiting':
      return <HourglassEmptyIcon fontSize="small" />
    default:
      return status === 'skipped' ? <RemoveIcon fontSize="small" /> : <RadioButtonUncheckedIcon fontSize="small" />
  }
}

interface ChainCardProps {
  chain: JobChain
  busy: boolean
  onRun: () => void
  onStop: () => void
  onEdit: () => void
  onHistory: () => void
  onDelete: () => void
  onToggleSchedule: (enabled: boolean) => void
}

export function ChainCard({
  chain,
  busy,
  onRun,
  onStop,
  onEdit,
  onHistory,
  onDelete,
  onToggleSchedule,
}: ChainCardProps) {
  const { t, i18n } = useTranslation()
  const steps = displaySteps(chain)
  const run = chain.run
  const current = currentStepIndex(run)
  const phase = chainPhase(chain)
  const scheduled = chain.schedule.type !== 'manual'

  const scheduleText =
    describeStoredSchedule(chain.schedule, t, i18n.language, {
      disabled: t('admin.jobsPage.chains.scheduleOff'),
      manual: t('admin.jobsPage.chains.manualOnly'),
    }) ?? t('admin.jobsPage.chains.manualOnly')

  const statusText = (): string | null => {
    // Asked to run, its run not recorded yet: the run shown is the previous one.
    if (phase === 'starting') return t('admin.jobsPage.chains.statusStarting')
    if (phase === 'running' && run) {
      return current === null
        ? t('admin.jobsPage.chains.statusStarting')
        : t('admin.jobsPage.chains.statusRunning', { step: current + 1, count: run.steps.length })
    }
    if (!run) return t('admin.jobsPage.chains.statusNever')
    const when = formatRelativePastTime(run.startedAt, t)
    const stopper = stoppingStep(run)
    switch (run.status) {
      case 'completed': {
        const failed = failedCarriedOn(run)
        return failed > 0
          ? t('admin.jobsPage.chains.statusCompletedWithFailures', { when, count: failed })
          : t('admin.jobsPage.chains.statusCompleted', { when })
      }
      case 'failed':
        return t('admin.jobsPage.chains.statusFailed', {
          when,
          job: stopper ? formatJobName(stopper.job, t) : '',
        })
      case 'cancelled':
        return t('admin.jobsPage.chains.statusCancelled', { when })
      case 'interrupted':
        return t('admin.jobsPage.chains.statusInterrupted', { when })
      default:
        return null
    }
  }

  const stepTooltip = (step: DisplayStep): string => {
    const lines = [formatJobName(step.job, t)]
    if (step.onFailure === 'continue') lines.push(t('admin.jobsPage.chains.stepCarriesOn'))
    const r = step.run
    if (r?.status === 'waiting') lines.push(t('admin.jobsPage.chains.stepWaiting'))
    if (r?.status === 'running' && r.progress?.queued) lines.push(t('admin.jobsPage.chains.stepQueued'))
    if (r?.joined) lines.push(t('admin.jobsPage.chains.stepJoined'))
    if (r?.status === 'skipped') lines.push(t('admin.jobsPage.chains.stepSkipped'))
    if (r?.error) lines.push(r.error)
    lines.push(t('admin.jobsPage.chains.stepOpenJob'))
    return lines.join('\n')
  }

  const next = scheduled && chain.schedule.isEnabled ? nextRunText(chain.schedule, t) : null

  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }} data-chain={chain.id}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'flex-start' }}
        mb={1.5}
      >
        <Box minWidth={0}>
          <Typography variant="subtitle1" fontWeight={600} noWrap>
            {chain.name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {scheduleText}
            {next && ` · ${t('admin.jobsPage.chains.nextRun', { when: next })}`}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {statusText()}
          </Typography>
        </Box>
        <Stack direction="row" spacing={0.5} alignItems="center" flexShrink={0}>
          {scheduled && (
            <Tooltip title={t('admin.jobsPage.chains.scheduleSwitch')}>
              <Switch
                size="small"
                checked={chain.schedule.isEnabled}
                onChange={(e) => onToggleSchedule(e.target.checked)}
                disabled={busy}
                slotProps={{ input: { 'aria-label': t('admin.jobsPage.chains.scheduleSwitch') } }}
              />
            </Tooltip>
          )}
          {chain.running ? (
            // Nothing to stop until the run exists; the next poll shows it.
            <Button
              size="small"
              variant="outlined"
              color="error"
              startIcon={<StopIcon />}
              onClick={onStop}
              disabled={busy || phase === 'starting'}
            >
              {t('admin.jobsPage.chains.stop')}
            </Button>
          ) : (
            <Button
              size="small"
              variant="outlined"
              startIcon={<PlayArrowIcon />}
              onClick={onRun}
              disabled={busy || chain.problem != null}
            >
              {t('admin.jobsPage.chains.runNow')}
            </Button>
          )}
          <Tooltip title={t('admin.jobsPage.chains.edit')}>
            <IconButton size="small" onClick={onEdit} aria-label={t('admin.jobsPage.chains.edit')}>
              <EditIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t('admin.jobsPage.chains.history')}>
            <IconButton size="small" onClick={onHistory} aria-label={t('admin.jobsPage.chains.history')}>
              <HistoryIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={chain.running ? t('admin.jobsPage.chains.deleteRunning') : t('admin.jobsPage.chains.delete')}>
            <span>
              <IconButton
                size="small"
                onClick={onDelete}
                disabled={chain.running || busy}
                aria-label={t('admin.jobsPage.chains.delete')}
              >
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      </Stack>

      <Box display="flex" flexWrap="wrap" alignItems="center" gap={0.75}>
        {steps.map((step, index) => {
          const tone = stepTone(step.status, step.onFailure)
          const progress = step.run?.status === 'running' ? step.run.progress : null
          const percent =
            progress && !progress.queued && progress.overallProgress > 0
              ? ` · ${Math.round(progress.overallProgress)}%`
              : ''
          return (
            <Fragment key={`${step.job}-${index}`}>
              {index > 0 && <ArrowForwardIcon fontSize="small" sx={{ color: 'text.disabled' }} aria-hidden />}
              <Tooltip title={<span style={{ whiteSpace: 'pre-line' }}>{stepTooltip(step)}</span>}>
                <Chip
                  component={RouterLink}
                  to={jobConsoleLink(step.job)}
                  clickable
                  size="small"
                  variant="outlined"
                  color={TONE_CHIP_COLOR[tone]}
                  icon={toneIcon(tone, step.status)}
                  label={`${index + 1}. ${formatJobName(step.job, t)}${percent}`}
                  sx={{
                    borderStyle: step.onFailure === 'continue' ? 'dashed' : 'solid',
                    opacity: step.status === 'skipped' ? 0.6 : 1,
                  }}
                />
              </Tooltip>
            </Fragment>
          )
        })}
      </Box>

      {chain.problem && (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {t(`admin.jobsPage.chains.problems.${chain.problem.code}`, {
            job: chain.problem.job ? formatJobName(chain.problem.job, t) : '',
          })}
        </Alert>
      )}
      {chain.advice.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>
          {chain.advice.map((a) => (
            <div key={a.job}>
              {t('admin.jobsPage.chains.advice', {
                job: formatJobName(a.job, t),
                after: a.readsFrom.map((j) => formatJobName(j, t)).join(t('admin.jobsPage.chains.listSeparator')),
              })}
            </div>
          ))}
        </Alert>
      )}
    </Paper>
  )
}
