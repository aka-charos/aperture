import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIKED_WEIGHT } from '../../nextFromHere/rules.js'
import { PLACE_SMOOTHING } from '../../nextFromHere/modelOrder.js'
import {
  DEFAULT_LIKED_WEIGHT,
  LIKED_FILMS_USED,
  LIKED_TITLES_STORED,
  MAX_LIKED_WEIGHT,
  MIN_AFFINITY,
  applyLikedLifts,
  filmsUsed,
  historyShare,
  isLikedFilm,
  likedIsReason,
  likedSupport,
  readLikedMatch,
  type FilmLists,
  type LikedFilm,
} from './likedLists.js'

const film = (id: string, weight = 1): LikedFilm => ({ id, weight })
const lists = (entries: Record<string, Partial<FilmLists>>) =>
  new Map(Object.entries(entries).map(([id, l]) => [id, { model: l.model ?? [], nearest: l.nearest ?? [] }]))
const pool = (scores: Record<string, number>) => Object.entries(scores).map(([id, finalScore]) => ({ id, finalScore }))
/** Enough liked films for the whole lift. */
const LONG_HISTORY = 500

test('liked is rated 7 or more, or finished without a rating', () => {
  assert.ok(isLikedFilm(7) && isLikedFilm(10) && isLikedFilm(null) && isLikedFilm(undefined))
  assert.ok(!isLikedFilm(6) && !isLikedFilm(1))
  // Borrowed from Next from here: a change to either value changes picks, so it
  // bumps LIKED_RULE_VERSION (recommender/gateCounts.ts).
  assert.deepEqual([LIKED_WEIGHT, PLACE_SMOOTHING], [0.5, 10])
})

test('the heaviest films are used, up to the cap, in one fixed order', () => {
  const many = Array.from({ length: LIKED_FILMS_USED + 50 }, (_, i) => film(`f${String(i).padStart(3, '0')}`, i % 5))
  const used = filmsUsed(many)
  assert.equal(used.length, LIKED_FILMS_USED)
  assert.ok(used.every((f) => f.weight > 0))
  assert.deepEqual(used, filmsUsed([...many].reverse()))
  assert.equal(used[0].weight, 4)
})

test('a film on both lists counts twice, a higher place counts more, and a film never points at itself', () => {
  const support = likedSupport([film('liked')], lists({ liked: { model: ['both', 'second', 'liked'], nearest: ['both', 'n2'] } }))
  assert.equal(support.get('both')!.strength, 2 / PLACE_SMOOTHING)
  assert.equal(support.get('both')!.count, 1, 'one liked film, however many of its lists name it')
  assert.ok(support.get('both')!.strength > support.get('second')!.strength)
  assert.equal(support.has('liked'), false)
})

test('the films named are those it stands closest to, whatever they weigh and whatever order they come in', () => {
  // l8 lists the pick first, l7 second, and so on; their weights fall with time
  // and must not decide who is named (the explanation would be rewritten for it).
  const liked = Array.from({ length: 9 }, (_, i) => film(`l${i}`, 9 - i))
  const all = lists(Object.fromEntries(liked.map((f, i) => [f.id, { model: [...Array.from({ length: 8 - i }, (_, n) => `x${n}`), 'pick'] }])))
  const aged = liked.map((f, i) => film(f.id, i + 1))
  for (const order of [liked, [...liked].reverse(), aged]) {
    const candidates = pool({ pick: 0.5 })
    const match = applyLikedLifts(candidates, likedSupport(order, all), 0.06, LONG_HISTORY).get('pick')!
    assert.deepEqual(match.titleIds, ['l8', 'l7', 'l6', 'l5', 'l4'])
    assert.equal(match.titleIds.length, LIKED_TITLES_STORED)
    assert.equal(match.count, 9)
  }
})

