import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAIN_TEMPLATES,
  JOB_FEEDS,
  MAX_CHAIN_STEPS,
  afterStep,
  chainOrderAdvice,
  chainProblem,
  chainRunStatus,
  normalizeChainSchedule,
  onlySwitchesScheduleOff,
  scheduleFieldsWithoutType,
  stepOutcome,
  stepStart,
} from './rules.js'
import { scheduleInputError } from '../scheduleInput.js'
import { jobDefinitions } from '../definitions.js'

const step = (job: string, onFailure: 'stop' | 'continue' = 'stop') => ({ job, onFailure })

test('a chain needs a name, a step, at most the step limit, and known jobs once each', () => {
  const ok = { name: 'Nightly', steps: [step('sync-movies'), step('enrich-metadata')], scheduleType: 'daily' as const }
  assert.equal(chainProblem(ok, jobDefinitions), null)
  assert.equal(chainProblem({ ...ok, name: '   ' }, jobDefinitions)?.code, 'nameRequired')
  assert.equal(chainProblem({ ...ok, name: 'x'.repeat(81) }, jobDefinitions)?.code, 'nameTooLong')
  assert.equal(chainProblem({ ...ok, steps: [] }, jobDefinitions)?.code, 'noSteps')
  const tooMany = jobDefinitions.slice(0, MAX_CHAIN_STEPS + 1).map((d) => step(d.name))
  assert.equal(chainProblem({ ...ok, scheduleType: 'manual', steps: tooMany }, jobDefinitions)?.code, 'tooManySteps')

  const unknown = chainProblem({ ...ok, steps: [step('sync-everything')] }, jobDefinitions)
  assert.deepEqual([unknown?.code, unknown?.job], ['unknownJob', 'sync-everything'])

  const twice = chainProblem({ ...ok, steps: [step('sync-movies'), step('sync-movies')] }, jobDefinitions)
  assert.deepEqual([twice?.code, twice?.job], ['duplicateStep', 'sync-movies'])
})

test('a manual-only job may be in a manual chain but never in a scheduled one', () => {
  const steps = [step('sync-movies'), step('full-reset-movie-recommendations')]
  assert.equal(chainProblem({ name: 'Reset', steps, scheduleType: 'manual' }, jobDefinitions), null)
  for (const scheduleType of ['daily', 'weekly', 'biweekly', 'interval'] as const) {
    const problem = chainProblem({ name: 'Reset', steps, scheduleType }, jobDefinitions)
    assert.deepEqual([problem?.code, problem?.job], ['manualOnlyScheduled', 'full-reset-movie-recommendations'])
  }
})

test('a free slot is claimed; nothing else ever is', () => {
  for (const trigger of ['scheduled', 'manual'] as const) {
    assert.equal(stepStart(null, null, trigger), 'claim')
    assert.equal(stepStart(null, new Date(), trigger), 'claim')
  }
})

test('a run in flight stands for the step only when it started after the step before it ended', () => {
  const previousEnded = new Date('2026-12-04T03:10:00Z')
  const before = new Date('2026-12-04T03:05:00Z')
  const after = new Date('2026-12-04T03:12:00Z')
  const run = { status: 'running' as const, trigger: 'manual' as const }

  for (const chain of ['scheduled', 'manual'] as const) {
    // The first step follows nothing, so any live run will do.
    assert.equal(stepStart({ ...run, startedAt: before }, null, chain), 'join', chain)
    // Started before the previous step ended: it may have missed what that step wrote.
    assert.equal(stepStart({ ...run, startedAt: before }, previousEnded, chain), 'wait', chain)
    assert.equal(stepStart({ ...run, startedAt: after }, previousEnded, chain), 'join', chain)
    assert.equal(stepStart({ ...run, startedAt: previousEnded }, previousEnded, chain), 'join', chain)
    // Queued behind another media-server job: its work has not started, so it will be after.
    assert.equal(stepStart({ ...run, startedAt: before, queued: true }, previousEnded, chain), 'join', chain)
  }
})

