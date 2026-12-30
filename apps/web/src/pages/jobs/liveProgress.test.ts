import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withProgress, withoutRun } from './liveProgress'
import type { JobProgress } from './types'

const run = (jobId: string, startedAt: string, status: JobProgress['status']): JobProgress => ({
  jobId,
  jobName: 'link-analysis-mentions',
  status,
  startedAt,
  currentStep: '',
  currentStepIndex: 0,
  totalSteps: 1,
  stepProgress: 0,
  overallProgress: 0,
  itemsProcessed: 0,
  itemsTotal: 0,
  logs: [],
})
const NAME = 'link-analysis-mentions'
const stopped = run('old', '2026-12-30T01:00:00.000Z', 'cancelled')
const restarted = run('new', '2026-12-30T01:00:02.000Z', 'running')

test("a stopped run's clean-up leaves the run started after it alone", () => {
  const live = withProgress(withProgress(new Map(), stopped, NAME), restarted, NAME)
  assert.equal(withoutRun(live, NAME, 'old').get(NAME)?.jobId, 'new')
})

test('a late message of the stopped run does not replace the new one', () => {
  const live = withProgress(new Map(), restarted, NAME)
  assert.equal(withProgress(live, stopped, NAME).get(NAME)?.jobId, 'new')
})

test('a run is shown, updated and cleared as before', () => {
  const live = withProgress(new Map(), restarted, NAME)
  const done = withProgress(live, { ...restarted, status: 'completed' }, NAME)
  assert.equal(done.get(NAME)?.status, 'completed')
  assert.equal(withoutRun(done, NAME, 'new').has(NAME), false)
  // A second job's entry is never touched.
  assert.equal(withoutRun(withProgress(done, stopped, 'other'), NAME, 'new').has('other'), true)
})
