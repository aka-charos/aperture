/**
 * A title's files as the media server holds them: container, size and the
 * subtitle tracks each one carries, plus where they live. Pure: the raw
 * `MediaSources` shape is the same on Emby and Jellyfin, so both providers map
 * through here, and the title page's file popover gets one decided summary.
 * Pinned by `mediaFiles.test.ts` (`test:media`).
 *
 * Read live when someone opens the popover, never stored: it is the server's
 * own answer, and a library sync re-reading every stream of every file to
 * keep a copy nobody asked for would cost more than the one read.
 */

import { canonicalLanguage } from './languageCodes.js'

/** One stream as both servers send it inside `MediaSources[].MediaStreams`. */
export interface RawMediaStream {
  Type?: string // Video, Audio, Subtitle
  Codec?: string
  Width?: number
  Height?: number
  Language?: string
  /** Emby only: the language spelled out ("English"). */
  DisplayLanguage?: string
  DisplayTitle?: string
  Title?: string
  IsExternal?: boolean
  IsForced?: boolean
  IsDefault?: boolean
}

export interface RawMediaSource {
  Path?: string
  Container?: string
  Size?: number
  MediaStreams?: RawMediaStream[]
}

/** An item carrying sources; a source without streams falls back to the item's own. */
export interface RawMediaItem {
  Path?: string
  MediaSources?: RawMediaSource[]
  MediaStreams?: RawMediaStream[]
}

export interface SubtitleTrack {
  /** The server's language code ("eng", "el"), lowercased; absent when it named none. */
  language?: string
  /** The server's own words for it, for a code the viewer's browser can't name. */
  label?: string
  codec?: string
  external: boolean
  forced: boolean
}

export interface MediaFile {
  path?: string
  container?: string
  /** Bytes; absent when the server did not say. */
  size?: number
  subtitles: SubtitleTrack[]
}

const UNDETERMINED_LANGUAGES = new Set(['und', 'unk', 'unknown', 'zxx', 'mis', 'mul'])

const text = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function subtitleTrack(stream: RawMediaStream): SubtitleTrack {
  const raw = text(stream.Language)
  const tag = raw && !UNDETERMINED_LANGUAGES.has(raw.toLowerCase()) ? raw : undefined
  const code = tag ? canonicalLanguage(tag) : null
  // A free-text tag ("Greek" from a tool that writes names) still says what it is.
  const label =
    text(stream.DisplayLanguage) ?? (tag && !code ? tag : undefined) ?? text(stream.Title) ?? text(stream.DisplayTitle)
  const codec = text(stream.Codec)?.toLowerCase()
  return {
    ...(code ? { language: code } : {}),
    ...(label ? { label } : {}),
    ...(codec ? { codec } : {}),
    external: stream.IsExternal === true,
    forced: stream.IsForced === true,
  }
}

/** Every file (version) of one item. An item with no sources is no file. */
export function mediaFilesOf(item: RawMediaItem): MediaFile[] {
  return (item.MediaSources ?? []).map((source) => {
    const streams = source.MediaStreams?.length ? source.MediaStreams : (item.MediaStreams ?? [])
    const size = typeof source.Size === 'number' && source.Size > 0 ? source.Size : undefined
    const path = text(source.Path) ?? text(item.Path)
    const container = text(source.Container)?.toLowerCase()
    return {
      ...(path ? { path } : {}),
      ...(container ? { container } : {}),
      ...(size != null ? { size } : {}),
      subtitles: streams.filter((s) => s.Type === 'Subtitle').map(subtitleTrack),
    }
  })
}

/** The folder a file sits in: everything before its name, on either kind of path. */
export function folderOf(path: string): string | undefined {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (cut <= 0) return undefined
  return path.slice(0, cut)
}

/** The file's own name, without its folder. */
export function fileNameOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return path.slice(cut + 1)
}

/**
 * The deepest folder every path sits under, compared whole segment by whole
 * segment (so `/tv/Show` and `/tv/Show 2` share `/tv`, not `/tv/Show`).
 */
export function commonFolder(paths: string[]): string | undefined {
  const folders = paths.map(folderOf).filter((f): f is string => f != null)
  if (folders.length === 0) return undefined
  const split = (folder: string) => folder.split(/[\\/]/)
  let shared = split(folders[0])
  for (const folder of folders.slice(1)) {
    const parts = split(folder)
    let n = 0
    while (n < shared.length && n < parts.length && shared[n] === parts[n]) n++
    shared = shared.slice(0, n)
  }
  // `['', 'tv']` is `/tv`; `['']` alone is the root, which says nothing.
  if (shared.length === 0 || (shared.length === 1 && shared[0] === '')) return undefined
  const separator = folders[0].includes('\\') && !folders[0].includes('/') ? '\\' : '/'
  return shared.join(separator)
}

export interface SubtitleLanguage {
  language?: string
  label?: string
  forced: boolean
  /** How many of the files carry it. */
  files: number
  /** How many of those carry it as a separate file beside the video. */
  externalFiles: number
}

export interface MediaFilesSummary {
  files: number
  /** Sum of the sizes the server gave; absent when it gave none. */
  totalSize?: number
  /** Files the server gave no size for (so the total is a floor). */
  filesWithoutSize: number
  containers: Array<{ name: string; files: number }>
  subtitles: SubtitleLanguage[]
}

/**
 * One reading of any number of files: a movie's versions or a show's
 * episodes. A subtitle language counts once per file however many tracks of
 * it the file has; forced tracks are their own entry. Most-carried first.
 */
export function summarizeMediaFiles(files: MediaFile[]): MediaFilesSummary {
  const containers = new Map<string, number>()
  const subtitles = new Map<string, SubtitleLanguage>()
  let totalSize = 0
  let sized = 0

  for (const file of files) {
    if (file.size != null) {
      totalSize += file.size
      sized++
    }
    if (file.container) containers.set(file.container, (containers.get(file.container) ?? 0) + 1)

    const seenHere = new Set<string>()
    const externalHere = new Set<string>()
    for (const track of file.subtitles) {
      const key = `${track.language ?? `?${track.label ?? ''}`}|${track.forced ? 'forced' : ''}`
      const entry = subtitles.get(key) ?? {
        ...(track.language ? { language: track.language } : {}),
        ...(track.label ? { label: track.label } : {}),
        forced: track.forced,
        files: 0,
        externalFiles: 0,
      }
      if (!entry.label && track.label) entry.label = track.label
      if (!seenHere.has(key)) {
        entry.files++
        seenHere.add(key)
      }
      // A file counts as separate once, by any separate track of the language.
      if (track.external && !externalHere.has(key)) {
        entry.externalFiles++
        externalHere.add(key)
      }
      subtitles.set(key, entry)
    }
  }

  return {
    files: files.length,
    ...(sized > 0 ? { totalSize } : {}),
    filesWithoutSize: files.length - sized,
    containers: [...containers]
      .map(([name, count]) => ({ name, files: count }))
      .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)),
    subtitles: [...subtitles.values()].sort(
      (a, b) =>
        b.files - a.files ||
        // A track naming no language says the least: last.
        Number(!(a.language ?? a.label)) - Number(!(b.language ?? b.label)) ||
        (a.language ?? a.label ?? '').localeCompare(b.language ?? b.label ?? '') ||
        Number(a.forced) - Number(b.forced)
    ),
  }
}
