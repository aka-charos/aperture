/**
 * TMDb person search, profile images, combined credits, and DB-backed name cache.
 *
 * Every stored answer is served as it is and TMDb is asked again behind it
 * (`./personCachePolicy.ts`, the rule and its ages): a viewed person once a
 * week, without the read waiting; the refresh job past the maximum age,
 * waiting. Only a person never asked about is waited for on a view.
 */

import { query, queryOne } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { getImageUrl, tmdbLookup, tmdbRequest, type ApiLogCallback } from './client.js'
import { createBackgroundChecks } from './backgroundChecks.js'
import {
  normalizePersonNameKey,
  PERSON_RECHECK_FAILURE_BACKOFF_MS,
  answerAgeMs,
  cachedAnswerUse,
  type PersonCacheMode,
  type PersonCacheState,
} from './personCachePolicy.js'
import {
  readTmdbPersonDetails,
  type TmdbPersonDetails,
  type TmdbPersonResponse,
} from './personDetails.js'

const logger = createChildLogger('tmdb-person')

/** How a read uses the cache; `view` (the default) never waits on a stored answer. */
export interface PersonCacheOptions {
  mode?: PersonCacheMode
}

/** One part of a person's record, checked again on its own. */
type CheckedPart = 'search' | 'credits' | 'details'

/**
 * TMDb asked again behind an answer already given (`./backgroundChecks.ts`):
 * one check per person and part, a failed one backing off
 * {@link PERSON_RECHECK_FAILURE_BACKOFF_MS} so a person TMDb cannot answer
 * for is not asked about on every view. Keyed by the normalised name.
 */
const backgroundChecks = createBackgroundChecks({
  backoffMs: PERSON_RECHECK_FAILURE_BACKOFF_MS,
  maxRemembered: 2000,
  onError: (err, nameKey, part) => logger.warn({ err, nameKey, part }, 'Background TMDb person check failed'),
})

function checkBehind(nameKey: string, part: CheckedPart, run: () => Promise<boolean>): void {
  backgroundChecks.start(nameKey, part, run)
}

/** Whether TMDb is being asked again about this person behind an answer already given. */
export function isPersonRefreshing(name: string): boolean {
  return backgroundChecks.running(normalizePersonNameKey(name))
}

/**
 * Wait (at most `timeoutMs`) for this person's background checks to finish,
 * so a read made after it answers from what they stored. Never throws.
 */
export function settlePersonRefresh(name: string, timeoutMs: number): Promise<void> {
  return backgroundChecks.settle(normalizePersonNameKey(name), timeoutMs)
}

/**
 * One read per name at a time, shared across modes. A view joins a refresh
 * job's read already running (it waits for TMDb, so its answer is at least
 * as fresh); the job waits for a view's read to end and then reads itself,
 * finding whatever that read stored, so the two never ask TMDb twice.
 */
function sharedRead<T>(
  flights: Map<string, Promise<T>>,
  key: string,
  mode: PersonCacheMode,
  read: () => Promise<T>
): Promise<T> {
  const due = flights.get(`${key}#due`)
  if (mode === 'due') {
    if (due) return due
    const view = flights.get(`${key}#view`)
    const ownKey = `${key}#due`
    const own = (view ? view.then(() => undefined, () => undefined) : Promise.resolve())
      .then(read)
      .finally(() => {
        if (flights.get(ownKey) === own) flights.delete(ownKey)
      })
    flights.set(ownKey, own)
    return own
  }
  const pending = due ?? flights.get(`${key}#view`)
  if (pending) return pending
  const ownKey = `${key}#view`
  const own = read().finally(() => {
    if (flights.get(ownKey) === own) flights.delete(ownKey)
  })
  flights.set(ownKey, own)
  return own
}

export { normalizePersonNameKey }

export interface TmdbPersonSearchResult {
  id: number
  name: string
  profile_path: string | null
  popularity: number
}

interface PersonSearchResponse {
  results?: TmdbPersonSearchResult[]
}

/** Case-insensitive exact name match, else the most popular result; null when there are none. */
function choosePerson(name: string, results: TmdbPersonSearchResult[] | undefined): TmdbPersonSearchResult | null {
  if (!results?.length) {
    return null
  }
  const trimmed = name.trim().toLowerCase()
  const exactMatch = results.find((p) => p.name.toLowerCase() === trimmed)
  if (exactMatch) {
    return exactMatch
  }
  return [...results].sort((a, b) => b.popularity - a.popularity)[0]
}

