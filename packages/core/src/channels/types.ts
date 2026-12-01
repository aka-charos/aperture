/** What a channel can generate. Channels default to movie-only. */
export type ChannelMediaType = 'movie' | 'series'

export interface Channel {
  id: string
  ownerId: string
  name: string
  description: string | null
  genreFilters: string[]
  textPreferences: string | null
  exampleMovieIds: string[]
  exampleSeriesIds: string[]
  mediaTypes: ChannelMediaType[]
  isPinnedRow: boolean
  playlistId: string | null
  isActive: boolean
}

export interface ChannelRecommendation {
  mediaType: ChannelMediaType
  /** Aperture id of the movies/series row this recommendation points at. */
  itemId: string
  providerItemId: string
  title: string
  year: number | null
  score: number
  /** True when the item is one of the channel's own seeds, not a generated pick. */
  isSeed?: boolean
  /** True when a web search (Google grounding or fastCRW) named this title as like the seeds. */
  fromWeb?: boolean
}

export interface ChannelUpdateOptions {
  /**
   * When true, search the web for titles like the channel's seeds and keep the ones the library
   * holds — only if the channel's own `web_expand` switch is on and a source (Google grounding,
   * fastCRW) is configured.
   */
  webExpand?: boolean
  /**
   * Exact provider item ids to write, skipping generation entirely. Set when the user has already
   * seen and edited a preview of the list — the media server then gets what they approved rather
   * than a freshly sampled (and therefore different) set.
   */
  itemIds?: string[]
}
