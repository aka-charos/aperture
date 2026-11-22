/**
 * The favourites rule (taste-profile/favoriteStanding.ts, F-201) lives in SQL
 * as much as in code: which predicate a query names decides whether a bookmark
 * can reach the evidence, and whether a show's own favourite is read at all.
 * watchHistoryCallSites.test.ts only checks that SOME predicate is named; these
 * pin WHICH one at the places where the wrong one was the bug.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')

/** The text of one top-level function, from its declaration to the next one. */
function body(source: string, declaration: string): string {
  const start = source.indexOf(declaration)
  assert.ok(start >= 0, `${declaration} not found`)
  const next = source.slice(start + declaration.length).search(/\n(export )?(async )?function /)
  return next < 0 ? source.slice(start) : source.slice(start, start + declaration.length + next)
}

test('the movie evidence pool reads played films only, and the pipeline uses it', () => {
  const taste = read('recommender/movies/taste.ts')
  const played = body(taste, 'export async function getPlayedFilms(')
  assert.match(played, /WATCH_HISTORY_PLAYED_SQL/)
  assert.doesNotMatch(played, /WATCH_HISTORY_TASTE_SQL/, 'the taste population includes bookmarks')
  assert.match(body(taste, 'export async function getEvidencePool('), /getPlayedFilms\(/)

  const pipeline = read('recommender/movies/pipeline.ts')
  assert.match(pipeline, /const evidencePool = await getEvidencePool\(/)
})

test('the series evidence pool keeps started shows only', () => {
  const pipeline = read('recommender/series/pipeline.ts')
  // It asks for no bookmarks at all, and still keeps started shows only.
  assert.match(
    pipeline,
    /const evidencePool = \(\s*await getSeriesWatchHistory\([^)]*\{ includeBookmarks: false \}\)\s*\)\.filter\(\s*\(show\) => show\.played\s*\)/
  )
})

test('both series histories read the show-level favourite', () => {
  assert.match(
    body(read('taste-profile/builder.ts'), 'async function getSeriesWatchHistory('),
    /EXISTS \(SELECT 1 FROM user_watching_series uws/
  )
  const fallback = body(read('recommender/series/pipeline.ts'), 'async function getSeriesWatchHistory(')
  assert.match(fallback, /EXISTS \(SELECT 1 FROM user_watching_series uws/)
  // ...and the shows favourited but never started, which have no episode rows.
  // At most `limit` of them, and never from a library the viewer excluded,
  // as the builder's getFavoritedSeriesWithoutHistory reads them.
  assert.match(fallback, /FROM user_watching_series uws\s+JOIN series s ON s\.id = uws\.series_id\s+WHERE uws\.user_id = \$1\s+\$\{libraryExclusionClause\}\s+AND NOT EXISTS/)
  assert.match(fallback, /LIMIT \$2`/)
})

test("the writers' film lists read played titles only", () => {
  const movie = body(read('recommender/movies/explanations.ts'), 'export async function getUserTasteContext(')
  assert.match(movie, /getPlayedFilms\(/)
  assert.doesNotMatch(movie, /WATCH_HISTORY_TASTE_SQL/)
  const series = body(read('recommender/series/explanations.ts'), 'export async function getUserSeriesTasteContext(')
  assert.doesNotMatch(series, /WATCH_HISTORY_TASTE_SQL/)
})
