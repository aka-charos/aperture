/**
 * The schedule picker: frequency, time, minute, days, interval. One copy for a
 * job's schedule dialog and the chain editor, so the two cannot offer
 * different schedules. Controlled; the state and what a save sends are the
 * pure functions in ../scheduleForm.ts.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  FormControl,
  FormControlLabel,
  FormLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import type { ScheduleType } from '../types'
import {
  formatTimeOfDay,
  scheduleFormMinuteInvalid,
  scheduleFormShowsMinute,
  type ScheduleFormState,
} from '../scheduleForm'
import { INTERVAL_META, WEEKDAY_KEYS } from '../scheduleText'

/**
 * Short forms for the day toggles. Seven full names do not fit across a dialog
 * at `maxWidth="sm"`, and the group has to stay one row or it stops reading as
 * a week.
 */
const WEEKDAY_SHORT_KEYS = [
  'weekdayShortSun',
  'weekdayShortMon',
  'weekdayShortTue',
  'weekdayShortWed',
  'weekdayShortThu',
  'weekdayShortFri',
  'weekdayShortSat',
] as const

interface ScheduleFieldsProps {
  value: ScheduleFormState
  onChange: (next: ScheduleFormState) => void
  /** The schedule is switched on: its details show and can be edited. */
  enabled: boolean
  /** A job that only runs when started: every choice but manual is disabled. */
  manualOnly?: boolean
  /** The zone the times are read in, named under the minute field. */
  timeZone?: string
  /** The label of the manual choice, when the caller words it its own way. */
  manualLabel?: string
}

