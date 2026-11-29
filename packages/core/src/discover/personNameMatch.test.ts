import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { CREDITED_NAME_COLUMNS, creditedNameSql } from './personNameMatch.js'

const MIGRATIONS = fileURLToPath(new URL('../../../../db/migrations/', import.meta.url))

/**
 * The columns the newest migration defining `credited_name_keys` folds for a
 * table, read off its generated expression: the cast argument, then each
 * array joined by `||`.
 */
function migratedColumns(table: 'movies' | 'series'): string[] {
  const files = readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  const pattern = new RegExp(
    `ALTER TABLE ${table}\\s+ADD COLUMN IF NOT EXISTS credited_name_keys[\\s\\S]*?aperture_credited_name_keys\\(([^)]*)\\)`,
  )
  let found: string | null = null
  for (const file of files) {
    const match = pattern.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
    if (match) found = match[1]
  }
  assert.ok(found, `no migration defines ${table}.credited_name_keys`)
  return found
    .split(/,|\|\|/)
    .map((part) => part.trim())
    .filter(Boolean)
}

test('the stored keys fold exactly the columns the name match is documented to read', () => {
  for (const table of ['movies', 'series'] as const) {
    assert.deepEqual(
      [...migratedColumns(table)].sort(),
      [...CREDITED_NAME_COLUMNS[table]].sort(),
      `${table}: a credit column missing from credited_name_keys finds nobody credited that way`,
    )
  }
})

test('the match compares lower() to lower() through the stored array', () => {
  assert.equal(creditedNameSql('m', '$1'), 'm.credited_name_keys @> ARRAY[lower($1)]')
  assert.equal(creditedNameSql('s', '$3'), 's.credited_name_keys @> ARRAY[lower($3)]')
})
