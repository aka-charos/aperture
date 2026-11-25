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
 * The folder is the one a person would open, never a file:
 * - a movie's is the folder its file sits in. Versions in different folders
 *   have no one folder (an ancestor such as `/movies` is not where either
 *   is), so each version carries its own instead;
 * - a show's is the series folder the server reports (stored by the sync as
 *   `series.path`), else the deepest folder every episode sits under.
 *
 * A failed read still answers, `unreachable`, with the folder the sync
 * stored, so an admin keeps the location while the server is down.
 */
import {
  commonFolder,
  fileNameOf,
  folderOf,
  summarizeMediaFiles,
  type MediaFile,
  type MediaFilesSummary,
} from '@aperture/core'

export interface MediaFileVersion {
  /** Admins only. */
  name?: string
  /** Admins only, and only when the versions sit in different folders. */
  folder?: string
  container?: string
  size?: number
}

export interface MediaFileInfo {
  /** Admins only. */
  folder?: string
  /** Admins only: a movie's one file, by name (shown, never copied). */
  fileName?: string
  summary: MediaFilesSummary
  /** Movies with more than one version: each one, so they can be told apart. */
  versions?: MediaFileVersion[]
  /** The media server could not be read; nothing else here is from it. */
  unreachable?: true
}

export function mediaFileInfoPayload(input: {
  mediaType: 'movies' | 'series'
  files: MediaFile[]
  isAdmin: boolean
  /** The folder the sync stored (series), or the file it stored (movies). */
  storedPath?: string | null
  unreachable?: boolean
}): MediaFileInfo {
  const { mediaType, files, isAdmin } = input
  const stored = input.storedPath?.trim() || undefined

  // Each file's own folder, or for a movie the stored file when the server gave none.
  const fileFolders = files.map((f) => (f.path ? folderOf(f.path) : undefined))
  const distinctFolders = new Set(fileFolders.filter((f): f is string => f != null))

  let folder: string | undefined
  if (isAdmin) {
    if (mediaType === 'series') {
      folder = stored ?? commonFolder(files.map((f) => f.path).filter((p): p is string => p != null))
    } else if (distinctFolders.size === 1) {
      folder = [...distinctFolders][0]
    } else if (distinctFolders.size === 0 && stored) {
      folder = folderOf(stored)
    }
  }

  const fileName =
    isAdmin && mediaType === 'movies' && files.length === 1 && files[0].path
      ? fileNameOf(files[0].path)
      : undefined

  const versions =
    mediaType === 'movies' && files.length > 1
      ? files.map((f, i) => ({
          ...(isAdmin && f.path ? { name: fileNameOf(f.path) } : {}),
          ...(isAdmin && !folder && fileFolders[i] ? { folder: fileFolders[i] } : {}),
          ...(f.container ? { container: f.container } : {}),
          ...(f.size != null ? { size: f.size } : {}),
        }))
      : undefined

  return {
    ...(folder ? { folder } : {}),
    ...(fileName ? { fileName } : {}),
    summary: summarizeMediaFiles(files),
    ...(versions ? { versions } : {}),
    ...(input.unreachable ? { unreachable: true as const } : {}),
  }
}
