import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildTrailIndex, createView, type TitleSource } from '../trails/graph.js'
import { formatTitleRef } from '../trails/rules.js'
import { JOIN_WITHIN, PICKS_ASKED, closestFirst, inPickedOrder, withArrivals, withPickedNeighbours } from './modelOrder.js'
import { CONSECUTIVE_FAILURE_LIMIT, FailureLedger, type OrderFault } from './orderFailures.js'
import {
  batchKey,
  batchText,
  enoughPicks,
  orderPrompt,
  orderSystemPrompt,
  picksWanted,
  readBatchAnswers,
  readNamed,
  readPicks,
  withinAsked,
  OWN_TITLES,
  type NamedTitle,
  type OrderQuestion,
  type OrderTitle,
} from './orderPrompt.js'
import { chooseNamed, refsOf } from './namedTitles.js'
import { scoreCandidates, takeCapped, type Neighbour } from './taste.js'

const films = (count: number, credits: (i: number) => TitleSource['credits'] = () => []): TitleSource[] =>
  Array.from({ length: count }, (_, i) => ({
    type: 'movie' as const,
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    title: `Film ${i}`,
    year: 2000,
    posterUrl: null,
    credits: credits(i),
  }))

function library(sources: TitleSource[]) {
  const index = buildTrailIndex(sources)
  return { view: createView(index, null), at: (i: number) => index.byRef.get(formatTitleRef(sources[i]))! }
}

const none = new Map()

test('picks come first in the model’s order, and the rest keep the order they had', () => {
  const { view, at } = library(films(40))
  const neighbours: Neighbour[] = Array.from({ length: 39 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.01 }))
  const list = (picks: number[]) =>
    scoreCandidates({ view, start: at(0), neighbours, picks, record: none, exclude: () => false }).map((c) => c.title)
  const before = list([])
  // Film 1 is the nearest by embedding and was passed over.
  const picks = [at(20), at(5), at(30)]
  const after = list(picks)
  assert.deepEqual(new Set(after.slice(0, 3)), new Set(picks))
  assert.equal(after[3], at(1), 'the nearest title the model passed over follows the last pick')
  assert.deepEqual(after.slice(3), before.filter((title) => !picks.includes(title)))
})

test('the embedding nudges neighbouring picks, never one from the end to the front', () => {
  const { view, at } = library(films(60))
  const neighbours: Neighbour[] = Array.from({ length: 59 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.005 }))
  // Picked in reverse order of similarity.
  const picks = Array.from({ length: PICKS_ASKED }, (_, i) => at(PICKS_ASKED - i))
  const after = scoreCandidates({ view, start: at(0), neighbours, picks, record: none, exclude: () => false }).map((c) => c.title)
  assert.deepEqual(new Set(after.slice(0, PICKS_ASKED)), new Set(picks), 'every pick stands before every other title')
  assert.ok(picks.slice(0, 6).includes(after[0]), 'the first place goes to one of the model’s first few')
  assert.ok(after.indexOf(at(1)) > 8, 'its last pick does not lead for being the nearest')
})

test('a stored pick the viewer has seen, or that left the library, changes nothing for the others', () => {
  const { view, at } = library(films(20))
  const neighbours: Neighbour[] = Array.from({ length: 19 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.01 }))
  const seen = at(9)
  const list = scoreCandidates({
    view,
    start: at(0),
    neighbours,
    picks: [seen, at(8), at(7)],
    record: none,
    exclude: (title) => title === seen,
  })
  assert.ok(!list.some((c) => c.title === seen))
  assert.deepEqual(list.slice(0, 2).map((c) => c.title), [at(8), at(7)])
  // Ranks count seen titles, as they do without a model: the seen pick is #1.
  assert.deepEqual(
    list.slice(0, 3).map((c) => c.reasons.find((r) => r.kind === 'feel')),
    [{ kind: 'feel', rank: 2 }, { kind: 'feel', rank: 3 }, { kind: 'feel', rank: 4 }]
  )
})

