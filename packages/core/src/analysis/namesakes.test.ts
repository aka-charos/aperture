import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  captionYears,
  directorWords,
  dropNamesakes,
  headingYears,
  namesakesLeftTooLittle,
  withoutMarkup,
  type NamesakePage,
} from './namesakes.js'

/** Enough plain prose that cleaning leaves it alone; the facts are what each test adds. */
const PROSE =
  'The film keeps its camera close to the people in the room and lets the quiet do the work. ' +
  'What holds the attention is how long each scene is allowed to run before anybody speaks. '

const page = (domain: string, title: string, body: string, url?: string): NamesakePage => ({
  domain,
  title,
  text: `${PROSE}${body}\n\n${PROSE}`,
  ...(url ? { url } : {}),
})
const domains = (pages: readonly { domain: string }[]) => pages.map((p) => p.domain)

const TWILIGHT = { mediaType: 'movie' as const, names: ['Twilight', 'Szürkület'], year: 1990, directors: ['György Fehér'] }
const OURS = page('eefb.org', "György Fehér's Twilight (Szürkület, 1990)", 'Fehér shot it in fog.')

// The live case: Ebert on the 1998 film, scored 0.94 by the decision model.
test('a review of a later film of the same name is dropped, and says what it was', () => {
  const other = page(
    'rogerebert.com',
    'Twilight movie review & film summary - Roger Ebert',
    'Robert Benton directs Paul Newman as a retired detective.',
    'https://www.rogerebert.com/reviews/twilight-1998'
  )
  const { kept, dropped } = dropNamesakes([other, OURS], TWILIGHT)
  assert.deepEqual(kept, [OURS])
  assert.deepEqual(dropped, [
    {
      domain: 'rogerebert.com',
      title: 'Twilight movie review & film summary - Roger Ebert',
      url: 'https://www.rogerebert.com/reviews/twilight-1998',
      chars: other.text.trim().length,
      ownYears: [1998],
    },
  ])
})

// The BFI on the 2019 *Waves*, retrieved for the 2024 one: no year in its heading.
test('a namesake whose heading gives no year is dropped on its body', () => {
  const ours = page('variety.com', "'Waves' Review", 'Jiří Mádl sets it in a Prague newsroom.')
  const other = page('bfi.org.uk', 'Waves review: a teen melodrama', 'Trey Edward Shults made it in Florida in 2019.')
  const { kept } = dropNamesakes([other, ours], { mediaType: 'movie' as const, names: ['Waves', 'Vlny'], year: 2024, directors: ['Jiří Mádl'] })
  assert.deepEqual(domains(kept), ['variety.com'])
})

/**
 * THE RULE THAT WAS NOT SHIPPED. The library dates a film by its release here
 * as often as by its making; half the pages headed with a distant year are the
 * right film.
 */
test('a distant year alone never drops a page that names the director', () => {
  const ikiru = page('the-cinema-critic.com', 'Ikiru (1952) Review', "Kurosawa's film follows a clerk.")
  const { kept } = dropNamesakes([ikiru], { mediaType: 'movie' as const, names: ['Ikiru'], year: 1956, directors: ['Akira Kurosawa'] })
  assert.deepEqual(kept, [ikiru])
})

test("pages that name the director teach the film's other year", () => {
  const named = page('franksmovielog.com', 'Thirst movie review (1949)', 'Bergman films a train journey.')
  const unnamed = page('imdb.com', 'Thirst (1949) - User reviews', 'A bleak marriage, well acted.')
  const other = page('example.com', 'Thirst (2009) review', 'A priest becomes a vampire.')
  const { kept } = dropNamesakes([named, unnamed, other], { mediaType: 'movie' as const, names: ['Thirst', 'Törst'], year: 1961, directors: ['Ingmar Bergman'] })
  assert.deepEqual(domains(kept), ['franksmovielog.com', 'imdb.com'])
})

