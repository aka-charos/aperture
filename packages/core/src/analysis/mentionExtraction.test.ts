import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_MENTIONS,
  checkMentions,
  extractionPrompt,
  findSurface,
  readExtraction,
  textFallbackAfter,
  withoutFactlessRepeats,
  type ExtractedMention,
  type ExtractionSubject,
} from './mentionExtraction.js'

const film = (surface: string, more: Partial<ExtractedMention> = {}): ExtractedMention => ({
  surface,
  kind: 'film',
  title: surface,
  original: null,
  year: null,
  maker: null,
  ...more,
})

const subject = (title: string, year: number | null, more: Partial<ExtractionSubject> = {}): ExtractionSubject => ({
  mediaType: 'movie',
  title,
  originalTitle: null,
  year,
  makers: [],
  ...more,
})

test('the prompt names the subject and its maker, and carries the text whole', () => {
  const prompt = extractionPrompt(subject('Tabu', 2012, { makers: ['Miguel Gomes'] }), 'Gomes cites Murnau.')
  assert.match(prompt, /the film "Tabu" \(2012\), directed by Miguel Gomes\./)
  assert.match(prompt, /<<<\nGomes cites Murnau\.\n>>>/)
  assert.match(prompt, /Leave out people it writes with their full name/)
})

test('an answer is read however it arrives, and made sane', () => {
  const answer = [
    { surface: ' Crash ', kind: 'film', title: 'Crash', original: '', year: '2004', maker: 'Paul Haggis' },
    { surface: 'Murnau', kind: 'person', title: 'F. W. Murnau', year: 1922, maker: 'nobody' },
    { surface: 'Ulysses', kind: 'novel', title: 'Ulysses' },
    { surface: '   ' },
    null,
  ]
  const fromList = readExtraction(answer)
  assert.deepEqual(readExtraction({ mentions: answer }), fromList)
  assert.deepEqual(fromList, [
    { surface: 'Crash', kind: 'film', title: 'Crash', original: null, year: 2004, maker: 'Paul Haggis' },
    { surface: 'Murnau', kind: 'person', title: 'F. W. Murnau', original: null, year: null, maker: null },
    { surface: 'Ulysses', kind: 'other', title: 'Ulysses', original: null, year: null, maker: null },
  ])
  assert.deepEqual(readExtraction('not json'), [])
  assert.deepEqual(readExtraction({ mentions: 'none' }), [])
})

test('a runaway list is cut at the ceiling', () => {
  const many = Array.from({ length: MAX_MENTIONS + 20 }, (_, i) => ({ surface: `Film ${i}`, kind: 'film' }))
  assert.equal(readExtraction({ mentions: many }).length, MAX_MENTIONS)
})

test('a surface is found as whole words, across line breaks, punctuation taken literally', () => {
  const text = 'In Crashing, no. But Crash (2004)\nand Mad Max: Fury\nRoad do.'
  assert.equal(findSurface(text, 'Crash'), text.indexOf('Crash ('))
  assert.equal(findSurface(text, 'Mad Max: Fury Road'), text.indexOf('Mad Max'))
  assert.equal(findSurface(text, 'Crash (2004)'), text.indexOf('Crash ('))
  assert.equal(findSurface(text, 'Fury.Road'), -1)
  assert.equal(findSurface('Amélie', 'Amé'), -1)
  assert.equal(findSurface('anything', '  '), -1)
})

test('a mention not written in the text is dropped', () => {
  const [checked] = checkMentions('Haggis wrote it.', subject('Crash', 2004), [film('Million Dollar Baby')])
  assert.equal(checked.check, 'not-in-text')
})

test("the subject is not its own mention, and a namesake written with its name has no place of its own", () => {
  const text = 'Gomes borrows from Tabu, and his Tabu answers it.'
  const tabu = subject('Tabu', 2012)
  const checks = (year: number | null) => checkMentions(text, tabu, [film('Tabu', { year })])[0].check
  // Murnau's 1931 film is another work, but its link would land on the subject's name.
  assert.equal(checks(1931), 'subject-name')
  // Written otherwise, it has a place of its own.
  const longer = 'Gomes borrows from Tabu: A Story of the South Seas.'
  assert.equal(
    checkMentions(longer, tabu, [film('Tabu: A Story of the South Seas', { year: 1931 })])[0].check,
    'kept'
  )
  // A film of a series' name is the same case ("Fargo" in an analysis of the show).
  const fargo = subject('Fargo', 2014, { mediaType: 'series' })
  assert.equal(checkMentions('Fargo borrows its tone.', fargo, [film('Fargo', { year: 1996 })])[0].check, 'subject-name')
  assert.equal(checks(2012), 'self')
  assert.equal(checks(2011), 'self')
  assert.equal(checks(null), 'self')
  // The original title counts as the subject's name too.
  const original = subject('Taboo', 2012, { originalTitle: 'Tabu' })
  assert.equal(checkMentions(text, original, [film('Tabu', { year: 2012 })])[0].check, 'self')
  // A person sharing the title is never the subject.
  assert.equal(
    checkMentions(text, tabu, [{ ...film('Tabu'), kind: 'person', title: 'Tabu Hashmi' }])[0].check,
    'kept'
  )
})

