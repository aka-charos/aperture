import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mediaFileInfoPayload } from './mediaFileInfo.js'

const movieFile = {
  path: '/movies/Heat (1995)/Heat.mkv',
  container: 'mkv',
  size: 100,
  subtitles: [{ language: 'eng', external: false, forced: false }],
}

test('a viewer gets size, container and subtitles, and no folder or file name at all', () => {
  const info = mediaFileInfoPayload({
    mediaType: 'movies',
    files: [movieFile, { ...movieFile, path: '/movies/Heat (1995)/Heat 4K.mkv', size: 300 }],
    isAdmin: false,
  })
  assert.equal('folder' in info, false)
  assert.deepEqual(info.versions, [
    { container: 'mkv', size: 100 },
    { container: 'mkv', size: 300 },
  ])
  assert.equal(info.summary.totalSize, 400)
  assert.equal(info.summary.subtitles[0].files, 2)
})

test('an admin gets the movie’s folder, never the file, and version names', () => {
  const info = mediaFileInfoPayload({
    mediaType: 'movies',
    files: [movieFile, { ...movieFile, path: '/movies/Heat (1995)/Heat 4K.mkv' }],
    isAdmin: true,
  })
  assert.equal(info.folder, '/movies/Heat (1995)')
  assert.deepEqual(
    info.versions?.map((v) => v.name),
    ['Heat.mkv', 'Heat 4K.mkv']
  )
  // One version lists nothing extra.
  assert.equal(mediaFileInfoPayload({ mediaType: 'movies', files: [movieFile], isAdmin: true }).versions, undefined)
  // No live path: the stored file's folder.
  assert.equal(
    mediaFileInfoPayload({ mediaType: 'movies', files: [], isAdmin: true, storedPath: '/m/X/X.mkv' }).folder,
    '/m/X'
  )
})

test('a show’s folder is the stored series folder, else the folder every episode sits under', () => {
  const episodes = [
    { path: '/tv/Show/Season 1/e1.mkv', subtitles: [] },
    { path: '/tv/Show/Season 2/e1.mkv', subtitles: [] },
  ]
  assert.equal(
    mediaFileInfoPayload({ mediaType: 'series', files: episodes, isAdmin: true, storedPath: '/tv/Show (2001)' }).folder,
    '/tv/Show (2001)'
  )
  assert.equal(mediaFileInfoPayload({ mediaType: 'series', files: episodes, isAdmin: true, storedPath: ' ' }).folder, '/tv/Show')
  const viewer = mediaFileInfoPayload({ mediaType: 'series', files: episodes, isAdmin: false, storedPath: '/tv/Show' })
  assert.equal('folder' in viewer, false)
  assert.equal(viewer.versions, undefined)
  assert.equal(viewer.summary.files, 2)
})
