/**
 * The twin-slot rule (shared/twinSlots.ts twinsBeyondOwnRanking, F-209) only
 * works if both pipelines use the twins it keeps everywhere a twin is counted:
 * judged before selection, so a dropped twin's slot reaches the ranked list,
 * and the kept list both sizes the reservation and fills it. The rule itself is
 * pinned by twinSlots.test.ts; these pin the wiring.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const read = (path: string) => readFileSync(join(HERE, path), 'utf8')

/** The argument text of the first call to `name(` from `from`, balanced on parentheses. */
function callArguments(source: string, name: string, from = 0): string {
  const start = source.indexOf(`${name}(`, from)
  assert.ok(start >= 0, `${name}( not found`)
  let depth = 0
  for (let i = start + name.length; i < source.length; i++) {
    if (source[i] === '(') depth++
    else if (source[i] === ')' && --depth === 0) return source.slice(start + name.length + 1, i)
  }
  throw new Error(`${name}( is not closed`)
}

for (const [name, path, select] of [
  ['movie', 'movies/pipeline.ts', 'await applyDiversityAndSelect('],
  ['series', 'series/pipeline.ts', 'await applySeriesDiversityAndSelect('],
] as const) {
  test(`the ${name} pipeline judges twins before selection and uses only the kept ones`, () => {
    const source = read(path)
    const judged = source.indexOf('twinsBeyondOwnRanking(')
    assert.equal(source.match(/twinsBeyondOwnRanking\(/g)?.length, 1, 'judged once')
    assert.ok(judged > 0 && judged < source.indexOf(select), 'judged before selection, so freed slots reach the ranking')
    assert.match(callArguments(source, 'twinsBeyondOwnRanking'), /^\s*selectableCandidates,\s*twins,/)

    const reserve = callArguments(source, 'computeReservedTwinSlots', judged)
    assert.match(reserve, /contributingTwins\.length/, 'the reservation counts kept twins')
    assert.ok(source.indexOf('computeReservedTwinSlots(', judged) < source.indexOf(select))

    const fill = callArguments(source, 'pickTwinSlotFillers', judged)
    assert.match(fill, /\bcontributingTwins\b/, 'the fillers come from kept twins')
    assert.doesNotMatch(fill, /(^|[^A-Za-z])twins\b/, 'never the full twin list')
  })

  test(`the ${name} pipeline drops every twin when the donor lookup fails`, () => {
    // Otherwise a twin with no loaded watch list is judged on nothing and
    // logged as adding nothing, which hides the failure.
    const source = read(path)
    const failure = source.indexOf("'Taste twin lookup failed, continuing without it'")
    const catchAt = source.lastIndexOf('} catch (err) {', failure)
    assert.ok(catchAt > 0 && failure > catchAt)
    assert.match(source.slice(catchAt, failure), /twins = \[\]/)
  })
}
