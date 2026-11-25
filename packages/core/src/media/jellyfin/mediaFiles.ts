/**
 * Jellyfin: a title's files, read live for the title page's file popover.
 * Mapping and paging shared with Emby (`../mediaFiles.ts`, `../mediaFilesRead.ts`).
 */
import type { JellyfinProviderBase } from './base.js'
import { readJellyfinItem } from './itemUpdates.js'
import { MediaServerHttpError } from '../httpError.js'
import { mediaFilesOf, type MediaFile, type RawMediaItem } from '../mediaFiles.js'
import { readSeriesMediaFiles } from '../mediaFilesRead.js'

type ItemsPage = { Items?: RawMediaItem[]; TotalRecordCount?: number }

export async function getItemMediaFiles(
  provider: JellyfinProviderBase,
  apiKey: string,
  itemId: string
): Promise<MediaFile[]> {
  // A by-id read needs a user on Jellyfin; the single item carries every field.
  try {
    const item = await readJellyfinItem<RawMediaItem>(provider, apiKey, itemId)
    return mediaFilesOf(item)
  } catch (err) {
    // The server answered that it has no such item: no file, as Emby's empty
    // `Ids` listing says. Anything else is a failed read.
    if (err instanceof MediaServerHttpError && (err.status === 404 || err.status === 400)) return []
    throw err
  }
}

export async function getSeriesMediaFiles(
  provider: JellyfinProviderBase,
  apiKey: string,
  seriesId: string
): Promise<MediaFile[]> {
  return readSeriesMediaFiles((endpoint) => provider.fetch<ItemsPage>(endpoint, apiKey), seriesId)
}
