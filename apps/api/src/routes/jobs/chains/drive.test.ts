/**
 * The chain loop on a fake job world: slots, progress records and runs that
 * finish, fail, throw or hang until cancelled. What each case pins is named in
 * its title; the rules themselves are rules.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChainFailurePolicy, JobChainRun, JobChainRunStep } from '@aperture/core/jobs'
import { driveChain, requestStop, type ChainDeps, type StepRecord } from './drive.js'
import type { LiveChain } from './live.js'

type Behaviour = 'complete' | 'fail' | 'throw' | 'hang'

class FakeJobs {
  slots = new Map<string, string>()
  records = new Map<string, StepRecord>()
  started: Array<{ job: string; jobId: string; trigger: string }> = []
  behaviour: Record<string, Behaviour> = {}
  private cancelHooks = new Map<string, () => void>()
  private next = 0

  /** A run someone else started, holding the job's slot. */
  hold(job: string, jobId: string, startedAt: Date): void {
    this.slots.set(job, jobId)
    this.records.set(jobId, { status: 'running', startedAt })
  }

  /** That run ends and gives the slot back. */
  finish(job: string, jobId: string, status: StepRecord['status'] = 'completed'): void {
    const record = this.records.get(jobId)
    if (record) {
      record.status = status
      record.completedAt = new Date()
    }
    if (this.slots.get(job) === jobId) this.slots.delete(job)
  }

  cancel(jobId: string): void {
    const record = this.records.get(jobId)
    if (record) record.status = 'cancelled'
    this.cancelHooks.get(jobId)?.()
  }

  deps(persisted: { count: number }): ChainDeps {
    return {
      slotHolder: (job) => this.slots.get(job),
      record: (jobId) => this.records.get(jobId),
      claim: (job, jobId) => {
        if (this.slots.has(job)) return false
        this.slots.set(job, jobId)
        return true
      },
      release: (job, jobId) => {
        if (this.slots.get(job) === jobId) this.slots.delete(job)
      },
      run: async (job, jobId, trigger) => {
        this.started.push({ job, jobId, trigger })
        const record: StepRecord = { status: 'running', startedAt: new Date() }
        this.records.set(jobId, record)
        const behaviour = this.behaviour[job] ?? 'complete'
        if (behaviour === 'hang') {
          await new Promise<void>((resolve) => this.cancelHooks.set(jobId, resolve))
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 1))
        if (behaviour === 'throw') {
          record.status = 'failed'
          record.error = 'boom'
          throw new Error('boom')
        }
        record.status = behaviour === 'fail' ? 'failed' : 'completed'
        if (behaviour === 'fail') record.error = 'quota spent'
        record.completedAt = new Date()
      },
      newJobId: () => `run-${++this.next}`,
      persist: async () => {
        persisted.count++
      },
      pollMs: 2,
      now: () => new Date(),
    }
  }
}

function liveChain(steps: Array<[string, ChainFailurePolicy?]>): LiveChain {
  const runSteps: JobChainRunStep[] = steps.map(([job, onFailure = 'stop']) => ({
    job,
    onFailure,
    status: 'pending',
    jobId: null,
    joined: false,
    startedAt: null,
    completedAt: null,
    error: null,
  }))
  const run: JobChainRun = {
    id: 'chain-run',
    chainId: 'chain',
    trigger: 'manual',
    status: 'running',
    steps: runSteps,
    startedAt: new Date(),
    completedAt: null,
    errorMessage: null,
  }
  return { run, stopRequested: false, current: null, wake: () => {} }
}

const statuses = (live: LiveChain) => live.run.steps.map((s) => s.status)
const waitFor = async (check: () => boolean, label: string) => {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  throw new Error(`timed out waiting for ${label}`)
}

test('steps run in order, each with the chain trigger, and the run completes', async () => {
  const jobs = new FakeJobs()
  const live = liveChain([['sync-movies'], ['enrich-metadata'], ['generate-movie-embeddings']])
  const persisted = { count: 0 }
  await driveChain(live, 'scheduled', jobs.deps(persisted))

  assert.deepEqual(statuses(live), ['completed', 'completed', 'completed'])
  assert.equal(live.run.status, 'completed')
  assert.deepEqual(
    jobs.started.map((s) => [s.job, s.trigger]),
    [
      ['sync-movies', 'scheduled'],
      ['enrich-metadata', 'scheduled'],
      ['generate-movie-embeddings', 'scheduled'],
    ]
  )
  // Every slot the chain took is given back.
  assert.equal(jobs.slots.size, 0)
  assert.ok(persisted.count >= 4, 'the row is written as the run moves')
})

test('a failed step stops the chain and the rest are skipped', async () => {
  const jobs = new FakeJobs()
  jobs.behaviour['enrich-metadata'] = 'fail'
  const live = liveChain([['sync-movies'], ['enrich-metadata'], ['generate-movie-embeddings']])
  await driveChain(live, 'manual', jobs.deps({ count: 0 }))

  assert.deepEqual(statuses(live), ['completed', 'failed', 'skipped'])
  assert.equal(live.run.status, 'failed')
  assert.equal(live.run.errorMessage, 'enrich-metadata: quota spent')
  assert.equal(jobs.started.length, 2)
})

