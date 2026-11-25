import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatFileSize, subtitleLanguageName } from './fileInfo'

test('sizes step by 1024, one decimal from gigabytes up, never in bytes', () => {
  assert.equal(formatFileSize(500, 'en'), '0.5 kB')
  assert.equal(formatFileSize(20 * 1024, 'en'), '20 kB')
  assert.equal(formatFileSize(1536 * 1024, 'en'), '2 MB')
  assert.equal(formatFileSize(4.25 * 1024 ** 3, 'en'), '4.3 GB')
  assert.equal(formatFileSize(2 * 1024 ** 4, 'en'), '2 TB')
})

test('a language is named by the browser, in the viewer’s language', () => {
  assert.equal(subtitleLanguageName({ language: 'en' }, 'en'), 'English')
  assert.equal(subtitleLanguageName({ language: 'el' }, 'en'), 'Greek')
  assert.equal(subtitleLanguageName({ language: 'el' }, 'el'), 'Ελληνικά')
  assert.equal(subtitleLanguageName({ language: 'swe' }, 'en'), 'Swedish')
})

test('an unknown code falls back to the server’s words, then the code; no language is null', () => {
  assert.equal(subtitleLanguageName({ language: 'qqq', label: 'Klingon' }, 'en'), 'Klingon')
  assert.equal(subtitleLanguageName({ language: 'qqq' }, 'en'), 'QQQ')
  assert.equal(subtitleLanguageName({ label: 'Commentary' }, 'en'), 'Commentary')
  assert.equal(subtitleLanguageName({}, 'en'), null)
})
