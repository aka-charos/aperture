import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AUTHOR_FULL_AT,
  AUTHOR_TITLES_STORED,
  DEFAULT_AUTHOR_WEIGHT,
  MAX_AUTHOR_WEIGHT,
  authorLift,
  authorMatchFor,
  buildAuthorIndex,
  readAuthorMatch,
  retieAuthorMatch,
  storedAuthorMatch,
  type AuthorRecordTitle,
} from './authorAffinity.js'
import { LIKED_WEIGHT, titleWeight } from '../../nextFromHere/rules.js'
import { AUTHOR_RULE_VERSION } from '../gateCounts.js'

const title = (id: string, people: string[], over: Partial<AuthorRecordTitle> = {}): AuthorRecordTitle => ({
  id,
  people,
  rating: null,
  finished: true,
  ...over,
})

test('three finished titles by one person is a full-strength tie', () => {
  const index = buildAuthorIndex([
    title('a', ['Wes Anderson']),
    title('b', ['Wes Anderson']),
    title('c', ['Wes Anderson']),
  ])
  const match = authorMatchFor(['Wes Anderson'], index)
  assert.equal(match?.affinity, 1)
  assert.equal(match?.people[0].liked, 3)
})

test('affinity grows to full at AUTHOR_FULL_AT and stops there', () => {
  const one = buildAuthorIndex([title('a', ['X'])])
  assert.equal(authorMatchFor(['X'], one)?.affinity, 1 / AUTHOR_FULL_AT)
  const many = buildAuthorIndex(Array.from({ length: 7 }, (_, i) => title(`t${i}`, ['X'])))
  assert.equal(authorMatchFor(['X'], many)?.affinity, 1)
  assert.equal(authorMatchFor(['X'], many)?.people[0].likedIds.length, AUTHOR_TITLES_STORED)
})

test('a rating decides alone: 6+ for, 5 nothing, 4 or below against', () => {
  const index = buildAuthorIndex([
    title('a', ['X'], { rating: 8 }),
    title('b', ['X'], { rating: 5 }),
    title('c', ['Y'], { rating: 5 }),
  ])
  assert.equal(authorMatchFor(['X'], index)?.people[0].liked, 1)
  assert.equal(authorMatchFor(['Y'], index), null, 'a 5 says nothing either way')
})

test('a lukewarm 6 counts for the mean but never as a liked title', () => {
  const lukewarm = buildAuthorIndex([
    title('a', ['X'], { rating: 6 }),
    title('b', ['X'], { rating: 6 }),
    title('c', ['X'], { rating: 6 }),
  ])
  assert.equal(authorMatchFor(['X'], lukewarm), null, 'three 6s are not someone they keep coming back to')
  // A 6 beside a 4 keeps the record positive, so the 7 still earns a tie.
  const mixed = buildAuthorIndex([
    title('a', ['X'], { rating: 7 }),
    title('b', ['X'], { rating: 6 }),
    title('c', ['X'], { rating: 4 }),
  ])
  assert.equal(authorMatchFor(['X'], mixed)?.people[0].liked, 1)
  assert.deepEqual(authorMatchFor(['X'], mixed)?.people[0].likedIds, ['a'])
})

test('a mixed-to-negative record gets no lift', () => {
  const index = buildAuthorIndex([
    title('a', ['X'], { rating: 7 }),
    title('b', ['X'], { rating: 2 }),
    title('c', ['X'], { rating: 3 }),
  ])
  assert.equal(authorMatchFor(['X'], index), null)
})

test('a title started and dropped says nothing', () => {
  const index = buildAuthorIndex([title('a', ['X'], { finished: false })])
  assert.equal(authorMatchFor(['X'], index), null)
})

test('names fold case and spacing, keep accents, and count once per title', () => {
  const index = buildAuthorIndex([
    title('a', ['Pedro  Almodóvar', 'pedro almodóvar']),
    title('b', ['PEDRO ALMODÓVAR']),
  ])
  const match = authorMatchFor(['pedro almodóvar'], index)
  assert.equal(match?.people[0].liked, 2)
  assert.equal(match?.people[0].name, 'Pedro  Almodóvar')
  assert.equal(authorMatchFor(['Pedro Almodovar'], index), null)
})

test('the strongest person decides a co-directed candidate', () => {
  const index = buildAuthorIndex([
    title('a', ['Joel Coen']),
    title('b', ['Joel Coen', 'Ethan Coen']),
    title('c', ['Joel Coen', 'Ethan Coen']),
  ])
  const match = authorMatchFor(['Ethan Coen', 'Joel Coen'], index)
  assert.equal(match?.affinity, 1)
  assert.deepEqual(match?.people.map((p) => p.name), ['Joel Coen', 'Ethan Coen'])
})

test('liked titles are stored strongest first, record order breaking ties', () => {
  const index = buildAuthorIndex([
    title('unrated', ['X']),
    title('nine', ['X'], { rating: 9 }),
    title('seven', ['X'], { rating: 7 }),
  ])
  assert.deepEqual(authorMatchFor(['X'], index)?.people[0].likedIds, ['nine', 'seven', 'unrated'])
})

