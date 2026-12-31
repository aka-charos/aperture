import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEEPEST_SEARCH, fillList } from './fillList.js'

/** The nearest `depth` of titles 0, 1, 2, …, and the depths asked for. */
function library(size: number) {
  const asked: number[] = []
  const search = async (depth: number) => {
    asked.push(depth)
    return Array.from({ length: Math.min(depth, size) }, (_, i) => i)
  }
  return { asked, search }
}
const unseen = (seen: (title: number) => boolean, limit: number) => (found: number[]) =>
  found.filter((title) => !seen(title)).slice(0, limit)

test('someone who has seen the nearest titles still gets a full list, of the next ones', async () => {
  const { asked, search } = library(1000)
  assert.deepEqual(await fillList(3, 12, search, unseen((title) => title < 40, 3)), [40, 41, 42])
  assert.deepEqual(asked, [12, 24, 48])
})

test('nothing seen: one search, the depth asked for', async () => {
  const { asked, search } = library(1000)
  assert.deepEqual(await fillList(3, 6, search, unseen(() => false, 3)), [0, 1, 2])
  assert.deepEqual(asked, [6])
})

test('a short list is kept when the library has no more, or nothing near is unseen', async () => {
  const small = library(20)
  assert.deepEqual(await fillList(3, 12, small.search, unseen((title) => title < 19, 3)), [19])
  assert.deepEqual(small.asked, [12, 24], 'the second search came back short, so there is no third')
  const everything = library(5000)
  assert.deepEqual(await fillList(3, 40, everything.search, unseen(() => true, 3)), [])
  assert.deepEqual(everything.asked, [40, 80, 160, DEEPEST_SEARCH])
  const deep = library(5000)
  await fillList(3, DEEPEST_SEARCH + 10, deep.search, unseen(() => true, 3))
  assert.deepEqual(deep.asked, [DEEPEST_SEARCH + 10], 'a first search past the end is not repeated')
})
