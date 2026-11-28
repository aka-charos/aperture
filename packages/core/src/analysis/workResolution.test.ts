import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ExtractedMention } from './mentionExtraction.js'
import {
  buildPersonIndex,
  chooseTmdbWork,
  decideLibraryWork,
  lookupNames,
  makerMatches,
  resolveMentionedPerson,
  type LibraryCandidate,
  type TmdbCandidate,
} from './workResolution.js'

const film = (surface: string, more: Partial<ExtractedMention> = {}): ExtractedMention => ({
  surface,
  kind: 'film',
  title: surface,
  original: null,
  year: null,
  maker: null,
  ...more,
})

const held = (id: string, title: string, year: number | null, makers: string[] = []): LibraryCandidate => ({
  mediaType: 'movie',
  id,
  title,
  year,
  makers,
})

const onTmdb = (tmdbId: number, title: string, year: number | null, makers: string[] | null): TmdbCandidate => ({
  tmdbId,
  title,
  originalTitle: null,
  year,
  makers,
})

test('a work is looked up under its original title first, each name once', () => {
  assert.deepEqual(lookupNames(film('Underground', { title: 'Underground', original: 'Podzemlje' })), [
    'Podzemlje',
    'Underground',
  ])
})

test('a maker matches by surname, accents and case aside', () => {
  assert.ok(makerMatches('Emir Kusturica', ['Emir Kusturica']))
  assert.ok(makerMatches('Kusturica', ['EMIR KUSTURICA']))
  assert.ok(makerMatches('Pedro Almodovar', ['Pedro Almodóvar']))
  assert.ok(!makerMatches('Paul Haggis', ['David Cronenberg']))
  assert.ok(!makerMatches('', ['David Cronenberg']))
})

test("another film of the same name is not the library's (Haggis's Crash is not Cronenberg's)", () => {
  const crash = film('Crash', { year: 2004, maker: 'Paul Haggis' })
  const decision = decideLibraryWork(crash, [held('c-1996', 'Crash', 1996, ['David Cronenberg'])])
  assert.equal(decision.decision, 'not-in-library')
  const sameYear = decideLibraryWork(film('Crash', { year: 1996, maker: 'Paul Haggis' }), [
    held('c-1996', 'Crash', 1996, ['David Cronenberg']),
  ])
  assert.equal(sameYear.decision, 'not-in-library')
})

test('the year narrows within one, and the maker chooses', () => {
  const pool = [held('a', 'Solaris', 1972, ['Andrei Tarkovsky']), held('b', 'Solaris', 2002, ['Steven Soderbergh'])]
  const tarkovsky = decideLibraryWork(film('Solaris', { year: 1973, maker: 'Andrei Tarkovsky' }), pool)
  assert.equal(tarkovsky.decision === 'library' && tarkovsky.candidate.id, 'a')
  const byYear = decideLibraryWork(film('Solaris', { year: 2002 }), pool)
  assert.equal(byYear.decision === 'library' && byYear.candidate.id, 'b')
  assert.equal(decideLibraryWork(film('Solaris'), pool).decision, 'ambiguous')
  assert.equal(decideLibraryWork(film('Solaris', { year: 1990 }), pool).decision, 'not-in-library')
  assert.equal(decideLibraryWork(film('Solaris'), []).decision, 'not-in-library')
})

test('one candidate with no maker on record stands on its title and year (shows often carry none)', () => {
  const show = { ...film('The Wire', { year: 2002, maker: 'David Simon' }), kind: 'series' as const }
  const one = decideLibraryWork(show, [{ ...held('w', 'The Wire', 2002), mediaType: 'series' }])
  assert.equal(one.decision, 'library')
  const two = decideLibraryWork(show, [
    { ...held('w', 'The Wire', 2002), mediaType: 'series' },
    { ...held('x', 'The Wire', 2002), mediaType: 'series' },
  ])
  assert.equal(two.decision, 'ambiguous')
  // The same row matched under two names counts once.
  const twice = decideLibraryWork(film('Mesrine', { year: 2008 }), [held('m', 'Mesrine', 2008), held('m', 'Mesrine', 2008)])
  assert.equal(twice.decision, 'library')
})

