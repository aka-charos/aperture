import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  evidenceLabel,
  filmEvidenceKind,
  seriesEvidenceKind,
  storedFilmEvidenceKind,
  storedSeriesEvidenceKind,
  SERIES_NEARLY_ALL_SHARE,
} from './evidenceKind.js'
import { WATCHED_FILMS_HEADING, watchedFilmEntry } from '../movies/explanations.js'
import { REWATCH_MIN_PLAYS } from '../../taste-profile/favoriteStanding.js'
import { completionMultiplier } from '../../taste-profile/builder.js'
import { stripComments } from '../../testing/sourceTree.js'

const film = (playCount: number, isFavorite = false) => ({ playCount, isFavorite })
const show = (completion: number | undefined, isFavorite = false) => ({ completion, isFavorite })

test('a film is "rewatched" only at the rewatch rule, never at two plays', () => {
  assert.equal(filmEvidenceKind(film(1)), 'watched')
  // Two plays is often one viewing in two sittings (F-201).
  assert.equal(filmEvidenceKind(film(2)), 'watched')
  assert.equal(filmEvidenceKind(film(REWATCH_MIN_PLAYS)), 'highly_rated')
  assert.equal(filmEvidenceKind(film(REWATCH_MIN_PLAYS - 1)), 'watched')
  assert.equal(filmEvidenceKind(undefined), 'watched')
})

test('a settled favourite is a favourite whatever the play count', () => {
  assert.equal(filmEvidenceKind(film(1, true)), 'favorite')
  assert.equal(filmEvidenceKind(film(9, true)), 'favorite')
  assert.equal(seriesEvidenceKind(show(0.1, true)), 'favorite')
})

test('a show reads as watched nearly in full only past the share, never from an episode count', () => {
  assert.equal(seriesEvidenceKind(show(1)), 'highly_rated')
  assert.equal(seriesEvidenceKind(show(0.95)), 'highly_rated')
  assert.equal(seriesEvidenceKind(show(SERIES_NEARLY_ALL_SHARE)), 'watched', 'strictly past the share')
  assert.equal(seriesEvidenceKind(show(0.4)), 'watched')
  // Unknown completion claims nothing.
  assert.equal(seriesEvidenceKind(show(undefined)), 'watched')
  assert.equal(seriesEvidenceKind(undefined), 'watched')
})

test("the share is the taste builder's own \"finished it\" band", () => {
  const top = completionMultiplier(1)
  assert.equal(completionMultiplier(SERIES_NEARLY_ALL_SHARE + 0.001), top)
  assert.ok(completionMultiplier(SERIES_NEARLY_ALL_SHARE) < top)
})

test('labels state facts: no "often", no "binged", and a started show is not plain "watched"', () => {
  assert.equal(evidenceLabel('movie', 'highly_rated'), '🔁 rewatched')
  assert.equal(evidenceLabel('movie', 'watched'), 'watched')
  assert.equal(evidenceLabel('series', 'highly_rated'), 'watched nearly every episode')
  assert.equal(evidenceLabel('series', 'watched'), 'watched part of it')
  for (const mediaType of ['movie', 'series'] as const) {
    for (const kind of ['favorite', 'highly_rated', 'watched']) {
      assert.doesNotMatch(evidenceLabel(mediaType, kind), /often|binge/i)
    }
  }
})

test('a value the rule never writes gets the plain label, which claims the least', () => {
  assert.equal(evidenceLabel('movie', 'recent'), 'watched')
  assert.equal(evidenceLabel('series', 'recent'), 'watched part of it')
  // Own keys only: a prototype name must not come back as a function.
  assert.equal(evidenceLabel('movie', 'constructor'), 'watched')
})

test('a stored row is re-read from the live fact, so an older rule never meets today\'s words', () => {
  // A film stored `highly_rated` at two plays by the old rule is plain now.
  assert.equal(storedFilmEvidenceKind('highly_rated', 2), 'watched')
  assert.equal(storedFilmEvidenceKind('watched', REWATCH_MIN_PLAYS), 'highly_rated')
  assert.equal(storedFilmEvidenceKind('highly_rated', '4'), 'highly_rated', 'a count pg hands over as text')
  assert.equal(storedFilmEvidenceKind('highly_rated', null), 'watched', 'no played row now')
  // A show stored `highly_rated` past five episode rows, watched a third.
  assert.equal(storedSeriesEvidenceKind('highly_rated', 0.33), 'watched')
  assert.equal(storedSeriesEvidenceKind('highly_rated', undefined), 'watched')
  assert.equal(storedSeriesEvidenceKind('watched', 0.95), 'highly_rated')
  // A stored favourite stands: settled standing is decided at storage over the whole history.
  assert.equal(storedFilmEvidenceKind('favorite', 1), 'favorite')
  assert.equal(storedSeriesEvidenceKind('favorite', 0.1), 'favorite')
})

test('the film list marks each favourite and calls nothing else one', () => {
  assert.doesNotMatch(WATCHED_FILMS_HEADING, /settled|love or rewatch/i)
  assert.equal(
    watchedFilmEntry({ title: 'Heat', year: 1995, favorite: true }),
    `"Heat" (1995) (${evidenceLabel('movie', 'favorite')})`
  )
  assert.equal(watchedFilmEntry({ title: 'Collateral', year: 2004, favorite: false }), '"Collateral" (2004)')
})

test('both storage paths and both writers go through this module', () => {
  const read = (path: string) => stripComments(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'))
  assert.match(read('../storage.ts'), /const evidenceType = filmEvidenceKind\(/)
  assert.match(read('../series/storage.ts'), /const evidenceType = seriesEvidenceKind\(/)
  for (const [path, mediaType] of [
    ['../movies/explanations.ts', 'movie'],
    ['../series/explanations.ts', 'series'],
  ] as const) {
    const source = read(path)
    assert.match(source, new RegExp(`const typeLabel = evidenceLabel\\('${mediaType}', e\\.evidenceType\\)`))
    // No label decided inline beside it.
    assert.doesNotMatch(source, /evidenceType === 'highly_rated'/)
    // The loader re-reads the kind; a stored verdict is never cast through.
    assert.match(source, mediaType === 'movie' ? /storedFilmEvidenceKind\(/ : /storedSeriesEvidenceKind\(/)
    assert.doesNotMatch(source, /evidence_type as EvidenceKind/)
  }
})