/**
 * Search TMDb for a person by name; prefers case-insensitive exact name match, else highest popularity.
 * Null both when nobody matches and when TMDb could not be asked: anything that
 * keeps the answer uses {@link lookupPersonByName}.
 */
export async function searchPersonByName(
  name: string,
  options: { onLog?: ApiLogCallback } = {}
): Promise<TmdbPersonSearchResult | null> {
  const result = await tmdbRequest<PersonSearchResponse>(
    `/search/person?query=${encodeURIComponent(name)}`,
    options
  )
  return choosePerson(name, result?.results)
}

/**
 * Search TMDb for a person by name, telling "nobody by that name" (`ok` with
 * null) from a request that failed (`failed`).
 */
export async function lookupPersonByName(
  name: string
): Promise<{ status: 'ok'; person: TmdbPersonSearchResult | null } | { status: 'failed' }> {
  const answer = await tmdbLookup<PersonSearchResponse>(
    `/search/person?query=${encodeURIComponent(name)}`
  )
  if (answer.status === 'failed') {
    return { status: 'failed' }
  }
  return { status: 'ok', person: answer.status === 'ok' ? choosePerson(name, answer.data.results) : null }
}

/** Raw combined credits from TMDb (movie + TV cast and crew). */
export interface TmdbCombinedCreditsResponse {
  id?: number
  cast?: TmdbCombinedCreditEntry[]
  crew?: TmdbCombinedCreditEntry[]
}

export interface TmdbCombinedCreditEntry {
  id: number
  media_type?: string
  title?: string
  name?: string
  original_title?: string
  original_name?: string
  poster_path?: string | null
  backdrop_path?: string | null
  character?: string
  job?: string
  department?: string
  release_date?: string | null
  first_air_date?: string | null
  adult?: boolean
}

export async function getPersonCombinedCredits(
  personId: number,
  options: { onLog?: ApiLogCallback } = {}
): Promise<TmdbCombinedCreditsResponse | null> {
  return tmdbRequest<TmdbCombinedCreditsResponse>(
    `/person/${personId}/combined_credits`,
    options
  )
}

interface ProfileCacheRow {
  name_key: string
  tmdb_person_id: number | null
  profile_path: string | null
  not_found: boolean
  combined_credits_json: unknown
  combined_credits_cached_at: Date | null
  updated_at: Date
}

export async function getPersonTmdbCacheRow(
  nameKey: string
): Promise<ProfileCacheRow | null> {
  return queryOne<ProfileCacheRow>(
    `SELECT name_key, tmdb_person_id, profile_path, not_found,
            combined_credits_json, combined_credits_cached_at, updated_at
     FROM person_tmdb_profile_cache WHERE name_key = $1`,
    [nameKey]
  )
}

export async function upsertPersonTmdbCache(params: {
  nameKey: string
  tmdbPersonId: number | null
  profilePath: string | null
  notFound: boolean
}): Promise<void> {
  await query(
    `INSERT INTO person_tmdb_profile_cache (
       name_key, tmdb_person_id, profile_path, not_found, updated_at
     ) VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (name_key) DO UPDATE SET
       tmdb_person_id = EXCLUDED.tmdb_person_id,
       profile_path = EXCLUDED.profile_path,
       not_found = EXCLUDED.not_found,
       updated_at = NOW()`,
    [params.nameKey, params.tmdbPersonId, params.profilePath, params.notFound]
  )
}

export async function upsertPersonCombinedCreditsCache(
  nameKey: string,
  tmdbPersonId: number,
  json: TmdbCombinedCreditsResponse
): Promise<void> {
  await query(
    `INSERT INTO person_tmdb_profile_cache (
       name_key, tmdb_person_id, not_found,
       combined_credits_json, combined_credits_cached_at, updated_at
     ) VALUES ($1, $2, FALSE, $3::jsonb, NOW(), NOW())
     ON CONFLICT (name_key) DO UPDATE SET
       tmdb_person_id = COALESCE(person_tmdb_profile_cache.tmdb_person_id, EXCLUDED.tmdb_person_id),
       combined_credits_json = EXCLUDED.combined_credits_json,
       combined_credits_cached_at = EXCLUDED.combined_credits_cached_at,
       updated_at = NOW()`,
    [nameKey, tmdbPersonId, JSON.stringify(json)]
  )
}

