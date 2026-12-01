import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PreviewRuns } from './previewRuns.js'

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err))
const flush = () => new Promise((resolve) => setImmediate(resolve))

test('a run reports running, then its result', async () => {
  const runs = new PreviewRuns<number>()
  let finish!: (n: number) => void
  const { id, joined } = runs.start('u:c', () => new Promise((r) => (finish = r)), describe)
  assert.equal(joined, false)
  assert.deepEqual(runs.get(id, 'u:c'), { status: 'running' })
  finish(7)
  await flush()
  assert.deepEqual(runs.get(id, 'u:c'), { status: 'done', result: 7 })
})

test('a failure is recorded, never thrown, including a synchronous throw', async () => {
  const runs = new PreviewRuns<number>()
  const a = runs.start('u:a', () => Promise.reject(new Error('boom')), describe)
  const b = runs.start('u:b', () => {
    throw new Error('sync')
  }, describe)
  await flush()
  assert.deepEqual(runs.get(a.id, 'u:a'), { status: 'failed', error: 'boom' })
  assert.deepEqual(runs.get(b.id, 'u:b'), { status: 'failed', error: 'sync' })
})

test('a second start for the same key joins the running build', () => {
  const runs = new PreviewRuns<number>()
  const first = runs.start('u:c', () => new Promise(() => {}), describe)
  const second = runs.start('u:c', () => Promise.resolve(1), describe)
  assert.equal(second.id, first.id)
  assert.equal(second.joined, true)
  const other = runs.start('v:c', () => Promise.resolve(1), describe)
  assert.notEqual(other.id, first.id)
})

test('a finished run starts a fresh build rather than replaying the old one', async () => {
  const runs = new PreviewRuns<number>()
  const first = runs.start('u:c', () => Promise.resolve(1), describe)
  await flush()
  const second = runs.start('u:c', () => Promise.resolve(2), describe)
  assert.notEqual(second.id, first.id)
})

test('a run is readable only under its own key', () => {
  const runs = new PreviewRuns<number>()
  const { id } = runs.start('u:c', () => new Promise(() => {}), describe)
  assert.equal(runs.get(id, 'someone-else:c'), null)
  assert.equal(runs.get('no-such-id', 'u:c'), null)
})

test('finished runs expire after the time to live; running ones never do', async () => {
  let clock = 0
  const runs = new PreviewRuns<number>(1000, () => clock)
  const done = runs.start('u:a', () => Promise.resolve(1), describe)
  const running = runs.start('u:b', () => new Promise(() => {}), describe)
  await flush()
  clock = 1001
  assert.equal(runs.get(done.id, 'u:a'), null)
  assert.deepEqual(runs.get(running.id, 'u:b'), { status: 'running' })
})
