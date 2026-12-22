/**
 * Library sync: a catalogue UPDATE writes only a row whose values change.
 *
 * Every sync lists the whole library and matched every listed item with an
 * UPDATE, so each pass rewrote every movie, series and episode row (a new row
 * version, index entries and WAL for each) and restamped `updated_at`, even
 * when the media server had nothing new. Now the UPDATE carries a WHERE that
 * compares the stored row with exactly what SET would write, and skips it when
 * nothing differs. Nothing reads catalogue `updated_at` as a signal
 * (embedding staleness reads `text_version` and `enriched_at`, the activity
 * gate counts rows), so the skip changes no decision; `updated_at` now means
 * the last time the server's facts changed.
 *
 * Three rules keep the comparison honest:
 *
 * 1. SET and the comparison come from ONE column list, so a column added to
 *    the write is compared too. Never add a column to a sync SET by hand.
 * 2. The comparison uses the SET expression itself, `keepStored` included
 *    (shared/keepStored.ts): a blank from the server keeps the stored value, so
 *    it must compare as the stored value, not as a change.
 * 3. A value whose incoming type is not its storage type is compared after the
 *    cast the write applies. Ratings arrive as `real` and are stored as
 *    NUMERIC(5,2) (`RATING_STORAGE_TYPE`): compared uncast, a rating the column
 *    rounds would read as changed on every pass.
 *
 * Takeovers (a row moving onto a new provider id, shared/titleYearRebind.ts,
 * and episodes re-keyed by the server) always change the provider id, so they
 * take the SET alone and no comparison.
 *
 * Pure SQL builders, pinned by `catalogWrite.test.ts`.
 */

import { keepStoredJsonArray, keepStoredText, keepStoredTextArray, keepStoredValue } from './keepStored.js'

/** How every catalogue rating column is stored (`0014`, `0028`, `0029`). */
export const RATING_STORAGE_TYPE = 'numeric(5,2)'

export interface CatalogColumn {
  readonly column: string
  /** What SET writes: an expression over the incoming row and the target's old values. */
  readonly value: string
  /** The storage type to compare as, when the incoming value's type differs from it. */
  readonly storedAs?: string
}

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/
const TYPE = /^[a-z_][a-z0-9_]*(\(\d+(,\d+)?\))?$/

function checked(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`Not a column name: ${name}`)
  return name
}

/** `column = value, ...` for an UPDATE's SET list. */
export function catalogSet(columns: readonly CatalogColumn[]): string {
  if (columns.length === 0) throw new Error('A catalogue write needs columns')
  return columns.map(({ column, value }) => `${checked(column)} = ${value}`).join(',\n          ')
}

/**
 * True when SET would change the row. `IS DISTINCT FROM` so a NULL on either
 * side compares as a value; a row comparison so one statement tests every
 * column.
 */
export function catalogChanged(table: string, columns: readonly CatalogColumn[]): string {
  if (columns.length === 0) throw new Error('A catalogue write needs columns')
  const t = checked(table)
  const stored = columns.map(({ column }) => `${t}.${checked(column)}`)
  const incoming = columns.map(({ value, storedAs }) => {
    if (storedAs == null) return value
    if (!TYPE.test(storedAs)) throw new Error(`Not a type name: ${storedAs}`)
    return `(${value})::${storedAs}`
  })
  return `ROW(${stored.join(', ')})\n          IS DISTINCT FROM ROW(${incoming.join(', ')})`
}

/** The column a takeover adds: the row moves onto the incoming provider id. */
export const NEW_PROVIDER_ID: CatalogColumn = { column: 'provider_item_id', value: 'data.provider_item_id' }

const raw = (column: string): CatalogColumn => ({ column, value: `data.${column}` })
const text = (column: string, table: string): CatalogColumn => ({ column, value: keepStoredText(column, table) })
const scalar = (column: string, table: string): CatalogColumn => ({ column, value: keepStoredValue(column, table) })
const rating = (column: string, table: string): CatalogColumn => ({
  column,
  value: keepStoredValue(column, table),
  storedAs: RATING_STORAGE_TYPE,
})
const textList = (column: string, table: string): CatalogColumn => ({ column, value: keepStoredTextArray(column, table) })
const jsonList = (column: string, table: string): CatalogColumn => ({ column, value: keepStoredJsonArray(column, table) })
/** A text[] sent as JSON, written as sent (empty included): tags and air days. */
const sentList = (column: string): CatalogColumn => ({
  column,
  value: `COALESCE(ARRAY(SELECT jsonb_array_elements_text(data.${column})), '{}')`,
})

/** What a movie sync writes over a matched row (`movies/sync.ts`). */
export const MOVIE_SYNC_COLUMNS: readonly CatalogColumn[] = [
  raw('title'),
  text('original_title', 'movies'),
  scalar('year', 'movies'),
  textList('genres', 'movies'),
  text('overview', 'movies'),
  rating('community_rating', 'movies'),
  rating('critic_rating', 'movies'),
  scalar('runtime_minutes', 'movies'),
  raw('path'),
  raw('media_sources'),
  raw('poster_url'),
  raw('backdrop_url'),
  raw('provider_library_id'),
  text('tagline', 'movies'),
  text('content_rating', 'movies'),
  scalar('premiere_date', 'movies'),
  jsonList('studios', 'movies'),
  textList('directors', 'movies'),
  textList('writers', 'movies'),
  jsonList('actors', 'movies'),
  raw('imdb_id'),
  raw('tmdb_id'),
  sentList('tags'),
  raw('sort_title'),
  textList('production_countries', 'movies'),
  raw('awards'),
  raw('video_resolution'),
  raw('video_codec'),
  raw('audio_codec'),
  raw('container'),
]

/** What a series sync writes over a matched row (`series/seriesBatch.ts`). */
export const SERIES_SYNC_COLUMNS: readonly CatalogColumn[] = [
  raw('title'),
  text('original_title', 'series'),
  raw('sort_title'),
  scalar('year', 'series'),
  scalar('end_year', 'series'),
  textList('genres', 'series'),
  text('overview', 'series'),
  text('tagline', 'series'),
  rating('community_rating', 'series'),
  rating('critic_rating', 'series'),
  text('content_rating', 'series'),
  text('status', 'series'),
  scalar('total_seasons', 'series'),
  scalar('total_episodes', 'series'),
  sentList('air_days'),
  text('network', 'series'),
  jsonList('studios', 'series'),
  textList('directors', 'series'),
  textList('writers', 'series'),
  jsonList('actors', 'series'),
  raw('imdb_id'),
  raw('tmdb_id'),
  raw('tvdb_id'),
  sentList('tags'),
  textList('production_countries', 'series'),
  raw('awards'),
  raw('poster_url'),
  raw('backdrop_url'),
  raw('provider_library_id'),
]
