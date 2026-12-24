/**
 * What a "Wrong video?" report may say, and how its words are kept. Pure,
 * pinned by recaps.test.ts. The database half is ./reports.ts.
 */

/** Why a viewer says the recap is wrong. The web offers exactly these. */
export const RECAP_REPORT_REASONS = ['wrongSeason', 'wrongShow', 'notRecap', 'unavailable', 'other'] as const
export type RecapReportReason = (typeof RECAP_REPORT_REASONS)[number]

export function isRecapReportReason(value: unknown): value is RecapReportReason {
  return typeof value === 'string' && (RECAP_REPORT_REASONS as readonly string[]).includes(value)
}

/** The longest note a report keeps; the dialog stops typing here too. */
export const RECAP_REPORT_NOTE_MAX = 300

/** A report's optional note: trimmed, inner runs of whitespace kept as one space, empty = none. */
export function recapReportNote(note: unknown): string | null {
  if (typeof note !== 'string') return null
  const text = note.replace(/\s+/g, ' ').trim()
  if (!text) return null
  return text.length > RECAP_REPORT_NOTE_MAX ? text.slice(0, RECAP_REPORT_NOTE_MAX) : text
}

/** An admin's ruling on a reported recap. */
export type RecapReportDecision = 'confirm' | 'dismiss'
