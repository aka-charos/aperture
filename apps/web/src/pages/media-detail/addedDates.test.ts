import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addedDateLines } from './addedDates'

test('a new season shows as Updated; Added stays when the show arrived', () => {
  const lines = addedDateLines('2019-03-01T12:00:00Z', '2026-11-20T12:00:00Z', 'en-US')
  assert.equal(lines.added, 'March 1, 2019')
  assert.equal(lines.updated, 'November 20, 2026')
})

test('episodes that arrived the same day as the show are no update', () => {
  const lines = addedDateLines('2026-11-20T10:00:00Z', '2026-11-20T11:00:00Z', 'en-US')
  assert.equal(lines.updated, null)
})

test('an earlier last-added date than Added is no update', () => {
  assert.equal(addedDateLines('2026-11-20T12:00:00Z', '2020-01-01T12:00:00Z', 'en-US').updated, null)
})

test('missing or unreadable dates show nothing', () => {
  assert.deepEqual(addedDateLines(null, undefined, 'en-US'), { added: null, updated: null })
  assert.deepEqual(addedDateLines('nope', 'nope', 'en-US'), { added: null, updated: null })
})

test('Updated alone still shows when Added was never read', () => {
  assert.equal(addedDateLines(null, '2026-11-20T12:00:00Z', 'en-US').updated, 'November 20, 2026')
})
