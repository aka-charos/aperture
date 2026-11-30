import { test } from 'node:test'
import assert from 'node:assert/strict'
import { titleCountries, titleLanguages } from './originFacts'

test('origin countries lead, production countries follow without repeats', () => {
  assert.deepEqual(
    titleCountries(['United States'], ['Poland', 'United Kingdom', 'United States']),
    ['United States', 'Poland', 'United Kingdom']
  )
  assert.deepEqual(titleCountries(['France', 'Italy'], ['Italy', 'France']), ['France', 'Italy'])
})

test('production countries stand alone only when no origin is stored', () => {
  assert.deepEqual(titleCountries(null, ['Germany']), ['Germany'])
  assert.deepEqual(titleCountries([], ['Germany', '', '  ']), ['Germany'])
  assert.deepEqual(titleCountries(undefined, undefined), [])
})

test('languages drop OMDb\'s "None" placeholder and blanks', () => {
  assert.deepEqual(titleLanguages(['None']), [])
  assert.deepEqual(titleLanguages(['English', 'None', '', 'Greek', 'English']), ['English', 'Greek'])
  assert.deepEqual(titleLanguages(null), [])
})
