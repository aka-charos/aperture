import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  chainPhase,
  currentStepIndex,
  displaySteps,
  failedCarriedOn,
  moveStep,
  stepTone,
  stoppingStep,
} from './chainView'
import type { ChainRun, ChainRunStep, ChainStep } from './types'

const step = (job: string, onFailure: ChainStep['onFailure'] = 'stop'): ChainStep => ({ job, onFailure })
const runStep = (job: string, status: ChainRunStep['status'], onFailure: ChainStep['onFailure'] = 'stop'): ChainRunStep => ({
  job,
  onFailure,
  status,
  jobId: null,
  joined: false,
  startedAt: null,
  completedAt: null,
  error: null,
})
const run = (status: ChainRun['status'], steps: ChainRunStep[]): ChainRun => ({
  id: 'r',
  trigger: 'manual',
  status,
  startedAt: '2026-12-04T03:00:00Z',
  completedAt: null,
  errorMessage: null,
  steps,
})

describe('stepTone', () => {
  it('reads a failure the chain carried on past as a warning, not an error', () => {
    assert.equal(stepTone('failed', 'stop'), 'error')
    assert.equal(stepTone('failed', 'continue'), 'warning')
    assert.equal(stepTone('completed', 'stop'), 'success')
    assert.equal(stepTone('skipped', 'stop'), 'muted')
    assert.equal(stepTone(null, 'stop'), 'muted')
  })
})

describe('displaySteps', () => {
  const steps = [step('sync-movies'), step('enrich-metadata')]

  it('shows a running chain as its run goes, whatever the saved steps now say', () => {
    const live = run('running', [runStep('sync-movies', 'completed'), runStep('enrich-mdblist', 'running')])
    assert.deepEqual(
      displaySteps({ steps, run: live }).map((s) => [s.job, s.status]),
      [
        ['sync-movies', 'completed'],
        ['enrich-mdblist', 'running'],
      ]
    )
  })

  it('shows the last outcomes only while the steps are the ones that run had', () => {
    const last = run('failed', [runStep('sync-movies', 'completed'), runStep('enrich-metadata', 'failed')])
    assert.deepEqual(displaySteps({ steps, run: last }).map((s) => s.status), ['completed', 'failed'])
    const edited = [step('sync-movies'), step('generate-movie-embeddings')]
    assert.deepEqual(displaySteps({ steps: edited, run: last }).map((s) => s.status), [null, null])
    assert.deepEqual(displaySteps({ steps, run: null }).map((s) => s.status), [null, null])
  })
})

describe('run summaries', () => {
  it('finds the step a running chain is on, working or waiting its turn', () => {
    assert.equal(currentStepIndex(run('running', [runStep('a', 'completed'), runStep('b', 'waiting')])), 1)
    assert.equal(currentStepIndex(run('completed', [runStep('a', 'completed')])), null)
    assert.equal(currentStepIndex(null), null)
  })

  it('counts carried-on failures and names the step that stopped a run', () => {
    const finished = run('failed', [
      runStep('a', 'failed', 'continue'),
      runStep('b', 'failed'),
      runStep('c', 'skipped'),
    ])
    assert.equal(failedCarriedOn(finished), 1)
    assert.equal(stoppingStep(finished)?.job, 'b')
    assert.equal(stoppingStep(run('completed', [runStep('a', 'completed')])), null)
  })
})

describe('moveStep', () => {
  it('moves one step and leaves bad indexes alone', () => {
    assert.deepEqual(moveStep(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a'])
    assert.deepEqual(moveStep(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
    assert.deepEqual(moveStep(['a', 'b'], 0, 5), ['a', 'b'])
  })
})

describe('chainPhase', () => {
  it('reads a chain asked to run, whose run is not recorded yet, as starting', () => {
    assert.equal(chainPhase({ running: false, run: null }), 'idle')
    assert.equal(chainPhase({ running: true, run: null }), 'starting')
    assert.equal(chainPhase({ running: true, run: run('completed', []) }), 'starting')
    assert.equal(chainPhase({ running: true, run: run('running', []) }), 'running')
    // A stored run left running with no live chain behind it reads as idle.
    assert.equal(chainPhase({ running: false, run: run('running', []) }), 'idle')
  })
})