test('the lift grows with how many films the viewer liked', () => {
  assert.equal(historyShare(0), 0)
  assert.equal(historyShare(50), 0)
  assert.equal(historyShare(100), 0.5)
  assert.equal(historyShare(150), 1)
  assert.equal(historyShare(3000), 1)
  const support = likedSupport([film('l')], lists({ l: { model: ['pick'] } }))
  const lifted = (likedFilms: number) => {
    const candidates = pool({ pick: 0.5 })
    applyLikedLifts(candidates, support, 0.06, likedFilms)
    return candidates[0].finalScore
  }
  assert.equal(lifted(50), 0.5)
  assert.ok(Math.abs(lifted(100) - 0.53) < 1e-9)
  assert.ok(Math.abs(lifted(150) - 0.56) < 1e-9)
})

test('full strength is the tenth strongest candidate of the pool, and a faint tie lifts nothing', () => {
  const picks = Array.from({ length: 200 }, (_, i) => `p${i}`)
  const support = likedSupport([film('l')], lists({ l: { model: picks } }))
  const candidates = pool(Object.fromEntries(picks.map((id) => [id, 0.5])))
  const stored = applyLikedLifts(candidates, support, 0.06, LONG_HISTORY)
  for (const id of picks.slice(0, 10)) assert.equal(stored.get(id)!.affinity, 1)
  assert.ok(stored.get('p10')!.affinity < 1)
  assert.ok([...stored.values()].every((match) => match.affinity >= MIN_AFFINITY))
  assert.equal(stored.has('p199'), false)
  assert.equal(candidates[199].finalScore, 0.5, 'nothing stored, nothing added')
})

test('strength is measured among the candidates only: what a list names outside the pool does not count', () => {
  const support = likedSupport([film('l')], lists({ l: { model: ['seen1', 'seen2', 'pick'] } }))
  assert.equal(applyLikedLifts(pool({ pick: 0.5 }), support, 0.06, LONG_HISTORY).get('pick')!.affinity, 1)
})

test('the match is capped at 1, and the stored lift is what was really added', () => {
  const support = likedSupport([film('l')], lists({ l: { model: ['pick'] } }))
  const candidates = pool({ pick: 0.97 })
  const match = applyLikedLifts(candidates, support, 0.06, LONG_HISTORY).get('pick')!
  assert.equal(candidates[0].finalScore, 1)
  assert.ok(Math.abs(match.lift - 0.03) < 1e-9)
})

test('a weight of 0, or one nobody could have set, is off', () => {
  const support = likedSupport([film('l')], lists({ l: { model: ['pick'] } }))
  for (const weight of [0, -0.1, MAX_LIKED_WEIGHT + 0.01, Number.NaN, Infinity]) {
    const candidates = pool({ pick: 0.5 })
    assert.equal(applyLikedLifts(candidates, support, weight, LONG_HISTORY).size, 0)
    assert.equal(candidates[0].finalScore, 0.5)
  }
  assert.ok(DEFAULT_LIKED_WEIGHT > 0 && DEFAULT_LIKED_WEIGHT < MAX_LIKED_WEIGHT)
})

test('nobody liked, or no lists, changes nothing', () => {
  assert.equal(applyLikedLifts(pool({ pick: 0.5 }), new Map(), 0.06, LONG_HISTORY).size, 0)
  assert.equal(likedSupport([film('l')], new Map()).size, 0)
})

test('the stored form survives a round trip, and junk reads as no lift', () => {
  const stored = { lift: 0.041, affinity: 0.683, titleIds: ['a', 'b'], count: 7 }
  assert.deepEqual(readLikedMatch(JSON.parse(JSON.stringify({ likedMatch: stored }))), stored)
  for (const junk of [null, 'x', {}, { likedMatch: null }, { likedMatch: { lift: '0.04', titleIds: [] } }, { likedMatch: { lift: 0.04 } }]) {
    assert.equal(readLikedMatch(junk), null)
  }
})

test('it is a reason only from half strength, and only with a film left to name', () => {
  const match = { lift: 0.03, affinity: 0.5, titleIds: ['a'], count: 3 }
  assert.ok(likedIsReason(match))
  assert.ok(!likedIsReason({ ...match, affinity: 0.49 }))
  assert.ok(!likedIsReason({ ...match, titleIds: [] }))
  assert.ok(!likedIsReason(null))
})
