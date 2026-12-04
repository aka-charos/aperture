/**
 * Create or edit a job chain: a name, steps in order (drag to reorder), what a
 * failed step does, and when the chain runs. What makes a draft unsavable and
 * which steps sit before jobs they read from are asked of the API as the draft
 * changes (POST /api/job-chains/check), never worked out here.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormLabel,
  IconButton,
  Link,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import DragIndicatorIcon from '@mui/icons-material/DragIndicator'
import CloseIcon from '@mui/icons-material/Close'
import { formatJobName } from '../constants'
import { JOB_CATEGORIES } from '../registry'
import {
  parseMinute,
  scheduleFormMinuteInvalid,
  scheduleFormState,
  scheduleSavePayload,
  type ScheduleFormState,
} from '../scheduleForm'
import { describeSchedule, describeStoredSchedule, scheduleTextValues } from '../scheduleText'
import { ScheduleFields } from '../components/ScheduleFields'
import type { Job } from '../types'
import { moveStep } from './chainView'
import type {
  ChainAdvice,
  ChainDraft,
  ChainFailurePolicy,
  ChainLimits,
  ChainProblem,
  ChainStep,
  JobChain,
} from './types'
import type { UseJobChainsReturn } from './useJobChains'

/** A new chain runs only when started until someone gives it a schedule. */
const NEW_CHAIN_SCHEDULE: ScheduleFormState = {
  type: 'manual',
  hour: 3,
  minuteText: '0',
  daysOfWeek: [0],
  dayOfWeek: 0,
  intervalMinutes: 360,
}

const CHECK_DELAY_MS = 300

interface ChainEditorDialogProps {
  open: boolean
  /** The chain being edited, or null for a new one. */
  chain: JobChain | null
  /** A new chain's starting point (a template): its name and steps. */
  initial: { name: string; steps: ChainStep[] } | null
  jobs: Job[]
  limits: ChainLimits | null
  checkChain: UseJobChainsReturn['checkChain']
  onSave: (draft: ChainDraft) => Promise<void>
  onClose: () => void
  /** Switches a job's own schedule off (its Schedule tab switch). */
  onSwitchOffJobSchedule: (jobName: string) => Promise<void>
}

function StepRow({
  step,
  index,
  job,
  onChangePolicy,
  onRemove,
  onSwitchOffOwnSchedule,
}: {
  step: ChainStep
  index: number
  job: Job | undefined
  onChangePolicy: (policy: ChainFailurePolicy) => void
  onRemove: () => void
  onSwitchOffOwnSchedule: () => void
}) {
  const { t, i18n } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: step.job })
  const name = formatJobName(step.job, t)
  // Its own timer still fires beside the chain; the reader decides whether to keep it.
  const ownSchedule =
    job?.schedule && job.schedule.isEnabled && job.schedule.type !== 'manual'
      ? describeStoredSchedule(job.schedule, t, i18n.language)
      : null

  return (
    <Box
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      sx={{
        display: 'grid',
        gridTemplateColumns: 'auto auto minmax(0, 1fr) auto auto',
        alignItems: 'center',
        gap: 1,
        px: 1,
        py: 0.75,
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        bgcolor: 'background.paper',
        position: 'relative',
        zIndex: isDragging ? 2 : undefined,
        boxShadow: isDragging ? 4 : undefined,
      }}
    >
      <IconButton
        size="small"
        aria-label={t('admin.jobsPage.chains.editor.dragStep', { name })}
        sx={{ cursor: 'grab', touchAction: 'none' }}
        {...attributes}
        {...listeners}
      >
        <DragIndicatorIcon fontSize="small" />
      </IconButton>
      <Typography variant="caption" color="text.secondary" sx={{ minWidth: '1.25em' }}>
        {index + 1}
      </Typography>
      <Box minWidth={0}>
        <Typography variant="body2">{name}</Typography>
        {ownSchedule && (
          <Typography variant="caption" color="text.secondary" component="div">
            {t('admin.jobsPage.chains.editor.ownSchedule', { schedule: ownSchedule })}{' '}
            <Link component="button" type="button" variant="caption" onClick={onSwitchOffOwnSchedule}>
              {t('admin.jobsPage.chains.editor.switchOffOwnSchedule')}
            </Link>
          </Typography>
        )}
      </Box>
      <Select
        size="small"
        value={step.onFailure}
        onChange={(e) => onChangePolicy(e.target.value as ChainFailurePolicy)}
        inputProps={{ 'aria-label': t('admin.jobsPage.chains.editor.onFailureLabel', { name }) }}
        sx={{ fontSize: '0.8125rem', minWidth: { xs: 0, sm: 150 } }}
      >
        <MenuItem value="stop">{t('admin.jobsPage.chains.editor.onFailureStop')}</MenuItem>
        <MenuItem value="continue">{t('admin.jobsPage.chains.editor.onFailureContinue')}</MenuItem>
      </Select>
      <IconButton size="small" onClick={onRemove} aria-label={t('admin.jobsPage.chains.editor.removeStep', { name })}>
        <CloseIcon fontSize="small" />
      </IconButton>
    </Box>
  )
}

