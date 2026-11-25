/**
 * Jellyfin Provider
 *
 * Main provider class that implements MediaServerProvider interface.
 * Delegates to modular implementations for each feature area.
 */

import type { MediaServerProvider } from '../MediaServerProvider.js'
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
} from '../types.js'

import { JellyfinProviderBase } from './base.js'
import { authenticateByName, getServerInfo } from './auth.js'
import { getStudios } from '../studioImages.js'
import { getUsers, getUserById } from './users.js'
import {
  getLibraries,
  getMovieLibraries,
  getTvShowLibraries,
  createVirtualLibrary,
  deleteVirtualLibrary as deleteVirtualLibraryFromServer,
  getUserLibraryAccess,
  updateUserLibraryAccess,
  refreshLibrary,
  setLibrarySortPreference,
} from './libraries.js'
import { getMovies, getMovieById, getWatchHistory, markMoviePlayed, markMovieUnplayed } from './movies.js'
import {
  getSeries,
  getSeriesById,
  getEpisodes,
  getEpisodeById,
  getSeriesWatchHistory,
  markEpisodeUnplayed,
  markSeasonUnplayed,
  markSeriesUnplayed,
} from './series.js'
import {
  getFavoriteSeriesIdsForUser as fetchFavoriteSeriesIdsForUser,
  favoriteSeriesItem as postFavoriteSeriesItem,
  unfavoriteSeriesItem as deleteFavoriteSeriesItem,
  favoriteItem as postFavoriteItem,
  unfavoriteItem as deleteFavoriteItem,
  isItemFavorite as fetchIsItemFavorite,
} from './favorites.js'
import { getPersonDetails } from './persons.js'
import { getItemMediaFiles, getSeriesMediaFiles } from './mediaFiles.js'
import type { MediaFile } from '../mediaFiles.js'
import {
  createOrUpdatePlaylist,
  createPlaylistWithOverview,
  updatePlaylistOverview,
  deletePlaylist,
  findPlaylistByName,
  getPlaylistItems,
  removePlaylistItems,
  addPlaylistItems,
  getGenres,
} from './playlists.js'
import {
  createOrUpdateCollection,
  updateCollectionOverview,
  deleteCollection,
  findCollectionByName,
  getCollectionItems,
  addCollectionItems,
  removeCollectionItems,
} from './collections.js'
import {
  getHomeSections,
  saveHomeSection,
  deleteHomeSections,
  moveHomeSections,
  getTagsByPrefix,
  getItemIdsWithTag,
  addItemTag,
  removeItemTag,
} from './homeSections.js'

export class JellyfinProvider extends JellyfinProviderBase implements MediaServerProvider {
  // Authentication
  async authenticateByName(username: string, password: string): Promise<AuthResult> {
    return authenticateByName(this, username, password)
  }

  async getServerInfo(apiKey: string): Promise<{ id: string; name: string; version: string }> {
    return getServerInfo(this, apiKey)
  }

  // Users
  async getUsers(apiKey: string): Promise<MediaServerUser[]> {
    return getUsers(this, apiKey)
  }

  async getUserById(apiKey: string, userId: string): Promise<MediaServerUser> {
    return getUserById(this, apiKey, userId)
  }

  // Libraries
  async getLibraries(apiKey: string): Promise<Library[]> {
    return getLibraries(this, apiKey)
  }

  async getStudios(apiKey: string): Promise<MediaServerStudio[]> {
    return getStudios(this, apiKey)
  }

  async getMovieLibraries(apiKey: string): Promise<Library[]> {
    return getMovieLibraries(this, apiKey)
  }

  async getTvShowLibraries(apiKey: string): Promise<Library[]> {
    return getTvShowLibraries(this, apiKey)
  }

  async createVirtualLibrary(
    apiKey: string,
    name: string,
    path: string,
    collectionType: 'movies' | 'tvshows'
  ): Promise<LibraryCreateResult> {
    return createVirtualLibrary(this, apiKey, name, path, collectionType)
  }

  async deleteVirtualLibrary(apiKey: string, library: { id: string; name: string }): Promise<void> {
    return deleteVirtualLibraryFromServer(this, apiKey, library.name)
  }

  async getUserLibraryAccess(
    apiKey: string,
    userId: string
  ): Promise<{ enableAllFolders: boolean; enabledFolders: string[] }> {
    return getUserLibraryAccess(this, apiKey, userId)
  }

  async updateUserLibraryAccess(
    apiKey: string,
    userId: string,
    allowedLibraryGuids: string[]
  ): Promise<void> {
    return updateUserLibraryAccess(this, apiKey, userId, allowedLibraryGuids)
  }