export interface ResolveTmdbPersonProfileResult {
  imageUrl: string | null
  tmdbPersonId: number | null
}

/**
 * Resolve profile image URL from cache or TMDb search; upserts cache row.
 *
 * The person page asks for this three times at once (its profile, its titles
 * and the credits-gap request): concurrent callers for one name share one
 * read, so a first visit makes one TMDb search, not three.
 *
 * A found person's id is kept for good (a new search could land on a
 * namesake); a stored "nobody by this name" is served and asked about again
 * behind it, by the cache rule.
 */
export function resolveTmdbPersonProfileImageUrl(
  decodedName: string,
  options: PersonCacheOptions = {}
): Promise<ResolveTmdbPersonProfileResult> {
  const nameKey = normalizePersonNameKey(decodedName)
  const mode = options.mode ?? 'view'
  return sharedRead(profileLookupsInFlight, nameKey, mode, () =>
    readOrSearchPersonProfile(decodedName, nameKey, mode)
  )
}

const profileLookupsInFlight = new Map<string, Promise<ResolveTmdbPersonProfileResult>>()

const NOBODY: ResolveTmdbPersonProfileResult = { imageUrl: null, tmdbPersonId: null }

async function readOrSearchPersonProfile(
  decodedName: string,
  nameKey: string,
  mode: PersonCacheMode
): Promise<ResolveTmdbPersonProfileResult> {
  const cached = await getPersonTmdbCacheRow(nameKey)

  if (cached?.tmdb_person_id != null && !cached.not_found) {
    const url = getImageUrl(cached.profile_path, 'w185')
    return { imageUrl: url, tmdbPersonId: cached.tmdb_person_id }
  }

  if (cached?.not_found) {
    const decision = cachedAnswerUse(answerAgeMs(cached.updated_at, Date.now()), mode)
    if (decision.use === 'stored') {
      if (decision.recheck) {
        checkBehind(nameKey, 'search', async () => (await searchAndStorePerson(decodedName, nameKey)) !== 'failed')
      }
      return NOBODY
    }
  }

  const searched = await searchAndStorePerson(decodedName, nameKey)
  return searched === 'failed' ? NOBODY : searched
}

/**
 * Search TMDb for the name and store the answer. A failed request is not
 * "nobody by that name": nothing is stored, and the next read asks again.
 */
async function searchAndStorePerson(
  decodedName: string,
  nameKey: string
): Promise<ResolveTmdbPersonProfileResult | 'failed'> {
  const lookup = await lookupPersonByName(decodedName)
  if (lookup.status === 'failed') return 'failed'
  const found = lookup.person
  await upsertPersonTmdbCache({
    nameKey,
    tmdbPersonId: found?.id ?? null,
    profilePath: found?.profile_path ?? null,
    notFound: !found,
  })
  if (!found) return NOBODY
  return { imageUrl: getImageUrl(found.profile_path, 'w185'), tmdbPersonId: found.id }
}

/**
 * Ensure we have a TMDb person id (from cache or search) without requiring a separate image resolve pass.
 */
export async function resolveTmdbPersonId(
  decodedName: string,
  options: PersonCacheOptions = {}
): Promise<number | null> {
  return (await resolveTmdbPersonProfileImageUrl(decodedName, options)).tmdbPersonId
}

interface PersonDetailsRow {
  details_tmdb_person_id: number | null
  biography: string | null
  birthday: string | null
  deathday: string | null
  place_of_birth: string | null
  details_cached_at: Date | null
}

/**
 * TMDb's biography, dates and birthplace for a person, cached per name.
 * Null when TMDb could not be asked and nothing is stored for this person;
 * a person TMDb does not know answers with every field null. A stored answer
 * is served and asked about again behind it, by the cache rule.
 */
