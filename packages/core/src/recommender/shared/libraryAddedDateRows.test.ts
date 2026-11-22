import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addedDateOrNull, planAddedDatesWrite } from './libraryAddedDateRows.js'

test('server dates parse, placeholders and junk are no date', () => {
  // Emby and Jellyfin send seven fractional digits.
  assert.equal(addedDateOrNull('2023-05-01T12:34:56.1234567Z'), '2023-05-01T12:34:56.123Z')
  assert.equal(addedDateOrNull('2023-05-01T12:34:56.0000000+00:00'), '2023-05-01T12:34:56.000Z')
  assert.equal(addedDateOrNull('0001-01-01T00:00:00.0000000Z'), null)
  assert.equal(addedDateOrNull('not a date'), null)
  assert.equal(addedDateOrNull(''), null)
  assert.equal(addedDateOrNull(null), null)
  assert.equal(addedDateOrNull(undefined), null)
})

test('movies write only the added date, and a blank keeps the stored one', () => {
  const plan = planAddedDatesWrite('movies', [
    { providerItemId: 'a', dateAdded: '2024-01-02T00:00:00Z' },
    { providerItemId: 'b' },
    { providerItemId: 'c', dateAdded: '0001-01-01T00:00:00Z' },
  ])
  assert.ok(plan)
  assert.deepEqual(plan.params, [['a'], ['2024-01-02T00:00:00.000Z']])
  assert.match(plan.sql, /date_added = COALESCE\(data\.date_added, movies\.date_added\)/)
  assert.doesNotMatch(plan.sql, /path/)
  assert.match(plan.sql, /movies\.date_added IS DISTINCT FROM data\.date_added/)
})

test('nothing to write is no statement', () => {
  assert.equal(planAddedDatesWrite('movies', [{ providerItemId: 'a' }]), null)
  assert.equal(planAddedDatesWrite('series', []), null)
})

test('series write both dates kept, and the path as sent (a blank clears it, like movies.path)', () => {
  const plan = planAddedDatesWrite('series', [
    {
      providerItemId: 's1',
      dateAdded: '2019-03-01T00:00:00Z',
      lastMediaAdded: '2026-11-20T08:00:00Z',
      path: '/tv/Show',
    },
    { providerItemId: 's2', path: '  ' },
  ])
  assert.ok(plan)
  assert.deepEqual(plan.params, [
    ['s1', 's2'],
    ['2019-03-01T00:00:00.000Z', null],
    ['2026-11-20T08:00:00.000Z', null],
    ['/tv/Show', null],
  ])
  assert.match(plan.sql, /date_added = COALESCE\(data\.date_added, series\.date_added\)/)
  assert.match(
    plan.sql,
    /last_media_added_at = COALESCE\(data\.last_media_added_at, series\.last_media_added_at\)/
  )
  assert.match(plan.sql, /path = data\.path/)
  assert.match(plan.sql, /series\.path IS DISTINCT FROM data\.path/)
  assert.match(plan.sql, /unnest\(\$1::text\[\], \$2::timestamptz\[\], \$3::timestamptz\[\], \$4::text\[\]\)/)
})
