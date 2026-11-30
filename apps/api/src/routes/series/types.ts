/**
 * Series Route Types
 * 
 * TypeScript interfaces for series-related API endpoints.
 */

import type { HouseholdReach, LocalizedSynopsis, StudioLogo, UnifiedRatingSource } from '@aperture/core'

export interface SeriesRow {
  id: string
  provider_item_id: string
  title: string
  original_title: string | null
  year: number | null
  end_year: number | null
  genres: string[]
  overview: string | null
  community_rating: number | null
  status: string | null
  total_seasons: number | null
  total_episodes: number | null
  network: string | null
  poster_url: string | null
  backdrop_url: string | null
  created_at: Date
  updated_at: Date
  // Enrichment fields for discovery pages
  rt_critic_score: number | null
  awards_summary: string | null
}

export interface StreamingProvider {
  id: number
  name: string
}

export interface SeriesDetailRow extends SeriesRow {
  /** When the media server added it (DateCreated); null until a sync reads it. */
  date_added?: Date | null
  /** When the media server last added an episode (DateLastMediaAdded). */
  last_media_added_at?: Date | null
  /** Average episode length in minutes (from library episodes with runtime), when available */
  average_episode_runtime_minutes: number | null
  tagline: string | null
  content_rating: string | null
  critic_rating: number | null
  studios: string[]
  directors: string[]
  writers: string[]
  actors: Array<{ name: string; role?: string; thumb?: string }>
  imdb_id: string | null
  tmdb_id: string | null
  tvdb_id: string | null
  air_days: string[]
  production_countries: string[]
  /** Where the title comes from (TMDb `origin_country`, `0200`); NULL until backfilled. */
  origin_countries: string[] | null
  awards: string | null
  // TMDb enrichment
  keywords: string[] | null
  // OMDb enrichment
  rt_critic_score: number | null
  rt_audience_score: number | null
  rt_consensus: string | null
  metacritic_score: number | null
  awards_summary: string | null
  plot_full: string | null
  /** Machine translation of overview/plot_full into the viewer's language (core translation/). */
  localized_synopsis?: LocalizedSynopsis | null
  /**
   * Logos for this title's studios, keyed by studio name; a studio with none
   * is absent. Media server first, TMDb otherwise (core enrichment/studioLogos.ts).
   */
  studio_logos?: Record<string, StudioLogo>
  /** The network's logo, or null when there is none. */
  network_logo?: StudioLogo | null
  tmdb_rating: number | null
  tmdb_vote_count: number | null
  imdb_rating: number | null
  imdb_vote_count: number | null
  /**
   * The unified quality rating (0-10) recommendations score on, decided by
   * core ratings/unifiedRating.ts; null when no source rates the title.
   */
  quality_rating?: number | null
  /**
   * What quality_rating is made of, in the order the rule reads them. As
   * selected from the row this is the stored text[] (null = not computed); as
   * sent, the decided list from lib/qualityRating.ts.
   */
  quality_rating_sources?: UnifiedRatingSource[] | string[] | null
  /** Whole percentages of the audience / critics blend, decided by core. */
  quality_rating_shares?: { audience: number; critics: number }
  languages: string[] | null
  // MDBList enrichment
  letterboxd_score: number | null
  mdblist_score: number | null
  streaming_providers: StreamingProvider[] | null
  // TMDB season data (cached by the watching-page refresh path)
  tmdb_total_episodes: number | null
  tmdb_total_seasons: number | null
  tmdb_seasons: Array<{ season_number: number; episode_count: number; air_date: string | null }> | null
  tmdb_status: string | null
}

export interface SeriesListResponse {
  series: SeriesRow[]
  total: number
  page: number
  pageSize: number
}

export interface SeriesListQuerystring {
  page?: string
  pageSize?: string
  search?: string
  genre?: string
  network?: string
  status?: string | string[]
  minRtScore?: string
  showAll?: string
  hasAwards?: string
  minYear?: string
  maxYear?: string
  contentRating?: string | string[]
  minSeasons?: string
  maxSeasons?: string
  minCommunityRating?: string
  minMetacritic?: string
  country?: string | string[]
  countryMatch?: 'all' | 'any'
  countryScope?: 'primary' | 'any'
  watchStatus?: 'any' | 'watched' | 'unwatched'
  minWatchers?: string
  maxWatchers?: string
  sortBy?: 'title' | 'year' | 'rating' | 'rtScore' | 'metacritic' | 'seasons' | 'added'
  sortOrder?: 'asc' | 'desc'
}

export interface EpisodeRow {
  id: string
  season_number: number
  episode_number: number
  /** Last number a file holding several episodes covers; null = one episode */
  episode_number_end: number | null
  title: string
  overview: string | null
  premiere_date: string | null
  runtime_minutes: number | null
  community_rating: number | null
  poster_url: string | null
  // Current-user watch state (LEFT JOINed from watch_history)
  played: boolean
  play_count: number
  last_played_at: Date | string | null
  /** Resume position as a whole percent (0-100), or null when never started */
  progress_percent: number | null
}

export interface TmdbSeasonSummary {
  season_number: number
  episode_count: number
  air_date: string | null
}

/** Per-season view of what has aired (TMDB) vs what the media server holds. */
export interface SeasonAvailability {
  season_number: number
  episodes_on_server: number
  /** null for specials / seasons TMDB has no data for */
  tmdb_episode_count: number | null
  /** Aired episodes, capped at (next episode - 1) for the season currently airing */
  aired_episodes: number | null
  /** aired_episodes - episodes_on_server, floored at 0; always 0 when unknown */
  missing_episodes: number
  has_aired: boolean
}

export interface EpisodesResponse {
  episodes: EpisodeRow[]
  seasons: Record<number, EpisodeRow[]>
  totalEpisodes: number
  seasonCount: number
  seasonAvailability: SeasonAvailability[]
  /** Total aired-but-absent episodes across all seasons */
  missingEpisodes: number
}

export interface SeriesWatchStatsResponse {
  currentlyWatching: number
  totalViewers: number
  completedViewers: number
  totalEpisodes: number
  totalEpisodePlays: number
  favoritedEpisodes: number
  firstWatched: Date | null
  lastWatched: Date | null
  averageUserRating: number | null
  totalRatings: number
  averageProgress: number
  householdReach?: HouseholdReach
}

export interface SeriesFilterRangesResponse {
  year: { min: number; max: number }
  seasons: { min: number; max: number }
  rating: { min: number; max: number }
}