test('ranks follow the list’s own judgement: picks first within each type, then similarity', () => {
  const near: Neighbour[] = [4, 7, 2, 9].map((title, i) => ({ title, similarity: 0.8 - i * 0.1 }))
  assert.deepEqual(closestFirst(near, []), [4, 7, 2, 9])
  assert.deepEqual(closestFirst(near, [9, 100, 7]), [9, 7, 4, 2], 'a pick that is no neighbour has no rank')
})

test('a title no model compared with the start keeps the place its similarity gives it, picks around it', () => {
  const { view, at } = library(films(60, (i) => (i === 0 || i === 59 ? [{ role: 'director', name: 'Shared' }] : [])))
  // Films 1 to 50 are neighbours; film 59 only shares the director.
  const neighbours: Neighbour[] = Array.from({ length: 50 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.005 }))
  const picks = Array.from({ length: PICKS_ASKED }, (_, i) => at(i + 11))
  const list = (neverCompared: number[]) =>
    scoreCandidates({
      view,
      start: at(0),
      neighbours,
      picks,
      neverCompared: new Set(neverCompared),
      record: none,
      exclude: () => false,
    })
  const without = list([]).map((c) => c.title)
  assert.ok(without.indexOf(at(1)) >= PICKS_ASKED, 'one the model passed over follows every pick')

  // The nearest neighbour and the fifth came after the model was asked.
  const added = list([at(1), at(5)])
  const titles = added.map((c) => c.title)
  assert.equal(titles[0], at(1))
  assert.equal(titles[4], at(5))
  assert.deepEqual(titles.filter((t) => t !== at(1) && t !== at(5)), without.filter((t) => t !== at(1) && t !== at(5)))
  assert.deepEqual(added[0].reasons[0], { kind: 'feel', rank: 1 }, 'the rank a card quotes follows the list')
  assert.deepEqual(added[4].reasons[0], { kind: 'feel', rank: 5 })

  // Scores hold the same order for the people rows, and stay above a title that is no neighbour.
  assert.ok(added.every((c, i) => i === 0 || c.score < added[i - 1].score))
  assert.equal(added.at(-1)?.title, at(59))
  assert.ok(added.at(-1)!.score < 1 && added.at(-2)!.score >= 1)

  // One the model did pick, or that joined by its own order, is a pick.
  assert.deepEqual(list([picks[0]]).map((c) => c.title), without)
})

test('a new title far down the similarity order stays far down', () => {
  const near: Neighbour[] = [4, 7, 2, 9].map((title, i) => ({ title, similarity: 0.8 - i * 0.1 }))
  assert.deepEqual(closestFirst(near, [2], new Set([9])), [2, 4, 7, 9])
  assert.deepEqual(closestFirst(near, [2, 9], new Set([7])), [2, 7, 9, 4])
  assert.deepEqual(closestFirst(near, [], new Set([9])), [4, 7, 2, 9], 'without picks nothing moves')
})

test('a list by title puts the same titles in the same places as the page does by position', () => {
  const { view, at } = library(films(60))
  const neighbours: Neighbour[] = Array.from({ length: 50 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.005 }))
  const picks = [30, 4, 45, 2, 17, 9].map(at)
  const neverCompared = [at(1), at(12)]
  const page = scoreCandidates({
    view,
    start: at(0),
    neighbours,
    picks,
    neverCompared: new Set(neverCompared),
    record: none,
    exclude: () => false,
  }).map((c) => c.title)
  const ref = (title: number) => formatTitleRef(view.index.titles[title])
  const list = inPickedOrder(neighbours.map(({ title }) => ref(title)), picks.map(ref), new Set(neverCompared.map(ref)))
  assert.deepEqual(list, page.map(ref))
  assert.deepEqual(inPickedOrder(['a', 'b', 'c'], ['x', 'c']), ['c', 'a', 'b'], 'a pick the list may not show is left out')
  assert.deepEqual(inPickedOrder(['a', 'b', 'c'], []), ['a', 'b', 'c'])
})

