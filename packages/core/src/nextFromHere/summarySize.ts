/**
 * How many suggestions a title's own page asks Next from here for: an admin
 * setting, with limits the engine imposes. Pure, pinned by
 * nextFromHere.test.ts.
 *
 * The ceiling is the neighbours of the title's own media type the first
 * search returns (`NEIGHBOUR_POOL` less the third kept for the other type). A
 * list that comes up short because the viewer has seen many of them searches
 * deeper (neighbours.ts), which costs another lookup; a longer list would need
 * it on every page.
 *
 * The floor is one: no setting turns the panel off, since an empty panel on
 * every title page would only read as broken.
 *
 * The page draws whole rows (`wholeRowCount` on the web side), so the number
 * is a ceiling there too: 12 on a five-column grid shows 10.
 */

export const SUMMARY_SIZE_DEFAULT = 12
export const SUMMARY_SIZE_MIN = 1
export const SUMMARY_SIZE_MAX = 50

/** The limits, as the settings route sends them (the bundle holds no copy). */
export interface SummarySizeLimits {
  value: number
  default: number
  min: number
  max: number
}

/** Why a value cannot be saved; null when it can. Refused, never clamped. */
export function summarySizeProblem(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'must be a whole number'
  if (value < SUMMARY_SIZE_MIN || value > SUMMARY_SIZE_MAX) {
    return `must be between ${SUMMARY_SIZE_MIN} and ${SUMMARY_SIZE_MAX}`
  }
  return null
}

/**
 * The size a stored value means: unset, unreadable or out of range reads as
 * the default (a row written by hand, or before a limit moved, must not break
 * every title page).
 */
export function readSummarySize(stored: string | null | undefined): number {
  if (stored == null || stored.trim() === '') return SUMMARY_SIZE_DEFAULT
  const value = Number(stored)
  return summarySizeProblem(value) == null ? value : SUMMARY_SIZE_DEFAULT
}
