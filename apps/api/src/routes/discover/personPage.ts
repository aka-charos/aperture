/**
 * The person page's requests, answered apart so none waits for another: the
 * page draws its header at once and asks for all of them together.
 *
 * - Profile (`GET /api/discover/person/:name/profile`): portrait, biography,
 *   dates, birthplace. The media server's record of the person first, TMDb's
 *   for the fields it leaves empty. With `quick=true` it is the media server's
 *   record alone, no TMDb call, so a biography the media server holds shows
 *   without waiting for TMDb; the page asks for both and draws the quick one
 *   first.
 * - Titles (`GET /api/discover/person/:name/titles`): the library titles
 *   crediting the person, with how they are credited, and the header counts.
 * - Both together (`GET /api/discover/person/:name`), the shape this route
 *   always had, for clients reading it whole.
 *
 * TMDb's person is used only once it agrees with the library: one title the
 * library credits by name carries a TMDb id TMDb credits them on (core
 * discover/personTmdbCredits.ts). The titles then take TMDb's roles and the
 * titles the name match missed; the profile takes TMDb's portrait and
 * biography. A TMDb name search can land on a namesake, so without that
 * agreement TMDb contributes nothing.
 *
 * The name match reads the stored `credited_name_keys` (`0232`, core
 * discover/personNameMatch.ts), an index lookup. Matching each row's cast JSON
 * read the cast of every title in the library on each visit.
 *
 * TMDb's answers are served from the cache, and asked about again behind the
 * answer once a week (core tmdb/personCachePolicy.ts). An answer given while
 * that runs says `refreshing: true`; the client asks once more with
 * `settle=true`, which waits (at most {@link PERSON_SETTLE_WAIT_MS}) for the
 * check to finish and answers from what it stored. The refresh job
 * (`refresh-analysis-people`) reads in `due` mode: it waits for TMDb past the
 * maximum age and never answers `refreshing`.
 */

import type { FastifyBaseLogger } from 'fastify'
import {
  creditedNameSql,
  displayRatingSql,
  getCachedOrFetchCombinedCredits,
  getCachedOrFetchPersonDetails,
  getPersonCreditsGap,
  getPersonMediaServerDetails,
  isPersonRefreshing,
  resolveLocalizedBiography,
  resolveTmdbPersonId,
  resolveTmdbPersonProfileImageUrl,
  settlePersonRefresh,
  shownBiography,
  tmdbCreditsByTitle,
  tmdbPersonAgreesWithLibrary,
  tmdbTitleKey,
  type LibraryScope,
  type LibraryTitleRef,
  type PersonCacheMode,
  type PersonCreditsGapResult,
  type PersonMediaServerDetails,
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
  /** TMDb's portrait for when the media server has none: only once TMDb's person agrees with the library. */
  tmdbFallbackImageUrl: string | null
  overview: string | null
  birthDate: string | null
  deathDate: string | null
  birthPlace: string | null
  /**
   * `overview` in the reader's language (`translate-person-biographies`), when
   * a translation of exactly that text is stored. Absent otherwise.
   */
  overviewTranslation?: { language: string; sourceLanguage: string; text: string }
  /** TMDb is being asked again behind this answer; ask once more with `settle=true`. */
  refreshing?: boolean
}

export interface PersonTitlesResponse {
  name: string
  movies: ContentItem[]
  series: ContentItem[]
  stats: PersonCreditStats
  /** As on the profile. */
  refreshing?: boolean
}

/**
 * How long a `settle=true` read waits for the background check. A TMDb
 * request is a fraction of a second; past this the stored answer stands.
 */
export const PERSON_SETTLE_WAIT_MS = 8_000

/** How a person read uses the TMDb cache. */
export interface PersonReadOptions {
  /** `due` = the refresh job. Default `view`. */
  mode?: PersonCacheMode
  /** Wait for a background check started by an earlier read first. */
  settle?: boolean
}

/** Waits when asked to, before a read. */
async function settleIfAsked(name: string, options: PersonReadOptions): Promise<void> {
  if (options.settle) await settlePersonRefresh(name, PERSON_SETTLE_WAIT_MS)
}

