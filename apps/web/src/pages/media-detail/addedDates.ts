/**
 * The info card's "Added" and "Updated" lines (pure; `addedDates.test.ts`).
 *
 * "Added" = when the media server first added the title (`date_added`).
 * "Updated" (series) = when it last added an episode under the show
 * (`last_media_added_at`), so a new season shows without moving "Added".
 * Shown only when it falls on a later day than "Added", in the reader's own
 * calendar: a show whose episodes all arrived with it was never updated.
 */

const DATE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'long' }

function parsed(value: string | null | undefined): Date | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Local calendar day as a comparable number (YYYYMMDD). */
function localDay(date: Date): number {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
}

export function addedDateLines(
  dateAdded: string | null | undefined,
  lastMediaAdded: string | null | undefined,
  language: string
): { added: string | null; updated: string | null } {
  const added = parsed(dateAdded)
  const updated = parsed(lastMediaAdded)
  const format = (d: Date) => d.toLocaleDateString(language, DATE_FORMAT)
  const showUpdated = updated != null && (added == null || localDay(updated) > localDay(added))
  return {
    added: added ? format(added) : null,
    updated: showUpdated ? format(updated) : null,
  }
}