test('no people, an empty index or no tie is null', () => {
  const index = buildAuthorIndex([title('a', ['X'])])
  assert.equal(authorMatchFor([], index), null)
  assert.equal(authorMatchFor(null, index), null)
  assert.equal(authorMatchFor(['Y'], index), null)
  assert.equal(authorMatchFor(['X'], new Map()), null)
})

test('the lift is weight x affinity, capped at a match of 1', () => {
  assert.ok(Math.abs(authorLift(0.7, 1, DEFAULT_AUTHOR_WEIGHT) - DEFAULT_AUTHOR_WEIGHT) < 1e-12)
  assert.ok(Math.abs(authorLift(0.7, 1 / 3, 0.06) - 0.02) < 1e-12)
  assert.ok(Math.abs(authorLift(0.97, 1, 0.06) - 0.03) < 1e-12)
  assert.equal(authorLift(1, 1, 0.06), 0)
})

test('an unusable weight switches the term off rather than being clamped', () => {
  assert.equal(authorLift(0.5, 1, 0), 0)
  assert.equal(authorLift(0.5, 1, -0.1), 0)
  assert.equal(authorLift(0.5, 1, MAX_AUTHOR_WEIGHT + 0.01), 0)
  assert.equal(authorLift(0.5, 1, Number.NaN), 0)
  assert.equal(authorLift(0.5, 0, 0.06), 0)
})

test('stored matches read back, and anything else reads as no tie', () => {
  const index = buildAuthorIndex([title('a', ['X']), title('b', ['X'])])
  const match = authorMatchFor(['X'], index)!
  const stored = storedAuthorMatch(match, 0.04)
  assert.deepEqual(readAuthorMatch(JSON.parse(JSON.stringify({ authorMatch: stored }))), stored)
  assert.equal(readAuthorMatch(null), null)
  assert.equal(readAuthorMatch({}), null)
  assert.equal(readAuthorMatch({ authorMatch: { lift: '0.06', people: [] } }), null)
  // A lift with nobody readable keeps the lift: it is part of the stored score.
  assert.deepEqual(readAuthorMatch({ authorMatch: { lift: 0.06, people: [{ titleIds: [] }] } }), {
    lift: 0.06,
    people: [],
  })
})

test('a refreshed tie names the current record and keeps the run lift', () => {
  const before = buildAuthorIndex([title('a', ['X']), title('b', ['X']), title('c', ['X'])])
  const stored = storedAuthorMatch(authorMatchFor(['X'], before)!, 0.06)
  // Since the run, the viewer rated two of those films low.
  const nowRecord = [title('a', ['X']), title('b', ['X'], { rating: 3 }), title('c', ['X'], { rating: 2 })]
  assert.deepEqual(retieAuthorMatch(stored, 'pick', ['X'], nowRecord), { lift: 0.06, people: [] })
  const grown = [title('a', ['X']), title('b', ['X']), title('c', ['X']), title('d', ['X'])]
  const refreshed = retieAuthorMatch(stored, 'pick', ['X'], grown)
  assert.equal(refreshed.lift, 0.06)
  assert.equal(refreshed.people[0].liked, 4)
})

test('a pick watched since the run is never one of its own tie’s titles', () => {
  const stored = { lift: 0.04, people: [{ name: 'X', titleIds: ['a', 'b'], liked: 2 }] }
  const record = [title('pick', ['X'], { rating: 9 }), title('a', ['X']), title('b', ['X'])]
  // The shared index (built with the pick) must not leak it back in.
  const refreshed = retieAuthorMatch(stored, 'pick', ['X'], record, buildAuthorIndex(record))
  assert.deepEqual(refreshed.people[0].titleIds, ['a', 'b'])
  assert.equal(refreshed.people[0].liked, 2)
  // Only the pick tied them: nobody is left to name, and the lift stays.
  assert.deepEqual(retieAuthorMatch(stored, 'pick', ['X'], [title('pick', ['X'])]), { lift: 0.04, people: [] })
})

test('the values borrowed from Next from here are pinned to the author rule version', () => {
  // The author term reads Next from here's titleWeight and LIKED_WEIGHT. A
  // change to either moves recommendation scores with nothing for the
  // activity gate to see, so when this fails: bump AUTHOR_RULE_VERSION
  // (gateCounts.ts) and update the snapshot below for the new version.
  const snapshot = {
    version: AUTHOR_RULE_VERSION,
    liked: LIKED_WEIGHT,
    weights: [10, 9, 8, 7, 6, 5, 4, 3, 1].map((rating) => titleWeight({ rating, finished: true })),
    finishedUnrated: titleWeight({ rating: null, finished: true }),
    droppedUnrated: titleWeight({ rating: null, finished: false }),
    fullAt: AUTHOR_FULL_AT,
  }
  assert.deepEqual(snapshot, {
    version: 1,
    liked: 0.5,
    weights: [1, 1, 0.9, 0.7, 0.3, 0, -0.4, -1, -1],
    finishedUnrated: 0.5,
    droppedUnrated: 0,
    fullAt: 3,
  })
})
