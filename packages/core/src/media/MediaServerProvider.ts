import type {
  AuthResult,
  MediaServerUser,
  Library,
  MediaServerStudio,
  PaginationOptions,
  PaginatedResult,
  Movie,
  Series,
  Episode,
  WatchedItem,
  WatchedEpisode,
  PersonDetails,
  PlaylistCreateResult,
  CollectionCreateResult,
  LibraryCreateResult,
  PlaylistItem,
  ContentSection,
  MediaServerTag,
} from './types.js'
import type { MediaFile } from './mediaFiles.js'

/**
 * Abstract interface for media server providers (Emby/Jellyfin)
 */
export interface MediaServerProvider {
  /**
   * Provider type identifier
   */
  readonly type: 'emby' | 'jellyfin'

  /**
   * Base URL of the media server
   */
  readonly baseUrl: string

  // =========================================================================
  // Authentication
  // =========================================================================

  /**
   * Authenticate a user by username and password
   * Returns user info and access token for making API calls on their behalf
   */
  authenticateByName(username: string, password: string): Promise<AuthResult>

  /**
   * Server identity and version. Both providers have always implemented this;
   * it was missing from the interface, so callers duck-typed it and dropped
   * `version` — which the home-section version gate needs.
   */
  getServerInfo(apiKey: string): Promise<{ id: string; name: string; version: string }>

  // =========================================================================
  // Users
  // =========================================================================

  /**
   * Get all users from the media server
   * Requires admin API key
   */
  getUsers(apiKey: string): Promise<MediaServerUser[]>

  /**
   * Get a specific user by ID
   * Requires admin API key
   */
  getUserById(apiKey: string, userId: string): Promise<MediaServerUser>

  // =========================================================================
  // Libraries
  // =========================================================================

  /**
   * Get all libraries from the media server
   */
  getLibraries(apiKey: string): Promise<Library[]>

  /**
   * Every studio and network the server lists, with the image it holds for
   * each (Thumb, else Primary). Read-only: Aperture never uploads one.
   */
  getStudios(apiKey: string): Promise<MediaServerStudio[]>

  /**
   * Get only movie libraries from the media server
   * Convenience method that filters getLibraries() to 'movies' collection type
   */
  getMovieLibraries(apiKey: string): Promise<Library[]>

  /**
   * Create a virtual library pointing to a directory
   * Used for STRM-based recommendation libraries
   */
  createVirtualLibrary(
    apiKey: string,
    name: string,
    path: string,
    collectionType: 'movies' | 'tvshows'
  ): Promise<LibraryCreateResult>

  /**
   * Remove a virtual library from the media server. Emby removes by the
   * library's id, Jellyfin by its display name, so callers pass both as the
   * server reported them (`getLibraries`).
   */
  deleteVirtualLibrary(apiKey: string, library: { id: string; name: string }): Promise<void>

  /**
   * Get user's current library access settings
   */
  getUserLibraryAccess(
    apiKey: string,
    userId: string
  ): Promise<{ enableAllFolders: boolean; enabledFolders: string[] }>

  /**
   * Update user's library access permissions
   * Controls which libraries a user can see (uses GUIDs)
   */
  updateUserLibraryAccess(
    apiKey: string,
    userId: string,
    allowedLibraryGuids: string[]
  ): Promise<void>

  /**
   * Trigger a library refresh/scan
   */
  refreshLibrary(apiKey: string, libraryId: string): Promise<void>

  /**
   * Set the default sort order for a library for a specific user
   * This affects the initial view when the user first visits the library
   */
  setLibrarySortPreference(
    apiKey: string,
    userId: string,
    libraryId: string,
    sortBy?: string,
    sortOrder?: 'Ascending' | 'Descending'
  ): Promise<void>

  // =========================================================================
  // Items (Movies)
  // =========================================================================

  /**
   * Get all movies from the media server
   * Supports pagination for large libraries
   */
  getMovies(apiKey: string, options?: PaginationOptions): Promise<PaginatedResult<Movie>>

  /**
   * Get a user's watch history for movies
   * Returns played items with watch data
   * @param sinceDate - If provided, only return items played since this date (delta sync)
   */
  getWatchHistory(apiKey: string, userId: string, sinceDate?: Date): Promise<WatchedItem[]>

  /**
   * Get movie by ID
   */
  getMovieById(apiKey: string, movieId: string): Promise<Movie | null>

  // =========================================================================
  // Items (TV Series)
  // =========================================================================

  /**
   * Get only TV show libraries from the media server
   * Convenience method that filters getLibraries() to 'tvshows' collection type
   */
  getTvShowLibraries(apiKey: string): Promise<Library[]>

  /**
   * Get all TV series from the media server
   * Supports pagination for large libraries
   */
  getSeries(apiKey: string, options?: PaginationOptions): Promise<PaginatedResult<Series>>

  /**
   * Get series by ID
   */
  getSeriesById(apiKey: string, seriesId: string): Promise<Series | null>

