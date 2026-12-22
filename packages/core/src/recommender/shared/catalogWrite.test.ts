import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  catalogChanged,
  catalogSet,
  MOVIE_SYNC_COLUMNS,
  NEW_PROVIDER_ID,
  RATING_STORAGE_TYPE,
  SERIES_SYNC_COLUMNS,
  type CatalogColumn,
} from './catalogWrite.js'
import { EPISODE_FIELDS, episodeWriteColumns } from '../series/episodeRows.js'

function source(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')
}

test('SET and the change test are built from the same columns, in order', () => {
  const columns: CatalogColumn[] = [
    { column: 'title', value: 'data.title' },
    { column: 'community_rating', value: 'COALESCE(data.community_rating, movies.community_rating)', storedAs: 'numeric(5,2)' },
  ]
  assert.equal(
    catalogSet(columns),
    'title = data.title,\n          community_rating = COALESCE(data.community_rating, movies.community_rating)'
  )
  assert.equal(
    catalogChanged('movies', columns),
    'ROW(movies.title, movies.community_rating)\n          IS DISTINCT FROM ROW(data.title, (COALESCE(data.community_rating, movies.community_rating))::numeric(5,2))'
  )
})

test('names and types are checked, and an empty list is refused', () => {
  assert.throws(() => catalogSet([{ column: 'title; DROP TABLE movies', value: 'x' }]))
  assert.throws(() => catalogChanged('movies m', [{ column: 'title', value: 'x' }]))
  assert.throws(() => catalogChanged('movies', [{ column: 'year', value: 'x', storedAs: 'int; --' }]))
  assert.throws(() => catalogSet([]))
  assert.throws(() => catalogChanged('movies', []))
})

const LISTS = {
  movies: MOVIE_SYNC_COLUMNS,
  series: SERIES_SYNC_COLUMNS,
  'episodes (data)': episodeWriteColumns('data'),
  'episodes (EXCLUDED)': episodeWriteColumns('EXCLUDED'),
}

test('every list names each column once, and the change test compares every one', () => {
  for (const [name, list] of Object.entries(LISTS)) {
    const columns = list.map((c) => c.column)
    assert.equal(new Set(columns).size, columns.length, `${name}: a column listed twice`)
    const compared = /^ROW\((.*)\)\n/.exec(catalogChanged('t', list))![1].split(', ')
    assert.deepEqual(compared, columns.map((c) => `t.${c}`), name)
  }
})

// A rating compared uncast reads as changed whenever the server sends a figure
// NUMERIC(5,2) rounds: measured on the live library, a 0.001 difference flagged
// every row uncast and none cast.
test('ratings, and only ratings, are compared as they are stored', () => {
  for (const [name, list] of Object.entries(LISTS)) {
    for (const c of list) {
      if (c.column === 'community_rating' || c.column === 'critic_rating') {
        assert.equal(c.storedAs, RATING_STORAGE_TYPE, `${name}.${c.column}`)
      } else {
        assert.equal(c.storedAs, undefined, `${name}.${c.column} is cast for comparison`)
      }
    }
  }
})

test('the rating columns are stored as RATING_STORAGE_TYPE', () => {
  const dir = new URL('../../../../../db/migrations/', import.meta.url)
  const files = readdirSync(fileURLToPath(dir)).filter((f) => f.endsWith('.sql'))
  const text = (f: string) => readFileSync(fileURLToPath(new URL(f, dir)), 'utf8')
  assert.equal(RATING_STORAGE_TYPE, 'numeric(5,2)')
  const fix = text(files.find((f) => f.startsWith('0014_'))!)
  assert.match(fix, /ALTER COLUMN community_rating TYPE NUMERIC\(5, 2\)/)
  assert.match(fix, /ALTER COLUMN critic_rating TYPE NUMERIC\(5, 2\)/)
  assert.match(text(files.find((f) => f.startsWith('0028_'))!), /community_rating NUMERIC\(5,2\),\s*critic_rating NUMERIC\(5,2\)/)
  assert.match(text(files.find((f) => f.startsWith('0029_'))!), /community_rating NUMERIC\(5,2\)/)
  for (const f of files.filter((f) => !f.startsWith('0014_'))) {
    assert.doesNotMatch(text(f), /ALTER COLUMN (community|critic)_rating\s+(SET DATA\s+)?TYPE/i, `${f} retypes a rating column`)
  }
})

test('an episode write sets every listed field but the key it matched on', () => {
  const fields = EPISODE_FIELDS.map(([column]) => column)
  const byId = episodeWriteColumns('data').map((c) => c.column)
  assert.deepEqual([...fields].filter((f) => !byId.includes(f)), ['provider_item_id'])
  const onConflict = episodeWriteColumns('EXCLUDED').map((c) => c.column)
  assert.deepEqual(
    [...fields].filter((f) => !onConflict.includes(f)),
    ['series_id', 'season_number', 'episode_number']
  )
})

test('a takeover moves the row onto the incoming provider id', () => {
  assert.deepEqual(NEW_PROVIDER_ID, { column: 'provider_item_id', value: 'data.provider_item_id' })
  for (const list of [MOVIE_SYNC_COLUMNS, SERIES_SYNC_COLUMNS]) {
    assert.ok(!list.some((c) => c.column === 'provider_item_id'), 'the by-id write never moves the id')
  }
})

// The sync files must take both SET lists from here, and test the by-id write.
test('every catalogue sync UPDATE uses the shared lists', () => {
  const syncs = [
    { file: '../movies/sync.ts', table: 'movies', list: 'MOVIE_SYNC_COLUMNS' },
    { file: '../series/seriesBatch.ts', table: 'series', list: 'SERIES_SYNC_COLUMNS' },
  ]
  for (const { file, table, list } of syncs) {
    const text = source(file)
    const updates = text.split(`UPDATE ${table} SET`).slice(1).map((s) => s.slice(0, s.indexOf('updated_at = NOW()')))
    assert.equal(updates.length, 2, `${table}: expected two UPDATE statements`)
    assert.equal(updates[0].trim(), `\${catalogSet(${list})},`, `${table}: by-id SET is hand-written`)
    assert.equal(updates[1].trim(), `\${catalogSet([NEW_PROVIDER_ID, ...${list}])},`, `${table}: takeover SET is hand-written`)
    assert.equal(text.split(`\${catalogChanged('${table}', ${list})}`).length - 1, 1, `${table}: by-id UPDATE writes unchanged rows`)
  }
  const episodes = source('../series/episodeBatch.ts')
  assert.match(episodes, /UPDATE episodes SET\n\s*\$\{catalogSet\(BY_PROVIDER_ID\)\},/)
  assert.match(episodes, /AND \$\{catalogChanged\('episodes', BY_PROVIDER_ID\)\}/)
  assert.match(episodes, /DO UPDATE SET\n\s*\$\{catalogSet\(ON_CONFLICT\)\},/)
  assert.match(episodes, /WHERE \$\{catalogChanged\('episodes', ON_CONFLICT\)\}/)
  assert.match(episodes, /const BY_PROVIDER_ID = episodeWriteColumns\('data'\)/)
  assert.match(episodes, /const ON_CONFLICT = episodeWriteColumns\('EXCLUDED'\)/)
})
