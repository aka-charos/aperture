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
  normalizePersonNameKey,
  shownBiography,
  tmdbCreditsByTitle,
  tmdbPersonAgreesWithLibrary,
  tmdbTitleKey,
  type LibraryScope,
  type LibraryTitleRef,
  type PersonCacheMode,
  type PersonCreditsGapResult,
  type PersonMediaServerDetails,
  type ShownBiography,
  type TmdbCombinedCreditsResponse,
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
  overviewTranslation?: {
    language: string
    sourceLanguage: string
    text: string
    /** Of an earlier biography: `overview` changed since; translated again on the next run. */
    outdated?: true
  }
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

/** What a profile read decided, for the refresh job. */
export interface ProfileReadFacts {
  /**
   * TMDb's details (biography, dates, birthplace) were wanted: its person
   * agrees with the library and the media server leaves a field empty.
   */
  tmdbDetailsWanted: boolean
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

/** What is stored about a person, for {@link storedBiographyState}. */
export interface StoredPersonRecord {
  /** The media server was asked about the person (`person_media_server_cache` has a row). */
  serverLookedUp: boolean
  /** The media server's biography; null for none, or nobody there. */
  serverOverview: string | null
  /** TMDb's name search was asked (`person_tmdb_profile_cache` has a row). */
  tmdbSearched: boolean
  /** The TMDb person the name search found; null for nobody. */
  tmdbPersonId: number | null
  /** Which TMDb person the stored details (biography) were read for; null when never read. */
  detailsTmdbPersonId: number | null
  tmdbBiography: string | null
}

/**
 * What a profile shows as the person's biography, from stored answers only:
 * - `shown`: the media server's, else TMDb's, which counts only when it was
 *   read for the person the name search found AND that person agrees with the
 *   library, as {@link loadPersonProfile} decides;
 * - `none`: what is stored settles that the profile shows no biography;
 * - `unknown`: an answer that would decide it is not stored yet.
 *
 * `agreement` is whether TMDb's person agrees with the library, from the
 * stored credits; null when they are not stored. Pure; pinned by
 * `personPage.test.ts` against {@link profileFrom}.
 */
export function storedBiographyState(
  name: string,
  stored: StoredPersonRecord,
  agreement: boolean | null
): { kind: 'shown'; biography: ShownBiography } | { kind: 'none' } | { kind: 'unknown' } {
  const server = shownBiography(stored.serverOverview, null)
  if (server) return { kind: 'shown', biography: { name, text: server, from: 'server' } }
  if (!stored.serverLookedUp || !stored.tmdbSearched) return { kind: 'unknown' }
  if (stored.tmdbPersonId == null) return { kind: 'none' }
  const detailsForPerson = stored.detailsTmdbPersonId === stored.tmdbPersonId
  const tmdb = detailsForPerson ? shownBiography(null, stored.tmdbBiography) : null
  if (detailsForPerson && !tmdb) return { kind: 'none' }
  if (agreement == null) return { kind: 'unknown' }
  if (!agreement) return { kind: 'none' }
  if (!tmdb) return { kind: 'unknown' }
  return { kind: 'shown', biography: { name, text: tmdb, from: 'tmdb' } }
}

/** People read per query: a TMDb credits list can be large. */
const STORED_BIOGRAPHY_CHUNK = 100

/**
 * The biography each person's profile shows in `scope`, decided from what is
 * stored only (never TMDb or the media server), for the biography translation
 * job: the people `refresh-analysis-people` keeps filled. `withoutBiography`
 * lists the people whose stored answers settle that they have none (their
 * translations can go); a person whose answers are not stored yet is in
 * neither list. `cancelled` when `shouldCancel` answered true part-way.
 */
export async function storedShownBiographies(
  scope: LibraryScope,
  names: readonly string[],
  shouldCancel: () => boolean | Promise<boolean> = () => false
): Promise<{ biographies: ShownBiography[]; withoutBiography: string[]; cancelled: boolean }> {
  const biographies: ShownBiography[] = []
  const withoutBiography: string[] = []
  for (let i = 0; i < names.length; i += STORED_BIOGRAPHY_CHUNK) {
    if (await shouldCancel()) return { biographies, withoutBiography, cancelled: true }
    const chunk = names.slice(i, i + STORED_BIOGRAPHY_CHUNK)
    const rows = await query<{
      name_key: string
      server_looked_up: boolean
      server_overview: string | null
      tmdb_searched: boolean
      tmdb_person_id: number | null
      details_tmdb_person_id: number | null
      biography: string | null
    }>(
      `SELECT k.name_key,
              ms.name_key IS NOT NULL AS server_looked_up,
              CASE WHEN ms.not_found THEN NULL ELSE ms.overview END AS server_overview,
              tp.name_key IS NOT NULL AS tmdb_searched,
              CASE WHEN tp.not_found THEN NULL ELSE tp.tmdb_person_id END AS tmdb_person_id,
              CASE WHEN tp.details_cached_at IS NULL THEN NULL ELSE tp.details_tmdb_person_id END
                AS details_tmdb_person_id,
              tp.biography
         FROM unnest($1::text[]) AS k(name_key)
         LEFT JOIN person_media_server_cache ms ON ms.name_key = k.name_key
         LEFT JOIN person_tmdb_profile_cache tp ON tp.name_key = k.name_key`,
      [chunk.map(normalizePersonNameKey)]
    )
    const byKey = new Map(rows.rows.map((row) => [row.name_key, row]))
    for (const name of chunk) {
      const row = byKey.get(normalizePersonNameKey(name))
      if (!row) continue
      const stored: StoredPersonRecord = {
        serverLookedUp: row.server_looked_up,
        serverOverview: row.server_overview,
        tmdbSearched: row.tmdb_searched,
        tmdbPersonId: row.tmdb_person_id,
        detailsTmdbPersonId: row.details_tmdb_person_id,
        tmdbBiography: row.biography,
      }
      // The agreement is read only when it decides the answer.
      let state = storedBiographyState(name, stored, null)
      if (state.kind === 'unknown' && stored.serverLookedUp && stored.tmdbSearched) {
        state = storedBiographyState(name, stored, await agreesFromStored(scope, name, row.name_key))
      }
      if (state.kind === 'shown') biographies.push(state.biography)
      else if (state.kind === 'none') withoutBiography.push(name)
    }
  }
  return { biographies, withoutBiography, cancelled: false }
}

/**
 * Whether TMDb's person agrees with the library in `scope`, from the stored
 * credits only; null when no credits are stored.
 */
async function agreesFromStored(scope: LibraryScope, name: string, nameKey: string): Promise<boolean | null> {
  const row = (
    await query<{ combined_credits_json: TmdbCombinedCreditsResponse | null }>(
      `SELECT combined_credits_json FROM person_tmdb_profile_cache WHERE name_key = $1`,
      [nameKey]
    )
  ).rows[0]
  if (!row?.combined_credits_json) return null
  return tmdbPersonAgreesWithLibrary(tmdbCreditsByTitle(row.combined_credits_json), await nameMatchedRefs(scope, name))
}

/**
 * The profile with its biography in the reader's language when one is stored
 * (core translation/biographies.ts): `lang` is the language the page is
 * displayed in, else the viewer's (`userId` null: `lang` only, no settings
 * read). Never fails over the translation.
 */
export async function withBiographyTranslation(
  profile: PersonProfileResponse,
  lang: string | undefined,
  userId: string | null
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
  options: PersonReadOptions & { quick?: boolean; onFacts?: (facts: ProfileReadFacts) => void } = {}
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
    options.onFacts?.({ tmdbDetailsWanted: false })
    return { ...profileFrom(name, personDetails, null), ...refreshingFor(name, options) }
  }

  // TMDb's details only when the media server leaves a field empty.
  const needsTmdbDetails =
    !personDetails?.overview?.trim() ||
    !personDetails?.birthDate ||
    !personDetails?.deathDate ||
    !personDetails?.birthPlace?.trim()
  options.onFacts?.({ tmdbDetailsWanted: needsTmdbDetails })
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
