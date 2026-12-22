import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  keepStoredJsonArray,
  keepStoredText,
  keepStoredTextArray,
  keepStoredValue,
} from './keepStored.js'
import { MOVIE_SYNC_COLUMNS, SERIES_SYNC_COLUMNS } from './catalogWrite.js'

test('each blank kind falls back to the stored column', () => {
  assert.equal(keepStoredValue('year', 'movies'), 'COALESCE(data.year, movies.year)')
  assert.equal(keepStoredText('overview', 'series'), "COALESCE(NULLIF(btrim(data.overview), ''), series.overview)")
  const genres = keepStoredTextArray('genres', 'movies')
  assert.match(genres, /jsonb_array_length\(data\.genres\) > 0/)
  assert.match(genres, /ELSE COALESCE\(movies\.genres, '\{\}'\)/)
  const actors = keepStoredJsonArray('actors', 'series')
  assert.match(actors, /THEN data\.actors/)
  assert.match(actors, /ELSE series\.actors/)
})

test('only plain column names are accepted', () => {
  assert.throws(() => keepStoredValue('year; DROP TABLE movies', 'movies'))
  assert.throws(() => keepStoredText('overview', 'movies m'))
})

// The rule is only as good as its coverage: every UPDATE in both syncs must
// keep the stored value for these columns, or a mid-scan item blanks them
// through the one statement that forgot. Both UPDATEs in each sync take their
// SET from one list (shared/catalogWrite.ts; `catalogWrite.test.ts` pins that
// they do), so the list is what is checked.
const PROTECTED = {
  movies: { year: keepStoredValue, overview: keepStoredText, genres: keepStoredTextArray, content_rating: keepStoredText, directors: keepStoredTextArray, actors: keepStoredJsonArray, studios: keepStoredJsonArray },
  series: { year: keepStoredValue, overview: keepStoredText, genres: keepStoredTextArray, content_rating: keepStoredText, directors: keepStoredTextArray, actors: keepStoredJsonArray, studios: keepStoredJsonArray },
} as const

test('the sync column lists keep the stored descriptive fields', () => {
  const lists = { movies: MOVIE_SYNC_COLUMNS, series: SERIES_SYNC_COLUMNS }
  for (const [table, list] of Object.entries(lists) as Array<[keyof typeof PROTECTED, typeof MOVIE_SYNC_COLUMNS]>) {
    for (const [column, keep] of Object.entries(PROTECTED[table])) {
      const entry = list.find((c) => c.column === column)
      assert.ok(entry, `${table}.${column} is not written`)
      assert.equal(entry.value, keep(column, table), `${table}.${column} is not kept`)
    }
  }
})

test('no sync file hand-writes a SET column any more', () => {
  for (const file of ['../movies/sync.ts', '../series/seriesBatch.ts']) {
    const text = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    assert.doesNotMatch(text, /keepStored/, `${file} builds SET values itself`)
  }
})