test('the candidates a model is asked about never come from a list it ordered', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  assert.doesNotMatch(source('./search.ts'), /getRelatedTitles|listOrderFor|storedPicks/)
  const similarity = source('../similarity/index.ts')
  for (const name of ['getSimilarMovies', 'getSimilarSeries']) {
    const start = similarity.indexOf(`export async function ${name}(`)
    const body = similarity.slice(start, similarity.indexOf('\n}\n', start))
    assert.ok(start > 0 && body.length > 500, `${name} is read whole`)
    assert.doesNotMatch(body, /relatedTo\(|getRelatedTitles|listOrderFor/, name)
  }
})

test('a pick deeper than the page searched joins the neighbours where its similarity puts it', () => {
  const found: Neighbour[] = [{ title: 1, similarity: 0.9 }, { title: 2, similarity: 0.8 }]
  const all = withPickedNeighbours(found, [{ title: 2, similarity: 0.8 }, { title: 3, similarity: 0.85 }, { title: 4, similarity: 0.5 }])
  assert.deepEqual(all.map((n) => n.title), [1, 3, 2, 4])
  assert.deepEqual(withPickedNeighbours(found, []), found)
})

test('a title the model named itself is listed however far down the search it lies, and moves nothing else', () => {
  const { view, at } = library(films(120))
  const near: Neighbour[] = Array.from({ length: 75 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.002 }))
  const list = (neighbours: Neighbour[], picks: number[]) =>
    scoreCandidates({ view, start: at(0), neighbours, picks, record: none, exclude: () => false }).map((c) => c.title)
  const own = at(110)
  const withOwn = list(withPickedNeighbours(near, [{ title: own, similarity: 0.41 }]), [at(3), own, at(1)])
  assert.deepEqual(new Set(withOwn.slice(0, 3)), new Set([at(3), own, at(1)]))
  assert.deepEqual(withOwn.filter((title) => title !== own), list(near, [at(3), at(1)]))
})

test('one person still fills at most two places, however many of theirs the model picked', () => {
  const { view, at } = library(films(12, (i) => (i <= 5 ? [{ role: 'director', name: 'Same Director' }] : [])))
  const neighbours: Neighbour[] = Array.from({ length: 11 }, (_, i) => ({ title: at(i + 1), similarity: 0.9 - i * 0.01 }))
  const picks = [at(1), at(2), at(3), at(8)]
  const list = takeCapped(scoreCandidates({ view, start: at(0), neighbours, picks, record: none, exclude: () => false }), 4)
  assert.deepEqual(new Set(list.slice(0, 3).map((c) => c.title)), new Set([at(1), at(2), at(8)]))
})

test('a newer title joins at the place it gave the start, and only from its own first few', () => {
  const picks = ['a', 'b', 'c']
  assert.deepEqual(withArrivals(picks, []), picks)
  assert.deepEqual(withArrivals(picks, [{ ref: 'n', place: 1 }]), ['n', 'a', 'b', 'c'])
  assert.deepEqual(withArrivals(picks, [{ ref: 'n', place: 3 }, { ref: 'm', place: 2 }]), ['a', 'm', 'b', 'n', 'c'])
  assert.deepEqual(withArrivals(picks, [{ ref: 'n', place: JOIN_WITHIN }]), ['a', 'b', 'c', 'n'])
  assert.deepEqual(withArrivals(picks, [{ ref: 'n', place: JOIN_WITHIN + 1 }]), picks)
  assert.deepEqual(withArrivals(picks, [{ ref: 'b', place: 1 }]), picks, 'one the model already placed stays there')
})

// ---------------------------------------------------------------------------

const entry = (i: number, over: Partial<OrderTitle> = {}): OrderTitle => ({
  ref: `movie:${i}`,
  type: 'movie',
  title: `Title ${i}`,
  year: 1990,
  genres: ['Drama'],
  overview: `Synopsis ${i}`,
  ...over,
})
const question = (count: number, over: Record<number, Partial<OrderTitle>> = {}): OrderQuestion => ({
  subject: { ...entry(0), keywords: ['asylum'] },
  candidates: Array.from({ length: count }, (_, i) => entry(i + 1, over[i + 1])),
})

