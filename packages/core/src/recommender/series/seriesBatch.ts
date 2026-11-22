import { createChildLogger } from '../../lib/logger.js'
import { query } from '../../lib/db.js'
import { clampRating } from '../shared/syncHelpers.js'
import type { PreparedSeries } from './syncTypes.js'
import {
  addToRebindIndex,
  decideIncoming,
  type RebindIndex,
  type TitleYearRow,
} from '../shared/titleYearRebind.js'
import { keepStoredJsonArray, keepStoredText, keepStoredTextArray, keepStoredValue } from '../shared/keepStored.js'
import { writeAddedDates } from '../shared/libraryAddedDates.js'

const logger = createChildLogger('sync-series')

export async function processSeriesBatch(
  seriesList: PreparedSeries[],
  existingProviderIds: Set<string>,
  rebindIndex: RebindIndex<TitleYearRow>,
  liveProviderIds: ReadonlySet<string>,
  phase: 'listing' | 'final',
  jobId: string
): Promise<{ added: number; updated: number; deferred: PreparedSeries[] }> {
  // Separate into updates and inserts
  const toUpdate: PreparedSeries[] = []
  const toInsert: PreparedSeries[] = []
  // Series whose provider id is new but which match a stored row by title+year
  // or, failing that, by external id (the server re-issued the id).
  // `previousId` is the row they take over.
  const toUpdateByTitleYear: Array<PreparedSeries & { previousId: string }> = []
  // Shows nothing claimed while libraries are still being listed; matched
  // again, external ids included, once every library has answered.
  const deferred: PreparedSeries[] = []

  for (const ps of seriesList) {
    // Title+year alone is not an identity: two different shows can share both.
    // A row is taken over only when no external id contradicts it, and by
    // external id only in the final phase, against a row whose own item is
    // gone from the server (shared/titleYearRebind.ts).
    const decision = decideIncoming(
      rebindIndex,
      existingProviderIds,
      {
        providerItemId: ps.series.id,
        title: ps.series.name,
        originalTitle: ps.series.originalTitle,
        year: ps.series.year,
        tmdbId: ps.series.tmdbId,
        imdbId: ps.series.imdbId,
        tvdbId: ps.series.tvdbId,
      },
      (id) => liveProviderIds.has(id),
      phase
    )
    if (decision.kind === 'update') {
      toUpdate.push(ps)
    } else if (decision.kind === 'takeover') {
      toUpdateByTitleYear.push({ ...ps, previousId: decision.match.previousId })
    } else if (decision.kind === 'defer') {
      deferred.push(ps)
    } else {
      toInsert.push(ps)
      addToRebindIndex(
        rebindIndex,
        {
          providerItemId: ps.series.id,
          tmdbId: ps.series.tmdbId,
          imdbId: ps.series.imdbId,
          tvdbId: ps.series.tvdbId,
          titles: [ps.series.name, ps.series.originalTitle],
        },
        ps.series.name,
        ps.series.year
      )
    }
  }

  let added = 0
  let updated = 0

  // Bulk UPDATE existing series
  // Note: Array columns (genres, air_days, directors, writers, tags, production_countries) are passed as JSONB
  // and converted back to text[] in SQL to avoid unnest() flattening 2D arrays incorrectly
  if (toUpdate.length > 0) {
    try {
      const result = await query(
        `UPDATE series SET
          title = data.title,
          original_title = ${keepStoredText('original_title', 'series')},
          sort_title = data.sort_title,
          year = ${keepStoredValue('year', 'series')},
          end_year = ${keepStoredValue('end_year', 'series')},
          genres = ${keepStoredTextArray('genres', 'series')},
          overview = ${keepStoredText('overview', 'series')},
          tagline = ${keepStoredText('tagline', 'series')},
          community_rating = ${keepStoredValue('community_rating', 'series')},
          critic_rating = ${keepStoredValue('critic_rating', 'series')},
          content_rating = ${keepStoredText('content_rating', 'series')},
          status = ${keepStoredText('status', 'series')},
          total_seasons = ${keepStoredValue('total_seasons', 'series')},
          total_episodes = ${keepStoredValue('total_episodes', 'series')},
          air_days = COALESCE(ARRAY(SELECT jsonb_array_elements_text(data.air_days)), '{}'),
          network = ${keepStoredText('network', 'series')},
          studios = ${keepStoredJsonArray('studios', 'series')},
          directors = ${keepStoredTextArray('directors', 'series')},
          writers = ${keepStoredTextArray('writers', 'series')},
          actors = ${keepStoredJsonArray('actors', 'series')},
          imdb_id = data.imdb_id,
          tmdb_id = data.tmdb_id,
          tvdb_id = data.tvdb_id,
          tags = COALESCE(ARRAY(SELECT jsonb_array_elements_text(data.tags)), '{}'),
          production_countries = ${keepStoredTextArray('production_countries', 'series')},
          awards = data.awards,
          poster_url = data.poster_url,
          backdrop_url = data.backdrop_url,
          provider_library_id = data.provider_library_id,
          updated_at = NOW()
        FROM (
          SELECT * FROM unnest(
            $1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[],
            $7::jsonb[], $8::text[], $9::text[], $10::real[], $11::real[],
            $12::text[], $13::text[], $14::int[], $15::int[], $16::jsonb[],
            $17::text[], $18::jsonb[], $19::jsonb[], $20::jsonb[], $21::jsonb[],
            $22::text[], $23::text[], $24::text[], $25::jsonb[], $26::jsonb[],
            $27::text[], $28::text[], $29::text[], $30::text[]
          ) AS t(
            provider_item_id, title, original_title, sort_title, year, end_year,
            genres, overview, tagline, community_rating, critic_rating, content_rating,
            status, total_seasons, total_episodes, air_days, network, studios,
            directors, writers, actors, imdb_id, tmdb_id, tvdb_id, tags,
            production_countries, awards, poster_url, backdrop_url, provider_library_id
          )
        ) AS data
        WHERE series.provider_item_id = data.provider_item_id`,
        [
          toUpdate.map((ps) => ps.series.id),
          toUpdate.map((ps) => ps.series.name),
          toUpdate.map((ps) => ps.series.originalTitle || null),
          toUpdate.map((ps) => ps.series.sortName || null),
          toUpdate.map((ps) => ps.series.year || null),
          toUpdate.map((ps) => ps.series.endYear || null),
          toUpdate.map((ps) => JSON.stringify(ps.series.genres || [])),
          toUpdate.map((ps) => ps.series.overview || null),
          toUpdate.map((ps) => ps.series.tagline || null),
          toUpdate.map((ps) => clampRating(ps.series.communityRating)),
          toUpdate.map((ps) => clampRating(ps.series.criticRating)),
          toUpdate.map((ps) => ps.series.contentRating || null),
          toUpdate.map((ps) => ps.series.status || null),
          toUpdate.map((ps) => ps.series.totalSeasons || null),
          toUpdate.map((ps) => ps.series.totalEpisodes || null),
          toUpdate.map((ps) => JSON.stringify(ps.series.airDays || [])),
          toUpdate.map((ps) => ps.series.network || null),
          toUpdate.map((ps) => JSON.stringify(ps.series.studios || [])),
          toUpdate.map((ps) => JSON.stringify(ps.series.directors || [])),
          toUpdate.map((ps) => JSON.stringify(ps.series.writers || [])),
          toUpdate.map((ps) => JSON.stringify(ps.series.actors || [])),
          toUpdate.map((ps) => ps.series.imdbId || null),
          toUpdate.map((ps) => ps.series.tmdbId || null),
          toUpdate.map((ps) => ps.series.tvdbId || null),
          toUpdate.map((ps) => JSON.stringify(ps.series.tags || [])),
          toUpdate.map((ps) => JSON.stringify(ps.series.productionCountries || [])),
          toUpdate.map((ps) => ps.series.awards || null),
          toUpdate.map((ps) => ps.posterUrl),
          toUpdate.map((ps) => ps.backdropUrl),
          toUpdate.map((ps) => ps.libraryId),
        ]
      )
      updated = result.rowCount || toUpdate.length
    } catch (err) {
      logger.error({ err, count: toUpdate.length }, 'Failed to bulk update series')
    }
  }

  // Bulk UPDATE series matched by title+year (different provider_item_id)
  // This ensures metadata like posters gets refreshed even when Emby/Jellyfin item IDs change
  if (toUpdateByTitleYear.length > 0) {
    try {
      const result = await query(
        `UPDATE series SET
          provider_item_id = data.provider_item_id,
          title = data.title,
          year = ${keepStoredValue('year', 'series')},
          original_title = ${keepStoredText('original_title', 'series')},
          sort_title = data.sort_title,
          end_year = ${keepStoredValue('end_year', 'series')},
          genres = ${keepStoredTextArray('genres', 'series')},
          overview = ${keepStoredText('overview', 'series')},
          tagline = ${keepStoredText('tagline', 'series')},
          community_rating = ${keepStoredValue('community_rating', 'series')},
          critic_rating = ${keepStoredValue('critic_rating', 'series')},
          content_rating = ${keepStoredText('content_rating', 'series')},
          status = ${keepStoredText('status', 'series')},
          total_seasons = ${keepStoredValue('total_seasons', 'series')},
          total_episodes = ${keepStoredValue('total_episodes', 'series')},
          air_days = COALESCE(ARRAY(SELECT jsonb_array_elements_text(data.air_days)), '{}'),
          network = ${keepStoredText('network', 'series')},
          studios = ${keepStoredJsonArray('studios', 'series')},
          directors = ${keepStoredTextArray('directors', 'series')},
          writers = ${keepStoredTextArray('writers', 'series')},
          actors = ${keepStoredJsonArray('actors', 'series')},
          imdb_id = data.imdb_id,
          tmdb_id = data.tmdb_id,
          tvdb_id = data.tvdb_id,
          tags = COALESCE(ARRAY(SELECT jsonb_array_elements_text(data.tags)), '{}'),
          production_countries = ${keepStoredTextArray('production_countries', 'series')},
          awards = data.awards,
          poster_url = data.poster_url,
          backdrop_url = data.backdrop_url,
          provider_library_id = data.provider_library_id,
          updated_at = NOW()
        FROM (
          SELECT * FROM unnest(
            $1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::int[],
            $7::jsonb[], $8::text[], $9::text[], $10::real[], $11::real[],
            $12::text[], $13::text[], $14::int[], $15::int[], $16::jsonb[],
            $17::text[], $18::jsonb[], $19::jsonb[], $20::jsonb[], $21::jsonb[],
            $22::text[], $23::text[], $24::text[], $25::jsonb[], $26::jsonb[],
            $27::text[], $28::text[], $29::text[], $30::text[], $31::text[]
          ) AS t(
            provider_item_id, title, year, original_title, sort_title, end_year,
            genres, overview, tagline, community_rating, critic_rating, content_rating,
            status, total_seasons, total_episodes, air_days, network, studios,
            directors, writers, actors, imdb_id, tmdb_id, tvdb_id, tags,
            production_countries, awards, poster_url, backdrop_url, provider_library_id,
            previous_id
          )
        ) AS data
        WHERE series.provider_item_id = data.previous_id`,
        [
          toUpdateByTitleYear.map((ps) => ps.series.id),
          toUpdateByTitleYear.map((ps) => ps.series.name),
          toUpdateByTitleYear.map((ps) => ps.series.year || null),
          toUpdateByTitleYear.map((ps) => ps.series.originalTitle || null),
          toUpdateByTitleYear.map((ps) => ps.series.sortName || null),
          toUpdateByTitleYear.map((ps) => ps.series.endYear || null),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.genres || [])),
          toUpdateByTitleYear.map((ps) => ps.series.overview || null),
          toUpdateByTitleYear.map((ps) => ps.series.tagline || null),
          toUpdateByTitleYear.map((ps) => clampRating(ps.series.communityRating)),
          toUpdateByTitleYear.map((ps) => clampRating(ps.series.criticRating)),
          toUpdateByTitleYear.map((ps) => ps.series.contentRating || null),
          toUpdateByTitleYear.map((ps) => ps.series.status || null),
          toUpdateByTitleYear.map((ps) => ps.series.totalSeasons || null),
          toUpdateByTitleYear.map((ps) => ps.series.totalEpisodes || null),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.airDays || [])),
          toUpdateByTitleYear.map((ps) => ps.series.network || null),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.studios || [])),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.directors || [])),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.writers || [])),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.actors || [])),
          toUpdateByTitleYear.map((ps) => ps.series.imdbId || null),
          toUpdateByTitleYear.map((ps) => ps.series.tmdbId || null),
          toUpdateByTitleYear.map((ps) => ps.series.tvdbId || null),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.tags || [])),
          toUpdateByTitleYear.map((ps) => JSON.stringify(ps.series.productionCountries || [])),
          toUpdateByTitleYear.map((ps) => ps.series.awards || null),
          toUpdateByTitleYear.map((ps) => ps.posterUrl),
          toUpdateByTitleYear.map((ps) => ps.backdropUrl),
          toUpdateByTitleYear.map((ps) => ps.libraryId),
          toUpdateByTitleYear.map((ps) => ps.previousId),
        ]
      )
      updated += result.rowCount || 0
      // Also update provider IDs set so we don't process these again
      for (const ps of toUpdateByTitleYear) {
        existingProviderIds.add(ps.series.id)
      }
      if (toUpdateByTitleYear.length > 0) {
        logger.info(
          { count: result.rowCount, total: toUpdateByTitleYear.length },
          'Updated series by title+year match (metadata refresh)'
        )
      }
    } catch (err) {
      logger.error({ err, count: toUpdateByTitleYear.length }, 'Failed to bulk update series by title+year')
    }
  }

  // Bulk INSERT new series
  // Note: Array columns (genres, air_days, directors, writers, tags, production_countries) are passed as JSONB
  // and converted back to text[] in SQL to avoid unnest() flattening 2D arrays incorrectly
  if (toInsert.length > 0) {
    try {
      const result = await query(
        `INSERT INTO series (
          provider_item_id, title, original_title, sort_title, year, end_year,
          genres, overview, tagline, community_rating, critic_rating, content_rating,
          status, total_seasons, total_episodes, air_days, network, studios,
          directors, writers, actors, imdb_id, tmdb_id, tvdb_id, tags,
          production_countries, awards, poster_url, backdrop_url, provider_library_id
        )
        SELECT
          t.provider_item_id, t.title, t.original_title, t.sort_title, t.year, t.end_year,
          COALESCE(ARRAY(SELECT jsonb_array_elements_text(t.genres)), '{}'),
          t.overview, t.tagline, t.community_rating, t.critic_rating, t.content_rating,
          t.status, t.total_seasons, t.total_episodes,
          COALESCE(ARRAY(SELECT jsonb_array_elements_text(t.air_days)), '{}'),
          t.network, t.studios,
          COALESCE(ARRAY(SELECT jsonb_array_elements_text(t.directors)), '{}'),
          COALESCE(ARRAY(SELECT jsonb_array_elements_text(t.writers)), '{}'),
          t.actors, t.imdb_id, t.tmdb_id, t.tvdb_id,
          COALESCE(ARRAY(SELECT jsonb_array_elements_text(t.tags)), '{}'),
          COALESCE(ARRAY(SELECT jsonb_array_elements_text(t.production_countries)), '{}'),
          t.awards, t.poster_url, t.backdrop_url, t.provider_library_id
        FROM unnest(
          $1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[],
          $7::jsonb[], $8::text[], $9::text[], $10::real[], $11::real[],
          $12::text[], $13::text[], $14::int[], $15::int[], $16::jsonb[],
          $17::text[], $18::jsonb[], $19::jsonb[], $20::jsonb[], $21::jsonb[],
          $22::text[], $23::text[], $24::text[], $25::jsonb[], $26::jsonb[],
          $27::text[], $28::text[], $29::text[], $30::text[]
        ) AS t(
          provider_item_id, title, original_title, sort_title, year, end_year,
          genres, overview, tagline, community_rating, critic_rating, content_rating,
          status, total_seasons, total_episodes, air_days, network, studios,
          directors, writers, actors, imdb_id, tmdb_id, tvdb_id, tags,
          production_countries, awards, poster_url, backdrop_url, provider_library_id
        )
        ON CONFLICT (provider_item_id) DO NOTHING`,
        [
          toInsert.map((ps) => ps.series.id),
          toInsert.map((ps) => ps.series.name),
          toInsert.map((ps) => ps.series.originalTitle || null),
          toInsert.map((ps) => ps.series.sortName || null),
          toInsert.map((ps) => ps.series.year || null),
          toInsert.map((ps) => ps.series.endYear || null),
          toInsert.map((ps) => JSON.stringify(ps.series.genres || [])),
          toInsert.map((ps) => ps.series.overview || null),
          toInsert.map((ps) => ps.series.tagline || null),
          toInsert.map((ps) => clampRating(ps.series.communityRating)),
          toInsert.map((ps) => clampRating(ps.series.criticRating)),
          toInsert.map((ps) => ps.series.contentRating || null),
          toInsert.map((ps) => ps.series.status || null),
          toInsert.map((ps) => ps.series.totalSeasons || null),
          toInsert.map((ps) => ps.series.totalEpisodes || null),
          toInsert.map((ps) => JSON.stringify(ps.series.airDays || [])),
          toInsert.map((ps) => ps.series.network || null),
          toInsert.map((ps) => JSON.stringify(ps.series.studios || [])),
          toInsert.map((ps) => JSON.stringify(ps.series.directors || [])),
          toInsert.map((ps) => JSON.stringify(ps.series.writers || [])),
          toInsert.map((ps) => JSON.stringify(ps.series.actors || [])),
          toInsert.map((ps) => ps.series.imdbId || null),
          toInsert.map((ps) => ps.series.tmdbId || null),
          toInsert.map((ps) => ps.series.tvdbId || null),
          toInsert.map((ps) => JSON.stringify(ps.series.tags || [])),
          toInsert.map((ps) => JSON.stringify(ps.series.productionCountries || [])),
          toInsert.map((ps) => ps.series.awards || null),
          toInsert.map((ps) => ps.posterUrl),
          toInsert.map((ps) => ps.backdropUrl),
          toInsert.map((ps) => ps.libraryId),
        ]
      )
      added = result.rowCount || toInsert.length
      for (const ps of toInsert) {
        existingProviderIds.add(ps.series.id)
      }
    } catch (err) {
      logger.error({ err, count: toInsert.length }, 'Failed to bulk insert series')
    }
  }

  // When the server added each show, when it last added an episode, and the
  // show's folder (shared/libraryAddedDates.ts).
  await writeAddedDates(
    'series',
    [...toUpdate, ...toUpdateByTitleYear, ...toInsert].map((ps) => ({
      providerItemId: ps.series.id,
      dateAdded: ps.series.dateAdded,
      lastMediaAdded: ps.series.lastMediaAdded,
      path: ps.series.path,
    })),
    jobId
  )

  return { added, updated, deferred }
}
