/**
 * What the title page's file popover receives: one decided reading of a
 * title's files (core `media/mediaFiles.ts`), read live from the media server
 * by `GET /api/movies/:id/files` and `GET /api/series/:id/files`. Pure, pinned
 * by `mediaFileInfo.test.ts`.
 *
 * Where the files live is for admins only: for anyone else no folder or file
 * name is sent at all (the key is absent, not empty). Size, container and
 * subtitles are for everyone.
 *
 * The folder is the one a person would open, never a file: a movie's is the
 * folder its file sits in; a show's is the series folder the server reports
 * (stored by the sync as `series.path`), else the deepest folder every
 * episode sits under.
 */
import {
  commonFolder,
  fileNameOf,
  summarizeMediaFiles,
  type MediaFile,
  type MediaFilesSummary,
} from '@aperture/core'

export interface MediaFileVersion {
  /** Admins only. */
  name?: string
  container?: string
  size?: number
}

export interface MediaFileInfo {
  /** Admins only. */
  folder?: string
  summary: MediaFilesSummary
  /** Movies with more than one version: each one, so they can be told apart. */
  versions?: MediaFileVersion[]
}

export function mediaFileInfoPayload(input: {
  mediaType: 'movies' | 'series'
  files: MediaFile[]
  isAdmin: boolean
  /** The folder the sync stored (series), or the file it stored (movies). */
  storedPath?: string | null
}): MediaFileInfo {
  const { mediaType, files, isAdmin } = input
  const livePaths = files.map((f) => f.path).filter((p): p is string => p != null)
  const stored = input.storedPath?.trim() || undefined

  let folder: string | undefined
  if (isAdmin) {
    if (mediaType === 'series') folder = stored ?? commonFolder(livePaths)
    else folder = commonFolder(livePaths.length > 0 ? livePaths : stored ? [stored] : [])
  }

  const versions =
    mediaType === 'movies' && files.length > 1
      ? files.map((f) => ({
          ...(isAdmin && f.path ? { name: fileNameOf(f.path) } : {}),
          ...(f.container ? { container: f.container } : {}),
          ...(f.size != null ? { size: f.size } : {}),
        }))
      : undefined

  return {
    ...(folder ? { folder } : {}),
    summary: summarizeMediaFiles(files),
    ...(versions ? { versions } : {}),
  }
}