test('a model is asked for thirty, or a third of a short list', () => {
  assert.equal(picksWanted(110), PICKS_ASKED)
  assert.equal(picksWanted(30), 10)
  assert.match(orderSystemPrompt(30), /- the 30 candidates that come closest/)
  assert.match(orderSystemPrompt(30, { own: false }), /array of 30 candidate numbers/)
  assert.doesNotMatch(orderSystemPrompt(30, { own: false }), /of your own/, 'a small local model is asked about its candidates only')
  assert.ok(enoughPicks(15, 110))
  assert.ok(!enoughPicks(14, 110))
})

test('the prompt numbers every candidate and says which are series', () => {
  const text = orderPrompt(question(3, { 2: { type: 'series', year: 2019 }, 3: { year: null, genres: [] } }))
  assert.match(text, /^TITLE: Title 0 \(1990\) \| Drama\nSynopsis 0\nKeywords: asylum\n\nCANDIDATES:\n1\. Title 1 \(1990\) \| Drama \| Synopsis 1$/m)
  assert.match(text, /^2\. Title 2 \(2019, series\) \| Drama \| Synopsis 2$/m)
  assert.match(text, /^3\. Title 3 \| {2}\| Synopsis 3$/m)
})

test('a small local model gets the question without the candidates’ synopses', () => {
  const long = 'word '.repeat(60)
  const asked = question(110, Object.fromEntries(Array.from({ length: 110 }, (_, i) => [i + 1, { overview: long }])))
  const short = orderPrompt(asked, { synopses: false })
  assert.match(short, /^TITLE: Title 0 \(1990\) \| Drama\nSynopsis 0\nKeywords: asylum$/m, 'the title asked about keeps its own')
  assert.match(short, /^110\. Title 110 \(1990\) \| Drama$/m)
  assert.ok(short.length < orderPrompt(asked).length / 4)
})

test('of an object’s fields, a score, a year or a tied position is never read as the picks', () => {
  const read = (entries: unknown[]) => readPicks(JSON.stringify(entries), 110)
  assert.deepEqual(read([{ score: 95, number: 46 }, { score: 93, number: 12 }, { score: 90, number: 5 }]), [46, 12, 5])
  assert.deepEqual(read([{ year: 1999, number: 46 }, { year: 2001, number: 12 }]), [46, 12])
  assert.deepEqual(read([{ rank: 1, pick: 46 }, { rank: 2, pick: 12 }, { rank: 2, pick: 5 }]), [46, 12, 5])
  assert.deepEqual(read([{ year: 1999, pick: '46' }, { year: 2001, pick: '12' }, { year: 1980, pick: '5' }]), [46, 12, 5])
  assert.deepEqual(read([{ id: 1, candidate: 46 }, { id: 2, candidate: 12 }, { id: 3, candidate: 5 }]), [46, 12, 5])
  // Either could be it: no answer, and the title is asked again.
  assert.deepEqual(read([{ score: 95, pick: 46 }, { score: 93, pick: 12 }, { score: 90, pick: 5 }]), [])
})

test('answers are read as numbers, strings or objects, and never by the column that counts the lines', () => {
  assert.deepEqual(readPicks('Best first:\n[3, 1, 2]', 100), [3, 1, 2])
  assert.deepEqual(readPicks('["75","15","75"]', 100), [75, 15])
  assert.deepEqual(readPicks('[{"rank":1,"number":46},{"rank":2,"number":22},{"rank":3,"number":5}]', 100), [46, 22, 5])
  assert.deepEqual(readPicks('[{"pick":84,"place":1},{"pick":87,"place":2},{"pick":9,"place":3}]', 100), [84, 87, 9])
  assert.deepEqual(readPicks('[{"rank":1},{"rank":29},{"rank":33}]', 100), [1, 29, 33])
  assert.deepEqual(readPicks('[4, 400, 0, 7]', 100), [4, 7], 'numbers outside the list are dropped')
  // Only positions came back: that is no answer, not a list of the first lines.
  assert.deepEqual(readPicks('[1,2,3,4,5]', 100), [])
  assert.deepEqual(readPicks('[{"rank":1},{"rank":2},{"rank":3}]', 100), [])
  for (const broken of ['', 'no list', '[1, 2', '["a","b"]', '[null]', '[]', ']['] ) assert.deepEqual(readPicks(broken, 100), [], broken)
})

