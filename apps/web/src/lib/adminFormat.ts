/**
 * Dates and times as the admin side writes them: in English, with the month spelled.
 *
 * Never a bare `toLocaleString()` there. Without a language it follows the browser,
 * so a Greek one put "5/12/2026, 3:30 μ.μ." beside English text; with plain `en` it
 * is month first, "12/5/2026", which the same reader takes for 12 May. Spelled out,
 * neither can happen. `adminFormat.test.ts` fails on a call that names no language.
 */

/** Where an admin surface formats a number: `count.toLocaleString(ADMIN_LOCALE)`. */
export const ADMIN_LOCALE = 'en'

type Moment = string | number | Date

/** `Dec 5, 2026, 3:30 PM` */
export function adminDateTime(moment: Moment): string {
  return new Date(moment).toLocaleString(ADMIN_LOCALE, { dateStyle: 'medium', timeStyle: 'short' })
}

/** `Dec 5, 2026` */
export function adminDate(moment: Moment): string {
  return new Date(moment).toLocaleDateString(ADMIN_LOCALE, { dateStyle: 'medium' })
}

/** `3:30 PM`, or with seconds `3:30:05 PM` for a log line. */
export function adminTime(moment: Moment, precision: 'minutes' | 'seconds' = 'minutes'): string {
  return new Date(moment).toLocaleTimeString(ADMIN_LOCALE, {
    timeStyle: precision === 'seconds' ? 'medium' : 'short',
  })
}
