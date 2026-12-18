import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readAnalysis } from './generate.js'
import { ANALYSIS_BEGIN_MARKER, ANALYSIS_MAP_MARKER } from './prompt.js'

/**
 * A whole answer in the shape Qwen4 writes it, so these tests go through the
 * job's own reader rather than through `findDocumentNumberProblem` alone: the
 * wiring (last, after the structure, and only for numbered prompts) is what
 * would break silently if `readAnalysis` were refactored.
 */
function answer(paragraphs: string[], map: string[] = paragraphs.map((_, i) => `${i + 1}: work`)) {
  return [
    ANALYSIS_BEGIN_MARKER,
    paragraphs.join('\n\n'),
    ANALYSIS_MAP_MARKER,
    ...map,
    'SOURCES: substantial',
  ].join('\n')
}

const CLEAN = [
  'An American film in English, a slow horror picture built on one interior space.',
  'Watch the space itself, a maze of real walls dressed in mustard carpet and drop ceilings.',
  'Sound carries most of the pressure, the music sitting low under the buzz of the lights.',
  'Parsons has said he sees the rooms as a non-space propagated by an industrial monoculture.',
]
const MAP = ['1: tradition', '2: work', '3: work', '4: circumstances']

test('a clean answer has no problem', () => {
  const reading = readAnalysis(answer(CLEAN, MAP), 'stop', { mediaType: 'movie', numberedSources: true })
  assert.equal(reading.problem, null)
  assert.equal(reading.grade, 'substantial')
})

test('an answer citing the prompt\'s numbers is unusable when the prompt numbered its documents', () => {
  const leaking = [...CLEAN.slice(0, 3), 'Doc [2] describes lines chopped off before they can finish.']
  const reading = readAnalysis(answer(leaking, MAP), 'stop', { mediaType: 'movie', numberedSources: true })
  assert.deepEqual(reading.problem, { kind: 'document_numbers', found: ['[2]'] })
})

/**
 * Grounding numbers nothing, and the check was never measured on its answers,
 * so a bracketed number there is left alone rather than costing every title
 * three rejected writes.
 */
test('the same answer passes when the prompt numbered nothing (grounding)', () => {
  const leaking = [...CLEAN.slice(0, 3), 'Doc [2] describes lines chopped off before they can finish.']
  const reading = readAnalysis(answer(leaking, MAP), 'stop', { mediaType: 'movie', numberedSources: false })
  assert.equal(reading.problem, null)
})

test('a format fault is named before the document numbers', () => {
  const leaking = [...CLEAN.slice(0, 3), 'Doc [2] describes lines chopped off before they can finish.']
  // No map at all: the structure check fires first.
  const raw = [ANALYSIS_BEGIN_MARKER, leaking.join('\n\n'), 'SOURCES: substantial'].join('\n')
  const reading = readAnalysis(raw, 'stop', { mediaType: 'movie', numberedSources: true })
  assert.equal(reading.problem?.kind, 'no_sections')
})