/** A credit the critics spell another way would otherwise condemn every page. */
test('nothing is dropped unless some page names the director', () => {
  const pages = [
    page('a.com', 'The Ugly Swans review', 'A writer enters a flooded town.'),
    page('b.com', 'The Ugly Swans (2006)', 'The children have chosen their teachers.'),
  ]
  const { kept, dropped } = dropNamesakes(pages, { mediaType: 'movie' as const, names: ['The Ugly Swans'], year: 2019, directors: ['Konstantin Lopushans'] })
  assert.deepEqual(kept, pages)
  assert.deepEqual(dropped, [])
})

test('a page in another script is never judged by a Latin name', () => {
  const ours = page('imdb.com', 'The Old Bachelor', 'Oktay Baraheni keeps the camera indoors.')
  const persian: NamesakePage = {
    domain: 'fromcinema.com',
    title: 'نقد فیلم پیر پسر',
    text: 'این فیلم درباره خانه ای کهنه در تهران و پدری است که با ترس حکومت می کند. '.repeat(12),
  }
  const { kept } = dropNamesakes([persian, ours], { mediaType: 'movie' as const, names: ['The Old Bachelor', 'Pir Pesar'], year: 2025, directors: ['Oktay Baraheni'] })
  assert.deepEqual(domains(kept), ['fromcinema.com', 'imdb.com'])
})

// Empire on *Merry Christmas Aubrey Flint*: short, names nobody behind the camera, right year.
test("a page that names nobody but gives the film's year is kept, a year either side included", () => {
  const ours = page('theguardian.com', 'Review', 'Jack Spring finds lit windows in York.')
  const silent = page('empireonline.com', 'Merry Christmas Aubrey Flint Review', 'In cinemas from November 2025.')
  const { kept } = dropNamesakes([silent, ours], { mediaType: 'movie' as const, names: ['Merry Christmas Aubrey Flint'], year: 2026, directors: ['Jack Spring'] })
  assert.equal(kept.length, 2)
})

/**
 * Ebert on *El Camino* links his reviews of other films, and one address ends in
 * 2009. An address is not something the page says.
 */
test("the film's year inside a link's address does not make a page about it", () => {
  const ours = page('variety.com', 'Camino', 'Fesser films it as a fable.')
  const other = page(
    'rogerebert.com',
    'El Camino movie review',
    'It leans on [an older road film](/reviews/el-camino-2008) for its shape.',
    'https://www.rogerebert.com/reviews/el-camino-2019'
  )
  const { kept } = dropNamesakes([other, ours], { mediaType: 'movie' as const, names: ['Camino'], year: 2008, directors: ['Javier Fesser'] })
  assert.deepEqual(domains(kept), ['variety.com'])
})

test('with no director or no year on file it does nothing', () => {
  const pages = [page('a.com', 'Silo (2011)', 'Another thing entirely.'), OURS]
  for (const film of [
    { mediaType: 'movie' as const, names: ['Silo'], year: 2023, directors: [] },
    { mediaType: 'movie' as const, names: ['Silo'], year: 2023, directors: null },
    { mediaType: 'movie' as const, names: ['Silo'], year: 2023 },
    { mediaType: 'movie' as const, names: ['Silo'], year: null, directors: ['György Fehér'] },
  ]) {
    assert.deepEqual(dropNamesakes(pages, film), { kept: pages, dropped: [] })
  }
})

/** Romanisation moves the given name, so any part of a name counts; particles never do. */
test('any part of a name names the director, whichever order and spelling it comes in', () => {
  assert.deepEqual([...directorWords(['Lars von Trier', 'Yang Ik-joon'])], ['lars', 'trier', 'yang', 'joon'])
  const jia = page('x.com', 'Platform', 'Jia Zhang-ke films a troupe on the road.')
  const other = page('y.com', 'The Platform (2019)', 'A prison of stacked cells.')
  const { kept } = dropNamesakes([jia, other], { mediaType: 'movie' as const, names: ['Platform'], year: 2000, directors: ['Jia Zhangke'] })
  assert.deepEqual(domains(kept), ['x.com'])
})

