/**
 * The person page's two requests, answered apart so neither waits for the
 * other: the page draws its header at once and asks for both together.
 *
 * - Profile (`GET /api/discover/person/:name/profile`): portrait, biography,
 *   dates, birthplace. The media server's record of the person first, TMDb's
 *   for the fields it leaves empty.
 * - Titles (`GET /api/discover/person/:name`): the library titles crediting the
 *   person, with how they are credited, and the header counts.
 *
 * TMDb's person is used by either only once it agrees with the library: one
 * title the library credits by name carries a TMDb id TMDb credits them on
 * (core discover/personTmdbCredits.ts). The titles then take TMDb's roles and
 * the titles the name match missed; the profile takes TMDb's biography.
 *
 * The name match reads the stored `credited_name_keys` (`0232`, core
 * discover/personNameMatch.ts), an index lookup. Matching each row's cast JSON
 * read the cast of every title in the library on each visit.
 */

import type { FastifyBaseLogger } from 'fastify'
import {
  creditedNameSql,
  displayRatingSql,
  getCachedOrFetchCombinedCredits,
  getCachedOrFetchPersonDetails,
  getPersonMediaServerDetails,
  resolveTmdbPersonId,
  resolveTmdbPersonProfileImageUrl,
  tmdbCreditsByTitle,
  tmdbPersonAgreesWithLibrary,
  tmdbTitleKey,
  type LibraryScope,
  type LibraryTitleRef,
  type TmdbTitleCredit,
} from '@aperture/core'
import { query } from '../../lib/db.js'
import { scopeClause } from '../../lib/viewerScope.js'
import {
  personCreditItem,
  personCreditStats,
  sortPersonCredits,
  tmdbIdsThatAddTitles,
  type ContentItem,
  type PersonCreditRow,
  type PersonCreditStats,
} from './personCredits.js'

export interface PersonProfileResponse {
  name: string
  imageUrl: string | null
  /** TMDb profile URL when the media server has no portrait (null when not known). */
  tmdbFallbackImageUrl: string | null
  overview: string | null
  birthDate: string | null
  deathDate: string | null
  birthPlace: string | null
}

export interface PersonTitlesResponse {
  name: string
  movies: ContentItem[]
  series: ContentItem[]
  stats: PersonCreditStats
}

type Alias = 'm' | 's'

const TABLE: Record<Alias, string> = { m: 'movies', s: 'series' }

// The flags say HOW the person is credited: the page groups titles by medium
// and role, the way its "Not in your library" section groups TMDb's. They run
// only on the rows the name match found. The media server records cast,
// directors and writers; a show's creators come from TMDb in their own column
// (series.directors is empty for nearly every show, see CLAUDE.md, creators
// rule); a film's cinematographers, composers and editors come from TMDb
// enrichment. Every column read here is folded into `credited_name_keys`
// (personPage.test.ts checks), or its people find nothing.
//
// `lower() = lower()`, as the stored keys compare: a person is one person
// whatever case a credit was stored in, and a `_` or `%` in a name is not a
// wildcard (ILIKE's would be). Accents still count.
const named = (column: string) =>
  `EXISTS (SELECT 1 FROM unnest(COALESCE(${column}, '{}')) AS credited(name) WHERE lower(credited.name) = lower($1))`
const castNamed = (alias: Alias) =>
  `EXISTS (SELECT 1 FROM jsonb_array_elements(${alias}.actors) AS a WHERE lower(a->>'name') = lower($1))`

