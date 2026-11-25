/**
 * Live reads of a show's episode files, shared by the Emby and Jellyfin
 * providers: both answer `/Items` with the same paging and the same
 * `MediaSources` shape (`mediaFiles.ts` maps it). A single item is read by
 * each provider its own way (Jellyfin needs `readJellyfinItem`).
 */
import { mediaFilesOf, type MediaFile, type RawMediaItem } from './mediaFiles.js'

/**
 * The fields that carry a file's path, container, size and streams. Each
 * source carries its own streams; asking for the item's `MediaStreams` too
 * would send every episode's streams twice.
 */
export const MEDIA_FILE_FIELDS = 'Path,MediaSources'

export const MEDIA_FILES_PAGE_SIZE = 500

type FetchItems = (endpoint: string) => Promise<{ Items?: RawMediaItem[]; TotalRecordCount?: number }>

/**
 * Every episode file under a series, every season. Paged until the server's
 * count is reached, or, when it sends none, until a page comes back short.
 */
export async function readSeriesMediaFiles(fetchItems: FetchItems, seriesId: string): Promise<MediaFile[]> {
  const files: MediaFile[] = []
  let startIndex = 0
  while (true) {
    const params = new URLSearchParams({
      ParentId: seriesId,
      Recursive: 'true',
      IncludeItemTypes: 'Episode',
      Fields: MEDIA_FILE_FIELDS,
      StartIndex: String(startIndex),
      Limit: String(MEDIA_FILES_PAGE_SIZE),
    })
    const page = await fetchItems(`/Items?${params}`)
    const items = page.Items ?? []
    for (const item of items) files.push(...mediaFilesOf(item))
    startIndex += items.length
    if (items.length === 0) break
    const total = typeof page.TotalRecordCount === 'number' ? page.TotalRecordCount : null
    if (total != null ? startIndex >= total : items.length < MEDIA_FILES_PAGE_SIZE) break
  }
  return files
}