test("the address gives a year only where it ends one, never the day it was published", () => {
  const at = (url: string, title = 'Z') => headingYears({ title, url })
  assert.deepEqual(at('https://www.rogerebert.com/reviews/z-1969'), [1969])
  assert.deepEqual(at('https://example.com/2023/06/twilight-szurkulet/'), [])
  assert.deepEqual(at('https://example.com/reviews/waves-1234567890/'), [])
  assert.deepEqual(at('https://example.com/a', 'Strike (1925) Film Review'), [1925])
})

// Adrian Martin's site on the 1984 *Silver City*, which is set in 1950.
test("a caption says which film it is, whatever year the story is set in", () => {
  const ours = page('dvdtalk.com', 'Silver City (1951)', 'Byron Haskin keeps it moving.')
  const other = page(
    'adrianmartinfilmcritic.com',
    'Silver City',
    // The page's own spacing, which a pattern fitted to tidy text missed.
    '| **Silver City**       **(Sophia Turkiewicz, Australia, 1984)**           |  |  |\n\n' +
      "| Turkiewicz's film follows migrants arriving in 1950. |"
  )
  const film = { mediaType: 'movie' as const, names: ['Silver City'], year: 1951, directors: ['Byron Haskin'] }
  const { kept, dropped } = dropNamesakes([other, ours], film)
  assert.deepEqual(domains(kept), ['dvdtalk.com'])
  assert.deepEqual(dropped[0].ownYears, [1984])
})

test('a caption is read through markup, and only beside the title itself', () => {
  assert.deepEqual(captionYears('[*Kill!*](https://x.y/kill) (Okamoto, 1968) is', ['Kill!']), [1968])
  assert.deepEqual(captionYears('after Dark Silver Cityscape (1984) and Lou (1951)', ['Silver City']), [])
})

/** A credits table is furniture to the cleaner, and the name goes with it. */
test('a director named only where cleaning cuts still counts as named', () => {
  const ours = page('a.com', 'Review', 'György Fehér shoots in fog.')
  const credits = {
    domain: 'csfd.cz',
    title: 'Twilight',
    text: `${PROSE.repeat(3)}\n\n## Related Articles\n\n[György Fehér](https://csfd.cz/fehér)`,
  }
  assert.equal(dropNamesakes([credits, ours], TWILIGHT).kept.length, 2)
})

/**
 * Ebert on *The Empire Strikes Back*: the address ends in the year of the
 * re-release he reviewed, the director is never named, and the text says 1980.
 */
test("a page headed with its review's year is kept when its text gives the film's own", () => {
  const ours = page('bfi.org.uk', 'The Empire Strikes Back', 'Irvin Kershner lets scenes breathe.')
  const reissue = page(
    'rogerebert.com',
    'The Empire Strikes Back movie review',
    'The film was made in 1980 with full knowledge of what had come before.',
    'https://www.rogerebert.com/reviews/the-empire-strikes-back-1997'
  )
  const film = {
    mediaType: 'movie' as const,
    names: ['The Empire Strikes Back'],
    year: 1980,
    directors: ['Irvin Kershner'],
  }
  assert.equal(dropNamesakes([reissue, ours], film).kept.length, 2)
})

/** *Thirst* (1949) is stored as 1961. Bergman's name is in the text, the year in a caption. */
test('a page naming the director teaches the year it captions the film with', () => {
  const named = page('a.com', 'Thirst - Review', 'In Thirst (1949) Bergman follows a train home.')
  const unnamed = page('imdb.com', 'Thirst (1949) - User reviews', 'A bleak marriage, well acted.')
  const film = { mediaType: 'movie' as const, names: ['Thirst'], year: 1961, directors: ['Ingmar Bergman'] }
  assert.equal(dropNamesakes([named, unnamed], film).kept.length, 2)
})