export function ChainEditorDialog({
  open,
  chain,
  initial,
  jobs,
  limits,
  checkChain,
  onSave,
  onClose,
  onSwitchOffJobSchedule,
}: ChainEditorDialogProps) {
  const { t, i18n } = useTranslation()
  const [name, setName] = useState('')
  const [steps, setSteps] = useState<ChainStep[]>([])
  const [form, setForm] = useState<ScheduleFormState>(NEW_CHAIN_SCHEDULE)
  const [nameTouched, setNameTouched] = useState(false)
  const [problem, setProblem] = useState<ChainProblem | null>(null)
  const [advice, setAdvice] = useState<ChainAdvice[]>([])
  const [checked, setChecked] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Seeded each time the dialog opens, from the chain or the template.
  useEffect(() => {
    if (!open) return
    if (chain) {
      setName(chain.name)
      setSteps(chain.steps)
      setForm(scheduleFormState(scheduleTextValues(chain.schedule)))
    } else {
      setName(initial?.name ?? '')
      setSteps(initial?.steps ?? [])
      setForm(NEW_CHAIN_SCHEDULE)
    }
    setNameTouched(false)
    setProblem(null)
    setAdvice([])
    setChecked(false)
    setCheckError(null)
    setError(null)
  }, [open, chain, initial])

  // The API decides what is wrong with the draft and what reads out of order.
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      checkChain({ name, steps, scheduleType: form.type }, controller.signal)
        .then((result) => {
          setProblem(result.problem)
          setAdvice(result.advice)
          setCheckError(null)
          setChecked(true)
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          // The check could not answer. Save stays usable: the save route runs
          // the same checks and refuses what they would have, in its own words.
          setProblem(null)
          setCheckError(err instanceof Error ? err.message : String(err))
          setChecked(true)
        })
    }, CHECK_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, name, steps, form.type, checkChain])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = steps.findIndex((s) => s.job === active.id)
    const to = steps.findIndex((s) => s.job === over.id)
    setSteps((prev) => moveStep(prev, from, to))
  }

  // Jobs that can still be added, in the console's own category order.
  const options = useMemo(() => {
    const inChain = new Set(steps.map((s) => s.job))
    const known = new Set(jobs.map((j) => j.name))
    const categoryOf = (jobName: string) => JOB_CATEGORIES.find((c) => c.jobs.includes(jobName))
    const ordered = [
      ...JOB_CATEGORIES.flatMap((c) => c.jobs).filter((j) => known.has(j)),
      ...jobs.map((j) => j.name).filter((j) => !categoryOf(j)),
    ]
    return ordered
      .filter((jobName) => !inChain.has(jobName))
      .map((jobName) => {
        const category = categoryOf(jobName)
        return {
          job: jobName,
          label: formatJobName(jobName, t),
          group: category ? t(category.titleKey) : t('admin.jobsPage.chains.editor.otherJobs'),
          manualOnly: jobs.find((j) => j.name === jobName)?.manualOnly === true,
        }
      })
  }, [jobs, steps, t])

  const atLimit = limits != null && steps.length >= limits.maxSteps
  const minuteInvalid = scheduleFormMinuteInvalid(form, true)
  const nameProblem = problem && (problem.code === 'nameRequired' || problem.code === 'nameTooLong') ? problem : null
  const stepProblem = problem && !nameProblem ? problem : null
  // An empty list is said by the empty state, not as an error.
  const showStepProblem = stepProblem && stepProblem.code !== 'noSteps'

  const problemText = (p: ChainProblem) =>
    t(`admin.jobsPage.chains.problems.${p.code}`, {
      job: p.job ? formatJobName(p.job, t) : '',
      max: limits?.maxSteps ?? '',
      nameMax: limits?.nameMax ?? '',
    })

  const preview = describeSchedule(
    {
      type: form.type,
      isEnabled: true,
      hour: form.hour,
      minute: parseMinute(form.minuteText) ?? 0,
      daysOfWeek: form.daysOfWeek,
      dayOfWeek: form.dayOfWeek,
      intervalMinutes: form.intervalMinutes,
    },
    t,
    i18n.language,
    { manual: t('admin.jobsPage.chains.manualOnly') }
  )

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      // The API takes the day set alone; the scalar is the job route's.
      const schedule = scheduleSavePayload(form)
      await onSave({
        name: name.trim(),
        steps,
        scheduleType: schedule.scheduleType,
        scheduleHour: schedule.scheduleHour,
        scheduleMinute: schedule.scheduleMinute,
        scheduleDaysOfWeek: schedule.scheduleDaysOfWeek,
        scheduleIntervalHours: schedule.scheduleIntervalHours,
        scheduleIntervalMinutes: schedule.scheduleIntervalMinutes,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin.jobsPage.chains.editor.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const timeZone = chain?.schedule.timeZone ?? jobs.find((j) => j.schedule?.timeZone)?.schedule?.timeZone

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>
        {chain ? t('admin.jobsPage.chains.editor.titleEdit') : t('admin.jobsPage.chains.editor.titleNew')}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={3} sx={{ mt: 1 }}>
          <TextField
            label={t('admin.jobsPage.chains.editor.name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setNameTouched(true)}
            size="small"
            fullWidth
            error={nameTouched && nameProblem != null}
            helperText={nameTouched && nameProblem ? problemText(nameProblem) : undefined}
            slotProps={{ htmlInput: { maxLength: limits?.nameMax } }}
          />

          <Box>
            <FormLabel sx={{ display: 'block', mb: 0.5, fontWeight: 500 }}>
              {t('admin.jobsPage.chains.editor.steps')}
            </FormLabel>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
              {t('admin.jobsPage.chains.editor.stepsHint')}
            </Typography>
            {steps.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                {t('admin.jobsPage.chains.editor.noSteps')}
              </Typography>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={steps.map((s) => s.job)} strategy={verticalListSortingStrategy}>
                  <Stack spacing={0.75}>
                    {steps.map((step, index) => (
                      <StepRow
                        key={step.job}
                        step={step}
                        index={index}
                        job={jobs.find((j) => j.name === step.job)}
                        onChangePolicy={(onFailure) =>
                          setSteps((prev) => prev.map((s, i) => (i === index ? { ...s, onFailure } : s)))
                        }
                        onRemove={() => setSteps((prev) => prev.filter((_, i) => i !== index))}
                        onSwitchOffOwnSchedule={() => {
                          onSwitchOffJobSchedule(step.job).catch((err: unknown) =>
                            setError(err instanceof Error ? err.message : String(err))
                          )
                        }}
                      />
                    ))}
                  </Stack>
                </SortableContext>
              </DndContext>
            )}

            <Autocomplete
              sx={{ mt: 1.5 }}
              size="small"
              options={options}
              groupBy={(o) => o.group}
              getOptionLabel={(o) => o.label}
              isOptionEqualToValue={(a, b) => a.job === b.job}
              value={null}
              blurOnSelect
              clearOnBlur
              disabled={atLimit}
              onChange={(_e, option) => {
                if (option) setSteps((prev) => [...prev, { job: option.job, onFailure: 'stop' }])
              }}
              renderOption={(props, option) => {
                const { key, ...rest } = props as typeof props & { key: string }
                return (
                  <li key={key} {...rest}>
                    <Box>
                      <Typography variant="body2">{option.label}</Typography>
                      {option.manualOnly && (
                        <Typography variant="caption" color="text.secondary">
                          {t('admin.jobsPage.chains.editor.manualOnlyJob')}
                        </Typography>
                      )}
                    </Box>
                  </li>
                )
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t('admin.jobsPage.chains.editor.addStep')}
                  helperText={atLimit ? t('admin.jobsPage.chains.editor.atLimit', { max: limits?.maxSteps }) : undefined}
                />
              )}
            />
          </Box>

          {showStepProblem && stepProblem && <Alert severity="error">{problemText(stepProblem)}</Alert>}
          {checkError && (
            <Alert severity="info">{t('admin.jobsPage.chains.editor.checkFailed', { error: checkError })}</Alert>
          )}
          {advice.length > 0 && (
            <Alert severity="warning">
              {advice.map((a) => (
                <div key={a.job}>
                  {t('admin.jobsPage.chains.advice', {
                    job: formatJobName(a.job, t),
                    after: a.readsFrom
                      .map((j) => formatJobName(j, t))
                      .join(t('admin.jobsPage.chains.listSeparator')),
                  })}
                </div>
              ))}
            </Alert>
          )}

          <Box>
            <FormLabel sx={{ display: 'block', mb: 0.5, fontWeight: 500 }}>
              {t('admin.jobsPage.chains.editor.when')}
            </FormLabel>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
              {t('admin.jobsPage.chains.editor.whenHint')}
            </Typography>
            <Stack spacing={2}>
              <ScheduleFields
                value={form}
                onChange={setForm}
                enabled
                timeZone={timeZone}
                manualLabel={t('admin.jobsPage.chains.editor.manualOption')}
              />
            </Stack>
          </Box>

          <Box sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
            <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
              {t('admin.jobsPage.ui.schedulePreview')}
            </Typography>
            <Typography variant="body1" fontWeight={500}>
              {preview}
            </Typography>
            {chain && !chain.schedule.isEnabled && form.type !== 'manual' && (
              <Typography variant="body2" color="text.secondary" mt={0.5}>
                {t('admin.jobsPage.chains.editor.scheduleSwitchedOff')}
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
          disabled={saving || !checked || problem != null || minuteInvalid}
          startIcon={saving ? <CircularProgress size={16} /> : null}
        >
          {saving ? t('admin.common.saving') : t('common.save')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
