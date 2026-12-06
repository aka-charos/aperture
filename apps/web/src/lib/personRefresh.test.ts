import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { settledAnswer, settleRequest } from './personRefresh'

describe('settleRequest', () => {
  it('asks again with settle=true only when the answer says refreshing', () => {
    assert.equal(
      settleRequest('/api/discover/person/Ann%20Lee/profile', { refreshing: true }),
      '/api/discover/person/Ann%20Lee/profile?settle=true'
    )
    assert.equal(settleRequest('/api/discover/person/Ann%20Lee/profile', { name: 'Ann Lee' }), null)
    assert.equal(settleRequest('/api/discover/person/Ann%20Lee/profile', { refreshing: false }), null)
    assert.equal(settleRequest('/api/discover/person/Ann%20Lee/profile', null), null)
  })

  it('adds to an existing query', () => {
    assert.equal(settleRequest('/api/x?lang=el', { refreshing: true }), '/api/x?lang=el&settle=true')
  })

  it('never asks a third time', () => {
    assert.equal(settleRequest('/api/x?settle=true', { refreshing: true }), null)
    assert.equal(settleRequest('/api/x?a=1&settle=true', { refreshing: true }), null)
  })
})

describe('settledAnswer', () => {
  it('drops the refreshing flag, so a cached answer never asks again', () => {
    const settled = settledAnswer({ name: 'Ann Lee', refreshing: true })
    assert.deepEqual(settled, { name: 'Ann Lee' })
    assert.equal(settleRequest('/api/discover/person/Ann%20Lee/profile', settled), null)
  })

  it('keeps an answer without the flag as it is', () => {
    const body = { name: 'Ann Lee' }
    assert.equal(settledAnswer(body), body)
  })
})
