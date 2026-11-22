import test from 'node:test'
import assert from 'node:assert/strict'
import {
  favoriteStanding,
  settledFavoriteIds,
  titlesPlayedAfter,
  isFilmRewatch,
  REWATCH_MIN_PLAYS,
  FAVORITE_SETTLED_DAYS,
  FAVORITE_SETTLED_TITLES,
  type FavoriteFacts,
} from './favoriteStanding.js'

const NOW = Date.UTC(2026, 10, 20)
const daysAgo = (d: number) => new Date(NOW - d * 24 * 60 * 60 * 1000)

function facts(over: Partial<FavoriteFacts>): FavoriteFacts {
  return { isFavorite: true, played: true, rewatched: false, lastPlayedAt: daysAgo(5), titlesPlayedSince: 0, ...over }
}

test('no flag is no favourite, whatever else is true', () => {
  assert.equal(favoriteStanding(facts({ isFavorite: false, rewatched: true }), NOW), 'none')
})

test('a flag on something never played is a bookmark', () => {
  assert.equal(favoriteStanding(facts({ played: false, lastPlayedAt: null }), NOW), 'bookmark')
})

test('a recent watch still flagged may be the bookmark nobody removed', () => {
  assert.equal(favoriteStanding(facts({}), NOW), 'unsettled')
})

test('the flag becomes deliberate once the viewer has moved on', () => {
  assert.equal(favoriteStanding(facts({ titlesPlayedSince: FAVORITE_SETTLED_TITLES }), NOW), 'settled')
  assert.equal(favoriteStanding(facts({ titlesPlayedSince: FAVORITE_SETTLED_TITLES - 1 }), NOW), 'unsettled')
  assert.equal(favoriteStanding(facts({ lastPlayedAt: daysAgo(FAVORITE_SETTLED_DAYS) }), NOW), 'settled')
  assert.equal(favoriteStanding(facts({ lastPlayedAt: daysAgo(FAVORITE_SETTLED_DAYS - 1) }), NOW), 'unsettled')
})

test('a rewatch is deliberate on its own, however recent', () => {
  assert.equal(favoriteStanding(facts({ rewatched: true }), NOW), 'settled')
})

test('nothing counted, or nothing dated, keeps the old trust in the flag', () => {
  assert.equal(favoriteStanding(facts({ titlesPlayedSince: undefined }), NOW), 'settled')
  assert.equal(favoriteStanding(facts({ lastPlayedAt: null }), NOW), 'settled')
})

test('titles played after counts only later plays, ties excluded', () => {
  const counts = titlesPlayedAfter([
    { id: 'a', played: true, lastPlayedAt: daysAgo(10) },
    { id: 'b', played: true, lastPlayedAt: daysAgo(5) },
    { id: 'c', played: true, lastPlayedAt: daysAgo(5) },
    { id: 'd', played: true, lastPlayedAt: daysAgo(1) },
    { id: 'bookmark', played: false, lastPlayedAt: null },
    { id: 'undated', played: true, lastPlayedAt: null },
  ])
  assert.equal(counts.get('a'), 3)
  assert.equal(counts.get('b'), 1)
  assert.equal(counts.get('c'), 1)
  assert.equal(counts.get('d'), 0)
  assert.equal(counts.has('bookmark'), false)
  assert.equal(counts.has('undated'), false)
})

test('settled favourites are decided over the whole played history', () => {
  const played = (id: string, d: number, over: Partial<{ isFavorite: boolean; rewatched: boolean }> = {}) => ({
    id, isFavorite: false, played: true, rewatched: false, lastPlayedAt: daysAgo(d), ...over,
  })
  const items = [
    played('old-fav', 60, { isFavorite: true }),
    played('fresh-fav', 1, { isFavorite: true }),
    played('fresh-rewatch', 1, { isFavorite: true, rewatched: true }),
    { id: 'bookmark', isFavorite: true, played: false, rewatched: false, lastPlayedAt: null },
    ...Array.from({ length: FAVORITE_SETTLED_TITLES }, (_, i) => played(`later-${i}`, 30)),
  ]
  const settled = settledFavoriteIds(items, NOW)
  assert.ok(settled.has('old-fav'), '20 titles played after it')
  assert.ok(!settled.has('fresh-fav'), 'nothing played since')
  assert.ok(settled.has('fresh-rewatch'), 'a rewatch settles it')
  assert.ok(!settled.has('bookmark'), 'never played')
  assert.equal(settled.size, 2)
})

test('a rewatch needs REWATCH_MIN_PLAYS, since the server counts one viewing twice', () => {
  assert.equal(REWATCH_MIN_PLAYS, 3)
  assert.equal(isFilmRewatch(2), false)
  assert.equal(isFilmRewatch(3), true)
  assert.equal(isFilmRewatch(null), false)
  assert.equal(isFilmRewatch(undefined), false)
})

test('titles played since are counted over the whole played history when given it', () => {
  // The taste builder's list leaves out excluded libraries; moving on is
  // watching anything, so every reader counts over the population (F-201).
  const at = (d: number) => new Date(NOW - d * 24 * 60 * 60 * 1000)
  const items = [{ id: 'fav', played: true, lastPlayedAt: at(10) }]
  assert.equal(titlesPlayedAfter(items).get('fav'), 0)
  const population = [at(10), ...Array.from({ length: 25 }, (_, i) => at(i % 9))]
  assert.equal(titlesPlayedAfter(items, population).get('fav'), 25)
})
