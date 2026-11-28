import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachLinks, layMentionLinks, mergeStrips, stripOf, unambiguousMentions, type VisibleMention } from './mentionLinks.js'
import type { LinkedSections, PersonLink } from './personLinks.js'

const at = (text: string, surface: string, name = surface, from = 0): PersonLink => {
  const start = text.indexOf(surface, from)
  return { start, end: start + surface.length, name }
}

const movie = (surface: string, id: string): VisibleMention => ({
  surface,
  target: { kind: 'title', mediaType: 'movie', id, label: surface, year: null },
})
const external = (surface: string, tmdbId: number): VisibleMention => ({
  surface,
  target: { kind: 'external', mediaType: 'movie', tmdbId, label: surface, year: 2004 },
})
const named = (surface: string, name: string): VisibleMention => ({
  surface,
  target: { kind: 'person', name, refs: ['movie:1'] },
})

const shown = (text: string, links: ReturnType<typeof layMentionLinks>) =>
  links.map((link) => `${text.slice(link.start, link.end)}=${link.kind === 'person' ? link.name : link.kind}`)

test('the longer title claims its words first, and each target links once', () => {
  const text = 'Mad Max: Fury Road outruns Mad Max, and Mad Max: Fury Road ends it.'
  const links = layMentionLinks(text, [], [movie('Mad Max', 'm1'), movie('Mad Max: Fury Road', 'm4')])
  assert.deepEqual(shown(text, links), ['Mad Max: Fury Road=title', 'Mad Max=title'])
  assert.equal(links[1].start, text.indexOf('Mad Max,'))
})

test('a stored mention never covers a people link, nor repeats a person already linked', () => {
  const text = 'Haggis wrote Crash; Paul Haggis then made it. Haggis again.'
  const people = [at(text, 'Paul Haggis')]
  const links = layMentionLinks(text, people, [named('Haggis', 'Paul Haggis'), external('Crash', 1640)])
  assert.deepEqual(shown(text, links), ['Crash=external'])
  const words = 'Paul Haggis wrote it.'
  assert.deepEqual(layMentionLinks(words, [at(words, 'Paul Haggis')], [movie('Paul Haggis', 'x')]), [])
})

test('a mention the text does not hold links nothing', () => {
  assert.deepEqual(layMentionLinks('Nothing here.', [], [movie('Crash', 'c')]), [])
})

test('the strip lists people and works once each, in the order the text names them', () => {
  const text = 'Kusturica made Underground; Underground won, and Kusturica went on.'
  const links = [
    { ...at(text, 'Kusturica'), kind: 'person' as const },
    ...layMentionLinks(text, [at(text, 'Kusturica')], [movie('Underground', 'u')]),
    { ...at(text, 'Kusturica', 'Kusturica', 40), kind: 'person' as const },
  ]
  assert.deepEqual(stripOf(links), [
    { kind: 'person', name: 'Kusturica' },
    { kind: 'title', mediaType: 'movie', id: 'u', label: 'Underground' },
  ])
  assert.deepEqual(
    mergeStrips([stripOf(links), [{ kind: 'person', name: 'Kusturica' }, { kind: 'person', name: 'Other' }]]),
    [...stripOf(links), { kind: 'person', name: 'Other' }]
  )
})

test("a translation takes the original's strip in the same place, or everything when cut differently", () => {
  const original = [{ text: 'Mario Camerini directed it.' }, { text: 'It answers Crash.' }]
  const people: LinkedSections = {
    original: [{ links: [at(original[0].text, 'Mario Camerini')], people: ['Mario Camerini'] }, { links: [], people: [] }],
    translation: null,
  }
  const mentions = [external('Crash', 1640)]
  const aligned = attachLinks(original, [{ text: 'Ο Camerini.' }, { text: 'Απαντά στο Crash.' }], people, mentions)
  assert.deepEqual(
    aligned.original.map((s) => s.strip.map((item) => item.kind)),
    [['person'], ['external']]
  )
  assert.deepEqual(aligned.translation!.map((s) => s.strip), aligned.original.map((s) => s.strip))
  // A title the translation kept in its own script still links where it stands.
  assert.deepEqual(
    aligned.translation![1].links.map((l) => l.kind),
    ['external']
  )
  assert.deepEqual(aligned.translation![0].people, ['Mario Camerini'])

  const oneRun = attachLinks(original, [{ text: 'όλο μαζί' }], people, mentions)
  assert.deepEqual(oneRun.translation![0].strip.map((item) => item.kind), ['person', 'external'])
  assert.equal(attachLinks(original, null, people, mentions).translation, null)
})

