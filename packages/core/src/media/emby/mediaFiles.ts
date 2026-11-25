/**
 * Emby: a title's files, read live for the title page's file popover.
 * Mapping and paging shared with Jellyfin (`../mediaFiles.ts`, `../mediaFilesRead.ts`).
 */
import type { EmbyProviderBase } from './base.js'
import { mediaFilesOf, type MediaFile, type RawMediaItem } from '../mediaFiles.js'
import { MEDIA_FILE_FIELDS, readSeriesMediaFiles } from '../mediaFilesRead.js'

type ItemsPage = { Items?: RawMediaItem[]; TotalRecordCount?: number }

export async function getItemMediaFiles(
  provider: EmbyProviderBase,
  apiKey: string,
  itemId: string
): Promise<MediaFile[]> {
  // The list form answers an API key on every Emby version; one id, one item.
  const params = new URLSearchParams({ Ids: itemId, Fields: MEDIA_FILE_FIELDS })
  const page = await provider.fetch<ItemsPage>(`/Items?${params}`, apiKey)
  return (page.Items ?? []).flatMap(mediaFilesOf)
}

export async function getSeriesMediaFiles(
  provider: EmbyProviderBase,
  apiKey: string,
  seriesId: string
): Promise<MediaFile[]> {
  return readSeriesMediaFiles((endpoint) => provider.fetch<ItemsPage>(endpoint, apiKey), seriesId)
}
