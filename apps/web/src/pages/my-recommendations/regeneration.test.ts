import test from 'node:test'
import assert from 'node:assert/strict'
import { pollStep, regenerationPath, REGENERATION_GIVE_UP_MS } from './regeneration'

const STARTED = '2026-12-04T10:00:00.000Z'
const FINISHED = '2026-12-04T10:03:00.000Z'

test('a running answer keeps the page asking', () => {
  assert.deepEqual(pollStep({ status: 'running', startedAt: STARTED }, 60_000), { next: 'wait' })
})

test('done and failed end the poll with what the run said', () => {
  assert.deepEqual(
    pollStep({ status: 'done', startedAt: STARTED, finishedAt: FINISHED, runId: 'r', count: 25 }, 1),
    { next: 'done', count: 25 }
  )
  assert.deepEqual(
    pollStep({ status: 'failed', startedAt: STARTED, finishedAt: FINISHED, error: 'No watch history' }, 1),
    { next: 'failed', error: 'No watch history' }
  )
})

test('a failed poll says nothing about the run: keep asking until the give-up time', () => {
  assert.deepEqual(pollStep(null, 1_000), { next: 'wait' })
  assert.deepEqual(pollStep(null, REGENERATION_GIVE_UP_MS + 1), { next: 'lost' })
  assert.deepEqual(pollStep({ status: 'running', startedAt: STARTED }, REGENERATION_GIVE_UP_MS + 1), {
    next: 'lost',
  })
})

test('idle while following means the server forgot the run (a restart)', () => {
  assert.deepEqual(pollStep({ status: 'idle' }, 10_000), { next: 'lost' })
})

test('each media type polls its own route', () => {
  assert.equal(regenerationPath('u1', 'movies'), '/api/recommendations/u1/regenerate')
  assert.equal(regenerationPath('u1', 'series'), '/api/recommendations/u1/series/regenerate')
})