test('every person link says it is one', () => {
  const original = [{ text: 'Mario Camerini directed it.' }]
  const people: LinkedSections = {
    original: [{ links: [at(original[0].text, 'Mario Camerini')], people: ['Mario Camerini'] }],
    translation: null,
  }
  assert.deepEqual(attachLinks(original, null, people).original[0].links, [
    { ...at(original[0].text, 'Mario Camerini'), kind: 'person' },
  ])
})

test('a link is laid on the first occurrence that is not part of a longer name', () => {
  const text = 'The hijacking of United Airlines Flight 93 again. A TV dramatization called Flight 93 came first.'
  const links = layMentionLinks(text, [], [movie('Flight 93', 'f')])
  assert.equal(links.length, 1)
  assert.equal(links[0].start, text.indexOf('Flight 93 came'))
  assert.deepEqual(layMentionLinks('United Airlines Flight 93 only.', [], [movie('Flight 93', 'f')]), [])
})

test('a work links once per analysis, where it is first named; a person once per section', () => {
  const original = [
    { text: "McTiernan's Predator set the template, and Hall wore the suit." },
    { text: 'The Predator himself is played by a dancer, and Hall is thanked.' },
  ]
  const people: LinkedSections = { original: [{ links: [], people: [] }, { links: [], people: [] }], translation: null }
  const mentions = [movie('Predator', 'p'), named('Hall', 'Kevin Peter Hall')]
  const { original: sections } = attachLinks(original, null, people, mentions)
  assert.deepEqual(
    sections.map((s) => shown(s.text, s.links)),
    [['Predator=title', 'Hall=Kevin Peter Hall'], ['Hall=Kevin Peter Hall']]
  )
})

test('a title of digits alone is never linked, nor a one-word title opening a sentence as a word', () => {
  assert.deepEqual(layMentionLinks('It came out in 2001, like 2001.', [], [movie('2001', 'o')]), [])
  const text = 'Taken together, the sequels fade. Neeson made Taken in Paris; the work is taken seriously.'
  const links = layMentionLinks(text, [], [movie('Taken', 't')])
  assert.deepEqual(shown(text, links), ['Taken=title'])
  assert.equal(links[0].start, text.indexOf('Taken in'))
  // A name that is no ordinary word may open a sentence.
  const name = 'Stalker opens on a bar. It is long.'
  assert.deepEqual(shown(name, layMentionLinks(name, [], [movie('Stalker', 's')])), ['Stalker=title'])
})

test('a surface two different things share links neither, whatever the targets', () => {
  const novel = { surface: 'Solaris', target: null }
  const tarkovsky = movie('Solaris', 's72')
  const soderbergh = external('Solaris', 2103)
  assert.deepEqual(unambiguousMentions([novel, tarkovsky]), [])
  assert.deepEqual(unambiguousMentions([tarkovsky, soderbergh]), [])
  assert.deepEqual(unambiguousMentions([named('Anderson', 'Wes Anderson'), named('Anderson', 'Paul Thomas Anderson')]), [])
  // The same target listed twice is one thing; an unrelated surface is untouched.
  assert.deepEqual(unambiguousMentions([tarkovsky, movie('Solaris', 's72'), movie('Stalker', 'st')]), [
    tarkovsky,
    movie('Solaris', 's72'),
    movie('Stalker', 'st'),
  ])
  assert.deepEqual(unambiguousMentions([{ surface: 'Ulysses', target: null }]), [])
})

