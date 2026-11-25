/**
 * A viewer's taste is one centroid (F-206). The multi-cluster split was
 * measured against it and removed; these pin that it stays removed:
 * the recommender retrieves from the profile alone, `user_taste_clusters` is
 * read and written only through taste-profile/index.ts, its only taste reader
 * is Discovery, and the writer stores one row.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('..', import.meta.url))

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path))
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path)
  }
  return out
}

const files = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path).split(sep).join('/'),
  source: readFileSync(path, 'utf8'),
}))

/** Files whose code (not only comments) names `needle`. */
function filesUsing(needle: string): string[] {
  return files
    .filter(({ source }) =>
      source
        .split('\n')
        .some((line) => line.includes(needle) && !/^\s*(\*|\/\/|\/\*)/.test(line))
    )
    .map(({ path }) => path)
    .sort()
}

test('user_taste_clusters is queried only by taste-profile/index.ts', () => {
  assert.deepEqual(filesUsing('user_taste_clusters'), ['taste-profile/index.ts'])
})

test('the stored centroid is read only by Discovery (and the barrel)', () => {
  assert.deepEqual(filesUsing('getStoredTasteCentroid'), [
    'discover/scorer.ts',
    'index.ts',
    'taste-profile/index.ts',
  ])
})

test('the recommender retrieves from the profile, never from stored centroids', () => {
  for (const { path, source } of files.filter((f) => f.path.startsWith('recommender/'))) {
    assert.doesNotMatch(source, /getStoredTasteCentroid|user_taste_clusters|TasteCluster/, path)
  }
})

test('the writer stores exactly one row, index 0, weight 1', () => {
  const index = files.find((f) => f.path === 'taste-profile/index.ts')!.source
  const start = index.indexOf('export async function storeTasteCentroid(')
  assert.ok(start > 0, 'storeTasteCentroid not found')
  const body = index.slice(start, index.indexOf('\n}\n', start))
  assert.equal(body.match(/INSERT INTO user_taste_clusters/g)?.length, 1)
  assert.doesNotMatch(body, /\bfor\s*\(|\.forEach\(|\.map\(/, 'one insert, not a loop over rows')
  assert.match(body, /VALUES \(\$1, \$2, 0, \$3::halfvec, \$4, 1, \$5, \$6, \$7\)/)
})
