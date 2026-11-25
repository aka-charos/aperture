import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commonFolder, fileNameOf, folderOf, mediaFilesOf, summarizeMediaFiles } from './mediaFiles.js'

test('a source maps container, size and subtitle tracks; video and audio are not subtitles', () => {
  const files = mediaFilesOf({
    MediaSources: [
      {
        Path: '/movies/Heat (1995)/Heat.mkv',
        Container: 'MKV',
        Size: 12_000_000_000,
        MediaStreams: [
          { Type: 'Video', Codec: 'hevc' },
          { Type: 'Audio', Codec: 'dts', Language: 'eng' },
          { Type: 'Subtitle', Codec: 'SUBRIP', Language: 'ENG', DisplayLanguage: 'English' },
          { Type: 'Subtitle', Codec: 'srt', Language: 'gre', IsExternal: true, Title: 'Greek' },
          { Type: 'Subtitle', Codec: 'pgssub', Language: 'und', IsForced: true },
        ],
      },
    ],
  })
  assert.deepEqual(files, [
    {
      path: '/movies/Heat (1995)/Heat.mkv',
      container: 'mkv',
      size: 12_000_000_000,
      subtitles: [
        { language: 'en', label: 'English', codec: 'subrip', external: false, forced: false },
        { language: 'el', label: 'Greek', codec: 'srt', external: true, forced: false },
        { codec: 'pgssub', external: false, forced: true },
      ],
    },
  ])
})

test('a source without streams reads the item’s; no sources is no file; zero size is unknown', () => {
  assert.deepEqual(mediaFilesOf({}), [])
  const [file] = mediaFilesOf({
    Path: '/tv/Show/S01E01.mp4',
    MediaStreams: [{ Type: 'Subtitle', Language: 'fre' }],
    MediaSources: [{ Container: 'mp4', Size: 0 }],
  })
  assert.deepEqual(file, {
    path: '/tv/Show/S01E01.mp4',
    container: 'mp4',
    subtitles: [{ language: 'fr', external: false, forced: false }],
  })
})

test('one language is one code however a file tags it; a free-text tag is only a label', () => {
  const tags = ['en', 'ENG', 'English', 'en-US', 'gre', 'ell', 'Greek', 'el', 'el_GR']
  const [file] = mediaFilesOf({
    MediaSources: [
      {
        MediaStreams: [
          ...tags.map((Language) => ({ Type: 'Subtitle', Language })),
          { Type: 'Subtitle', Language: 'Director commentary' },
          { Type: 'Subtitle', Language: 'unknown' },
          { Type: 'Subtitle', Language: 'tlh' },
        ],
      },
    ],
  })
  assert.deepEqual(
    file.subtitles.map((s) => s.language ?? `label:${s.label ?? ''}`),
    ['en', 'en', 'en', 'en', 'el', 'el', 'el', 'el', 'el', 'label:Director commentary', 'label:', 'tlh']
  )
  const summary = summarizeMediaFiles([file])
  assert.deepEqual(
    summary.subtitles.map((s) => [s.language ?? s.label ?? null, s.files]),
    [
      ['Director commentary', 1],
      ['el', 1],
      ['en', 1],
      ['tlh', 1],
      [null, 1],
    ]
  )
})

test('a language is separate in a file only by a separate track; a mix is counted, not called external', () => {
  const summary = summarizeMediaFiles([
    { subtitles: [{ language: 'en', external: true, forced: false }, { language: 'en', external: true, forced: false }] },
    { subtitles: [{ language: 'en', external: false, forced: false }] },
    { subtitles: [{ language: 'en', external: false, forced: false }, { language: 'en', external: true, forced: false }] },
  ])
  assert.deepEqual(summary.subtitles, [{ language: 'en', forced: false, files: 3, externalFiles: 2 }])
})

test('folder and file name split on either separator', () => {
  assert.equal(folderOf('/movies/Heat (1995)/Heat.mkv'), '/movies/Heat (1995)')
  assert.equal(folderOf('D:\\Movies\\Heat\\Heat.mkv'), 'D:\\Movies\\Heat')
  assert.equal(folderOf('Heat.mkv'), undefined)
  assert.equal(fileNameOf('/movies/Heat (1995)/Heat.mkv'), 'Heat.mkv')
  assert.equal(fileNameOf('D:\\Movies\\Heat\\Heat.mkv'), 'Heat.mkv')
})

test('the common folder compares whole segments, and the root alone is none', () => {
  assert.equal(
    commonFolder(['/tv/Show/Season 1/e1.mkv', '/tv/Show/Season 2/e1.mkv']),
    '/tv/Show'
  )
  assert.equal(commonFolder(['/tv/Show/e1.mkv', '/tv/Show 2/e1.mkv']), '/tv')
  assert.equal(commonFolder(['/a/x.mkv', '/b/y.mkv']), undefined)
  assert.equal(commonFolder(['D:\\TV\\Show\\S1\\e.mkv', 'D:\\TV\\Show\\S2\\e.mkv']), 'D:\\TV\\Show')
  assert.equal(commonFolder([]), undefined)
})

test('a summary counts a language once per file, keeps forced apart, and the total is a floor when sizes are missing', () => {
  const sub = (language: string, extra: Partial<{ forced: boolean; external: boolean }> = {}) => ({
    language,
    external: extra.external ?? false,
    forced: extra.forced ?? false,
  })
  const summary = summarizeMediaFiles([
    { container: 'mkv', size: 100, subtitles: [sub('eng'), sub('eng'), sub('gre', { external: true })] },
    { container: 'mkv', size: 50, subtitles: [sub('eng'), sub('eng', { forced: true })] },
    { container: 'mp4', subtitles: [] },
  ])
  assert.deepEqual(summary, {
    files: 3,
    totalSize: 150,
    filesWithoutSize: 1,
    containers: [
      { name: 'mkv', files: 2 },
      { name: 'mp4', files: 1 },
    ],
    subtitles: [
      { language: 'eng', forced: false, files: 2, externalFiles: 0 },
      { language: 'eng', forced: true, files: 1, externalFiles: 0 },
      { language: 'gre', forced: false, files: 1, externalFiles: 1 },
    ],
  })
  assert.equal(summarizeMediaFiles([{ subtitles: [] }]).totalSize, undefined)
})
