import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  REGENERATION_RESULT_TTL_MS,
  Regenerations,
  regenerationKey,
  type RegenerationOutcome,
} from './regenerations.js'

const USER = '11111111-1111-1111-1111-111111111111'
const describeErr = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error')

/** A work promise the test resolves or rejects by hand. */
function deferred() {
  let resolve!: (outcome: RegenerationOutcome) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<RegenerationOutcome>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function clock(start = Date.parse('2026-12-04T10:00:00Z')) {
  let t = start
  return { now: () => t, advance: (ms: number) => (t += ms) }
}

describe('Regenerations', () => {
  it('reports running at once, then done with the run and its count', async () => {
    const c = clock()
    const runs = new Regenerations(REGENERATION_RESULT_TTL_MS, c.now)
    const key = regenerationKey(USER, 'movie')
    const work = deferred()

    const started = runs.start(key, () => work.promise, describeErr)
    assert.equal(started.joined, false)
    assert.equal(started.state.status, 'running')
    assert.equal(runs.get(key).status, 'running')

    c.advance(90_000)
    work.resolve({ runId: 'run-1', count: 25, failure: null })
    const settled = await started.settled
    assert.equal(settled.status, 'done')
    assert.deepEqual(runs.get(key), {
      status: 'done',
      startedAt: '2026-12-04T10:00:00.000Z',
      finishedAt: '2026-12-04T10:01:30.000Z',
      runId: 'run-1',
      count: 25,
    })
  })

  it('a second start while one runs joins it rather than running the pipeline again', async () => {
    const runs = new Regenerations()
    const key = regenerationKey(USER, 'movie')
    const work = deferred()
    let calls = 0
    const first = runs.start(key, () => (calls++, work.promise), describeErr)
    const second = runs.start(key, () => (calls++, work.promise), describeErr)

    assert.equal(second.joined, true)
    assert.equal(second.settled, first.settled)
    work.resolve({ runId: 'run-1', count: 3, failure: null })
    await first.settled
    assert.equal(calls, 1)
  })

  it('a run that stored no list is a failure with its stored reason, not "0 new picks"', async () => {
    const runs = new Regenerations()
    const key = regenerationKey(USER, 'series')
    const started = runs.start(
      key,
      async () => ({ runId: 'run-2', count: 0, failure: 'No watch history for this user' }),
      describeErr
    )
    const settled = await started.settled
    assert.equal(settled.status, 'failed')
    assert.equal(settled.status === 'failed' && settled.error, 'No watch history for this user')
  })

  it('a thrown error becomes a failed state; nothing rejects unhandled', async () => {
    const runs = new Regenerations()
    const key = regenerationKey(USER, 'movie')
    const thrownLater = runs.start(key, async () => {
      throw new Error('This account has no movie library to recommend from')
    }, describeErr)
    const s1 = await thrownLater.settled
    assert.equal(s1.status === 'failed' && s1.error, 'This account has no movie library to recommend from')

    // Thrown synchronously, before any promise exists.
    const thrownNow = runs.start(key, () => {
      throw new Error('boom')
    }, describeErr)
    const s2 = await thrownNow.settled
    assert.equal(s2.status === 'failed' && s2.error, 'boom')

    // And a describer that itself throws still leaves a reason.
    const badDescribe = runs.start(key, async () => {
      throw new Error('x')
    }, () => {
      throw new Error('describe failed')
    })
    const s3 = await badDescribe.settled
    assert.equal(s3.status === 'failed' && s3.error, 'Unknown error')
  })

  it('a finished state is kept for the TTL, then reads as idle', async () => {
    const c = clock()
    const runs = new Regenerations(1_000, c.now)
    const key = regenerationKey(USER, 'movie')
    await runs.start(key, async () => ({ runId: 'r', count: 1, failure: null }), describeErr).settled

    c.advance(1_000)
    assert.equal(runs.get(key).status, 'done')
    c.advance(1)
    assert.deepEqual(runs.get(key), { status: 'idle' })
  })

  it('a start after a finished run starts a new one', async () => {
    const runs = new Regenerations()
    const key = regenerationKey(USER, 'movie')
    await runs.start(key, async () => ({ runId: 'r1', count: 1, failure: null }), describeErr).settled
    const again = runs.start(key, async () => ({ runId: 'r2', count: 2, failure: null }), describeErr)
    assert.equal(again.joined, false)
    assert.equal(runs.get(key).status, 'running')
    const settled = await again.settled
    assert.equal(settled.status === 'done' && settled.runId, 'r2')
  })

  it('movies and series of one person, and two people, are separate runs', () => {
    const runs = new Regenerations()
    const work = deferred()
    runs.start(regenerationKey(USER, 'movie'), () => work.promise, describeErr)
    assert.equal(runs.get(regenerationKey(USER, 'series')).status, 'idle')
    assert.equal(runs.get(regenerationKey('22222222-2222-2222-2222-222222222222', 'movie')).status, 'idle')
    assert.notEqual(regenerationKey(USER, 'movie'), regenerationKey(USER, 'series'))
    work.resolve({ runId: 'r', count: 1, failure: null })
  })
})