/** The row the page shows for a title crediting the name bound at `$1`. */
const creditColumns = (alias: Alias) => `
          ${alias}.id,
          ${alias}.tmdb_id::text AS tmdb_id,
          ${alias}.title,
          ${alias}.year,
          ${alias}.poster_url,
          ${alias}.backdrop_url,
          ${alias}.genres,
          ${displayRatingSql(alias)} AS community_rating,
          ${castNamed(alias)} AS is_actor,
          ${
            // A show's directors column is the media server's Director AND
            // Creator people in one list (both mappers), and at series level
            // those are its creators; it is read as Creator, with TMDb's.
            alias === 's'
              ? `false AS is_director,
          (${named('s.directors')} OR ${named('s.tmdb_creators')}) AS is_creator,
          false AS is_cinematographer,
          false AS is_composer,
          false AS is_editor,`
              : `${named('m.directors')} AS is_director,
          false AS is_creator,
          ${named('m.cinematographers')} AS is_cinematographer,
          ${named('m.composers')} AS is_composer,
          ${named('m.editors')} AS is_editor,`
          }
          ${named(`${alias}.writers`)} AS is_writer,
          (
            SELECT a->>'role' FROM jsonb_array_elements(${alias}.actors) AS a
            WHERE lower(a->>'name') = lower($1)
            LIMIT 1
          ) AS role`

/** Titles in the viewer's scope crediting the name, in any role. */
async function nameMatchedRows(
  scope: LibraryScope,
  alias: Alias,
  name: string
): Promise<PersonCreditRow[]> {
  const params: unknown[] = [name]
  const inScope = scopeClause(scope, alias, params)
  const result = await query<PersonCreditRow>(
    `SELECT ${creditColumns(alias)}
     FROM ${TABLE[alias]} ${alias}
     WHERE ${creditedNameSql(alias, '$1')} AND ${inScope}`,
    params
  )
  return result.rows
}

/** Only the TMDb ids of those titles: all the profile needs for the agreement. */
async function nameMatchedRefs(scope: LibraryScope, name: string): Promise<LibraryTitleRef[]> {
  const read = async (alias: Alias): Promise<LibraryTitleRef[]> => {
    const params: unknown[] = [name]
    const inScope = scopeClause(scope, alias, params)
    const result = await query<{ tmdb_id: string | null }>(
      `SELECT ${alias}.tmdb_id::text AS tmdb_id
       FROM ${TABLE[alias]} ${alias}
       WHERE ${creditedNameSql(alias, '$1')} AND ${inScope}`,
      params
    )
    const media = alias === 'm' ? ('movie' as const) : ('tv' as const)
    return result.rows.map((row) => ({ media, tmdbId: row.tmdb_id }))
  }
  const [movies, series] = await Promise.all([read('m'), read('s')])
  return [...movies, ...series]
}

/**
 * TMDb's credits for the person by title, or null when TMDb has no such person,
 * the lookup failed, or its person is not the library's.
 */
async function agreedTmdbCredits(
  name: string,
  tmdbPersonId: number | null,
  nameMatched: readonly LibraryTitleRef[],
  log: FastifyBaseLogger
): Promise<Map<string, TmdbTitleCredit> | null> {
  if (tmdbPersonId == null) return null
  const credits = await getCachedOrFetchCombinedCredits(name, tmdbPersonId).catch((err: unknown) => {
    log.warn({ err, tmdbPersonId }, 'TMDb person credits lookup failed')
    return null
  })
  if (!credits) return null
  const byTitle = tmdbCreditsByTitle(credits)
  return tmdbPersonAgreesWithLibrary(byTitle, nameMatched) ? byTitle : null
}

/** Library titles TMDb credits the person on that the name match missed. */
async function tmdbOnlyRows(
  scope: LibraryScope,
  alias: Alias,
  name: string,
  agreed: ReadonlyMap<string, TmdbTitleCredit>,
  found: readonly PersonCreditRow[]
): Promise<PersonCreditRow[]> {
  const tmdbIds = tmdbIdsThatAddTitles(agreed, alias === 'm' ? 'movie' : 'tv')
  if (tmdbIds.length === 0) return []
  const params: unknown[] = [name]
  const inScope = scopeClause(scope, alias, params)
  params.push(tmdbIds)
  const idsParam = `$${params.length}`
  params.push(found.map((r) => r.id))
  const foundParam = `$${params.length}`
  // Trimmed as the agreement check and the "Not in your library" list read a
  // stored id, so a title counted as held is also found.
  const result = await query<PersonCreditRow>(
    `SELECT ${creditColumns(alias)}
     FROM ${TABLE[alias]} ${alias}
     WHERE trim(${alias}.tmdb_id) = ANY(${idsParam}::text[])
       AND NOT (${alias}.id = ANY(${foundParam}::uuid[]))
       AND ${inScope}`,
    params
  )
  return result.rows
}

