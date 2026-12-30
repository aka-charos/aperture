import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { explanationStop } from './stoppedRun.js'

test('with an earlier list, a Stop ends the writing and the run may not replace it', () => {
  let stopped = false
  const stop = explanationStop(true, () => stopped)
  assert.equal(stop.shouldCancel?.(), false)
  assert.equal(stop.cutShort(20, 20), false)
  stopped = true
  assert.equal(stop.shouldCancel?.(), true)
  assert.equal(stop.cutShort(0, 20), true)
  assert.equal(stop.cutShort(10, 20), true)
})

test('a Stop after the last explanation leaves a complete run', () => {
  assert.equal(explanationStop(true, () => true).cutShort(20, 20), false)
})

test('without an earlier list the explanations are finished, or the viewer is left with nothing', () => {
  const stop = explanationStop(false, () => true)
  assert.equal(stop.shouldCancel, undefined)
  assert.equal(stop.cutShort(0, 20), false)
})

test('a run nobody can stop is never cut short', () => {
  assert.equal(explanationStop(true, undefined).cutShort(0, 20), false)
})

test('both pipelines hand their Stop to this rule and never straight to the writer', () => {
  for (const [file, writer] of [
    ['../movies/pipeline.ts', 'generateExplanations'],
    ['../series/pipeline.ts', 'generateSeriesExplanations'],
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    const call = source.slice(source.indexOf(`await ${writer}(`)).split('\n        )')[0]
    assert.match(call, /\bstop\.shouldCancel,/, file)
    assert.doesNotMatch(call, /options\.shouldCancel/, file)
    assert.match(source, /cutShort = stop\.cutShort\(explanations\.length, finalSelected\.length\)/, file)
    assert.match(source, /if \(cutShort\) \{[\s\S]{0,400}?'failed',\s+STOPPED_RUN_REASON/, file)
  }
})
