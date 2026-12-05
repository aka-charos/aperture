import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { settleRequest } from './personRefresh'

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
