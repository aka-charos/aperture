/**
 * Live reads of a show's episode files, shared by the Emby and Jellyfin
 * providers: both answer `/Items` with the same paging and the same
 * `MediaSources` shape (`mediaFiles.ts` maps it). A single item is read by
 * each provider its own way (Jellyfin needs `readJellyfinItem`).
 */
import { mediaFilesOf, type MediaFile, type RawMediaItem } from './mediaFiles.js'

/** The fields that carry a file's path, container, size and streams. */
export const MEDIA_FILE_FIELDS = 'Path,MediaSources,MediaStreams'

const PAGE_SIZE = 500

type FetchItems = (endpoint: string) => Promise<{ Items?: RawMediaItem[]; TotalRecordCount?: number }>

/** Every episode file under a series, every season, paged until the server's count is reached. */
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
      Limit: String(PAGE_SIZE),
    })
    const page = await fetchItems(`/Items?${params}`)
    const items = page.Items ?? []
    for (const item of items) files.push(...mediaFilesOf(item))
    startIndex += items.length
    if (items.length === 0 || startIndex >= (page.TotalRecordCount ?? 0)) break
  }
  return files
}
