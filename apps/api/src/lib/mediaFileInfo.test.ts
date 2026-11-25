import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mediaFileInfoPayload } from './mediaFileInfo.js'

const movieFile = {
  path: '/movies/Heat (1995)/Heat.mkv',
  container: 'mkv',
  size: 100,
  subtitles: [{ language: 'en', external: false, forced: false }],
}

test('a viewer gets size, container and subtitles, and no folder or file name at all', () => {
  const info = mediaFileInfoPayload({
    mediaType: 'movies',
    files: [movieFile, { ...movieFile, path: '/movies/Heat (1995)/Heat 4K.mkv', size: 300 }],
    isAdmin: false,
  })
  assert.equal('folder' in info, false)
  assert.equal('fileName' in info, false)
  assert.deepEqual(info.versions, [
    { container: 'mkv', size: 100 },
    { container: 'mkv', size: 300 },
  ])
  assert.equal(info.summary.totalSize, 400)
  assert.equal(info.summary.subtitles[0].files, 2)
  assert.equal(
    'fileName' in mediaFileInfoPayload({ mediaType: 'movies', files: [movieFile], isAdmin: false }),
    false
  )
})

test('an admin gets a one-file movie’s folder and its file name, shown apart', () => {
  const info = mediaFileInfoPayload({ mediaType: 'movies', files: [movieFile], isAdmin: true })
  assert.equal(info.folder, '/movies/Heat (1995)')
  assert.equal(info.fileName, 'Heat.mkv')
  assert.equal(info.versions, undefined)
})

test('versions in one folder share it; versions in different folders each carry their own', () => {
  const same = mediaFileInfoPayload({
    mediaType: 'movies',
    files: [movieFile, { ...movieFile, path: '/movies/Heat (1995)/Heat 4K.mkv' }],
    isAdmin: true,
  })
  assert.equal(same.folder, '/movies/Heat (1995)')
  assert.equal('fileName' in same, false)
  assert.deepEqual(
    same.versions?.map((v) => [v.name, v.folder]),
    [
      ['Heat.mkv', undefined],
      ['Heat 4K.mkv', undefined],
    ]
  )

  // An ancestor such as /movies is where neither file is.
  const apart = mediaFileInfoPayload({
    mediaType: 'movies',
    files: [
      { ...movieFile, path: '/movies/HD/Heat (1995)/Heat.mkv' },
      { ...movieFile, path: '/movies/4K/Heat (1995)/Heat.mkv' },
    ],
    isAdmin: true,
  })
  assert.equal('folder' in apart, false)
  assert.deepEqual(
    apart.versions?.map((v) => v.folder),
    ['/movies/HD/Heat (1995)', '/movies/4K/Heat (1995)']
  )
})

test('no live path: the stored file’s folder', () => {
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
  assert.equal('fileName' in viewer, false)
  assert.equal(viewer.versions, undefined)
  assert.equal(viewer.summary.files, 2)
})

test('an unreachable server still answers with the stored location, for admins only', () => {
  const admin = mediaFileInfoPayload({
    mediaType: 'series',
    files: [],
    isAdmin: true,
    storedPath: '/tv/Show',
    unreachable: true,
  })
  assert.equal(admin.unreachable, true)
  assert.equal(admin.folder, '/tv/Show')
  const viewer = mediaFileInfoPayload({
    mediaType: 'movies',
    files: [],
    isAdmin: false,
    storedPath: '/m/X/X.mkv',
    unreachable: true,
  })
  assert.equal(viewer.unreachable, true)
  assert.equal('folder' in viewer, false)
  // A read that worked says nothing about reachability.
  assert.equal('unreachable' in mediaFileInfoPayload({ mediaType: 'movies', files: [movieFile], isAdmin: true }), false)
})
