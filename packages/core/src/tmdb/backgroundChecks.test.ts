import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createBackgroundChecks } from './backgroundChecks.js'

/** A promise the test resolves or rejects by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('createBackgroundChecks', () => {
  it('runs one check per person and part at a time, and reports it running until it ends', async () => {
    const checks = createBackgroundChecks({ backoffMs: 1000, maxRemembered: 10 })
    const work = deferred<boolean>()
    let runs = 0
    const run = () => {
      runs += 1
      return work.promise
    }
    checks.start('ann lee', 'credits', run)
    checks.start('ann lee', 'credits', run)
    assert.equal(runs, 1)
    assert.equal(checks.running('ann lee'), true)
    assert.equal(checks.running('bo lee'), false)

    work.resolve(true)
    await tick()
    assert.equal(checks.running('ann lee'), false)
    checks.start('ann lee', 'credits', run)
    assert.equal(runs, 2, 'a finished, answered check does not block the next')
  })

  it('runs different parts of one person side by side', () => {
    const checks = createBackgroundChecks({ backoffMs: 1000, maxRemembered: 10 })
    let runs = 0
    const run = () => {
      runs += 1
      return new Promise<boolean>(() => undefined)
    }
    checks.start('ann lee', 'credits', run)
    checks.start('ann lee', 'details', run)
    assert.equal(runs, 2)
  })

  it('backs off after a failed or unanswered check, then tries again', async () => {
    let clock = 0
    const errors: string[] = []
    const checks = createBackgroundChecks({
      backoffMs: 100,
      maxRemembered: 10,
      now: () => clock,
      onError: (_err, person, part) => errors.push(`${person}/${part}`),
    })
    let runs = 0
    checks.start('ann lee', 'search', async () => {
      runs += 1
      throw new Error('TMDb down')
    })
    await tick()
    assert.deepEqual(errors, ['ann lee/search'])
    assert.equal(checks.running('ann lee'), false)

    checks.start('ann lee', 'search', async () => {
      runs += 1
      return false
    })
    assert.equal(runs, 1, 'within the backoff nothing starts')

    clock = 100
    checks.start('ann lee', 'search', async () => {
      runs += 1
      return false
    })
    await tick()
    assert.equal(runs, 2)
    clock = 150
    checks.start('ann lee', 'search', async () => {
      runs += 1
      return true
    })
    assert.equal(runs, 2, 'an unanswered check backs off too')
  })

  it('treats a run that throws synchronously as a failure, never throwing itself', () => {
    const errors: unknown[] = []
    const checks = createBackgroundChecks({ backoffMs: 100, maxRemembered: 10, onError: (err) => errors.push(err) })
    assert.doesNotThrow(() =>
      checks.start('ann lee', 'search', () => {
        throw new Error('boom')
      })
    )
    assert.equal(errors.length, 1)
    assert.equal(checks.running('ann lee'), false)
  })

  it('forgets the oldest failure first when full, keeping the rest backing off', async () => {
    let clock = 0
    const checks = createBackgroundChecks({ backoffMs: 1000, maxRemembered: 2, now: () => clock })
    for (const person of ['a', 'b', 'c']) {
      checks.start(person, 'search', async () => false)
      await tick()
      clock += 1
    }
    let runs = 0
    const run = async () => {
      runs += 1
      return true
    }
    checks.start('a', 'search', run)
    assert.equal(runs, 1, 'the oldest failure was forgotten')
    checks.start('b', 'search', run)
    checks.start('c', 'search', run)
    assert.equal(runs, 1, 'the newer failures still back off')
  })

  it('settle waits for the running checks, and at most the timeout', async () => {
    const checks = createBackgroundChecks({ backoffMs: 1000, maxRemembered: 10 })
    await checks.settle('nobody', 10) // nothing running: returns at once

    const work = deferred<boolean>()
    checks.start('ann lee', 'details', () => work.promise)
    let settled = false
    const waiting = checks.settle('ann lee', 5_000).then(() => {
      settled = true
    })
    await tick()
    assert.equal(settled, false)
    work.resolve(true)
    await waiting
    assert.equal(settled, true)

    checks.start('bo lee', 'details', () => new Promise<boolean>(() => undefined))
    const started = Date.now()
    await checks.settle('bo lee', 20)
    assert.ok(Date.now() - started < 1_000, 'a check that never ends does not hold the read')
  })
})
