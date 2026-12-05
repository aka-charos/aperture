import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  PERSON_DATA_MAX_AGE_MS,
  PERSON_VIEW_RECHECK_MS,
  answerAgeMs,
  cachedAnswerUse,
  personDataDue,
  type PersonCacheState,
} from './personCachePolicy.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 6)
const ago = (days: number) => new Date(NOW - days * DAY)

describe('cachedAnswerUse', () => {
  it('waits for TMDb only when nothing is stored', () => {
    assert.deepEqual(cachedAnswerUse(null, 'view'), { use: 'fetch' })
    assert.deepEqual(cachedAnswerUse(null, 'due'), { use: 'fetch' })
  })

  it('serves a viewed person from the cache, checking again behind it once a week', () => {
    assert.deepEqual(cachedAnswerUse(0, 'view'), { use: 'stored', recheck: false })
    assert.deepEqual(cachedAnswerUse(PERSON_VIEW_RECHECK_MS - 1, 'view'), { use: 'stored', recheck: false })
    assert.deepEqual(cachedAnswerUse(PERSON_VIEW_RECHECK_MS, 'view'), { use: 'stored', recheck: true })
    // Even a very old answer is served first: a view never waits on TMDb for it.
    assert.deepEqual(cachedAnswerUse(400 * DAY, 'view'), { use: 'stored', recheck: true })
  })

  it('has the refresh job wait for TMDb only past the maximum age', () => {
    assert.deepEqual(cachedAnswerUse(PERSON_DATA_MAX_AGE_MS - 1, 'due'), { use: 'stored', recheck: false })
    assert.deepEqual(cachedAnswerUse(PERSON_DATA_MAX_AGE_MS, 'due'), { use: 'fetch' })
  })

  it('keeps the view check well inside the job maximum', () => {
    assert.ok(PERSON_VIEW_RECHECK_MS < PERSON_DATA_MAX_AGE_MS)
  })
})

describe('answerAgeMs', () => {
  it('reads null and unparseable times as nothing stored', () => {
    assert.equal(answerAgeMs(null, NOW), null)
    assert.equal(answerAgeMs('not a date', NOW), null)
    assert.equal(answerAgeMs(ago(2), NOW), 2 * DAY)
  })

  it('never reads a clock skew as a negative age', () => {
    assert.equal(answerAgeMs(new Date(NOW + DAY), NOW), 0)
  })
})

describe('personDataDue', () => {
  const found: PersonCacheState = {
    stored: true,
    notFound: false,
    tmdbPersonId: 42,
    searchedAt: ago(200),
    creditsCachedAt: ago(10),
    detailsCachedAt: ago(10),
  }

  it('is due for a person never looked up', () => {
    assert.equal(
      personDataDue(
        { stored: false, notFound: false, tmdbPersonId: null, searchedAt: null, creditsCachedAt: null, detailsCachedAt: null },
        NOW
      ),
      true
    )
  })

  it('is not due while every stored answer is younger than the maximum', () => {
    assert.equal(personDataDue(found, NOW), false)
  })

  it('does not re-ask a found name search, however old', () => {
    // The person id is kept; re-searching could land on a namesake.
    assert.equal(personDataDue({ ...found, searchedAt: ago(1000) }, NOW), false)
  })

  it('is due when the credits are missing or past the maximum', () => {
    assert.equal(personDataDue({ ...found, creditsCachedAt: null }, NOW), true)
    assert.equal(personDataDue({ ...found, creditsCachedAt: ago(90) }, NOW), true)
  })

  it('is due when stored details are past the maximum, never for details never needed', () => {
    assert.equal(personDataDue({ ...found, detailsCachedAt: ago(91) }, NOW), true)
    assert.equal(personDataDue({ ...found, detailsCachedAt: null }, NOW), false)
  })

  it('asks again about "nobody by this name" past the maximum', () => {
    const missing = { ...found, notFound: true, tmdbPersonId: null, creditsCachedAt: null, detailsCachedAt: null }
    assert.equal(personDataDue({ ...missing, searchedAt: ago(30) }, NOW), false)
    assert.equal(personDataDue({ ...missing, searchedAt: ago(90) }, NOW), true)
  })
})
