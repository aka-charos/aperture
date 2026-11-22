/**
 * Media Server Provider Types
 */

export type MediaServerType = 'emby' | 'jellyfin'

/**
 * The media server rejected the credentials (HTTP 401).
 *
 * Distinct from every other authentication failure — a timeout, a 5xx, an
 * unreachable host — because only this one says anything about the user. The
 * login route counts it toward the per-account lockout; the others must not,
 * or a media server outage locks out every user who retries during it.
 */
export class InvalidCredentialsError extends Error {
  constructor(message = 'Invalid username or password') {
    super(message)
    this.name = 'InvalidCredentialsError'
  }
}

export interface AuthResult {
  userId: string
  accessToken: string
  userName: string
  isAdmin: boolean
  serverId?: string
}

export interface MediaServerUser {
  id: string
  name: string
  serverId?: string
  isAdmin: boolean
  isDisabled: boolean
  lastActivityDate?: string
  primaryImageTag?: string
  maxParentalRating?: number // NULL means unrestricted
  email?: string // Email from Emby Connect or user configuration
  /**
   * Which libraries the server lets this account open (Policy EnableAllFolders /
   * EnabledFolders). Folders are named by GUID on Emby and may be item ids on
   * Jellyfin; `libraryIdsFromFolderAccess` translates them.
   */
  folderAccess?: { enableAllFolders: boolean; enabledFolders: string[] }
}

export interface Library {
  id: string // ItemId - for Items API (/Items/...)
  virtualFolderId?: string // VirtualFolder Id - for library options API
  guid: string // Used for user permissions in Emby/Jellyfin
  name: string
  collectionType: string
  path?: string
  /**
   * Every folder the library reads, as the media server sees it (VirtualFolder
   * `Locations`). Emby does not send `Path` on a virtual folder, so this is
   * the one field that says what a library points at — which is how a library
   * Aperture generated can be recognised with no record of it.
   */
  locations?: string[]
  refreshStatus?: string
}

export interface PlaylistItem {
  id: string
  playlistItemId: string // The entry ID within the playlist (for removal)
  title: string
  year: number | null
  posterUrl: string | null
  runtime: number | null // in minutes
}

export interface PaginationOptions {
  startIndex?: number
  limit?: number
  sortBy?: string
  sortOrder?: 'Ascending' | 'Descending'
  filters?: Record<string, string>
  /** Filter by parent library IDs (only return items from these libraries) */
  parentIds?: string[]
}

export interface PaginatedResult<T> {
  items: T[]
  totalRecordCount: number
  startIndex: number
}

export interface Movie {
  id: string
  name: string
  originalTitle?: string
  sortName?: string
  year?: number
  premiereDate?: string
  genres: string[]
  overview?: string
  tagline?: string
  communityRating?: number
  criticRating?: number
  contentRating?: string // MPAA rating (PG-13, R, etc.)
  runtimeTicks?: number
  path?: string
  /** When the media server added it to its library (DateCreated, ISO). */
  dateAdded?: string
  mediaSources?: MediaSource[]
  posterImageTag?: string
  backdropImageTag?: string
  userData?: UserData
  /** The parent library ID this movie belongs to */
  parentId?: string
  /** Production studios with IDs for image lookups */
  studios?: Array<{ id?: string; name: string; imageTag?: string }>
  /** Director names */
  directors?: string[]
  /** Writer names */
  writers?: string[]
  /** Cast with name, role, and thumbnail */
  actors?: Array<{ name: string; role?: string; thumb?: string; personId?: string }>
  /** External IDs */
  imdbId?: string
  tmdbId?: string
  /** User-defined tags */
  tags?: string[]
  /** Production countries */
  productionCountries?: string[]
  /** Awards text */
  awards?: string
  /** Video quality info */
  videoResolution?: string
  videoCodec?: string
  audioCodec?: string
  container?: string
}

export interface MediaSource {
  id: string
  path: string
  container: string
  size?: number
  bitrate?: number
}

export interface UserData {
  playCount: number
  isFavorite: boolean
  lastPlayedDate?: string
  playbackPositionTicks?: number
  played: boolean
}

export interface WatchedItem {
  movieId: string
  playCount: number
  isFavorite: boolean
  lastPlayedDate?: string
  userRating?: number
  tmdbId?: string
  imdbId?: string
  played?: boolean
  playbackPositionTicks?: number
  runtimeTicks?: number
}

export interface WatchedEpisode {
  episodeId: string
  seriesId: string
  seasonNumber?: number
  episodeNumber?: number
  playCount: number
  isFavorite: boolean
  lastPlayedDate?: string
  userRating?: number
  tmdbId?: string
  imdbId?: string
  tvdbId?: string
  played?: boolean
  playbackPositionTicks?: number
  runtimeTicks?: number
}