  /**
   * Get all episodes from the media server
   * Can optionally filter by series ID
   * Supports pagination for large libraries
   */
  getEpisodes(
    apiKey: string,
    options?: PaginationOptions & { seriesId?: string }
  ): Promise<PaginatedResult<Episode>>

  /**
   * Get episode by ID
   */
  getEpisodeById(apiKey: string, episodeId: string): Promise<Episode | null>

  /**
   * A movie's (or episode's) files, read live: path, container, size and the
   * subtitle tracks of each version (`mediaFiles.ts`). Throws when the server
   * cannot be read; an item without files answers [].
   */
  getItemMediaFiles(apiKey: string, itemId: string): Promise<MediaFile[]>

  /** Every episode file under a series, read live (`mediaFilesRead.ts`). */
  getSeriesMediaFiles(apiKey: string, seriesId: string): Promise<MediaFile[]>

  /**
   * Get a user's watch history for TV series/episodes
   * Returns played episodes with watch data
   * @param sinceDate - If provided, only return items played since this date (delta sync)
   */
  getSeriesWatchHistory(apiKey: string, userId: string, sinceDate?: Date): Promise<WatchedEpisode[]>

  /**
   * List favorited series item ids for a user (paginated)
   */
  getFavoriteSeriesIdsForUser(apiKey: string, userId: string): Promise<string[]>

  /**
   * Mark a series item as favorite for a user
   */
  favoriteSeriesItem(apiKey: string, userId: string, itemId: string): Promise<void>

  /**
   * Remove favorite from a series item for a user (idempotent)
   */
  unfavoriteSeriesItem(apiKey: string, userId: string, itemId: string): Promise<void>

  /**
   * Mark any item (movie, series, …) as favorite for a user
   */
  favoriteItem(apiKey: string, userId: string, itemId: string): Promise<void>

  /**
   * Remove favorite from any item for a user (idempotent)
   */
  unfavoriteItem(apiKey: string, userId: string, itemId: string): Promise<void>

  /**
   * Whether an item is currently favorited by a user
   */
  isItemFavorite(apiKey: string, userId: string, itemId: string): Promise<boolean>

  // =========================================================================
  // Persons
  // =========================================================================

  /**
   * Get Person item metadata (biography, birth/death date, birthplace).
   * Resolves by item id when known (from synced cast personId), else by exact name match.
   * Returns null when the person is not found on the server.
   */
  getPersonDetails(
    apiKey: string,
    opts: { name: string; personId?: string }
  ): Promise<PersonDetails | null>

  // =========================================================================
  // Playlists
  // =========================================================================

  /**
   * Create or update a playlist
   * If playlist exists, updates its contents; otherwise creates new
   */
  createOrUpdatePlaylist(
    apiKey: string,
    userId: string,
    name: string,
    itemIds: string[]
  ): Promise<PlaylistCreateResult>

  /**
   * Create a playlist with an overview/description
   */
  createPlaylistWithOverview(
    apiKey: string,
    userId: string,
    name: string,
    itemIds: string[],
    overview?: string
  ): Promise<PlaylistCreateResult>

  /**
   * Write a playlist's description without touching its contents.
   *
   * Separate from createPlaylistWithOverview because editing a description should not re-write
   * the item list. Non-fatal in both providers — a stale description never fails the caller.
   */
  updatePlaylistOverview(
    apiKey: string,
    userId: string,
    playlistId: string,
    overview: string
  ): Promise<void>

  /**
   * Delete a playlist
   */
  deletePlaylist(apiKey: string, playlistId: string): Promise<void>

  /**
   * The id of the playlist with exactly this name among a user's playlists, or
   * null. Playlists belong to a user, so the owner must be named.
   */
  findPlaylistByName(apiKey: string, userId: string, name: string): Promise<string | null>

  /**
   * Get items in a playlist
   */
  getPlaylistItems(apiKey: string, playlistId: string): Promise<PlaylistItem[]>

  /**
   * Remove items from a playlist
   */
  removePlaylistItems(apiKey: string, playlistId: string, itemIds: string[]): Promise<void>

  /**
   * Add items to a playlist
   */
  addPlaylistItems(apiKey: string, playlistId: string, itemIds: string[]): Promise<void>

  // =========================================================================
  // Collections (Box Sets)
  // =========================================================================

  /**
   * Create or update a collection (Box Set)
   * Collections group items within libraries and appear in the browse view
   * Unlike playlists, collections are not ordered
   *
   * @param opts.rankAndPin - When true (default), pins the collection to the top of the library
   *   and rewrites each member's global sort name to "NN - Title" for showcase ordering (used by
   *   Top Picks). Pass false for user-generated collections to leave member sort names untouched.
   * @param opts.overview - Description to write into the Box Set's Overview, on create and update
   *   alike. The Collections endpoint takes no Overview, so it costs a separate item update.
   */
  createOrUpdateCollection(
    apiKey: string,
    name: string,
    itemIds: string[],
    opts?: { rankAndPin?: boolean; overview?: string }
  ): Promise<CollectionCreateResult>