  async refreshLibrary(apiKey: string, libraryId: string): Promise<void> {
    return refreshLibrary(this, apiKey, libraryId)
  }

  async setLibrarySortPreference(
    apiKey: string,
    userId: string,
    libraryId: string,
    sortBy?: string,
    sortOrder?: 'Ascending' | 'Descending'
  ): Promise<void> {
    return setLibrarySortPreference(this, apiKey, userId, libraryId, sortBy, sortOrder)
  }

  // Movies
  async getMovies(
    apiKey: string,
    options: PaginationOptions = {}
  ): Promise<PaginatedResult<Movie>> {
    return getMovies(this, apiKey, options)
  }

  async getMovieById(apiKey: string, movieId: string): Promise<Movie | null> {
    return getMovieById(this, apiKey, movieId)
  }

  async getWatchHistory(apiKey: string, userId: string, sinceDate?: Date): Promise<WatchedItem[]> {
    return getWatchHistory(this, apiKey, userId, sinceDate)
  }

  // Series
  async getSeries(
    apiKey: string,
    options: PaginationOptions = {}
  ): Promise<PaginatedResult<Series>> {
    return getSeries(this, apiKey, options)
  }

  async getSeriesById(apiKey: string, seriesId: string): Promise<Series | null> {
    return getSeriesById(this, apiKey, seriesId)
  }

  async getEpisodes(
    apiKey: string,
    options: PaginationOptions & { seriesId?: string } = {}
  ): Promise<PaginatedResult<Episode>> {
    return getEpisodes(this, apiKey, options)
  }

  async getEpisodeById(apiKey: string, episodeId: string): Promise<Episode | null> {
    return getEpisodeById(this, apiKey, episodeId)
  }

  async getItemMediaFiles(apiKey: string, itemId: string): Promise<MediaFile[]> {
    return getItemMediaFiles(this, apiKey, itemId)
  }

  async getSeriesMediaFiles(apiKey: string, seriesId: string): Promise<MediaFile[]> {
    return getSeriesMediaFiles(this, apiKey, seriesId)
  }

  async getSeriesWatchHistory(apiKey: string, userId: string, sinceDate?: Date): Promise<WatchedEpisode[]> {
    return getSeriesWatchHistory(this, apiKey, userId, sinceDate)
  }

  async getFavoriteSeriesIdsForUser(apiKey: string, userId: string): Promise<string[]> {
    return fetchFavoriteSeriesIdsForUser(this, apiKey, userId)
  }

  async favoriteSeriesItem(apiKey: string, userId: string, itemId: string): Promise<void> {
    return postFavoriteSeriesItem(this, apiKey, userId, itemId)
  }

  async unfavoriteSeriesItem(apiKey: string, userId: string, itemId: string): Promise<void> {
    return deleteFavoriteSeriesItem(this, apiKey, userId, itemId)
  }

  async favoriteItem(apiKey: string, userId: string, itemId: string): Promise<void> {
    return postFavoriteItem(this, apiKey, userId, itemId)
  }

  async unfavoriteItem(apiKey: string, userId: string, itemId: string): Promise<void> {
    return deleteFavoriteItem(this, apiKey, userId, itemId)
  }

  async isItemFavorite(apiKey: string, userId: string, itemId: string): Promise<boolean> {
    return fetchIsItemFavorite(this, apiKey, userId, itemId)
  }

  // Persons
  async getPersonDetails(
    apiKey: string,
    opts: { name: string; personId?: string }
  ): Promise<PersonDetails | null> {
    return getPersonDetails(this, apiKey, opts)
  }

  // Playlists
  async createOrUpdatePlaylist(
    apiKey: string,
    userId: string,
    name: string,
    itemIds: string[]
  ): Promise<PlaylistCreateResult> {
    return createOrUpdatePlaylist(this, apiKey, userId, name, itemIds)
  }

  async createPlaylistWithOverview(
    apiKey: string,
    userId: string,
    name: string,
    itemIds: string[],
    overview?: string
  ): Promise<PlaylistCreateResult> {
    return createPlaylistWithOverview(this, apiKey, userId, name, itemIds, overview)
  }

  async updatePlaylistOverview(
    apiKey: string,
    userId: string,
    playlistId: string,
    overview: string
  ): Promise<void> {
    return updatePlaylistOverview(this, apiKey, userId, playlistId, overview)
  }

  async deletePlaylist(apiKey: string, playlistId: string): Promise<void> {
    return deletePlaylist(this, apiKey, playlistId)
  }

  async findPlaylistByName(apiKey: string, userId: string, name: string): Promise<string | null> {
    return findPlaylistByName(this, apiKey, userId, name)
  }