export async function getCachedOrFetchPersonDetails(
  decodedName: string,
  tmdbPersonId: number,
  options: PersonCacheOptions = {}
): Promise<TmdbPersonDetails | null> {
  const nameKey = normalizePersonNameKey(decodedName)
  const row = await queryOne<PersonDetailsRow>(
    `SELECT details_tmdb_person_id, biography,
            to_char(birthday, 'YYYY-MM-DD') AS birthday,
            to_char(deathday, 'YYYY-MM-DD') AS deathday,
            place_of_birth, details_cached_at
     FROM person_tmdb_profile_cache WHERE name_key = $1`,
    [nameKey]
  )
  // Details belong to the person they were read for: another id is nothing stored.
  const stored =
    row?.details_cached_at != null && row.details_tmdb_person_id === tmdbPersonId
      ? {
          biography: row.biography,
          birthday: row.birthday,
          deathday: row.deathday,
          placeOfBirth: row.place_of_birth,
        }
      : null
  const decision = cachedAnswerUse(
    stored ? answerAgeMs(row?.details_cached_at, Date.now()) : null,
    options.mode ?? 'view'
  )
  if (decision.use === 'stored' && stored) {
    if (decision.recheck) {
      checkBehind(nameKey, 'details', async () => (await fetchAndStorePersonDetails(nameKey, tmdbPersonId)) != null)
    }
    return stored
  }
  return (await fetchAndStorePersonDetails(nameKey, tmdbPersonId)) ?? stored
}

/**
 * Forget a person's stored TMDb details (biography, dates, birthplace): for
 * the refresh job, when no read wants them any more (the media server fills
 * every field, or TMDb's person no longer agrees with the library). A read
 * that wants them again asks TMDb, as for someone never looked up.
 */
export async function forgetPersonDetails(decodedName: string): Promise<void> {
  await query(
    `UPDATE person_tmdb_profile_cache
        SET details_tmdb_person_id = NULL, biography = NULL, birthday = NULL, deathday = NULL,
            place_of_birth = NULL, details_cached_at = NULL, updated_at = NOW()
      WHERE name_key = $1`,
    [normalizePersonNameKey(decodedName)]
  )
}

/** Ask TMDb for the person's details and store the answer; null when TMDb could not be asked. */
async function fetchAndStorePersonDetails(
  nameKey: string,
  tmdbPersonId: number
): Promise<TmdbPersonDetails | null> {
  const answer = await tmdbLookup<TmdbPersonResponse>(`/person/${tmdbPersonId}`, {
    language: 'en-US',
  })
  if (answer.status === 'failed') {
    return null
  }
  const details: TmdbPersonDetails =
    answer.status === 'ok'
      ? readTmdbPersonDetails(answer.data)
      : { biography: null, birthday: null, deathday: null, placeOfBirth: null }

  try {
    await query(
      `INSERT INTO person_tmdb_profile_cache (
         name_key, tmdb_person_id, not_found, details_tmdb_person_id,
         biography, birthday, deathday, place_of_birth, details_cached_at, updated_at
       ) VALUES ($1, $2, FALSE, $2, $3, $4::date, $5::date, $6, NOW(), NOW())
       ON CONFLICT (name_key) DO UPDATE SET
         details_tmdb_person_id = EXCLUDED.details_tmdb_person_id,
         biography = EXCLUDED.biography,
         birthday = EXCLUDED.birthday,
         deathday = EXCLUDED.deathday,
         place_of_birth = EXCLUDED.place_of_birth,
         details_cached_at = EXCLUDED.details_cached_at,
         updated_at = NOW()`,
      [
        nameKey,
        tmdbPersonId,
        details.biography,
        details.birthday,
        details.deathday,
        details.placeOfBirth,
      ]
    )
  } catch (err) {
    logger.warn({ err, nameKey }, 'Failed to persist TMDb person details cache')
  }
  return details
}

/**
 * Combined credits, cached per name. A stored list is served and asked about
 * again behind it, by the cache rule; null only when nothing is stored and
 * TMDb could not answer.
 */
export function getCachedOrFetchCombinedCredits(
  decodedName: string,
  tmdbPersonId: number,
  options: PersonCacheOptions = {}
): Promise<TmdbCombinedCreditsResponse | null> {
  // The person page asks for these twice at once (its own request and the
  // credits-gap one): concurrent callers share one read, so a first visit
  // makes one TMDb request, not two.
  const mode = options.mode ?? 'view'
  return sharedRead(combinedCreditsInFlight, `${normalizePersonNameKey(decodedName)}#${tmdbPersonId}`, mode, () =>
    readOrFetchCombinedCredits(decodedName, tmdbPersonId, mode)
  )
}