test('a step that carries on lets the chain go on past its failure, and a throw is a failure', async () => {
  const jobs = new FakeJobs()
  jobs.behaviour['enrich-mdblist'] = 'throw'
  const live = liveChain([['enrich-mdblist', 'continue'], ['generate-movie-embeddings']])
  await driveChain(live, 'manual', jobs.deps({ count: 0 }))

  assert.deepEqual(statuses(live), ['failed', 'completed'])
  assert.equal(live.run.steps[0].error, 'boom')
  assert.equal(live.run.status, 'completed')
  assert.equal(jobs.slots.size, 0, 'the throwing step gave its slot back')
})

test('a run that started before the previous step ended is waited out, then the job runs again', async () => {
  const jobs = new FakeJobs()
  // An older run of step 2's job, started long before step 1 can end.
  jobs.hold('enrich-metadata', 'older', new Date(Date.now() - 60_000))
  const live = liveChain([['sync-movies'], ['enrich-metadata']])
  const done = driveChain(live, 'manual', jobs.deps({ count: 0 }))

  await waitFor(() => live.run.steps[1].status === 'waiting', 'step 2 to wait')
  assert.equal(jobs.started.filter((s) => s.job === 'enrich-metadata').length, 0)

  jobs.finish('enrich-metadata', 'older')
  await done

  assert.deepEqual(statuses(live), ['completed', 'completed'])
  const step = live.run.steps[1]
  assert.equal(step.joined, false)
  assert.notEqual(step.jobId, 'older')
  assert.equal(jobs.started.filter((s) => s.job === 'enrich-metadata').length, 1, 'ran afresh')
})

test('a run that started after the previous step ended stands in for the step', async () => {
  const jobs = new FakeJobs()
  // Started "later" than step 1 can end, as a run begun meanwhile would be.
  jobs.hold('enrich-metadata', 'fresh', new Date(Date.now() + 60_000))
  const live = liveChain([['sync-movies'], ['enrich-metadata']])
  const done = driveChain(live, 'manual', jobs.deps({ count: 0 }))

  await waitFor(() => live.run.steps[1].joined, 'step 2 to join')
  jobs.finish('enrich-metadata', 'fresh', 'failed')
  await done

  const step = live.run.steps[1]
  assert.equal(step.jobId, 'fresh')
  assert.equal(step.status, 'failed', "the joined run's outcome is the step's")
  assert.equal(jobs.started.filter((s) => s.job === 'enrich-metadata').length, 0, 'never ran it twice')
  assert.equal(live.run.status, 'failed')
})

test('a first step joins any run of its job already going', async () => {
  const jobs = new FakeJobs()
  jobs.hold('sync-movies', 'scheduled-run', new Date(Date.now() - 3_600_000))
  const live = liveChain([['sync-movies'], ['enrich-metadata']])
  const done = driveChain(live, 'manual', jobs.deps({ count: 0 }))

  await waitFor(() => live.run.steps[0].joined, 'step 1 to join')
  jobs.finish('sync-movies', 'scheduled-run')
  await done
  assert.deepEqual(statuses(live), ['completed', 'completed'])
  assert.deepEqual(jobs.started.map((s) => s.job), ['enrich-metadata'])
})

test('Stop while a step waits ends the chain at once, with the rest skipped', async () => {
  const jobs = new FakeJobs()
  jobs.hold('enrich-metadata', 'older', new Date(Date.now() - 60_000))
  const live = liveChain([['sync-movies'], ['enrich-metadata'], ['generate-movie-embeddings']])
  const done = driveChain(live, 'manual', { ...jobs.deps({ count: 0 }), pollMs: 60_000 })

  await waitFor(() => live.run.steps[1].status === 'waiting', 'step 2 to wait')
  const cancelled: string[] = []
  requestStop(live, (jobId) => cancelled.push(jobId))
  await done

  assert.deepEqual(statuses(live), ['completed', 'skipped', 'skipped'])
  assert.equal(live.run.status, 'cancelled')
  assert.deepEqual(cancelled, [], 'a run the chain did not start is never cancelled')
  assert.equal(jobs.slots.get('enrich-metadata'), 'older')
})

test('Stop cancels the step the chain started, and the chain ends cancelled', async () => {
  const jobs = new FakeJobs()
  jobs.behaviour['enrich-metadata'] = 'hang'
  const live = liveChain([['enrich-metadata'], ['generate-movie-embeddings']])
  const done = driveChain(live, 'manual', jobs.deps({ count: 0 }))

  await waitFor(() => live.run.steps[0].status === 'running', 'step 1 to run')
  requestStop(live, (jobId) => jobs.cancel(jobId))
  await done

  assert.deepEqual(statuses(live), ['cancelled', 'skipped'])
  assert.equal(live.run.status, 'cancelled')
  assert.equal(jobs.slots.size, 0)
})

test('Stop while following a joined run leaves that run alone', async () => {
  const jobs = new FakeJobs()
  jobs.hold('sync-movies', 'theirs', new Date())
  const live = liveChain([['sync-movies']])
  const done = driveChain(live, 'manual', { ...jobs.deps({ count: 0 }), pollMs: 60_000 })

  await waitFor(() => live.run.steps[0].joined, 'step 1 to join')
  const cancelled: string[] = []
  requestStop(live, (jobId) => cancelled.push(jobId))
  await done

  assert.deepEqual(cancelled, [])
  assert.equal(live.run.status, 'cancelled')
  assert.equal(jobs.records.get('theirs')?.status, 'running')
})
