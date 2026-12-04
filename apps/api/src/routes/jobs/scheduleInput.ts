/**
 * Whether a schedule as sent can be stored. One copy for a job's schedule
 * (PATCH /api/jobs/:name/config) and a chain's (the job-chains routes), so the
 * two forms cannot accept different schedules. Pure: no database.
 *
 * Refused rather than repaired: a client sending day 7 or an interval of 5
 * hours has a bug, and quietly scheduling something else would hide it behind
 * a job that runs at the wrong time.
 */

import type { ScheduleType } from '@aperture/core'

export const SCHEDULE_TYPES: readonly ScheduleType[] = ['daily', 'weekly', 'biweekly', 'interval', 'manual']
export const INTERVAL_HOURS: readonly number[] = [1, 2, 3, 4, 6, 8, 12]
export const INTERVAL_MINUTES: readonly number[] = [15, 30]

export interface ScheduleInput {
  scheduleType?: ScheduleType
  scheduleHour?: number | null
  scheduleMinute?: number | null
  scheduleDayOfWeek?: number | null
  scheduleDaysOfWeek?: number[] | null
  scheduleIntervalHours?: number | null
  scheduleIntervalMinutes?: number | null
}

/** The first thing wrong with a schedule, in the API's words, or null. */
export function scheduleInputError(input: ScheduleInput): string | null {
  if (input.scheduleType && !SCHEDULE_TYPES.includes(input.scheduleType)) {
    return 'Invalid schedule type. Must be: daily, weekly, biweekly, interval, or manual'
  }

  if (input.scheduleHour != null && (input.scheduleHour < 0 || input.scheduleHour > 23)) {
    return 'Hour must be between 0 and 23'
  }

  if (input.scheduleMinute != null && (input.scheduleMinute < 0 || input.scheduleMinute > 59)) {
    return 'Minute must be between 0 and 59'
  }

  if (input.scheduleDayOfWeek != null && (input.scheduleDayOfWeek < 0 || input.scheduleDayOfWeek > 6)) {
    return 'Day of week must be between 0 (Sunday) and 6 (Saturday)'
  }

  if (input.scheduleDaysOfWeek != null) {
    const days = input.scheduleDaysOfWeek
    if (!Array.isArray(days) || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      return 'Days of week must be integers between 0 (Sunday) and 6 (Saturday)'
    }
    if (input.scheduleType === 'weekly' && days.length === 0) {
      return 'Weekly schedules need at least one day of the week'
    }
  }

  if (input.scheduleIntervalHours != null && !INTERVAL_HOURS.includes(input.scheduleIntervalHours)) {
    return 'Interval hours must be one of: 1, 2, 3, 4, 6, 8, 12'
  }

  if (input.scheduleIntervalMinutes != null && !INTERVAL_MINUTES.includes(input.scheduleIntervalMinutes)) {
    return 'Interval minutes must be 15 or 30'
  }

  if (input.scheduleType === 'interval') {
    const hasHours = input.scheduleIntervalHours != null
    const hasMinutes = input.scheduleIntervalMinutes != null
    if (!hasHours && !hasMinutes) {
      return 'Interval schedules require scheduleIntervalHours or scheduleIntervalMinutes'
    }
    if (hasHours && hasMinutes) {
      return 'Use either scheduleIntervalHours or scheduleIntervalMinutes, not both'
    }
  }

  return null
}