const named = (title: string, year: number, more: Partial<NamedTitle> = {}): NamedTitle => ({
  type: 'movie',
  title,
  original: title,
  year,
  ...more,
})

test('a model’s own titles are read beside the candidates, each at its place', () => {
  assert.deepEqual(readNamed('+|The Bridge|2011|show|Bron/Broen'), named('The Bridge', 2011, { type: 'series', original: 'Bron/Broen' }))
  assert.deepEqual(readNamed('+| Solaris (1972) | 1972 | Film'), named('Solaris', 1972))
  assert.equal(readNamed('17|Some Title'), null)
  assert.deepEqual(readPicks('[3, "+|[REC]|2007|film|[REC]", 1, 3, "Locke|2013|film", "+|no year", 2]', 100), [
    3,
    named('[REC]', 2007),
    1,
    named('Locke', 2013),
    2,
  ])
  assert.deepEqual(
    readPicks('[{"rank":1,"number":46}, "+|Locke|2013|film|Locke", {"rank":2,"number":22}]', 100),
    [46, named('Locke', 2013), 22]
  )
  // Its own titles alone are no answer to the question about the candidates.
  assert.deepEqual(readPicks('["+|Locke|2013|film|Locke"]', 100), [])
  assert.deepEqual(readPicks('[3, "Locke (2013)", 1, "Narcos|2015-2017|show|Narcos", 2]', 100), [3, 1, 2], 'only the entry is lost')
  const burbs = { type: 'movie', title: 'The "Burbs"', original: 'The \'Burbs', year: 1989 }
  assert.deepEqual(readPicks('Here:\n[17, "+|The "Burbs"|1989|film|The \'Burbs", 4, "+|10, 9, 8|x", 12]', 100), [17, burbs, 4, 12])
  assert.deepEqual(readPicks('[17, 4, 12,]', 100), [17, 4, 12])
  const many = Array.from({ length: 40 }, (_, i) => (i % 2 ? i : -i))
  const kept = withinAsked(many, (n) => n <= 0, 10)
  assert.deepEqual([kept.filter((n) => n > 0).length, kept.filter((n) => n <= 0).length], [10, OWN_TITLES])
  assert.deepEqual(kept.slice(0, 4), many.slice(0, 4), 'the order stands')
})

test('a named title is a library title only when nothing else could be meant', () => {
  const workOf = [0, 1, 2, 2, 4]
  const row = (title: number, year: number | null, bothNames = false, otherOriginal = false) => ({ title, year, bothNames, otherOriginal })
  const choose = (year: number, ...rows: ReturnType<typeof row>[]) => chooseNamed(named('X', year), rows, workOf)
  assert.equal(choose(1954, row(0, 1956)), 0, 'a library keeps the year a foreign film opened elsewhere')
  assert.equal(choose(1955, row(0, 1962)), null)
  assert.equal(choose(2013, row(0, 2010)), null, 'an older film of that name is another film')
  assert.equal(choose(2018, row(0, 2017)), 0, 'a year early is only a festival')
  assert.equal(choose(2017, row(0, 2015, true)), 0, 'and further back when both names agree')
  assert.equal(choose(2013, row(0, 2010), row(1, 2015)), 1, 'the older one does not stand in the way')
  assert.equal(choose(1955, row(0, 1962, true)), 0, 'unless both of its names agree')
  assert.equal(choose(1955, row(0, 1990, true)), null)
  assert.equal(choose(2018, row(0, 2016, true), row(1, 2020)), 0, 'and they come before a film that shares one name')
  assert.equal(choose(2018, row(0, 2016, true), row(1, 2018)), 0, 'even in the very year the model gave')
  assert.equal(choose(2009, row(0, 2003, true), row(1, 2009, true)), 1, 'two that share both: the nearer year')
  assert.equal(choose(2006, row(0, 2003, true), row(1, 2009, true), row(2, 2006)), null, 'as near as each other: no telling')
  assert.equal(choose(2020, row(0, 1990, true), row(1, 2020)), 1, 'too far away to be the one meant')
  assert.equal(choose(2020, row(0, 2020), row(1, 2021)), 0, 'the exact year settles it')
  assert.equal(choose(2020, row(0, 2020), row(1, 2020)), null, 'two works of that name and year')
  assert.equal(choose(2020, row(0, 2019), row(1, 2021)), null)
  assert.equal(choose(2020, row(3, 2020), row(2, 2020)), 2, 'two copies of one work are one title')
  assert.equal(choose(2020, row(0, null)), null)
  assert.equal(choose(2002, row(0, 2001, false, true)), null, 'another film of the same English name')
  assert.equal(choose(2001, row(0, 2001, false, true)), 0)
  assert.equal(choose(2020), null)
})