test('a title that is the tail of a longer name is dropped (the flight, not the film)', () => {
  const text = 'The hijacking of United Airlines Flight 93 is told in real time.'
  const [checked] = checkMentions(text, subject('United 93', 2006), [film('Flight 93', { year: 2006 })])
  assert.equal(checked.check, 'runs-on')
  const opening = 'Flight 93 came first, as a television film.'
  assert.equal(checkMentions(opening, subject('United 93', 2006), [film('Flight 93')])[0].check, 'kept')
})

test('a surname first written inside the full name is still kept for its later use', () => {
  const text = 'Sabrina Ferilli plays the mayor. Later Ferilli steals the film.'
  const person = { ...film('Ferilli'), kind: 'person' as const, title: 'Sabrina Ferilli' }
  assert.equal(checkMentions(text, subject('Omicidio all’Italiana', 2017), [person])[0].check, 'kept')
})

test('a person named in full is left to the people links; a surname, of one word or two, is kept', () => {
  const text =
    'Film scholar Linda Williams compares it with Peckinpah, with De Sica and with F.W. Murnau. Karla Coronado stars.'
  const person = (surface: string, title: string) => ({ ...film(surface), kind: 'person' as const, title })
  const check = (surface: string, title: string) =>
    checkMentions(text, subject('Straw Dogs', 1971), [person(surface, title)])[0].check
  assert.equal(check('Linda Williams', 'Linda Williams'), 'full-name')
  assert.equal(check('F.W. Murnau', 'F.W. Murnau'), 'full-name')
  // A middle name the analysis leaves out is still the full name.
  assert.equal(check('Karla Coronado', 'Karla Rodríguez Coronado'), 'full-name')
  assert.equal(check('Peckinpah', 'Sam Peckinpah'), 'kept')
  assert.equal(check('De Sica', 'Vittorio De Sica'), 'kept')
})

test('a film listed twice, once with nothing to check it by, is one mention', () => {
  const known = film('The Matrix', { year: 1999, maker: 'Lana Wachowski' })
  const bare = film('The Matrix')
  assert.deepEqual(withoutFactlessRepeats([bare, known]), [known])
  // Alone, or beside another title, kind or surface, it stays.
  assert.deepEqual(withoutFactlessRepeats([bare]), [bare])
  const novel = { ...film('Solaris'), kind: 'book' as const }
  const solaris = film('Solaris', { year: 1972 })
  assert.deepEqual(withoutFactlessRepeats([novel, solaris]), [novel, solaris])
  const series = { ...film('Fargo'), kind: 'series' as const }
  const fargo = film('Fargo', { year: 1996 })
  assert.deepEqual(withoutFactlessRepeats([series, fargo]), [series, fargo])
  // Two with facts may be two films: both stay, and the surface links neither.
  const remake = film('Solaris', { year: 2002 })
  assert.deepEqual(withoutFactlessRepeats([solaris, remake]), [solaris, remake])
})

test('a title that opens a longer title is dropped there ("Alien Resurrection" is not "Alien")', () => {
  const sequel = 'Alien Resurrection is the odd one out.'
  assert.equal(checkMentions(sequel, subject('Prometheus', 2012), [film('Alien', { year: 1979 })])[0].check, 'runs-on')
  const both = 'Alien Resurrection lacks what made Alien work.'
  assert.equal(checkMentions(both, subject('Prometheus', 2012), [film('Alien', { year: 1979 })])[0].check, 'kept')
})

test('only an unreadable answer, or a refused request shape, is asked again as text', () => {
  assert.ok(textFallbackAfter({ isProviderError: false }))
  assert.ok(textFallbackAfter({ isProviderError: true, status: 400 }))
  assert.ok(textFallbackAfter({ isProviderError: true, status: 422 }))
  for (const status of [401, 402, 403, 404, 429, 500, 503]) {
    assert.ok(!textFallbackAfter({ isProviderError: true, status }), String(status))
  }
  // No answer at all (a dropped connection).
  assert.ok(!textFallbackAfter({ isProviderError: true }))
})

test('a title written both inside a longer name and on its own is kept', () => {
  const text = 'The hijacking of United Airlines Flight 93 again. A TV dramatization called Flight 93 came first.'
  const [checked] = checkMentions(text, subject('United 93', 2006), [film('Flight 93', { year: 2006 })])
  assert.equal(checked.check, 'kept')
})
