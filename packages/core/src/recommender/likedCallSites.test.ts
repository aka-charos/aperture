/**
 * The liked-titles term (shared/likedLists.ts, F-236) is wired in several files
 * that must agree. The rule is pinned by likedLists.test.ts; these pin the
 * wiring, and that shows never get it.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const read = (path: string) => readFileSync(join(HERE, path), 'utf8')

test('the movie pipeline applies it after the author term and before the pool is sorted again', () => {
  const source = read('movies/pipeline.ts')
  const author = source.indexOf('applyAuthorLifts(')
  const liked = source.indexOf('applyLikedLifts(')
  const sorted = source.indexOf('scoredCandidates.sort(', author)
  assert.ok(author > 0 && liked > author, 'after the author term')
  assert.ok(sorted > liked, 'the caller must sort after the lift')
  assert.match(source, /cfg\.likedWeight > 0 \? loadLikedSupport\(user\.id\)/, 'nothing is read with the term off')
  assert.match(source, /candidate\.likedMatch = match/)
  assert.match(source, /likedMatch: s\.likedMatch \?\? null/, 'the writer must get it')
})

test('shows never get it: no pipeline call, no weight, no column', () => {
  assert.doesNotMatch(read('series/pipeline.ts'), /likedMatch|applyLikedLifts|likedWeight/)
  assert.match(read('config.ts'), /likedWeight: 0, \/\/ Films only/)
  assert.match(read('../lib/userAlgorithmSettings.ts'), /likedWeight: mediaType === 'movie' \? dbConfig\.movie\.likedWeight : 0/)
  const config = read('../lib/recommendationConfig.ts')
  assert.doesNotMatch(config, /series_liked_weight/)
  // The settings page saves the whole object, so a show save names the field too.
  assert.match(config, /prefix === 'series' && FILMS_ONLY\.has\(field\)/)
})

test('a run stores it, and the refresh and the checker read it back', () => {
  assert.match(read('storage.ts'), /c\.likedMatch \? \{ likedMatch: c\.likedMatch \}/)
  assert.match(read('explanationRefresh.ts'), /likedMatch: likedMatches\.get\(row\.movie_id\)/)
  assert.match(read('explanationChecks.ts'), /likedMatch: readLikedMatch\(p\.score_breakdown\)/)
})

test('the writer names liked films only for a pick the history explains', () => {
  assert.match(read('movies/explanations.ts'), /historyExplainsPick\(r\) && likedIsReason\(r\.likedMatch\)\s*\?\s*formatLikedLine/)
})

test('and never beside closest titles that are context only, which the lists can name too', () => {
  const block = read('movies/explanations.ts')
  assert.match(block, /const liked = evidenceIsClose && m\.likedLine/)
  assert.equal(block.match(/m\.likedLine/g)?.length, 2, 'the block reads the line there and nowhere else')
  assert.match(read('explanationChecks.ts'), /item\.heading === 'reason' && likedIsReason\(item\.likedMatch\)/)
})
