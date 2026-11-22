/**
 * Library sync: when the media server added each title, and (series) when it
 * last added an episode and where the show's folder is. Pure: which rows to
 * write and the one statement that writes them, for both media types.
 * Pinned by `libraryAddedDateRows.test.ts` (`test:sync-identity`); the writer
 * is `libraryAddedDates.ts`.
 *
 * - `date_added` = the item's `DateCreated`: when the server first added it.
 *   Not `created_at`, which is when Aperture first saw the row.
 * - `last_media_added_at` (series) = `DateLastMediaAdded`: when the server
 *   last added media under the show, so a new season moves it while
 *   `date_added` stays put.
 * - `path` (series) = the show's folder. Written as sent, like `movies.path`
 *   in the main UPDATE: path is bookkeeping, and `keepStored.ts` deliberately
 *   does not keep a stored one over a blank.
 *
 * A date the server leaves blank keeps the stored one (`keepStoredValue`), as
 * every descriptive field does. A row is written only when something changes
 * (`IS DISTINCT FROM`), since any UPDATE restamps `updated_at`.
 */
import { keepStoredValue } from './keepStored.js'

export type AddedDatesTable = 'movies' | 'series'

export interface AddedDateRow {
  providerItemId: string
  /** The server's DateCreated (ISO), if it sent one. */
  dateAdded?: string | null
  /** Series only: DateLastMediaAdded (ISO), if the server sent one. */
  lastMediaAdded?: string | null
  /** Series only: the show's folder, if the server sent one. */
  path?: string | null
}

/** Servers send `0001-01-01` for "unknown"; nothing in a library predates this. */
const EARLIEST_PLAUSIBLE_YEAR = 1900

/** A usable instant as ISO, or null: unparseable or a year-1 placeholder is no date. */
export function addedDateOrNull(value: string | null | undefined): string | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  if (date.getUTCFullYear() < EARLIEST_PLAUSIBLE_YEAR) return null
  return date.toISOString()
}

interface ColumnSpec {
  column: string
  type: 'timestamptz' | 'text'
  /** A blank keeps the stored value (dates), or is written as sent (path). */
  keepStored: boolean
  value: (row: AddedDateRow) => string | null
}

const blankToNull = (value: string | null | undefined): string | null =>
  value && value.trim() !== '' ? value : null

const COLUMNS: Record<AddedDatesTable, ColumnSpec[]> = {
  movies: [
    { column: 'date_added', type: 'timestamptz', keepStored: true, value: (r) => addedDateOrNull(r.dateAdded) },
  ],
  series: [
    { column: 'date_added', type: 'timestamptz', keepStored: true, value: (r) => addedDateOrNull(r.dateAdded) },
    {
      column: 'last_media_added_at',
      type: 'timestamptz',
      keepStored: true,
      value: (r) => addedDateOrNull(r.lastMediaAdded),
    },
    { column: 'path', type: 'text', keepStored: false, value: (r) => blankToNull(r.path) },
  ],
}

/**
 * The statement and its parameters, or null when no row has anything to
 * write. A row whose every kept date is blank and that has no written-as-sent
 * column is left out (a movie the server sent no date for).
 */
export function planAddedDatesWrite(
  table: AddedDatesTable,
  rows: AddedDateRow[]
): { sql: string; params: Array<Array<string | null>> } | null {
  const columns = COLUMNS[table]
  const writesAsSent = columns.some((c) => !c.keepStored)
  const planned = rows
    .map((row) => ({ id: row.providerItemId, values: columns.map((c) => c.value(row)) }))
    .filter((r) => writesAsSent || r.values.some((v) => v != null))
  if (planned.length === 0) return null

  const set = columns
    .map((c) => `${c.column} = ${c.keepStored ? keepStoredValue(c.column, table) : `data.${c.column}`}`)
    .join(',\n           ')
  const changed = columns
    .map((c) =>
      c.keepStored
        ? `(data.${c.column} IS NOT NULL AND ${table}.${c.column} IS DISTINCT FROM data.${c.column})`
        : `${table}.${c.column} IS DISTINCT FROM data.${c.column}`
    )
    .join('\n             OR ')
  const arrays = ['$1::text[]', ...columns.map((c, i) => `$${i + 2}::${c.type}[]`)].join(', ')
  const names = ['provider_item_id', ...columns.map((c) => c.column)].join(', ')

  const sql = `UPDATE ${table} SET
           ${set}
         FROM unnest(${arrays}) AS data(${names})
         WHERE ${table}.provider_item_id = data.provider_item_id
           AND (
             ${changed}
           )`

  return {
    sql,
    params: [planned.map((r) => r.id), ...columns.map((_, i) => planned.map((r) => r.values[i]))],
  }
}