  async getPlaylistItems(apiKey: string, playlistId: string): Promise<PlaylistItem[]> {
    return getPlaylistItems(this, apiKey, playlistId)
  }

  async removePlaylistItems(apiKey: string, playlistId: string, entryIds: string[]): Promise<void> {
    return removePlaylistItems(this, apiKey, playlistId, entryIds)
  }

  async addPlaylistItems(apiKey: string, playlistId: string, itemIds: string[]): Promise<void> {
    return addPlaylistItems(this, apiKey, playlistId, itemIds)
  }

  // Genres
  async getGenres(apiKey: string): Promise<string[]> {
    return getGenres(this, apiKey)
  }

  // Collections (Box Sets)
  async createOrUpdateCollection(
    apiKey: string,
    name: string,
    itemIds: string[],
    opts?: { rankAndPin?: boolean; overview?: string }
  ): Promise<CollectionCreateResult> {
    return createOrUpdateCollection(this, apiKey, name, itemIds, opts)
  }

  async updateCollectionOverview(
    apiKey: string,
    collectionId: string,
    overview: string
  ): Promise<void> {
    return updateCollectionOverview(this, apiKey, collectionId, overview)
  }

  async deleteCollection(
    apiKey: string,
    collectionId: string,
    opts?: { clearRankSortNames?: boolean }
  ): Promise<void> {
    return deleteCollection(this, apiKey, collectionId, opts)
  }

  async findCollectionByName(apiKey: string, name: string): Promise<string | null> {
    return findCollectionByName(this, apiKey, name)
  }

  async getCollectionItems(apiKey: string, collectionId: string): Promise<string[]> {
    return getCollectionItems(this, apiKey, collectionId)
  }

  async addCollectionItems(apiKey: string, collectionId: string, itemIds: string[]): Promise<void> {
    return addCollectionItems(this, apiKey, collectionId, itemIds)
  }

  async removeCollectionItems(apiKey: string, collectionId: string, itemIds: string[]): Promise<void> {
    return removeCollectionItems(this, apiKey, collectionId, itemIds)
  }

  // Home screen sections and item tags (unsupported — see ./homeSections.ts)
  async getHomeSections(apiKey: string, userId: string): Promise<ContentSection[]> {
    return getHomeSections(this, apiKey, userId)
  }

  async saveHomeSection(apiKey: string, userId: string, section: ContentSection): Promise<void> {
    return saveHomeSection(this, apiKey, userId, section)
  }

  async deleteHomeSections(apiKey: string, userId: string, sectionIds: string[]): Promise<void> {
    return deleteHomeSections(this, apiKey, userId, sectionIds)
  }

  async moveHomeSections(
    apiKey: string,
    userId: string,
    sectionIds: string[],
    newIndex: number
  ): Promise<void> {
    return moveHomeSections(this, apiKey, userId, sectionIds, newIndex)
  }

  async getTagsByPrefix(apiKey: string, prefix: string): Promise<MediaServerTag[]> {
    return getTagsByPrefix(this, apiKey, prefix)
  }

  async getItemIdsWithTag(apiKey: string, tagName: string): Promise<string[]> {
    return getItemIdsWithTag(this, apiKey, tagName)
  }

  async addItemTag(apiKey: string, itemId: string, tag: MediaServerTag): Promise<void> {
    return addItemTag(this, apiKey, itemId, tag)
  }

  async removeItemTag(apiKey: string, itemId: string, tag: MediaServerTag): Promise<void> {
    return removeItemTag(this, apiKey, itemId, tag)
  }

  // Watch History Management
  async markMoviePlayed(
    apiKey: string,
    userId: string,
    movieId: string,
    playedAt?: Date
  ): Promise<void> {
    return markMoviePlayed(this, apiKey, userId, movieId, playedAt)
  }

  async markMovieUnplayed(apiKey: string, userId: string, movieId: string): Promise<void> {
    return markMovieUnplayed(this, apiKey, userId, movieId)
  }

  async markEpisodeUnplayed(apiKey: string, userId: string, episodeId: string): Promise<void> {
    return markEpisodeUnplayed(this, apiKey, userId, episodeId)
  }

  async markSeasonUnplayed(
    apiKey: string,
    userId: string,
    seriesId: string,
    seasonNumber: number
  ): Promise<{ markedCount: number }> {
    return markSeasonUnplayed(this, apiKey, userId, seriesId, seasonNumber)
  }

  async markSeriesUnplayed(
    apiKey: string,
    userId: string,
    seriesId: string
  ): Promise<{ markedCount: number }> {
    return markSeriesUnplayed(this, apiKey, userId, seriesId)
  }
}