test('a chain someone started joins only a run someone started; a scheduled chain joins either', () => {
  const after = new Date('2026-12-04T03:12:00Z')
  const previousEnded = new Date('2026-12-04T03:10:00Z')
  // A scheduled run may skip users the activity gate thinks unchanged, which
  // Run now promises to do: waited out, then run again as manual.
  assert.equal(stepStart({ startedAt: after, status: 'running', trigger: 'scheduled' }, previousEnded, 'manual'), 'wait')
  assert.equal(stepStart({ startedAt: after, status: 'running', trigger: 'scheduled' }, null, 'manual'), 'wait')
  // Unknown is treated as scheduled: never assume the run did the work.
  assert.equal(stepStart({ startedAt: after, status: 'running' }, null, 'manual'), 'wait')
  assert.equal(stepStart({ startedAt: after, status: 'running', trigger: 'manual' }, null, 'manual'), 'join')
  for (const trigger of ['scheduled', 'manual', undefined] as const) {
    assert.equal(stepStart({ startedAt: after, status: 'running', trigger }, previousEnded, 'scheduled'), 'join')
  }
})

test('a run winding down stands for nothing: the step waits for its slot', () => {
  const after = new Date('2026-12-04T03:12:00Z')
  for (const status of ['cancelled', 'failed', 'completed'] as const) {
    assert.equal(stepStart({ startedAt: after, status, trigger: 'manual' }, null, 'manual'), 'wait', status)
  }
})

test('a step ends as its run did, and a throw is a failure whatever the record says', () => {
  assert.equal(stepOutcome('completed', false), 'completed')
  assert.equal(stepOutcome(undefined, false), 'completed')
  assert.equal(stepOutcome('failed', false), 'failed')
  assert.equal(stepOutcome('completed', true), 'failed')
  assert.equal(stepOutcome('cancelled', false), 'cancelled')
})

test('a failure stops the chain unless the step carries on; a cancel always stops it', () => {
  assert.equal(afterStep('completed', 'stop'), 'next')
  assert.equal(afterStep('failed', 'stop'), 'stop')
  assert.equal(afterStep('failed', 'continue'), 'next')
  assert.equal(afterStep('cancelled', 'continue'), 'stop')
})

test('a run is cancelled when stopped, failed when a stopping step failed, else completed', () => {
  const done = { status: 'completed' as const, onFailure: 'stop' as const }
  const skipped = { status: 'skipped' as const, onFailure: 'stop' as const }
  assert.equal(chainRunStatus([done, done], false), 'completed')
  assert.equal(chainRunStatus([done, skipped], true), 'cancelled')
  assert.equal(chainRunStatus([{ status: 'cancelled', onFailure: 'continue' }, skipped], false), 'cancelled')
  assert.equal(chainRunStatus([{ status: 'failed', onFailure: 'stop' }, skipped], false), 'failed')
  // A carry-on step that failed leaves the run completed; the step shows it.
  assert.equal(chainRunStatus([{ status: 'failed', onFailure: 'continue' }, done], false), 'completed')
})

test('advice names a step placed before a job whose output it reads', () => {
  assert.deepEqual(chainOrderAdvice(['sync-movies', 'enrich-metadata', 'generate-movie-embeddings']), [])
  assert.deepEqual(chainOrderAdvice(['generate-movie-embeddings', 'sync-movies', 'enrich-metadata']), [
    { job: 'generate-movie-embeddings', readsFrom: ['sync-movies', 'enrich-metadata'] },
  ])
  // Unrelated jobs in any order say nothing.
  assert.deepEqual(chainOrderAdvice(['backup-database', 'sync-movies']), [])
})

test('every job the feeds table and the templates name is in the catalogue', () => {
  const names = new Set(jobDefinitions.map((d) => d.name))
  for (const [writer, reader] of JOB_FEEDS) {
    assert.ok(names.has(writer), writer)
    assert.ok(names.has(reader), reader)
  }
  for (const template of CHAIN_TEMPLATES) {
    assert.equal(
      chainProblem({ name: template.id, steps: template.steps, scheduleType: 'daily' }, jobDefinitions),
      null,
      template.id
    )
    assert.deepEqual(chainOrderAdvice(template.steps.map((s) => s.job)), [], template.id)
  }
})