/** Whether to tell the client TMDb is being asked again behind the answer. */
function refreshingFor(name: string, options: PersonReadOptions): { refreshing?: true } {
  return (options.mode ?? 'view') === 'view' && isPersonRefreshing(name) ? { refreshing: true } : {}
}

type Alias = 'm' | 's'

// Written out, table and alias together, so the scope call-site scan
// (libraryScopeCallSites.test.ts) sees that this file reads titles.
const FROM: Record<Alias, string> = { m: 'FROM movies m', s: 'FROM series s' }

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

/**
 * Titles in the viewer's scope crediting the name, in any role: the one
 * definition, whatever a caller selects from them.
 */
async function nameMatched<T>(
  scope: LibraryScope,
  alias: Alias,
  name: string,
  select: string
): Promise<T[]> {
  const params: unknown[] = [name]
  const inScope = scopeClause(scope, alias, params)
  const result = await query<T>(
    `SELECT ${select}
     ${FROM[alias]}
     WHERE ${creditedNameSql(alias, '$1')} AND ${inScope}`,
    params
  )
  return result.rows
}

/** Only the TMDb ids of those titles: all the profile needs for the agreement. */
async function nameMatchedRefs(scope: LibraryScope, name: string): Promise<LibraryTitleRef[]> {
  const select = (alias: Alias) => `${alias}.tmdb_id::text AS tmdb_id`
  const [movies, series] = await Promise.all([
    nameMatched<{ tmdb_id: string | null }>(scope, 'm', name, select('m')),
    nameMatched<{ tmdb_id: string | null }>(scope, 's', name, select('s')),
  ])
  return [
    ...movies.map((row) => ({ media: 'movie' as const, tmdbId: row.tmdb_id })),
    ...series.map((row) => ({ media: 'tv' as const, tmdbId: row.tmdb_id })),
  ]
}

/**
 * TMDb's credits for the person by title, or null when TMDb has no such person,
 * the lookup failed, or its person is not the library's.
 */
