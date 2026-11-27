/**
 * The context-only reason line and the taste-fact rule (shared/explanationPrompt.ts,
 * F-210) only work if both writers use them the same way: the heading and the
 * reason line read ONE evidenceSupportsCause call, the Rating line and the
 * reason line ONE receptionLabel, and both system prompts carry the rule. The
 * builders are pinned by explanationPrompt.test.ts; these pin the wiring, since
 * the block renderers are private and the two generators are near-duplicates.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const read = (path: string) => readFileSync(join(HERE, path), 'utf8')

/** The body of `function name(` up to the next top-level function. */
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `function ${name}( not found`)
  const next = source.slice(start + 1).search(/\n(?:export )?(?:async )?function /)
  return next < 0 ? source.slice(start) : source.slice(start, start + 1 + next)
}

for (const [name, path, render, system, nouns, media] of [
  ['movie', 'movies/explanations.ts', 'renderMovieBlock', 'buildMovieSystemPrompt', 'MOVIE_NOUNS', 'movie'],
  ['series', 'series/explanations.ts', 'renderSeriesBlock', 'buildSeriesSystemPrompt', 'SERIES_NOUNS', 'series'],
] as const) {
  test(`the ${name} block decides its heading and reason line once`, () => {
    const body = functionBody(read(path), render)
    assert.equal(body.match(/evidenceSupportsCause\(/g)?.length, 1, 'one evidence decision')
    assert.match(body, /const evidenceIsClose = evidenceSupportsCause\(/)
    assert.match(body, new RegExp(`contextOnlyReasonLine\\(\\w+, ${nouns}, evidenceIsClose,`))
    assert.match(body, new RegExp(`evidenceHeading\\(\\w+, ${nouns}, evidenceIsClose\\)`))
    assert.match(body, /\$\{slotLines\}\$\{reasonLine\}/, 'the line is printed with the slot markers')
  })

  test(`the ${name} block prints one reception word on both lines`, () => {
    const body = functionBody(read(path), render)
    assert.match(body, new RegExp(`const reception = receptionLabel\\('${media}', `))
    assert.match(body, /Rating: \$\{reception\}/)
    assert.match(body, /\n\s+reception,\n/, 'the reason line gets the same word')
    assert.doesNotMatch(body, /ratingScore > 0\.[57]/, 'no hand-written reception threshold')
  })

  test(`the ${name} system prompt carries the taste-fact rule`, () => {
    assert.match(functionBody(read(path), system), new RegExp(`\\$\\{buildTasteFactRule\\(${nouns}\\)\\}`))
  })
}