test("a stored mention respects what the people links know of the title's names", () => {
  const text = 'Vidal is the captain; Tosi shot it; Joker laughs; Hemsworth snarls.'
  const decided = {
    ownSurnames: new Map([
      ['tosi', ['giuseppe tosi']],
      ['hemsworth', ['chris hemsworth', 'sasha hemsworth']],
    ]),
    characterNames: new Set(['captain vidal', 'captain', 'vidal', 'joker']),
  }
  const mentions = [
    named('Vidal', 'Gore Vidal'), // the captain
    named('Tosi', 'Piero Tosi'), // someone the credits do not carry
    movie('Joker', 'j'), // the character, not the film
    named('Hemsworth', 'Chris Hemsworth'), // one of the credits sharing it: the model chose
  ]
  assert.deepEqual(shown(text, layMentionLinks(text, [], mentions, { decided })), ['Hemsworth=Chris Hemsworth'])
  // Through attachLinks, the people links' own knowledge is used.
  const people: LinkedSections = { original: [{ links: [], people: [] }], translation: null, decided }
  assert.deepEqual(shown(text, attachLinks([{ text }], null, people, mentions).original[0].links), [
    'Hemsworth=Chris Hemsworth',
  ])
  // A person named in full may share a character's name; a particle in one is no name.
  const biopic = 'Vidal wrote it. Gore Vidal approved.'
  assert.deepEqual(shown(biopic, layMentionLinks(biopic, [], [named('Vidal', 'Gore Vidal')], { decided })), [
    'Vidal=Gore Vidal',
  ])
  const particle = { ownSurnames: new Map(), characterNames: new Set(['mamma de lulli', 'mamma', 'lulli']) }
  const sica = 'Not Rossellini or De Sica.'
  assert.deepEqual(shown(sica, layMentionLinks(sica, [], [named('De Sica', 'Vittorio De Sica')], { decided: particle })), [
    'De Sica=Vittorio De Sica',
  ])
})

test('a surname that is an ordinary word is not linked where it opens a sentence, unless named in full', () => {
  const text = 'Black humour runs through it. Later, the comic Black steals a scene.'
  const black = [named('Black', 'Jack Black')]
  const links = layMentionLinks(text, [], black)
  assert.deepEqual(shown(text, links), ['Black=Jack Black'])
  assert.equal(links[0].start, text.indexOf('Black steals'))
  const opening = 'Black humour runs through it.'
  assert.deepEqual(layMentionLinks(opening, [], black), [])
  // Named in full anywhere in the analysis, the sentence start is him.
  const elsewhere = 'Jack Black was cast late.'
  assert.deepEqual(
    shown(opening, layMentionLinks(opening, [], black, { analysisTexts: [opening, elsewhere] })),
    ['Black=Jack Black']
  )
})

test('which words are words is read off the whole analysis, not one section', () => {
  // "Gravity" is a word because another section writes "gravity" in lower case.
  const original = [{ text: 'Gravity pulls the plot down.' }, { text: 'Its gravity is earned; Cuarón made Gravity later.' }]
  const people: LinkedSections = { original: [{ links: [], people: [] }, { links: [], people: [] }], translation: null }
  const { original: sections } = attachLinks(original, null, people, [movie('Gravity', 'g')])
  assert.deepEqual(sections.map((s) => s.links.length), [0, 1])
  assert.equal(sections[1].links[0].start, original[1].text.indexOf('Gravity later'))
})

test('a title that opens a longer title is not linked there', () => {
  const text = 'Alien Resurrection lacks what made Alien work.'
  const links = layMentionLinks(text, [], [movie('Alien', 'a')])
  assert.equal(links.length, 1)
  assert.equal(links[0].start, text.indexOf('Alien work'))
  assert.deepEqual(layMentionLinks('Alien Resurrection only.', [], [movie('Alien', 'a')]), [])
})
