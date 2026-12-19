import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAdminSurfacePath } from '../i18n/audience'
import { adminDate, adminDateTime, adminTime } from './adminFormat'

const SRC = fileURLToPath(new URL('..', import.meta.url))

/** The narrow space newer ICU data puts before AM/PM, so the test reads plainly. */
const plain = (text: string) => text.replace(/\u202f/g, ' ')

test('an admin date spells its month, so day and month cannot be swapped', () => {
  const moment = new Date(2026, 11, 5, 15, 30, 5)
  assert.equal(plain(adminDateTime(moment)), 'Dec 5, 2026, 3:30 PM')
  assert.equal(adminDate(moment), 'Dec 5, 2026')
  assert.equal(plain(adminTime(moment)), '3:30 PM')
  assert.equal(plain(adminTime(moment, 'seconds')), '3:30:05 PM')
  assert.equal(adminDateTime(moment.toISOString()), adminDateTime(moment), 'as the API sends it')
})

/** Formatting calls an admin surface must not make, with what to write instead. */
function formatProblems(source: string): string[] {
  const found: string[] = []
  for (const { 0: call } of source.matchAll(/\.toLocale(?:Date|Time)String\(/g)) {
    found.push(`${call}…) → adminDate / adminTime`)
  }
  for (const { 0: call } of source.matchAll(/\bnew Date\((?:[^()]|\([^()]*\))*\)\.toLocaleString\(/g)) {
    found.push(`${call}…) → adminDateTime`)
  }
  // `i18n.language` is English inside EnglishOnly, so a number may name either.
  for (const { 0: call } of source.matchAll(/\.toLocaleString\((?!ADMIN_LOCALE\b|i18n\.language\b)[^)]*/g)) {
    found.push(`${call}) → toLocaleString(ADMIN_LOCALE)`)
  }
  for (const { 0: call } of source.matchAll(/\bIntl\.\w+Format\(\s*(?:\)|undefined\b|\[\])/g)) {
    found.push(`${call} → name the language`)
  }
  return found
}

test('the scan sees each way of following the browser instead', () => {
  assert.equal(formatProblems('run.count.toLocaleString()').length, 1)
  assert.equal(formatProblems('run.count.toLocaleString(undefined, { notation: "compact" })').length, 1)
  assert.equal(formatProblems('date.toLocaleDateString()').length, 1)
  assert.equal(formatProblems('date.toLocaleTimeString([], {})').length, 1)
  assert.equal(formatProblems('new Date(run.at).toLocaleString(ADMIN_LOCALE)').length, 1)
  assert.equal(formatProblems('new Intl.NumberFormat().format(3)').length, 1)
  assert.deepEqual(formatProblems('run.count.toLocaleString(ADMIN_LOCALE)'), [])
  assert.deepEqual(formatProblems('run.count.toLocaleString(i18n.language)'), [])
  assert.deepEqual(formatProblems("new Intl.RelativeTimeFormat(i18n.language, {})"), [])
})

test('every admin surface formats its dates and numbers in English', () => {
  const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.'))
    .map((entry) => relative(SRC, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter(isAdminSurfacePath)
  assert.ok(files.length > 150, `only ${files.length} admin files found`)

  const problems = files.flatMap((file) =>
    formatProblems(readFileSync(join(SRC, file), 'utf8')).map((problem) => `${file}: ${problem}`)
  )
  assert.deepEqual(problems, [])
})