test('a TMDb title needs its maker; a mention without one gets no TMDb link', () => {
  const crash = film('Crash', { year: 2004, maker: 'Paul Haggis' })
  const pool = [onTmdb(1, 'Crash', 1996, ['David Cronenberg']), onTmdb(2, 'Crash', 2004, ['Paul Haggis'])]
  assert.equal(chooseTmdbWork(crash, pool)?.candidate.tmdbId, 2)
  assert.equal(chooseTmdbWork(film('Crash', { year: 2004 }), pool), null)
  assert.equal(chooseTmdbWork(film('Crash', { maker: 'Somebody Else' }), pool), null)
})

test('an exact title and year stand in only when TMDb lists no maker at all', () => {
  const show = { ...film('Hunted', { year: 2012, maker: 'Frank Spotnitz' }), kind: 'series' as const }
  assert.equal(chooseTmdbWork(show, [onTmdb(7, 'Hunted', 2012, [])])?.candidate.tmdbId, 7)
  // TMDb could not be asked about its makers: never taken on title alone.
  assert.equal(chooseTmdbWork(show, [onTmdb(7, 'Hunted', 2012, null)]), null)
  // Another year, or two such titles: nothing.
  assert.equal(chooseTmdbWork(show, [onTmdb(7, 'Hunted', 2015, [])]), null)
  assert.equal(chooseTmdbWork(show, [onTmdb(7, 'Hunted', 2012, []), onTmdb(8, 'Hunted', 2012, [])]), null)
  // "Celebrity Hunted" is not "Hunted".
  assert.equal(chooseTmdbWork(show, [onTmdb(9, 'Celebrity Hunted', 2012, [])]), null)
})

const people = buildPersonIndex([
  { name: 'Friedrich Wilhelm Murnau', refs: ['movie:1'] },
  { name: 'Yuriy Norshteyn', refs: ['movie:2'] },
  { name: 'Joel Coen', refs: ['movie:3'] },
  { name: 'Ethan Coen', refs: ['movie:3'] },
  { name: 'Agnès Varda', refs: ['movie:4'] },
])

const person = (surface: string, title: string | null): ExtractedMention => ({
  surface,
  kind: 'person',
  title,
  original: null,
  year: null,
  maker: null,
})

test('a person is credited exactly, by initials, or by a first name spelled another way', () => {
  assert.equal(resolveMentionedPerson(person('Varda', 'Agnès Varda'), people)?.name, 'Agnès Varda')
  assert.equal(resolveMentionedPerson(person('Varda', 'Agnes Varda'), people)?.name, 'Agnès Varda')
  assert.equal(resolveMentionedPerson(person('Murnau', 'F.W. Murnau'), people)?.name, 'Friedrich Wilhelm Murnau')
  assert.equal(resolveMentionedPerson(person('Norshteyn', 'Yuri Norshteyn'), people)?.name, 'Yuriy Norshteyn')
})

test('a person is refused when unsure', () => {
  // Two people share the surname and the model's name is neither.
  assert.equal(resolveMentionedPerson(person('Coen', 'Coen Brothers'), people), null)
  // The surface must be part of the name the model gave.
  assert.equal(resolveMentionedPerson(person('Lynch', 'Agnès Varda'), people), null)
  // A one-word name, or none.
  assert.equal(resolveMentionedPerson(person('Varda', 'Varda'), people), null)
  assert.equal(resolveMentionedPerson(person('Varda', null), people), null)
  // A nickname is another first name; initials stand for a name only when written as initials.
  assert.equal(resolveMentionedPerson(person('Murnau', 'Fritz Murnau'), people), null)
  assert.equal(resolveMentionedPerson(person('Murnau', 'Werner Murnau'), people), null)
})
