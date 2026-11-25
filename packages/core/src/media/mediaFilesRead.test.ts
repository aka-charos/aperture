import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MEDIA_FILES_PAGE_SIZE, readSeriesMediaFiles } from './mediaFilesRead.js'
import type { RawMediaItem } from './mediaFiles.js'

const episode = (n: number): RawMediaItem => ({
  MediaSources: [{ Path: `/tv/Show/e${n}.mkv`, Container: 'mkv', Size: n }],
})

/** A fake server holding `count` episodes, answering pages as asked. */
function server(count: number, { sendTotal = true } = {}) {
  const asked: URLSearchParams[] = []
  const fetchItems = async (endpoint: string) => {
    const params = new URLSearchParams(endpoint.split('?')[1])
    asked.push(params)
    const start = Number(params.get('StartIndex'))
    const limit = Number(params.get('Limit'))
    const items = Array.from({ length: Math.max(0, Math.min(limit, count - start)) }, (_, i) => episode(start + i))
    return sendTotal ? { Items: items, TotalRecordCount: count } : { Items: items }
  }
  return { asked, fetchItems }
}

test('every page is read until the server’s count, episodes under the series only', async () => {
  const { asked, fetchItems } = server(MEDIA_FILES_PAGE_SIZE * 2 + 3)
  const files = await readSeriesMediaFiles(fetchItems, 'series-1')
  assert.equal(files.length, MEDIA_FILES_PAGE_SIZE * 2 + 3)
  assert.deepEqual(
    asked.map((p) => p.get('StartIndex')),
    ['0', String(MEDIA_FILES_PAGE_SIZE), String(MEDIA_FILES_PAGE_SIZE * 2)]
  )
  assert.equal(asked[0].get('ParentId'), 'series-1')
  assert.equal(asked[0].get('IncludeItemTypes'), 'Episode')
  assert.equal(asked[0].get('Recursive'), 'true')
  // Each source carries its streams; the item's own would be sent twice.
  assert.equal(asked[0].get('Fields'), 'Path,MediaSources')
})

test('a server that sends no count is read until a page comes back short', async () => {
  const { asked, fetchItems } = server(MEDIA_FILES_PAGE_SIZE + 10, { sendTotal: false })
  const files = await readSeriesMediaFiles(fetchItems, 's')
  assert.equal(files.length, MEDIA_FILES_PAGE_SIZE + 10)
  assert.equal(asked.length, 2)
  // An exact multiple needs one empty page to know it is done.
  const exact = server(MEDIA_FILES_PAGE_SIZE, { sendTotal: false })
  assert.equal((await readSeriesMediaFiles(exact.fetchItems, 's')).length, MEDIA_FILES_PAGE_SIZE)
  assert.equal(exact.asked.length, 2)
})

test('a show with no episodes is one request and no files', async () => {
  const { asked, fetchItems } = server(0)
  assert.deepEqual(await readSeriesMediaFiles(fetchItems, 's'), [])
  assert.equal(asked.length, 1)
})