test('an answer is stored as library titles: each work once, never the start, unheld names left out', () => {
  const sources = films(6).map((film, i) => (i === 3 || i === 4 ? { ...film, externalIds: ['tmdb:7'] } : i <= 1 ? { ...film, externalIds: ['tmdb:1'] } : film))
  const { view, at } = library(sources)
  const ref = (i: number) => formatTitleRef(sources[i])
  const [startCopy, held, copy, unheld] = [named('Start', 2000), named('Five', 2000), named('Four', 2000), named('Nowhere', 2000)]
  const found = new Map([[startCopy, at(1)], [held, at(5)], [copy, at(4)], [unheld, null]])
  assert.deepEqual(
    refsOf(view, at(0), [startCopy, ref(3), held, unheld, copy, ref(2), ref(5), 'movie:gone'], found),
    [ref(3), ref(5), ref(2), 'movie:gone']
  )
})

test('a batch file asks per title, and gives a synopsis only where a title may be newer than the model', () => {
  const text = batchText([question(30, { 2: { year: 2026 }, 3: { year: null } }), question(60)], 21, 2026, 'batch-002.picks.json')
  assert.match(text, /numbered 21 to 22/)
  assert.match(text, /Write the result to batch-002\.picks\.json/)
  assert.match(text, /up to 15 films or TV shows of your own/)
  assert.match(text, /Do not favour titles for being American/)
  assert.match(text, /^=== TITLE 21: Title 0 \(1990\) \| Drama === pick 10$/m)
  assert.match(text, /^=== TITLE 22: .* === pick 20$/m)
  assert.match(text, /^1\. Title 1 \(1990\) \| Drama$/m)
  assert.match(text, /^2\. Title 2 \(2026\) \| Drama \| Synopsis 2$/m)
  assert.match(text, /^3\. Title 3 \| Drama \| Synopsis 3$/m)
})

test('an agent’s answers count only where number and title agree, or the title names one line', () => {
  const asked = question(30, { 4: { title: 'Twice' }, 5: { title: 'Twice' }, 6: { title: 'M*A*S*H' } })
  const key = batchKey([asked], 7, '2026-12-25T00:00:00.000Z')
  const read = (entries: unknown) => readBatchAnswers(key, { 7: entries })[0]
  assert.deepEqual(read(['6|M*A*S*H', '1|title 1', '2|Title 2 (1990)', '3|Title 3 (1990) | Drama', '4|Twice']).entries, [
    'movie:6',
    'movie:1',
    'movie:2',
    'movie:3',
    'movie:4',
  ])
  const slipped = read(['8|Title 9', '9|Twice', '10|No Such Film', '11', '12|Title 12', '12|Title 12'])
  assert.deepEqual(slipped.entries, ['movie:9', 'movie:12'], 'taken by title when only one line has it')
  assert.equal(slipped.mismatched, 4)
  assert.equal(slipped.usable, false)
  assert.equal(read(Array.from({ length: 5 }, (_, i) => `${i + 10}|Title ${i + 10}`)).usable, true)
  const own = read(['+|Rashomon|1950|film|羅生門', '1|Title 1', '+|Rashomon', ...Array.from({ length: 4 }, (_, i) => `${i + 10}|Title ${i + 10}`)])
  assert.deepEqual(own.entries.slice(0, 2), [named('Rashomon', 1950, { original: '羅生門' }), 'movie:1'])
  assert.deepEqual([own.entries.length, own.mismatched, own.usable], [6, 0, true])
  assert.equal(read(Array.from({ length: 9 }, (_, i) => `+|Own ${i}|2000|film`)).usable, false, 'its own titles are not the picks asked for')
  assert.deepEqual(readBatchAnswers(key, { 8: ['1|Title 1'] }), [], 'a title it did not answer is absent')
  assert.deepEqual(readBatchAnswers(key, null), [])
})