test('a stored schedule keeps only the fields its type reads', () => {
  const base = {
    scheduleHour: 3,
    scheduleMinute: 15,
    scheduleDaysOfWeek: [5, 1, 1],
    scheduleIntervalHours: 6,
    scheduleIntervalMinutes: null,
  }
  assert.deepEqual(normalizeChainSchedule({ ...base, scheduleType: 'manual' }), {
    scheduleType: 'manual',
    scheduleHour: null,
    scheduleMinute: null,
    scheduleDaysOfWeek: null,
    scheduleIntervalHours: null,
    scheduleIntervalMinutes: null,
  })
  assert.deepEqual(normalizeChainSchedule({ ...base, scheduleType: 'daily' }), {
    scheduleType: 'daily',
    scheduleHour: 3,
    scheduleMinute: 15,
    scheduleDaysOfWeek: null,
    scheduleIntervalHours: null,
    scheduleIntervalMinutes: null,
  })
  assert.deepEqual(normalizeChainSchedule({ ...base, scheduleType: 'weekly' }).scheduleDaysOfWeek, [1, 5])
  assert.deepEqual(normalizeChainSchedule({ ...base, scheduleType: 'biweekly' }).scheduleDaysOfWeek, [1])
  const interval = normalizeChainSchedule({ ...base, scheduleType: 'interval' })
  assert.deepEqual([interval.scheduleHour, interval.scheduleMinute, interval.scheduleIntervalHours], [null, 15, 6])
  const quarter = normalizeChainSchedule({ ...base, scheduleType: 'interval', scheduleIntervalMinutes: 15 })
  assert.deepEqual([quarter.scheduleMinute, quarter.scheduleIntervalHours, quarter.scheduleIntervalMinutes], [null, null, 15])
})

test('a schedule the job dialog could not send is refused, for jobs and chains alike', () => {
  assert.equal(scheduleInputError({ scheduleType: 'daily', scheduleHour: 3, scheduleMinute: 0 }), null)
  assert.match(scheduleInputError({ scheduleHour: 24 }) ?? '', /Hour/)
  assert.match(scheduleInputError({ scheduleMinute: 60 }) ?? '', /Minute/)
  assert.match(scheduleInputError({ scheduleDaysOfWeek: [7] }) ?? '', /Days of week/)
  assert.match(scheduleInputError({ scheduleType: 'weekly', scheduleDaysOfWeek: [] }) ?? '', /at least one day/)
  assert.match(scheduleInputError({ scheduleIntervalHours: 5 }) ?? '', /Interval hours/)
  assert.match(scheduleInputError({ scheduleType: 'interval' }) ?? '', /require/)
  assert.match(
    scheduleInputError({ scheduleType: 'interval', scheduleIntervalHours: 1, scheduleIntervalMinutes: 15 }) ?? '',
    /not both/
  )
})

test('schedule fields without a type are refused, never dropped', () => {
  assert.equal(scheduleFieldsWithoutType({ scheduleHour: 5 }), true)
  assert.equal(scheduleFieldsWithoutType({ scheduleMinute: 0 }), true)
  assert.equal(scheduleFieldsWithoutType({ scheduleType: 'daily', scheduleHour: 5 }), false)
  assert.equal(scheduleFieldsWithoutType({ name: 'Nightly', isEnabled: true }), false)
})

test('only a body that switches the schedule off, and nothing else, skips the whole-chain check', () => {
  assert.equal(onlySwitchesScheduleOff({ isEnabled: false }), true)
  assert.equal(onlySwitchesScheduleOff({ isEnabled: false, name: undefined }), true)
  // Switching ON must still be checked: a broken chain must not start firing.
  assert.equal(onlySwitchesScheduleOff({ isEnabled: true }), false)
  assert.equal(onlySwitchesScheduleOff({ isEnabled: false, name: 'Renamed' }), false)
  assert.equal(onlySwitchesScheduleOff({ isEnabled: false, steps: [] }), false)
  assert.equal(onlySwitchesScheduleOff({}), false)
})
