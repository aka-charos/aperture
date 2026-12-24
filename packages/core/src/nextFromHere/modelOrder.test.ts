import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTrailIndex, createView, type TitleSource } from '../trails/graph.js'
import { formatTitleRef } from '../trails/rules.js'
import { JOIN_WITHIN, PICKS_ASKED, closestFirst, withArrivals, withPickedNeighbours } from './modelOrder.js'
import { CONSECUTIVE_FAILURE_LIMIT, FailureLedger, type OrderFault } from './orderFailures.js'
import {
  batchKey,
  batchText,
  enoughPicks,
  orderPrompt,
  orderSystemPrompt,
  picksWanted,
  readBatchAnswers,
  readNumbers,
  type OrderQuestion,
  type OrderTitle,
} from './orderPrompt.js'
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

test('a pick deeper than the page searched joins the neighbours where its similarity puts it', () => {
  const found: Neighbour[] = [{ title: 1, similarity: 0.9 }, { title: 2, similarity: 0.8 }]
  const all = withPickedNeighbours(found, [{ title: 2, similarity: 0.8 }, { title: 3, similarity: 0.85 }, { title: 4, similarity: 0.5 }])
  assert.deepEqual(all.map((n) => n.title), [1, 3, 2, 4])
  assert.deepEqual(withPickedNeighbours(found, []), found)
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
  assert.match(orderSystemPrompt(30), /array of 30 candidate numbers/)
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
  const read = (entries: unknown[]) => readNumbers(JSON.stringify(entries), 110)
  assert.deepEqual(read([{ score: 95, number: 46 }, { score: 93, number: 12 }, { score: 90, number: 5 }]), [46, 12, 5])
  assert.deepEqual(read([{ year: 1999, number: 46 }, { year: 2001, number: 12 }]), [46, 12])
  assert.deepEqual(read([{ rank: 1, pick: 46 }, { rank: 2, pick: 12 }, { rank: 2, pick: 5 }]), [46, 12, 5])
  assert.deepEqual(read([{ year: 1999, pick: '46' }, { year: 2001, pick: '12' }, { year: 1980, pick: '5' }]), [46, 12, 5])
  assert.deepEqual(read([{ id: 1, candidate: 46 }, { id: 2, candidate: 12 }, { id: 3, candidate: 5 }]), [46, 12, 5])
  // Either could be it: no answer, and the title is asked again.
  assert.deepEqual(read([{ score: 95, pick: 46 }, { score: 93, pick: 12 }, { score: 90, pick: 5 }]), [])
})

test('answers are read as numbers, strings or objects, and never by the column that counts the lines', () => {
  assert.deepEqual(readNumbers('Best first:\n[3, 1, 2]', 100), [3, 1, 2])
  assert.deepEqual(readNumbers('["75","15","75"]', 100), [75, 15])
  assert.deepEqual(readNumbers('[{"rank":1,"number":46},{"rank":2,"number":22},{"rank":3,"number":5}]', 100), [46, 22, 5])
  assert.deepEqual(readNumbers('[{"pick":84,"place":1},{"pick":87,"place":2},{"pick":9,"place":3}]', 100), [84, 87, 9])
  assert.deepEqual(readNumbers('[{"rank":1},{"rank":29},{"rank":33}]', 100), [1, 29, 33])
  assert.deepEqual(readNumbers('[4, 400, 0, 7]', 100), [4, 7], 'numbers outside the list are dropped')
  // Only positions came back: that is no answer, not a list of the first lines.
  assert.deepEqual(readNumbers('[1,2,3,4,5]', 100), [])
  assert.deepEqual(readNumbers('[{"rank":1},{"rank":2},{"rank":3}]', 100), [])
  for (const broken of ['', 'no list', '[1, 2', '["a","b"]', '[null]', '[]', ']['] ) assert.deepEqual(readNumbers(broken, 100), [], broken)
})

test('a batch file asks per title, and gives a synopsis only where a title may be newer than the model', () => {
  const text = batchText([question(30, { 2: { year: 2026 }, 3: { year: null } }), question(60)], 21, 2026, 'batch-002.picks.json')
  assert.match(text, /numbered 21 to 22/)
  assert.match(text, /Write the result to batch-002\.picks\.json/)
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
  assert.deepEqual(read(['6|M*A*S*H', '1|title 1', '2|Title 2 (1990)', '3|Title 3 (1990) | Drama', '4|Twice']).picks, [
    'movie:6',
    'movie:1',
    'movie:2',
    'movie:3',
    'movie:4',
  ])
  const slipped = read(['8|Title 9', '9|Twice', '10|No Such Film', '11', '12|Title 12', '12|Title 12'])
  assert.deepEqual(slipped.picks, ['movie:9', 'movie:12'], 'taken by title when only one line has it')
  assert.equal(slipped.mismatched, 4)
  assert.equal(slipped.usable, false)
  assert.equal(read(Array.from({ length: 5 }, (_, i) => `${i + 10}|Title ${i + 10}`)).usable, true)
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
  assert.deepEqual(agreed.picks, ['movie:1', 'movie:2', 'movie:4', 'movie:3', 'movie:9'], 'the number tells two editions apart')
  assert.equal(agreed.mismatched, 0)
  const slipped = read('9|Raised by Wolves', '1|Dune', '1|Cursed', '1|Days of Summer', '7|Dune (Remastered)')
  assert.deepEqual(slipped.picks, ['movie:5', 'movie:3'], 'by title alone, a full match counts first and two short ones count for nothing')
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