test('a title without the bracket the library ends it with is still that title', () => {
  const titles = [
    'Kingdom Of Heaven (Directors Cut)',
    'The Outsider (2020)',
    'Dune',
    'Dune (Extended)',
    'Raised by Wolves (2020)',
    'Cursed (2005)',
    'Cursed (2020)',
    '(500) Days of Summer',
    'Alien (Remastered)',
  ]
  const key = {
    version: 1 as const,
    exportedAt: '2026-12-25T00:00:00.000Z',
    titles: [{ number: 1, ref: 'movie:0', title: 'Start', candidates: titles.map((title, i): [string, string] => [`movie:${i + 1}`, title]) }],
  }
  const read = (...entries: string[]) => readBatchAnswers(key, { 1: entries })[0]
  const agreed = read('1|Kingdom of Heaven', '2|The Outsider (2020, series)', '4|Dune', '3|Dune (2021)', '9|Alien (Remastered) (1979)')
  assert.deepEqual(agreed.entries, ['movie:1', 'movie:2', 'movie:4', 'movie:3', 'movie:9'], 'the number tells two editions apart')
  assert.equal(agreed.mismatched, 0)
  const slipped = read('9|Raised by Wolves', '1|Dune', '1|Cursed', '1|Days of Summer', '7|Dune (Remastered)')
  assert.deepEqual(slipped.entries, ['movie:5', 'movie:3'], 'by title alone, a full match counts first and two short ones count for nothing')
  assert.equal(slipped.mismatched, 5)
})

// ---------------------------------------------------------------------------

test('a run stopped by failures in a row puts no title aside', () => {
  const ledger = new FailureLedger<number>()
  const fail = (title: number, fault: OrderFault = 'provider') => ledger.failed({ title, message: 'no answer', fault })
  const stops = Array.from({ length: CONSECUTIVE_FAILURE_LIMIT }, (_, i) => fail(i))
  assert.deepEqual(stops, [false, false, false, false, true])
  assert.equal(fail(9), false, 'calls already in flight do not stop it twice')
  assert.deepEqual(ledger.ordered(), [], 'nor does one that still comes back settle whose fault it was')
  assert.deepEqual(ledger.finish(), [])
})

test('a title that failed while others were answered waits its week; a failed lookup never does', () => {
  const ledger = new FailureLedger<number>()
  const fail = (title: number, fault: OrderFault) => ledger.failed({ title, message: '', fault })
  const titles = (failures: ReadonlyArray<{ title: number }>) => failures.map(({ title }) => title)
  fail(1, 'answer')
  fail(2, 'provider')
  fail(3, 'lookup')
  assert.deepEqual(titles(ledger.ordered()), [1, 2])
  assert.deepEqual(ledger.ordered(), [], 'each is kept once')
  // Nothing was answered after these: only the unusable answer is the title's own.
  fail(4, 'provider')
  fail(5, 'answer')
  fail(6, 'lookup')
  assert.deepEqual(titles(ledger.finish()), [5])
})

test('failed lookups count toward stopping, and an answer starts the count again', () => {
  const ledger = new FailureLedger<number>()
  const fail = () => ledger.failed({ title: 0, message: '', fault: 'lookup' })
  for (let i = 1; i < CONSECUTIVE_FAILURE_LIMIT; i += 1) assert.equal(fail(), false)
  ledger.ordered()
  for (let i = 1; i < CONSECUTIVE_FAILURE_LIMIT; i += 1) assert.equal(fail(), false)
  assert.equal(fail(), true)
})