/** The titles half: what the library holds of theirs, and how they are credited. */
export async function loadPersonTitles(
  scope: LibraryScope,
  name: string,
  log: FastifyBaseLogger
): Promise<PersonTitlesResponse> {
  const [movieRows, seriesRows, tmdbPersonId] = await Promise.all([
    nameMatchedRows(scope, 'm', name),
    nameMatchedRows(scope, 's', name),
    resolveTmdbPersonId(name),
  ])

  const agreed = await agreedTmdbCredits(
    name,
    tmdbPersonId,
    [
      ...movieRows.map((r) => ({ media: 'movie' as const, tmdbId: r.tmdb_id })),
      ...seriesRows.map((r) => ({ media: 'tv' as const, tmdbId: r.tmdb_id })),
    ],
    log
  )

  const [extraMovies, extraSeries] = agreed
    ? await Promise.all([
        tmdbOnlyRows(scope, 'm', name, agreed, movieRows),
        tmdbOnlyRows(scope, 's', name, agreed, seriesRows),
      ])
    : [[], []]

  const itemFor = (media: 'movie' | 'tv') => (r: PersonCreditRow) =>
    personCreditItem(r, r.tmdb_id ? agreed?.get(tmdbTitleKey(media, r.tmdb_id)) : undefined)
  const movies = sortPersonCredits([...movieRows, ...extraMovies].map(itemFor('movie')))
  const series = sortPersonCredits([...seriesRows, ...extraSeries].map(itemFor('tv')))

  return { name, movies, series, stats: personCreditStats(movies, series) }
}

/** The profile half: who they are. */
export async function loadPersonProfile(
  scope: LibraryScope,
  name: string,
  log: FastifyBaseLogger
): Promise<PersonProfileResponse> {
  // Asked together: the media server's record leaves a death date empty for
  // everyone alive, so TMDb is nearly always consulted, and its answers are
  // cached (person_tmdb_profile_cache).
  const [personDetails, tmdbProfile, nameMatched] = await Promise.all([
    getPersonMediaServerDetails(name),
    resolveTmdbPersonProfileImageUrl(name),
    nameMatchedRefs(scope, name),
  ])

  // TMDb's details are asked for only for the person the library agreed on,
  // and only when the media server leaves a field empty.
  const needsTmdbDetails =
    !personDetails?.overview?.trim() ||
    !personDetails?.birthDate ||
    !personDetails?.deathDate ||
    !personDetails?.birthPlace?.trim()
  const tmdbPersonId = tmdbProfile.tmdbPersonId
  const agreed =
    needsTmdbDetails && tmdbPersonId != null
      ? await agreedTmdbCredits(name, tmdbPersonId, nameMatched, log)
      : null
  const tmdbBio =
    agreed && tmdbPersonId != null
      ? await getCachedOrFetchPersonDetails(name, tmdbPersonId).catch((err: unknown) => {
          log.warn({ err, tmdbPersonId }, 'TMDb person details lookup failed')
          return null
        })
      : null

  // A field the media server leaves empty takes TMDb's, field by field.
  return {
    name,
    // Through our proxy, which asks the media server for the person by name.
    imageUrl: `/api/media/images/Persons/${encodeURIComponent(name)}/Images/Primary`,
    tmdbFallbackImageUrl: tmdbProfile.imageUrl,
    overview: personDetails?.overview?.trim() || tmdbBio?.biography || null,
    birthDate: personDetails?.birthDate || tmdbBio?.birthday || null,
    deathDate: personDetails?.deathDate || tmdbBio?.deathday || null,
    birthPlace: personDetails?.birthPlace?.trim() || tmdbBio?.placeOfBirth || null,
  }
}
