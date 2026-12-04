import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sharedThemeKeywords, THEME_MAX_KEYWORDS } from './theme.js'

test('keywords at least half the seeds share, most shared first', () => {
  const theme = sharedThemeKeywords([
    ['christmas', 'holiday', 'heist'],
    ['christmas', 'holiday'],
    ['Christmas ', 'family'],
    ['holiday', 'santa claus'],
  ])
  assert.deepEqual(theme, ['christmas', 'holiday'])
})

test('seeds without keywords do not vote', () => {
  assert.deepEqual(sharedThemeKeywords([['christmas'], ['christmas'], null, [], []]), ['christmas'])
})

test('a varied list with nothing widely shared has no theme', () => {
  assert.deepEqual(sharedThemeKeywords([['heist'], ['space'], ['romance'], ['heist'], ['war']]), [])
  // Exactly half is enough.
  assert.deepEqual(sharedThemeKeywords([['heist'], ['space'], ['romance'], ['heist']]), ['heist'])
})

test('one seed is not a theme', () => {
  assert.deepEqual(sharedThemeKeywords([['christmas', 'holiday']]), [])
  assert.deepEqual(sharedThemeKeywords([]), [])
})

test('a keyword repeated within one seed counts once', () => {
  assert.deepEqual(sharedThemeKeywords([['a', 'a', 'a'], ['b'], ['c']]), [])
})

test('the theme is capped, ties broken by name', () => {
  const all = ['f', 'e', 'd', 'c', 'b', 'a', 'g']
  const theme = sharedThemeKeywords([all, all])
  assert.equal(theme.length, THEME_MAX_KEYWORDS)
  assert.deepEqual(theme, ['a', 'b', 'c', 'd', 'e'])
})