export function ScheduleFields({
  value,
  onChange,
  enabled,
  manualOnly = false,
  timeZone,
  manualLabel,
}: ScheduleFieldsProps) {
  const { t, i18n } = useTranslation()
  const set = (patch: Partial<ScheduleFormState>) => onChange({ ...value, ...patch })

  // The same formatter as the preview, so the picker and the summary under it
  // show the time one way.
  const hours = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => ({
        value: i,
        label: formatTimeOfDay(i18n.language, i, 0),
      })),
    [i18n.language]
  )

  const weekdays = useMemo(
    () =>
      WEEKDAY_KEYS.map((key, day) => ({
        value: day,
        label: t(`admin.jobsPage.ui.${key}`),
        short: t(`admin.jobsPage.ui.${WEEKDAY_SHORT_KEYS[day]}`),
      })),
    [t]
  )

  const intervalOptions = useMemo(
    () =>
      INTERVAL_META.map(({ value: minutes, labelKey }) => ({
        value: minutes,
        label: t(`admin.jobsPage.ui.${labelKey}`),
      })),
    [t]
  )

  const { type } = value
  // Biweekly is weekly plus a skipped firing, so it takes the same inputs --
  // except for the day *set*. The every-other-week rule drops any firing under
  // 13 days after the last completed run, so a second day in the same week
  // would never fire: picking Mon+Thu would silently mean "every other Monday".
  // Biweekly therefore keeps the single-day picker (the API truncates anyway).
  const showsDayOfWeek = type === 'weekly' || type === 'biweekly'
  const showsDaySet = type === 'weekly'
  const showsTimeOfDay = showsDayOfWeek || type === 'daily'
  // The 15- and 30-minute intervals run on the quarter and half hour
  // whatever the minute says, so they get no minute field.
  const showsMinute = scheduleFormShowsMinute(value, enabled)
  const minuteInvalid = scheduleFormMinuteInvalid(value, enabled)

  const minuteField = showsMinute && (
    <FormControl fullWidth>
      <FormLabel sx={{ mb: 1, fontWeight: 500 }}>{t('admin.jobsPage.ui.configMinute')}</FormLabel>
      <TextField
        value={value.minuteText}
        onChange={(e) => set({ minuteText: e.target.value })}
        size="small"
        error={minuteInvalid}
        helperText={
          minuteInvalid
            ? t('admin.jobsPage.ui.configMinuteInvalid')
            : t('admin.jobsPage.ui.configMinuteHint')
        }
        slotProps={{
          htmlInput: { inputMode: 'numeric', 'aria-label': t('admin.jobsPage.ui.configMinute') },
        }}
      />
      {timeZone && (
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1 }}>
          {t('admin.jobsPage.ui.configTimeZone', { timeZone })}
        </Typography>
      )}
    </FormControl>
  )

  return (
    <>
      <FormControl disabled={!enabled || manualOnly}>
        <FormLabel sx={{ mb: 1, fontWeight: 500 }}>{t('admin.jobsPage.ui.configRunFrequency')}</FormLabel>
        <RadioGroup
          value={manualOnly ? 'manual' : type}
          onChange={(e) => set({ type: e.target.value as ScheduleType })}
        >
          <FormControlLabel
            value="daily"
            control={<Radio />}
            label={t('admin.jobsPage.ui.configDaily')}
            disabled={manualOnly}
          />
          <FormControlLabel
            value="weekly"
            control={<Radio />}
            label={t('admin.jobsPage.ui.configWeekly')}
            disabled={manualOnly}
          />
          <FormControlLabel
            value="biweekly"
            control={<Radio />}
            label={t('admin.jobsPage.ui.configBiweekly')}
            disabled={manualOnly}
          />
          <FormControlLabel
            value="interval"
            control={<Radio />}
            label={t('admin.jobsPage.ui.configInterval')}
            disabled={manualOnly}
          />
          <FormControlLabel
            value="manual"
            control={<Radio />}
            label={manualLabel ?? t('admin.jobsPage.ui.configManualOnlyOption')}
          />
        </RadioGroup>
      </FormControl>

      {enabled && showsTimeOfDay && (
        <FormControl fullWidth>
          <FormLabel sx={{ mb: 1, fontWeight: 500 }}>{t('admin.jobsPage.ui.configTime')}</FormLabel>
          <Select value={value.hour} onChange={(e) => set({ hour: e.target.value as number })} size="small">
            {hours.map((h) => (
              <MenuItem key={h.value} value={h.value}>
                {h.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}

      {showsTimeOfDay && minuteField}

      {enabled && showsDaySet && (
        <FormControl fullWidth>
          <FormLabel sx={{ mb: 1, fontWeight: 500 }}>{t('admin.jobsPage.ui.configDaysOfWeek')}</FormLabel>
          <ToggleButtonGroup
            value={value.daysOfWeek}
            onChange={(_e, next: number[]) => {
              // MUI hands back the empty array when the last selected day is
              // clicked off. Refusing it keeps the control from reaching a
              // state Save would have to reject -- a weekly schedule with no
              // days is not a schedule.
              if (next.length > 0) set({ daysOfWeek: next })
            }}
            size="small"
            sx={{ flexWrap: 'wrap', gap: 0.5, '& .MuiToggleButton-root': { flex: '1 1 auto' } }}
          >
            {weekdays.map((d) => (
              <ToggleButton key={d.value} value={d.value} aria-label={d.label} sx={{ borderRadius: 1, px: 1.5 }}>
                {d.short}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1 }}>
            {t('admin.jobsPage.ui.configDaysOfWeekHint')}
          </Typography>
        </FormControl>
      )}

      {enabled && showsDayOfWeek && !showsDaySet && (
        <FormControl fullWidth>
          <FormLabel sx={{ mb: 1, fontWeight: 500 }}>{t('admin.jobsPage.ui.configDayOfWeek')}</FormLabel>
          <Select
            value={value.dayOfWeek}
            onChange={(e) => set({ dayOfWeek: e.target.value as number })}
            size="small"
          >
            {weekdays.map((d) => (
              <MenuItem key={d.value} value={d.value}>
                {d.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}

      {enabled && type === 'biweekly' && (
        <Alert severity="info" sx={{ py: 0.5 }}>
          {t('admin.jobsPage.ui.configBiweeklyNote')}
        </Alert>
      )}

      {enabled && type === 'interval' && (
        <FormControl fullWidth>
          <FormLabel sx={{ mb: 1, fontWeight: 500 }}>{t('admin.jobsPage.ui.configInterval')}</FormLabel>
          <Select
            value={value.intervalMinutes}
            onChange={(e) => set({ intervalMinutes: e.target.value as number })}
            size="small"
          >
            {intervalOptions.map((i) => (
              <MenuItem key={i.value} value={i.value}>
                {i.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}

      {type === 'interval' && minuteField}
    </>
  )
}
