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

test('a published partial is shown while running and replaced by the result', async () => {
  const runs = new PreviewRuns<string>()
  let finish!: (s: string) => void
  let publish!: (s: string) => void
  const { id } = runs.start(
    'u:c',
    (p) => {
      publish = p
      return new Promise((r) => (finish = r))
    },
    describe
  )
  publish('list')
  assert.deepEqual(runs.get(id, 'u:c'), { status: 'running', partial: 'list' })
  finish('list + reasons')
  await flush()
  assert.deepEqual(runs.get(id, 'u:c'), { status: 'done', result: 'list + reasons' })
  publish('late')
  assert.deepEqual(runs.get(id, 'u:c'), { status: 'done', result: 'list + reasons' })
})

test('a failure is recorded, never thrown, including a synchronous throw', async () => {
  const runs = new PreviewRuns<number>()
  const a = runs.start('u:a', () => Promise.reject(new Error('boom')), describe)
  const b = runs.start(
    'u:b',
    () => {
      throw new Error('sync')
    },
    describe
  )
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

test('a finished result nobody read waits for the next start', async () => {
  const runs = new PreviewRuns<number>()
  const first = runs.start('u:c', () => Promise.resolve(1), describe)
  await flush()
  // The page was closed before the build finished: the next Generate gets the waiting result.
  const again = runs.start('u:c', () => Promise.resolve(2), describe)
  assert.equal(again.id, first.id)
  assert.equal(again.joined, true)
  assert.deepEqual(runs.get(again.id, 'u:c'), { status: 'done', result: 1 })
})

test('a finished result read once starts a fresh build next time', async () => {
  const runs = new PreviewRuns<number>()
  const first = runs.start('u:c', () => Promise.resolve(1), describe)
  await flush()
  runs.get(first.id, 'u:c')
  const second = runs.start('u:c', () => Promise.resolve(2), describe)
  assert.notEqual(second.id, first.id)
})

test('fresh replaces a running or unread build', () => {
  const runs = new PreviewRuns<number>()
  const first = runs.start('u:c', () => new Promise(() => {}), describe)
  const fresh = runs.start('u:c', () => new Promise(() => {}), describe, { fresh: true })
  assert.notEqual(fresh.id, first.id)
  assert.equal(fresh.joined, false)
  // The replaced build is never handed out again.
  assert.equal(runs.start('u:c', () => Promise.resolve(3), describe).id, fresh.id)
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

test('a start for another channel version never joins an older build', async () => {
  const runs = new PreviewRuns<number>()
  const running = runs.start('u:c', () => new Promise(() => {}), describe, { stamp: 'v1' })
  const finished = runs.start('u:d', () => Promise.resolve(1), describe, { stamp: 'v1' })
  await flush()
  const edited = runs.start('u:c', () => new Promise(() => {}), describe, { stamp: 'v2' })
  assert.notEqual(edited.id, running.id)
  assert.equal(edited.joined, false)
  assert.notEqual(runs.start('u:d', () => Promise.resolve(2), describe, { stamp: 'v2' }).id, finished.id)
  // Whoever polls the old build still gets its answer.
  assert.deepEqual(runs.get(running.id, 'u:c'), { status: 'running' })
  // The same version joins as before.
  assert.equal(runs.start('u:c', () => Promise.resolve(3), describe, { stamp: 'v2' }).id, edited.id)
})

test('a discarded run is never handed to a later start', () => {
  const runs = new PreviewRuns<number>()
  const { id } = runs.start('u:c', () => new Promise(() => {}), describe)
  assert.equal(runs.discard(id, 'someone-else:c'), false)
  assert.equal(runs.discard(id, 'u:c'), true)
  assert.notEqual(runs.start('u:c', () => Promise.resolve(1), describe).id, id)
  assert.deepEqual(runs.get(id, 'u:c'), { status: 'running' })
  assert.equal(runs.discard('no-such-id', 'u:c'), false)
})