export interface Series {
  id: string
  name: string
  originalTitle?: string
  sortName?: string
  year?: number // First air year
  endYear?: number // Last air year (null if ongoing)
  premiereDate?: string
  genres: string[]
  overview?: string
  tagline?: string
  communityRating?: number
  criticRating?: number
  contentRating?: string // TV-MA, TV-14, etc.
  status?: string // 'Continuing', 'Ended'
  totalSeasons?: number
  totalEpisodes?: number
  airDays?: string[]
  network?: string
  /** The series folder on the media server (Path). */
  path?: string
  /** When the media server added it to its library (DateCreated, ISO). */
  dateAdded?: string
  /** When the media server last added an episode under it (DateLastMediaAdded, ISO). */
  lastMediaAdded?: string
  posterImageTag?: string
  backdropImageTag?: string
  userData?: UserData
  /** The parent library ID this series belongs to */
  parentId?: string
  /** Production studios/networks with IDs for image lookups */
  studios?: Array<{ id?: string; name: string; imageTag?: string }>
  /** Series creators/showrunners */
  directors?: string[]
  /** Writers */
  writers?: string[]
  /** Cast with name, role, and thumbnail */
  actors?: Array<{ name: string; role?: string; thumb?: string; personId?: string }>
  /** External IDs */
  imdbId?: string
  tmdbId?: string
  tvdbId?: string
  /** User-defined tags */
  tags?: string[]
  /** Production countries */
  productionCountries?: string[]
  /** Awards text */
  awards?: string
}

export interface Episode {
  id: string
  seriesId: string
  seriesName: string
  seasonNumber: number
  episodeNumber: number
  /** Last number a multi-episode item covers; absent = this one episode (`episodeNumberEnd`). */
  episodeNumberEnd?: number
  name: string
  overview?: string
  premiereDate?: string
  year?: number
  runtimeTicks?: number
  communityRating?: number
  posterImageTag?: string
  userData?: UserData
  path?: string
  mediaSources?: MediaSource[]
  /** Episode director(s) */
  directors?: string[]
  /** Episode writer(s) */
  writers?: string[]
  /** Guest stars */
  guestStars?: Array<{ name: string; role?: string; thumb?: string }>
}

/**
 * Person (actor/director/…) item metadata from the media server.
 * On Person items, Emby/Jellyfin reuse movie fields: PremiereDate = birth date,
 * EndDate = death date, ProductionLocations[0] = birthplace.
 */
export interface PersonDetails {
  /** Media server Person item id */
  id: string
  name: string
  /** Biography */
  overview: string | null
  /** ISO date string */
  birthDate: string | null
  /** ISO date string */
  deathDate: string | null
  birthPlace: string | null
}

export interface PlaylistCreateResult {
  playlistId: string
}

export interface CollectionCreateResult {
  collectionId: string
}

export interface LibraryCreateResult {
  libraryId: string
  alreadyExists?: boolean
}


// ============================================================================
// Home screen sections (Emby ContentService / TagService)
// ============================================================================

/**
 * Emby `ItemsQuery` — the filter a dynamic-media home section runs. Only the
 * fields Aperture writes are modelled; the index signature keeps the rest.
 */
export interface ContentSectionQuery {
  TagIds?: string[]
  GenreIds?: string[]
  StudioIds?: string[]
  CollectionTypes?: string[]
  IsFavorite?: boolean
  IsPlayed?: boolean
  IsResumable?: boolean
  [key: string]: unknown
}

/**
 * Emby `ContentSection` — one row on a user's home screen. Field names are
 * Emby's own (PascalCase) because the object round-trips: a section read from
 * the server is written back with its Id to update it, and anything Aperture
 * does not model (display mode, image type, a viewer's own tweaks) must survive
 * that trip. Hence the index signature.
 */
export interface ContentSection {
  Id?: string
  Name?: string
  CustomName?: string
  Subtitle?: string
  SectionType?: string
  ItemTypes?: string[]
  ParentId?: string
  Query?: ContentSectionQuery
  SortBy?: string
  SortOrder?: string
  [key: string]: unknown
}

/** A tag as the media server lists it. `id` is absent until the tag exists. */
export interface MediaServerTag {
  name: string
  id?: string
}

/** A studio image type Aperture reads (media/studioImages.ts). */
export type StudioImageType = 'Thumb' | 'Primary'

/** One studio or network the media server lists, with the image it holds. */
export interface MediaServerStudio {
  id: string
  name: string
  /** The image to show, or null when the server holds none. */
  image: { type: StudioImageType; tag: string } | null
}
