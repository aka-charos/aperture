import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { CREDITED_NAME_COLUMNS, creditedNameSql } from './personNameMatch.js'

const MIGRATIONS = fileURLToPath(new URL('../../../../db/migrations/', import.meta.url))

/**
 * Where a migration defines a table's `credited_name_keys`, the arguments of
 * its generated expression. A later migration may redefine the column by
 * adding it again (after a DROP, with or without IF NOT EXISTS) or with SET
 * EXPRESSION; each is read, within one ALTER TABLE statement.
 */
function definitionPattern(table: string): RegExp {
  return new RegExp(
    `ALTER TABLE (?:ONLY )?${table}\\s[^;]*?` +
      '(?:ADD COLUMN (?:IF NOT EXISTS )?credited_name_keys|ALTER COLUMN credited_name_keys SET EXPRESSION)' +
      '[^;]*?aperture_credited_name_keys\\(([^)]*)\\)',
    'g',
  )
}

/** The columns an expression's arguments name: the cast, then each array joined by `||`. */
function columnsOf(args: string): string[] {
  return args
    .split(/,|\|\|/)
    .map((part) => part.trim())
    .filter(Boolean)
}

/** The columns the newest definition folds for a table (the last one in migration order wins). */
function migratedColumns(table: 'movies' | 'series', sql: readonly string[]): string[] {
  let found: string | null = null
  for (const text of sql) {
    for (const match of text.matchAll(definitionPattern(table))) found = match[1]
  }
  assert.ok(found, `no migration defines ${table}.credited_name_keys`)
  return columnsOf(found)
}

const MIGRATION_SQL = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS, f), 'utf8'))

test('the stored keys fold exactly the columns the name match is documented to read', () => {
  for (const table of ['movies', 'series'] as const) {
    assert.deepEqual(
      [...migratedColumns(table, MIGRATION_SQL)].sort(),
      [...CREDITED_NAME_COLUMNS[table]].sort(),
      `${table}: a credit column missing from credited_name_keys finds nobody credited that way`,
    )
  }
})

test('a later redefinition of the column is the one read, however it is written', () => {
  const original = `ALTER TABLE movies
  ADD COLUMN IF NOT EXISTS credited_name_keys text[]
    GENERATED ALWAYS AS (aperture_credited_name_keys(actors, directors)) STORED;`
  const readded = `ALTER TABLE movies DROP COLUMN credited_name_keys;
ALTER TABLE movies ADD COLUMN credited_name_keys text[]
  GENERATED ALWAYS AS (aperture_credited_name_keys(actors, directors || writers)) STORED;`
  const combined = `ALTER TABLE movies
  DROP COLUMN credited_name_keys,
  ADD COLUMN credited_name_keys text[]
    GENERATED ALWAYS AS (aperture_credited_name_keys(actors, directors || editors)) STORED;`
  const setExpression = `ALTER TABLE ONLY movies
  ALTER COLUMN credited_name_keys SET EXPRESSION AS (aperture_credited_name_keys(actors, composers));`
  assert.deepEqual(migratedColumns('movies', [original, readded]), ['actors', 'directors', 'writers'])
  assert.deepEqual(migratedColumns('movies', [original, combined]), ['actors', 'directors', 'editors'])
  assert.deepEqual(migratedColumns('movies', [original, setExpression]), ['actors', 'composers'])
  // Another table's definition is not this one's.
  const seriesOnly = `ALTER TABLE series ADD COLUMN credited_name_keys text[]
    GENERATED ALWAYS AS (aperture_credited_name_keys(actors, writers)) STORED;`
  assert.deepEqual(migratedColumns('movies', [original, seriesOnly]), ['actors', 'directors'])
})

test('the match compares lower() to lower() through the stored array', () => {
  assert.equal(creditedNameSql('m', '$1'), 'm.credited_name_keys @> ARRAY[lower($1)]')
  assert.equal(creditedNameSql('s', '$3'), 's.credited_name_keys @> ARRAY[lower($3)]')
})