/** An encyclopedia's "for the other film, see" is a caption too, and must not teach. */
test("a caption teaches nothing on a page whose heading gives the film's year", () => {
  const wiki = page(
    'en.wikipedia.org',
    'Silver City (1951 film) - Wikipedia',
    'For the 1984 film, see Silver City (1984 film). Byron Haskin directed this one.'
  )
  const other = page('a.com', 'Silver City (1984)', 'Migrants arrive by ship.')
  const film = { mediaType: 'movie' as const, names: ['Silver City'], year: 1951, directors: ['Byron Haskin'] }
  assert.deepEqual(domains(dropNamesakes([wiki, other], film).kept), ['en.wikipedia.org'])
})

/** 26 films in the library credit their director in Greek letters alone. */
test('a credit in another script never condemns the Latin pages', () => {
  const greek = page('flix.gr', 'Wishbone', 'Η Πέννυ Παναγιωτοπούλου επιστρέφει με μια ιστορία ευθύνης.')
  const english = page('cineuropa.org', 'Review: Wishbone', 'Penny Panagiotopoulou follows a hospital guard.')
  const film = { mediaType: 'movie' as const, names: ['Wishbone'], year: 2025, directors: ['Πέννυ Παναγιωτοπούλου'] }
  assert.equal(directorWords(film.directors).size, 0)
  assert.equal(dropNamesakes([greek, english], film).kept.length, 2)
})

/** ja.wikipedia.org on *Kill!*: 60% Latin letters with its links' addresses, 3% without. */
test('addresses and tags do not make a page in another script Latin', () => {
  const ours = page('criterion.com', 'Kill!', 'Okamoto keeps the jokes dry.')
  const japanese: NamesakePage = {
    domain: 'ja.wikipedia.org',
    title: '斬る',
    text:
      '岡本喜八が監督した時代劇である。<svg width="180" viewBox="0 0 180 120"></svg>' +
      '[仲代達矢](https://ja.wikipedia.org/wiki/Tatsuya_Nakadai_(actor) "Tatsuya Nakadai")が浪人を演じる。'.repeat(8),
  }
  const film = { mediaType: 'movie' as const, names: ['Kill!', '斬る'], year: 1968, directors: ['Kihachi Okamoto'] }
  assert.equal(dropNamesakes([japanese, ours], film).kept.length, 2)
  assert.equal(
    withoutMarkup('a [word](https://x.y/z_(film) "T") at https://q.r/s-1984 <b>end</b>').replace(/\s+/g, ' '),
    'a [word] at end '
  )
})

/** A review of season three is headed with its own year and names no director. */
test('a series is never filtered', () => {
  const pages = [
    page('a.com', 'From Dusk Till Dawn review', 'Robert Rodriguez sets the tone early.'),
    page('b.com', 'From Dusk Till Dawn season 3 review (2016)', 'The road gets longer.'),
  ]
  const film = { names: ['From Dusk Till Dawn'], year: 2014, directors: ['Robert Rodríguez'] }
  assert.equal(dropNamesakes(pages, { ...film, mediaType: 'series' }).kept.length, 2)
  assert.equal(dropNamesakes(pages, { ...film, mediaType: 'movie' }).kept.length, 1, 'the same pages of a film')
})

test('too little is left only when the dropped pages are what made the difference', () => {
  const dropped = (chars: number) => ({ domain: 'b.com', title: 'Other', chars, ownYears: [1998] })
  const left = (n: number) => Array.from({ length: n }, (_, i) => ({ domain: `a${i}.com`, chars: 5000 }))
  assert.equal(namesakesLeftTooLittle(left(1), [dropped(5000)]), true)
  assert.equal(namesakesLeftTooLittle(left(2), [dropped(5000)]), false, 'two pages are enough')
  assert.equal(namesakesLeftTooLittle(left(1), []), false, 'nothing dropped: an ordinary decline')
  assert.equal(namesakesLeftTooLittle(left(0), [dropped(5000)]), false, 'too thin with it as well')
  assert.equal(namesakesLeftTooLittle(left(1), [dropped(100)]), false, 'a stub would not have helped')
})
