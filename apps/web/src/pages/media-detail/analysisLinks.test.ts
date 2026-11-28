import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkedParagraphs } from './analysisLinks.js'

/** The paragraphs the panel's plain path draws: split on blank lines, trimmed. */
const plain = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

const at = (text: string, surface: string, name = surface, from = 0) => {
  const start = text.indexOf(surface, from)
  return { start, end: start + surface.length, name }
}

const render = (paragraphs: ReturnType<typeof linkedParagraphs>) =>
  paragraphs.map((runs) => runs.map((run) => (run.person ? `[${run.text}](${run.person})` : run.text)).join(''))

test('the paragraphs are exactly the ones the plain path draws', () => {
  const text = '  First one.  \n\n\nSecond one.\n\n'
  assert.deepEqual(render(linkedParagraphs(text)), plain(text))
})

test('each range is laid over the paragraph holding it', () => {
  const text = 'Mario Camerini directed it.\n\nLia Franca sings; Camerini cuts away.'
  const links = [at(text, 'Mario Camerini'), at(text, 'Lia Franca'), at(text, 'Camerini', 'Mario Camerini', 30)]
  assert.deepEqual(render(linkedParagraphs(text, links)), [
    '[Mario Camerini](Mario Camerini) directed it.',
    '[Lia Franca](Lia Franca) sings; [Camerini](Mario Camerini) cuts away.',
  ])
})

test('a range that does not fit is left out, never drawn over other words', () => {
  const text = 'Short text.'
  const links = [
    { start: 6, end: 40, name: 'Too Long' },
    { start: 3, end: 3, name: 'Empty' },
    { start: 0, end: 5, name: '' },
    { start: 0, end: 5, name: 'Overlapping A' },
    { start: 2, end: 7, name: 'Overlapping B' },
  ]
  assert.deepEqual(render(linkedParagraphs(text, links)), ['[Short](Overlapping A) text.'])
})

test('a range crossing a blank line belongs to neither paragraph', () => {
  const text = 'Ends with Vittorio\n\nDe Sica opens.'
  assert.deepEqual(render(linkedParagraphs(text, [{ start: 10, end: 27, name: 'Vittorio De Sica' }])), [
    'Ends with Vittorio',
    'De Sica opens.',
  ])
})