const combinedCreditsInFlight = new Map<string, Promise<TmdbCombinedCreditsResponse | null>>()

async function readOrFetchCombinedCredits(
  decodedName: string,
  tmdbPersonId: number,
  mode: PersonCacheMode
): Promise<TmdbCombinedCreditsResponse | null> {
  const nameKey = normalizePersonNameKey(decodedName)
  const row = await getPersonTmdbCacheRow(nameKey)
  const stored = row?.combined_credits_json ? (row.combined_credits_json as TmdbCombinedCreditsResponse) : null

  const decision = cachedAnswerUse(
    stored ? answerAgeMs(row?.combined_credits_cached_at, Date.now()) : null,
    mode
  )
  if (decision.use === 'stored' && stored) {
    if (decision.recheck) {
      checkBehind(nameKey, 'credits', async () => (await fetchAndStoreCombinedCredits(nameKey, tmdbPersonId)) != null)
    }
    return stored
  }
  return (await fetchAndStoreCombinedCredits(nameKey, tmdbPersonId)) ?? stored
}

/**
 * Ask TMDb for the person's credits and store them; null when TMDb could not
 * be asked. TMDb not knowing the id (a person removed or merged there) is an
 * answer, stored as no credits: otherwise the person would stay due for the
 * refresh job for ever and count as unanswered on every run.
 */
async function fetchAndStoreCombinedCredits(
  nameKey: string,
  tmdbPersonId: number
): Promise<TmdbCombinedCreditsResponse | null> {
  const answer = await tmdbLookup<TmdbCombinedCreditsResponse>(`/person/${tmdbPersonId}/combined_credits`)
  if (answer.status === 'failed') {
    logger.warn({ tmdbPersonId }, 'TMDb combined_credits could not be read')
    return null
  }
  const credits: TmdbCombinedCreditsResponse =
    answer.status === 'ok' ? answer.data : { id: tmdbPersonId, cast: [], crew: [] }

  try {
    await upsertPersonCombinedCreditsCache(nameKey, tmdbPersonId, credits)
  } catch (err) {
    logger.warn({ err, nameKey }, 'Failed to persist combined credits cache')
  }

  return credits
}

/**
 * What is stored about each name, for the refresh job's due check
 * (`personDataDue`), keyed by the normalised name. A name with no row reads as
 * never looked up.
 */
export async function loadPersonCacheStates(names: readonly string[]): Promise<Map<string, PersonCacheState>> {
  const keys = [...new Set(names.map(normalizePersonNameKey))]
  const states = new Map<string, PersonCacheState>()
  for (const key of keys) {
    states.set(key, {
      stored: false,
      notFound: false,
      tmdbPersonId: null,
      searchedAt: null,
      creditsCachedAt: null,
      detailsCachedAt: null,
    })
  }
  if (keys.length === 0) return states
  const result = await query<{
    name_key: string
    not_found: boolean
    tmdb_person_id: number | null
    updated_at: Date
    combined_credits_cached_at: Date | null
    details_cached_at: Date | null
  }>(
    `SELECT name_key, not_found, tmdb_person_id, updated_at,
            CASE WHEN combined_credits_json IS NULL THEN NULL ELSE combined_credits_cached_at END
              AS combined_credits_cached_at,
            -- Details read for another person id are nothing stored.
            CASE WHEN details_tmdb_person_id IS DISTINCT FROM tmdb_person_id THEN NULL ELSE details_cached_at END
              AS details_cached_at
       FROM person_tmdb_profile_cache
      WHERE name_key = ANY($1::text[])`,
    [keys]
  )
  for (const row of result.rows) {
    states.set(row.name_key, {
      stored: true,
      notFound: row.not_found,
      tmdbPersonId: row.tmdb_person_id,
      searchedAt: row.updated_at,
      creditsCachedAt: row.combined_credits_cached_at,
      detailsCachedAt: row.details_cached_at,
    })
  }
  return states
}
