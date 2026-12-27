import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { splitSentences } from './sentences.js'

const code = (path: string) => {
  const text = readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  return text.slice(text.indexOf('/** A shorter run than this'))
}

test('core and the web cut sentences by the same code', () => {
  assert.equal(code('./sentences.ts'), code('../../../../apps/web/src/pages/media-detail/sentences.ts'))
})

test('a sentence ends at its stop, never at an abbreviation', () => {
  assert.deepEqual(splitSentences('The film owes its patience to Dr. Strangelove and little else. It never says so out loud, though.'), [
    'The film owes its patience to Dr. Strangelove and little else.',
    'It never says so out loud, though.',
  ])
})
