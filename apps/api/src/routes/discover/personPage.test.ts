/**
 * The person page finds titles through `credited_name_keys` (`0232`) and then
 * reads, per title, which column credits the person. A column read here but
 * not folded into the stored keys would never find anyone credited only that
 * way: a crew-only person's page would come back empty, as it once did for
 * cinematographers, composers and editors (F-212).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CREDITED_NAME_COLUMNS } from '@aperture/core'
import { profileFrom, storedBiographyState, type StoredPersonRecord } from './personPage.js'

const SOURCE = readFileSync(new URL('./personPage.ts', import.meta.url), 'utf8')

/** Columns a role flag reads, per table: `named('m.x')`, `named(\`${alias}.x\`)`, the cast. */
function columnsRead(): Record<'movies' | 'series', Set<string>> {
  const read = { movies: new Set<string>(['actors']), series: new Set<string>(['actors']) }
  for (const match of SOURCE.matchAll(/\bnamed\(\s*[`'"]([^`'"]+)[`'"]\s*\)/g)) {
    const ref = /^(m|s|\$\{alias\})\.(\w+)$/.exec(match[1])
    assert.ok(ref, `unexpected credit column reference ${match[1]}`)
    const [, alias, column] = ref
    if (alias !== 's') read.movies.add(column)
    if (alias !== 'm') read.series.add(column)
  }
  return read
}

test('every credit column the page reads is folded into credited_name_keys', () => {
  const read = columnsRead()
  for (const table of ['movies', 'series'] as const) {
    const folded = new Set<string>(CREDITED_NAME_COLUMNS[table])
    for (const column of read[table]) {
      assert.ok(folded.has(column), `${table}.${column} is read as a credit but not in credited_name_keys`)
    }
  }
  // The scan must keep seeing the crew columns, or it proves nothing.
  assert.ok(read.movies.has('composers'))
  assert.ok(read.series.has('tmdb_creators'))
})

test('the name match goes through the stored keys, never a scan of every cast', () => {
  assert.match(SOURCE, /WHERE \$\{creditedNameSql\(alias, '\$1'\)\} AND \$\{inScope\}/)
  assert.doesNotMatch(SOURCE, /creditedWhere/)
})

const SERVER = {
  itemId: 'p1',
  overview: 'From the media server.',
  birthDate: '1959-11-14T00:00:00.000Z',
  deathDate: null,
  birthPlace: '   ',
}
const TMDB_BIO = {
  biography: 'From TMDb.',
  birthday: '1959-11-15',
  deathday: '2020-01-01',
  placeOfBirth: 'Liverpool',
}

test('the media server answers first and TMDb fills only what it leaves empty', () => {
  const profile = profileFrom('Paul McGann', SERVER, { imageUrl: 'https://tmdb/p.jpg', bio: TMDB_BIO })
  assert.equal(profile.overview, 'From the media server.')
  assert.equal(profile.birthDate, SERVER.birthDate)
  assert.equal(profile.deathDate, '2020-01-01')
  // A blank field is empty, so TMDb's fills it.
  assert.equal(profile.birthPlace, 'Liverpool')
  assert.equal(profile.tmdbFallbackImageUrl, 'https://tmdb/p.jpg')
})

test('without TMDb (quick, or a person TMDb did not agree on) nothing of TMDb appears, portrait included', () => {
  const profile = profileFrom('Paul McGann', SERVER, null)
  assert.equal(profile.tmdbFallbackImageUrl, null)
  assert.equal(profile.deathDate, null)
  assert.equal(profile.birthPlace, null)
  assert.equal(profile.overview, 'From the media server.')
})

test('the portrait goes through the proxy with the name encoded once', () => {
  assert.equal(
    profileFrom('Zoë 100%', null, null).imageUrl,
    '/api/media/images/Persons/Zo%C3%AB%20100%25/Images/Primary'
  )
})

// The biography translation job decides each person's biography from stored
// answers with storedBiographyState; it must pick the text the profile shows,
// or it translates text nobody sees and readers find no translation. And it
// says "none" only when what is stored settles it, since that deletes the
// person's translations.
const STORED: StoredPersonRecord = {
  serverLookedUp: true,
  serverOverview: null,
  tmdbSearched: true,
  tmdbPersonId: 7,
  detailsTmdbPersonId: 7,
  tmdbBiography: 'Born in Liverpool.',
}
const shownText = (stored: StoredPersonRecord, agreement: boolean | null) => {
  const state = storedBiographyState('Paul McGann', stored, agreement)
  return state.kind === 'shown' ? state.biography.text : state.kind
}

test("the job's biography is the profile's: TMDb's only once its person agrees", () => {
  const bio = { biography: 'Born in Liverpool.', birthday: null, deathday: null, placeOfBirth: null }
  assert.equal(shownText(STORED, true), profileFrom('Paul McGann', null, { imageUrl: null, bio }).overview)
  const state = storedBiographyState('Paul McGann', STORED, true)
  assert.equal(state.kind === 'shown' && state.biography.from, 'tmdb')
  // No agreement: the profile passes no TMDb answer at all.
  assert.equal(shownText(STORED, false), 'none')
  assert.equal(profileFrom('Paul McGann', null, null).overview, null)
})

test("TMDb's stored biography counts only for the person the name search found", () => {
  // Details read for another person: TMDb's biography for this one is not stored yet.
  assert.equal(shownText({ ...STORED, detailsTmdbPersonId: 8 }, true), 'unknown')
  assert.equal(shownText({ ...STORED, tmdbPersonId: null }, true), 'none')
})

test("the media server's biography wins, trimmed, as on the profile", () => {
  const state = storedBiographyState('Paul McGann', { ...STORED, serverOverview: '  Actor.  ' }, false)
  assert.deepEqual(state, { kind: 'shown', biography: { name: 'Paul McGann', text: 'Actor.', from: 'server' } })
  assert.equal(shownText({ ...STORED, serverOverview: '  Actor.  ' }, null), profileFrom('Paul McGann', { ...SERVER, overview: '  Actor.  ' }, null).overview)
})

test('"none" only when what is stored settles it: anything not yet asked is unknown', () => {
  assert.equal(shownText({ ...STORED, serverLookedUp: false }, true), 'unknown')
  assert.equal(shownText({ ...STORED, tmdbSearched: false }, true), 'unknown')
  // Credits not stored: the agreement is not known.
  assert.equal(shownText(STORED, null), 'unknown')
  // Details for this person stored, with no biography: none, agreement or not.
  assert.equal(shownText({ ...STORED, tmdbBiography: '  ' }, null), 'none')
  // Agreed, details never read: unknown.
  assert.equal(shownText({ ...STORED, detailsTmdbPersonId: null, tmdbBiography: null }, true), 'unknown')
})

test('every profile route hands its answer to withBiographyTranslation, the quick one without a settings read', () => {
  const routes = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
  assert.ok(routes.includes('withBiographyTranslation(profile, request.query.lang, quick ? null : request.user!.id)'))
  assert.ok(routes.includes('withBiographyTranslation(p, request.query.lang, request.user!.id)'))
})
