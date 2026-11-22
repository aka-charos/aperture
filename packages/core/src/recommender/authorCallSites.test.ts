/**
 * The author term (shared/authorAffinity.ts, F-202) is wired in several files
 * that must agree: both pipelines apply it AFTER the preference nudge and keep
 * the tie on the candidate, both store it, and both hand it to the writer.
 * The rule itself is pinned by authorAffinity.test.ts; these pin the wiring.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const read = (path: string) => readFileSync(join(HERE, path), 'utf8')

for (const [name, path] of [
  ['movie', 'movies/pipeline.ts'],
  ['series', 'series/pipeline.ts'],
] as const) {
  test(`the ${name} pipeline applies the term after the nudge and passes it on`, () => {
    const source = read(path)
    const nudge = source.lastIndexOf('applyPreferenceAdjustment(')
    const lift = source.indexOf('applyAuthorLifts(')
    assert.ok(nudge > 0 && lift > nudge, 'applyAuthorLifts must run after applyPreferenceAdjustment')
    assert.match(source, /candidate\.authorMatch = match/)
    assert.match(source, /authorMatch: s\.authorMatch \?\? null/, 'the writer must get the tie')
  })
}

test('the series store and the movie store both write the tie', () => {
  assert.match(read('storage.ts'), /c\.authorMatch \? \{ authorMatch: c\.authorMatch \}/)
  assert.match(read('series/pipeline.ts'), /candidate\.authorMatch \? \{ authorMatch: candidate\.authorMatch \}/)
})

test('the refresh job re-reads the tie for both media types, and the checker reads the stored one', () => {
  const refresh = read('explanationRefresh.ts')
  assert.equal(refresh.match(/await refreshAuthorTies\(/g)?.length, 2, 'movies and series both re-read the tie')
  assert.match(refresh, /authorMatch: authorTies\.get\(row\.movie_id\)/)
  assert.match(refresh, /authorMatch: authorTies\.get\(row\.series_id\)/)
  assert.match(read('explanationChecks.ts'), /authorMatch: readAuthorMatch\(p\.score_breakdown\)/)
})

for (const [name, path] of [
  ['movie', 'movies/explanations.ts'],
  ['series', 'series/explanations.ts'],
] as const) {
  test(`the ${name} writer never offers the author line on a reserved-slot pick`, () => {
    // A slot pick's own CRITICAL rule forbids a viewing-history reason, and
    // the author line is one: gated by the one shared test
    // (shared/explanationPrompt.ts historyExplainsPick).
    assert.match(read(path), /authorLine: historyExplainsPick\(r\)\s*\?\s*formatAuthorLine/)
  })
}