  /**
   * Write a collection's description without touching its contents. Server-wide, so no user
   * context. Non-fatal in both providers.
   */
  updateCollectionOverview(apiKey: string, collectionId: string, overview: string): Promise<void>

  /**
   * Delete a collection
   * @param opts.clearRankSortNames - Also remove the "NN - Title" sort-name prefix the collection
   *   wrote on its members. Only for a collection created with rankAndPin (Top Picks): any other
   *   collection never wrote one, and a member's prefix may belong to another collection.
   */
  deleteCollection(
    apiKey: string,
    collectionId: string,
    opts?: { clearRankSortNames?: boolean }
  ): Promise<void>

  /** The id of the collection (Box Set) with exactly this name, or null. */
  findCollectionByName(apiKey: string, name: string): Promise<string | null>

  /**
   * Get items in a collection
   */
  getCollectionItems(apiKey: string, collectionId: string): Promise<string[]>

  /**
   * Add items to a collection
   */
  addCollectionItems(apiKey: string, collectionId: string, itemIds: string[]): Promise<void>

  /**
   * Remove items from a collection
   */
  removeCollectionItems(apiKey: string, collectionId: string, itemIds: string[]): Promise<void>

  // =========================================================================
  // Genres
  // =========================================================================

  /**
   * Get all available genres from the media server
   * Returns unique genre names sorted alphabetically
   */
  getGenres(apiKey: string): Promise<string[]>

  // =========================================================================
  // Home screen sections and item tags (Emby only — Jellyfin stubs throw)
  // =========================================================================

  /** A user's configured home-screen rows. */
  getHomeSections(apiKey: string, userId: string): Promise<ContentSection[]>

  /**
   * Create a section (no `Id`) or update one (with `Id`). Emby answers with an
   * empty body, so a created section's id is learnt by reading the list back.
   */
  saveHomeSection(apiKey: string, userId: string, section: ContentSection): Promise<void>

  deleteHomeSections(apiKey: string, userId: string, sectionIds: string[]): Promise<void>

  moveHomeSections(apiKey: string, userId: string, sectionIds: string[], newIndex: number): Promise<void>

  /** Every tag whose name starts with `prefix`, with its id. */
  getTagsByPrefix(apiKey: string, prefix: string): Promise<MediaServerTag[]>

  /** Ids of every movie and series carrying the tag. */
  getItemIdsWithTag(apiKey: string, tagName: string): Promise<string[]>

  /** Tag one item. Writes only the item's tag list, on the original item. */
  addItemTag(apiKey: string, itemId: string, tag: MediaServerTag): Promise<void>

  removeItemTag(apiKey: string, itemId: string, tag: MediaServerTag): Promise<void>

  // =========================================================================
  // Utilities
  // =========================================================================

  /**
   * Build URL for a poster image
   */
  getPosterUrl(itemId: string, imageTag?: string): string

  /**
   * Build URL for a backdrop image
   */
  getBackdropUrl(itemId: string, imageTag?: string): string

  /**
   * Build URL for a banner image
   */
  getBannerUrl(itemId: string, imageTag?: string): string

  /**
   * Build URL for a logo image
   */
  getLogoUrl(itemId: string, imageTag?: string): string

  /**
   * Build URL for an art image
   */
  getArtUrl(itemId: string, imageTag?: string): string

  /**
   * Build URL for a thumb/landscape image
   */
  getThumbUrl(itemId: string, imageTag?: string): string

  /**
   * Build streaming URL for an item (no API key - client authenticates via session)
   */
  getStreamUrl(itemId: string): string

  // =========================================================================
  // Watch History Management
  // =========================================================================

  /**
   * Mark a movie as watched/played.
   *
   * `playedAt` backdates the play. Omit it and the server stamps its own now,
   * which is the existing behaviour of the Mark Watched button.
   *
   * The wire format differs between the two servers and each implementation
   * formats its own — Emby wants `yyyyMMddHHmmss`, Jellyfin wants ISO 8601.
   * A shared formatter returning one string would be silently wrong for one of
   * them, and neither server rejects a date it cannot parse: it just stamps
   * now instead, so the failure looks like the feature working.
   */
  markMoviePlayed(apiKey: string, userId: string, movieId: string, playedAt?: Date): Promise<void>

  /**
   * Mark a movie as unwatched/unplayed
   */
  markMovieUnplayed(apiKey: string, userId: string, movieId: string): Promise<void>

  /**
   * Mark an episode as unwatched/unplayed
   */
  markEpisodeUnplayed(apiKey: string, userId: string, episodeId: string): Promise<void>

  /**
   * Mark all episodes in a season as unwatched/unplayed
   * Returns the count of episodes marked
   */
  markSeasonUnplayed(
    apiKey: string,
    userId: string,
    seriesId: string,
    seasonNumber: number
  ): Promise<{ markedCount: number }>

  /**
   * Mark all episodes in a series as unwatched/unplayed
   * Returns the count of episodes marked
   */
  markSeriesUnplayed(
    apiKey: string,
    userId: string,
    seriesId: string
  ): Promise<{ markedCount: number }>
}
