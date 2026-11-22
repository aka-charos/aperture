/**
 * Library sync: when the media server added each title (`DateCreated`), and a
 * series' folder (`Path`), written after the batch's main statements.
 *
 * A separate statement rather than two more positional columns in each of the
 * six bulk writes: those are 31-wide unnest lists where one slip shifts every
 * column after it. Written by provider id, after the inserts and both updates,
 * so it reaches every row the batch wrote, a taken-over row included (it
 * carries the new id by then).
 *
 * A blank never erases (as `keepStored.ts`): no date or path from the server
 * keeps the stored one. Unchanged rows are skipped (`IS DISTINCT FROM`), since
 * any UPDATE restamps `updated_at`. Never throws: a failure costs the dates,
 * not the sync.
 */
import { query } from '../../lib/db.js'
import { createChildLogger } from '../../lib/logger.js'

const logger = createChildLogger('sync-added-dates')

export interface AddedDateRow {
  providerItemId: string
  /** The server's DateCreated (ISO), if it sent one. */
  dateAdded?: string | null
  /** Series only: the folder path, if the server sent one. */
  path?: string | null
}

/** A usable instant, or null: an unparseable or year-1 placeholder is no date. */
export function addedDateOrNull(value: string | null | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  // Servers send 0001-01-01 for "unknown".
  if (new Date(ms).getUTCFullYear() < 1900) return null
  return new Date(ms).toISOString()
}

export async function writeAddedDates(
  table: 'movies' | 'series',
  rows: AddedDateRow[]
): Promise<void> {
  const usable = rows
    .map((r) => ({
      id: r.providerItemId,
      date: addedDateOrNull(r.dateAdded),
      path: r.path && r.path.trim() !== '' ? r.path : null,
    }))
    .filter((r) => r.date != null || (table === 'series' && r.path != null))
  if (usable.length === 0) return

  try {
    if (table === 'movies') {
      await query(
        `UPDATE movies SET date_added = data.date_added
         FROM unnest($1::text[], $2::timestamptz[]) AS data(provider_item_id, date_added)
         WHERE movies.provider_item_id = data.provider_item_id
           AND data.date_added IS NOT NULL
           AND movies.date_added IS DISTINCT FROM data.date_added`,
        [usable.map((r) => r.id), usable.map((r) => r.date)]
      )
    } else {
      await query(
        `UPDATE series SET
           date_added = COALESCE(data.date_added, series.date_added),
           path = COALESCE(data.path, series.path)
         FROM unnest($1::text[], $2::timestamptz[], $3::text[]) AS data(provider_item_id, date_added, path)
         WHERE series.provider_item_id = data.provider_item_id
           AND (
             (data.date_added IS NOT NULL AND series.date_added IS DISTINCT FROM data.date_added)
             OR (data.path IS NOT NULL AND series.path IS DISTINCT FROM data.path)
           )`,
        [usable.map((r) => r.id), usable.map((r) => r.date), usable.map((r) => r.path)]
      )
    }
  } catch (err) {
    logger.warn({ err, table, count: usable.length }, 'Failed to write library added dates')
  }
}