async function agreedTmdbCredits(
  name: string,
  tmdbPersonId: number | null,
  nameMatchedTitles: Promise<readonly LibraryTitleRef[]> | readonly LibraryTitleRef[],
  log: FastifyBaseLogger,
  mode: PersonCacheMode
): Promise<Map<string, TmdbTitleCredit> | null> {
  if (tmdbPersonId == null) return null
  const [credits, titles] = await Promise.all([
    getCachedOrFetchCombinedCredits(name, tmdbPersonId, { mode }).catch((err: unknown) => {
      log.warn({ err, tmdbPersonId }, 'TMDb person credits lookup failed')
      return null
    }),
    nameMatchedTitles,
  ])
  if (!credits) return null
  const byTitle = tmdbCreditsByTitle(credits)
  return tmdbPersonAgreesWithLibrary(byTitle, titles) ? byTitle : null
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
     ${FROM[alias]}
     WHERE trim(${alias}.tmdb_id) = ANY(${idsParam}::text[])
       AND NOT (${alias}.id = ANY(${foundParam}::uuid[]))
       AND ${inScope}`,
    params
  )
  return result.rows
}

/**
 * TMDb's credits against the viewer's library (`/credits-gap`), read through
 * the same cache: `settle` and `refreshing` as on the profile and titles, so
 * the page's "not in your library" list redraws with the credits a check
 * stored too.
 */
export async function loadPersonCreditsGap(
  scope: LibraryScope,
  name: string,
  options: PersonReadOptions & { showAll?: boolean; maxMissing?: number } = {}
): Promise<PersonCreditsGapResult & { refreshing?: true }> {
  await settleIfAsked(name, options)
  const gap = await getPersonCreditsGap(name, {
    scope,
    showAll: options.showAll,
    maxMissing: options.maxMissing,
  })
  return { ...gap, ...refreshingFor(name, options) }
}

/** The titles half: what the library holds of theirs, and how they are credited. */
export async function loadPersonTitles(
  scope: LibraryScope,
  name: string,
  log: FastifyBaseLogger,
  options: PersonReadOptions = {}
): Promise<PersonTitlesResponse> {
  await settleIfAsked(name, options)
  const mode = options.mode ?? 'view'
  const [movieRows, seriesRows, tmdbPersonId] = await Promise.all([
    nameMatched<PersonCreditRow>(scope, 'm', name, creditColumns('m')),
    nameMatched<PersonCreditRow>(scope, 's', name, creditColumns('s')),
    resolveTmdbPersonId(name, { mode }),
  ])

  const agreed = await agreedTmdbCredits(
    name,
    tmdbPersonId,
    [
      ...movieRows.map((r) => ({ media: 'movie' as const, tmdbId: r.tmdb_id })),
      ...seriesRows.map((r) => ({ media: 'tv' as const, tmdbId: r.tmdb_id })),
    ],
    log,
    mode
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

  return { name, movies, series, stats: personCreditStats(movies, series), ...refreshingFor(name, options) }
}

/**
 * The media server's record, with TMDb's answers filling what it leaves empty,
 * field by field. `tmdb` is null unless TMDb's person agreed with the library:
 * then TMDb adds nothing, its portrait included. Pure; pinned by
 * `personPage.test.ts`.
 */
export function profileFrom(
  name: string,
  details: PersonMediaServerDetails | null,
  tmdb: {
    imageUrl: string | null
    bio: { biography: string | null; birthday: string | null; deathday: string | null; placeOfBirth: string | null } | null
  } | null
): PersonProfileResponse {
  return {
    name,
    // Through our proxy, which asks the media server for the person by name.
    imageUrl: `/api/media/images/Persons/${encodeURIComponent(name)}/Images/Primary`,
    tmdbFallbackImageUrl: tmdb?.imageUrl ?? null,
    // The one rule, shared with the translation job, so it translates this text.
    overview: shownBiography(details?.overview, tmdb?.bio?.biography),
    birthDate: details?.birthDate || tmdb?.bio?.birthday || null,
    deathDate: details?.deathDate || tmdb?.bio?.deathday || null,
    birthPlace: details?.birthPlace?.trim() || tmdb?.bio?.placeOfBirth || null,
  }
}

/**
 * The profile with its biography in the reader's language when one is stored
 * (core translation/biographies.ts): `lang` is the language the page is
 * displayed in, else the viewer's. Never fails over the translation.
 */
export async function withBiographyTranslation(
  profile: PersonProfileResponse,
  lang: string | undefined,
  userId: string
): Promise<PersonProfileResponse> {
  const translation = await resolveLocalizedBiography(profile.name, profile.overview, lang, userId)
  return translation ? { ...profile, overviewTranslation: translation } : profile
}

/**
 * The profile half: who they are. `quick` answers from the media server's
 * record alone, never waiting on TMDb.
 */
export async function loadPersonProfile(
  scope: LibraryScope,
  name: string,
  log: FastifyBaseLogger,
  options: PersonReadOptions & { quick?: boolean } = {}
): Promise<PersonProfileResponse> {
  if (options.quick) {
    return profileFrom(name, await getPersonMediaServerDetails(name), null)
  }

  await settleIfAsked(name, options)
  const mode = options.mode ?? 'view'
  const [personDetails, tmdbProfile] = await Promise.all([
    getPersonMediaServerDetails(name),
    resolveTmdbPersonProfileImageUrl(name, { mode }),
  ])
  const tmdbPersonId = tmdbProfile.tmdbPersonId
  // Read only for a person TMDb knows: the agreement is all they are for.
  const agreed =
    tmdbPersonId != null
      ? await agreedTmdbCredits(name, tmdbPersonId, nameMatchedRefs(scope, name), log, mode)
      : null
  if (!agreed || tmdbPersonId == null) {
    return { ...profileFrom(name, personDetails, null), ...refreshingFor(name, options) }
  }

  // TMDb's details only when the media server leaves a field empty.
  const needsTmdbDetails =
    !personDetails?.overview?.trim() ||
    !personDetails?.birthDate ||
    !personDetails?.deathDate ||
    !personDetails?.birthPlace?.trim()
  const bio = needsTmdbDetails
    ? await getCachedOrFetchPersonDetails(name, tmdbPersonId, { mode }).catch((err: unknown) => {
        log.warn({ err, tmdbPersonId }, 'TMDb person details lookup failed')
        return null
      })
    : null

  return {
    ...profileFrom(name, personDetails, { imageUrl: tmdbProfile.imageUrl, bio }),
    ...refreshingFor(name, options),
  }
}
