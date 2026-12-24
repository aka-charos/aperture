import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTrailIndex, createView, type TitleSource } from '../trails/graph.js'
import { formatTitleRef } from '../trails/rules.js'
import { JOIN_WITHIN, PICKS_ASKED, closestFirst, withArrivals, withPickedNeighbours } from './modelOrder.js'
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
