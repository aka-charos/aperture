import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  captionYears,
  directorWords,
  dropNamesakes,
  headingYears,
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

const TWILIGHT = { names: ['Twilight', 'Szürkület'], year: 1990, directors: ['György Fehér'] }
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
      ownYears: [1998],
    },
  ])
})

// The BFI on the 2019 *Waves*, retrieved for the 2024 one: no year in its heading.
test('a namesake whose heading gives no year is dropped on its body', () => {
  const ours = page('variety.com', "'Waves' Review", 'Jiří Mádl sets it in a Prague newsroom.')
  const other = page('bfi.org.uk', 'Waves review: a teen melodrama', 'Trey Edward Shults made it in Florida in 2019.')
  const { kept } = dropNamesakes([other, ours], { names: ['Waves', 'Vlny'], year: 2024, directors: ['Jiří Mádl'] })
  assert.deepEqual(domains(kept), ['variety.com'])
})

/**
 * THE RULE THAT WAS NOT SHIPPED. The library dates a film by its release here
 * as often as by its making; half the pages headed with a distant year are the
 * right film.
 */
test('a distant year alone never drops a page that names the director', () => {
  const ikiru = page('the-cinema-critic.com', 'Ikiru (1952) Review', "Kurosawa's film follows a clerk.")
  const { kept } = dropNamesakes([ikiru], { names: ['Ikiru'], year: 1956, directors: ['Akira Kurosawa'] })
  assert.deepEqual(kept, [ikiru])
})

test("pages that name the director teach the film's other year", () => {
  const named = page('franksmovielog.com', 'Thirst movie review (1949)', 'Bergman films a train journey.')
  const unnamed = page('imdb.com', 'Thirst (1949) - User reviews', 'A bleak marriage, well acted.')
  const other = page('example.com', 'Thirst (2009) review', 'A priest becomes a vampire.')
  const { kept } = dropNamesakes([named, unnamed, other], { names: ['Thirst', 'Törst'], year: 1961, directors: ['Ingmar Bergman'] })
  assert.deepEqual(domains(kept), ['franksmovielog.com', 'imdb.com'])
})

/** A credit the critics spell another way would otherwise condemn every page. */
test('nothing is dropped unless some page names the director', () => {
  const pages = [
    page('a.com', 'The Ugly Swans review', 'A writer enters a flooded town.'),
    page('b.com', 'The Ugly Swans (2006)', 'The children have chosen their teachers.'),
  ]
  const { kept, dropped } = dropNamesakes(pages, { names: ['The Ugly Swans'], year: 2019, directors: ['Konstantin Lopushans'] })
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
  const { kept } = dropNamesakes([persian, ours], { names: ['The Old Bachelor', 'Pir Pesar'], year: 2025, directors: ['Oktay Baraheni'] })
  assert.deepEqual(domains(kept), ['fromcinema.com', 'imdb.com'])
})

// Empire on *Merry Christmas Aubrey Flint*: short, names nobody behind the camera, right year.
test("a page that names nobody but gives the film's year is kept, a year either side included", () => {
  const ours = page('theguardian.com', 'Review', 'Jack Spring finds lit windows in York.')
  const silent = page('empireonline.com', 'Merry Christmas Aubrey Flint Review', 'In cinemas from November 2025.')
  const { kept } = dropNamesakes([silent, ours], { names: ['Merry Christmas Aubrey Flint'], year: 2026, directors: ['Jack Spring'] })
  assert.equal(kept.length, 2)
})

/** Its heading is what a page is about; its body may mention any year at all. */
test("another year in the heading outranks the film's year in the body", () => {
  const ours = page('variety.com', 'Camino', 'Fesser films it as a fable.')
  const other = page(
    'rogerebert.com',
    'El Camino movie review',
    'The series it follows began in 2008.',
    'https://www.rogerebert.com/reviews/el-camino-2019'
  )
  const { kept } = dropNamesakes([other, ours], { names: ['Camino'], year: 2008, directors: ['Javier Fesser'] })
  assert.deepEqual(domains(kept), ['variety.com'])
})

test('with no director or no year on file it does nothing', () => {
  const pages = [page('a.com', 'Silo (2011)', 'Another thing entirely.'), OURS]
  for (const film of [
    { names: ['Silo'], year: 2023, directors: [] },
    { names: ['Silo'], year: 2023, directors: null },
    { names: ['Silo'], year: 2023 },
    { names: ['Silo'], year: null, directors: ['György Fehér'] },
  ]) {
    assert.deepEqual(dropNamesakes(pages, film), { kept: pages, dropped: [] })
  }
})

/** Romanisation moves the given name, so any part of a name counts; particles never do. */
test('any part of a name names the director, whichever order and spelling it comes in', () => {
  assert.deepEqual([...directorWords(['Lars von Trier', 'Yang Ik-joon'])], ['lars', 'trier', 'yang', 'joon'])
  const jia = page('x.com', 'Platform', 'Jia Zhang-ke films a troupe on the road.')
  const other = page('y.com', 'The Platform (2019)', 'A prison of stacked cells.')
  const { kept } = dropNamesakes([jia, other], { names: ['Platform'], year: 2000, directors: ['Jia Zhangke'] })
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
  const film = { names: ['Silver City'], year: 1951, directors: ['Byron Haskin'] }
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
