export type MediaType = 'movie' | 'series'

export interface Channel {
  id: string
  name: string
  description: string | null
  genre_filters: string[]
  text_preferences: string | null
  example_movie_ids: string[]
  example_series_ids?: string[]
  media_types?: MediaType[]
  include_seeds?: boolean
  /** Absent on older responses; absent means on. */
  web_expand?: boolean
  /** Absent on older responses; absent means on. */
  explain_picks?: boolean
  /** null/absent = the default range, sent by the API in `ChannelOptions.listSize`. */
  min_items?: number | null
  max_items?: number | null
  is_pinned_row: boolean
  is_active: boolean
  playlist_id: string | null
  output_type?: 'playlist' | 'collection'
  collection_id?: string | null
  /** Present (a tag) when the owner put it on their Emby home screen; null or absent otherwise. */
  home_section_tag?: string | null
  last_generated_at: string | null
}

/** Shared shape for a seed/search result — movies and series carry the same display fields. */
export interface MediaSummary {
  id: string
  title: string
  year: number | null
  poster_url: string | null
  provider_item_id?: string
}

export type Movie = MediaSummary

export interface PlaylistItem {
  id: string
  playlistItemId: string
  title: string
  year: number | null
  posterUrl: string | null
  runtime: number | null
}

/**
 * One proposed entry from /preview — what a generate would write, before anything reaches the
 * media server. `id` is the provider item id, which is what the confirm call sends back.
 *
 * `reason` is written for this preview by the text-generation model and exists nowhere else: it
 * is the only thing on the card explaining why the recommender chose this title for this list.
 * Absent on seeds (the user picked those) and whenever no writing model is configured.
 */
export interface PreviewItem {
  id: string
  itemId: string
  mediaType: MediaType
  title: string
  year: number | null
  posterUrl: string | null
  runtime: number | null
  overview: string | null
  rating: number | null
  genres: string[]
  reason?: string
  isSeed: boolean
  /** A web search (Google or fastCRW) named this title as like the seeds. */
  fromWeb?: boolean
  /** Client only: made a seed from this preview, so the card offers an undo. */
  promotedToSeed?: boolean
}

/**
 * What the list endpoint decides for the dialog: which web sources a generate can use, and the
 * list size defaults and ceiling (the bundle never holds core's constants).
 */
export interface ChannelOptions {
  webSearch: { google: boolean; fastcrw: boolean }
  listSize: { defaultMin: number; defaultMax: number; ceiling: number }
}

/** What /preview decided about the list it built, beside the items. */
export interface PreviewMeta {
  listSize: { min: number; max: number }
  generated: number
  fromWeb: number
  belowMinimum: boolean
  webSearch: 'off' | 'unavailable' | 'noBrief' | 'searched'
  /** The web searches that ran. */
  webQueries: string[]
  /** The tags (shared by the seeds) the library picks were kept to; empty = none. */
  themeKeywords: string[]
}

export interface FormData {
  name: string
  description: string
  genreFilters: string[]
  textPreferences: string
  exampleMovies: MediaSummary[]
  exampleSeries: MediaSummary[]
  mediaTypes: MediaType[]
  includeSeeds: boolean
  webExpand: boolean
  /** Ask a model for a one-line "why it fits" per pick in the preview. */
  explainPicks: boolean
  /** Text as typed; empty = the default. */
  minItems: string
  maxItems: string
}

export interface SnackbarState {
  open: boolean
  message: string
  severity: 'success' | 'error'
}

export interface GraphPlaylist {
  id: string
  name: string
  description: string | null
  mediaServerPlaylistId: string
  ownerId: string
  sourceItemId: string | null
  sourceItemType: string | null
  itemCount: number
  /** Absent on older API responses; only 'chat' playlists may go on a home screen. */
  origin?: 'graph' | 'chat'
  onHomeScreen?: boolean
  createdAt: string
  updatedAt: string
}

export interface GraphPlaylistItem {
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  type: 'movie' | 'series'
}


