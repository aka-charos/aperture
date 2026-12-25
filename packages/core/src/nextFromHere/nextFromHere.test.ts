import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  anyCopyOf,
  buildTrailIndex,
  createView,
  type CreditSource,
  type TitleSource,
  type TrailView,
} from '../trails/graph.js'
import { roleBit, formatTitleRef } from '../trails/rules.js'
import { CLOSE_SEEN_ITEMS, LINKED_PER_ENTITY, MAX_PER_SHARED_ENTITY, TIE_WEIGHTS } from './rules.js'
import {
  CLOSE_ITEMS,
  PEOPLE_ROWS,
  ROW_MEMBERS,
  THEMES_SHOWN,
  creditLift,
  keywordRarity,
  neighbourSpread,
  sharedRoleStrength,
  themeLift,
  titleWeight,
} from './rules.js'
import {
  companyAffinity,
  companyBase,
  personAffinity,
  pickClose,
  scoreCandidates,
  seenAmongClose,
  takeCapped,
  type Candidate,
  type Neighbour,
  type ViewerTitle,
} from './taste.js'
import { moreRows, peopleRows } from './people.js'
import { mapLinks } from './map.js'
import { candidatesWithin, comparableNeighbours, type NeighbourSearch } from './neighbours.js'
import { chooseWalkStep, walkSteps } from './walk.js'
import { MAX_NEIGHBOUR_POOL, NEIGHBOUR_POOL, SPREAD_NEIGHBOURS, STUDIO_ROWS, THEME_ROWS } from './rules.js'
import { crossMediaSlots } from '../similarity/crossMedia.js'
import {
  SUMMARY_SIZE_DEFAULT,
  SUMMARY_SIZE_MAX,
  SUMMARY_SIZE_MIN,
  readSummarySize,
  summarySizeProblem,
} from './summarySize.js'

let counter = 0
function uuid(): string {
  counter += 1
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`
}

function title(name: string, credits: CreditSource[], type: 'movie' | 'series' = 'movie'): TitleSource {
  return { type, id: uuid(), title: name, year: 2000, posterUrl: null, credits }
}

const director = (name: string): CreditSource => ({ role: 'director', name })
const lead = (name: string): CreditSource => ({ role: 'lead', name })
const actor = (name: string): CreditSource => ({ role: 'actor', name })
const editor = (name: string): CreditSource => ({ role: 'editor', name })
const network = (name: string): CreditSource => ({ role: 'network', name })
const studio = (name: string): CreditSource => ({ role: 'studio', name })
const keyword = (name: string): CreditSource => ({ role: 'keyword', name })
const writer = (name: string): CreditSource => ({ role: 'writer', name })
const creator = (name: string): CreditSource => ({ role: 'creator', name })
const cinematographer = (name: string): CreditSource => ({ role: 'cinematographer', name })

function build(sources: TitleSource[]): { view: TrailView; at: (s: TitleSource) => number; entity: (key: string) => number } {
  const index = buildTrailIndex(sources)
  const view = createView(index, null)
  return {
    view,
    at: (s) => index.byRef.get(formatTitleRef(s))!,
    entity: (key) => index.byKey.get(key)!,
  }
}

const liked = (rating: number | null, finished = true): ViewerTitle => ({
  weight: titleWeight({ rating, finished }),
  rating,
  finished,
})

/** Neighbours closest first, a hundredth apart: the usual spacing of a real page's. */
const near = (...titles: number[]): Neighbour[] =>
  titles.map((title, i) => ({ title, similarity: 0.85 - i / 100 }))

/** The titles suggested, best first. */
const names = (view: TrailView, candidates: readonly Candidate[]): string[] =>
  candidates.map((c) => view.index.titles[c.title].title)

test('a rating decides a title weight alone; finishing unrated is a mild yes; dropping says nothing', () => {
  assert.equal(titleWeight({ rating: 10, finished: false }), 1)
  assert.equal(titleWeight({ rating: 7, finished: true }), 0.7)
  assert.equal(titleWeight({ rating: 5, finished: true }), 0)
  assert.equal(titleWeight({ rating: 2, finished: true }), -1)
  assert.equal(titleWeight({ rating: null, finished: true }), 0.5)
  assert.equal(titleWeight({ rating: null, finished: false }), 0)
  // Ratings run 1-10 and are monotonic: a higher rating never weighs less.
  let previous = -Infinity
  for (let rating = 1; rating <= 10; rating += 1) {
    const weight = titleWeight({ rating, finished: true })
    assert.ok(weight >= previous, `rating ${rating}`)
    previous = weight
  }
})

test('a franchise is the weakest shared reason, an author the strongest', () => {
  assert.ok(sharedRoleStrength(roleBit('director')) > sharedRoleStrength(roleBit('lead')))
  assert.ok(sharedRoleStrength(roleBit('lead')) > sharedRoleStrength(roleBit('franchise')))
  // The author of a title (its director, a show's creator) is the strongest
  // link; a writer credit, which also names source-material authors, is not.
  assert.equal(sharedRoleStrength(roleBit('creator')), sharedRoleStrength(roleBit('director')))
  assert.ok(sharedRoleStrength(roleBit('director')) > sharedRoleStrength(roleBit('writer')))
  assert.ok(sharedRoleStrength(roleBit('lead')) > sharedRoleStrength(roleBit('cinematographer')))
  assert.ok(sharedRoleStrength(roleBit('cinematographer')) > sharedRoleStrength(roleBit('franchise')))
  assert.equal(sharedRoleStrength(roleBit('actor')), 0)
  assert.equal(sharedRoleStrength(roleBit('editor')), 0)
})

test('a person counts only when the viewer keeps finishing and liking their titles, in a major role', () => {
  const a = title('A', [director('Hal Hartley'), actor('Bit Part')])
  const b = title('B', [director('Hal Hartley'), actor('Bit Part')])
  const c = title('C', [director('Hal Hartley'), actor('Bit Part')])
  const d = title('D', [lead('Mixed Lead')])
  const e = title('E', [lead('Mixed Lead')])
  const { view, at, entity } = build([a, b, c, d, e])
  const record = new Map<number, ViewerTitle>([
    [at(a), liked(9)],
    [at(b), liked(8)],
    [at(c), liked(null)],
    [at(d), liked(9)],
    [at(e), liked(2)],
  ])
  const hartley = personAffinity(view, entity('person:hal hartley'), record)
  assert.ok(hartley)
  assert.equal(hartley.liked, 3)
  assert.equal(hartley.averageRating, 8.5)
  assert.ok(hartley.score > 0 && hartley.score <= 1)
  // An actor credit (a bit part) never makes anyone a favourite, however often.
  assert.equal(personAffinity(view, entity('person:bit part'), record), null)
  // One liked and one hated title is not "you keep coming back".
  assert.equal(personAffinity(view, entity('person:mixed lead'), record), null)
  // One liked title is not enough either.
  const once = new Map<number, ViewerTitle>([[at(a), liked(10)]])
  assert.equal(personAffinity(view, entity('person:hal hartley'), once), null)
})

test('a network counts by skew: finishing far more of it than its library share, never by volume', () => {
  const sources: TitleSource[] = []
  for (let i = 0; i < 4; i += 1) sources.push(title(`Niche ${i}`, [network('Niche Net')], 'series'))
  for (let i = 0; i < 40; i += 1) sources.push(title(`Big ${i}`, [network('Big Net')], 'series'))
  const { view, at, entity } = build(sources)
  const record = new Map<number, ViewerTitle>()
  // Finished 3 of 4 niche shows and 4 of 40 big ones: big is where most of the
  // viewing is, and still below its share.
  for (let i = 0; i < 3; i += 1) record.set(at(sources[i]), liked(null))
  for (let i = 4; i < 8; i += 1) record.set(at(sources[i]), liked(null))
  const base = companyBase(view, record)
  assert.deepEqual(base.finishedByType, { movie: 0, series: 7 })
  const niche = companyAffinity(view, entity('company:niche net'), 'series', record, base)
  assert.ok(niche)
  assert.equal(niche.finished, 3)
  assert.ok(niche.ratio > 3)
  assert.equal(companyAffinity(view, entity('company:big net'), 'series', record, base), null)
  // A disliked finished show does not count toward a company.
  const disliked = new Map(record)
  for (let i = 0; i < 3; i += 1) disliked.set(at(sources[i]), liked(2))
  assert.equal(
    companyAffinity(view, entity('company:niche net'), 'series', disliked, companyBase(view, disliked)),
    null
  )
})

test('candidates: neighbours are close, shared people in a different feel are the other side, watched never appear', () => {
  const start = title('Trust', [director('Hal Hartley'), lead('Adrienne Shelly'), editor('Nick Gomez'), studio('Big Studio')])
  const nearest = title('Near', [studio('Big Studio')])
  const nearLinked = title('Simple Men', [director('Hal Hartley')])
  const farLinked = title('Henry Fool', [director('Hal Hartley')])
  const editorOnly = title('Editor Only', [editor('Nick Gomez')])
  const watched = title('Amateur', [director('Hal Hartley')])
  const bitPart = title('Cameo', [actor('Adrienne Shelly')])
  const further = Array.from({ length: 4 }, (_, i) => title(`X ${i}`, [studio('Big Studio')]))
  const { view, at } = build([start, nearest, nearLinked, farLinked, editorOnly, watched, bitPart, ...further])
  const record = new Map<number, ViewerTitle>([[at(watched), liked(9)]])
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(...[watched, nearest, nearLinked, ...further].map(at)),
    record,
    exclude: (t) => record.has(t),
  })
  const byTitle = new Map(candidates.map((c) => [view.index.titles[c.title].title, c]))
  assert.equal(byTitle.has('Amateur'), false)
  assert.equal(byTitle.has('Trust'), false)
  // An editor and a bit part link nothing here.
  assert.equal(byTitle.has('Editor Only'), false)
  assert.equal(byTitle.has('Cameo'), false)
  assert.equal(byTitle.get('Near')?.quadrant, 'close')
  assert.equal(byTitle.get('Simple Men')?.quadrant, 'closeLinked')
  assert.equal(byTitle.get('Henry Fool')?.quadrant, 'linkedDifferent')
  // The rank shown is 1-based and counts the watched neighbour that was left out.
  assert.deepEqual(byTitle.get('Near')?.reasons[0], { kind: 'feel', rank: 2 })
  const shared = byTitle.get('Henry Fool')?.reasons.find((r) => r.kind === 'shared')
  assert.ok(shared && shared.kind === 'shared')
  // The same director's next-closest title passes one that is only a little closer.
  assert.ok(byTitle.get('Simple Men')!.score > byTitle.get('Near')!.score)
})

test('a favourite person on a candidate becomes a reason, and the same person is not named twice', () => {
  const start = title('Start', [director('Someone Else')])
  const pastA = title('Past A', [director('Kelly Reichardt')])
  const pastB = title('Past B', [director('Kelly Reichardt')])
  const candidate = title('Next', [director('Kelly Reichardt')])
  const sharedFav = title('Shared Fav', [director('Someone Else')])
  const pastC = title('Past C', [director('Someone Else')])
  const pastD = title('Past D', [director('Someone Else')])
  const { view, at } = build([start, pastA, pastB, candidate, sharedFav, pastC, pastD])
  const record = new Map<number, ViewerTitle>([
    [at(pastA), liked(9)],
    [at(pastB), liked(8)],
    [at(pastC), liked(9)],
    [at(pastD), liked(9)],
    [at(start), liked(9)],
  ])
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(at(candidate)),
    record,
    exclude: (t) => record.has(t),
  })
  const next = candidates.find((c) => c.title === at(candidate))
  const favourite = next?.reasons.find((r) => r.kind === 'favourite')
  assert.ok(favourite && favourite.kind === 'favourite')
  assert.equal(favourite.liked, 2)
  assert.equal(favourite.averageRating, 8.5)
  const other = candidates.find((c) => c.title === at(sharedFav))
  assert.ok(other)
  assert.equal(other.reasons.filter((r) => r.kind === 'shared').length, 1)
  assert.equal(other.reasons.some((r) => r.kind === 'favourite'), false)
})

test('the close list is the embedding side only, capped', () => {
  const fake = (i: number, quadrant: Candidate['quadrant']): Candidate => ({
    title: i,
    quadrant,
    score: 1 - i / 100,
    reasons: [],
    sharedEntities: [],
  })
  const candidates: Candidate[] = []
  for (let i = 0; i < 10; i += 1) candidates.push(fake(i, 'linkedDifferent'))
  for (let i = 10; i < 40; i += 1) candidates.push(fake(i, i % 2 ? 'close' : 'closeLinked'))
  const close = pickClose(candidates)
  assert.equal(close.length, CLOSE_ITEMS)
  assert.ok(close.every((c) => c.quadrant !== 'linkedDifferent'))
})

test('shared themes are the keywords that still link, rarest first, and say what a close title shares', () => {
  const start = title('Session 9', [
    keyword('asylum'),
    keyword('horror'),
    keyword('abandoned building'),
    keyword('psychiatric hospital'),
    keyword('common'),
  ])
  const close = title('Stonehearst Asylum', [
    keyword('asylum'),
    keyword('horror'),
    keyword('psychiatric hospital'),
    keyword('abandoned building'),
    keyword('common'),
  ])
  const sources = [start, close, title('Other asylum', [keyword('asylum')])]
  // "horror" on five titles, and "common" on twenty-two: past the floor cap
  // of 8, so it links nothing.
  for (let i = 0; i < 3; i += 1) sources.push(title(`Horror ${i}`, [keyword('horror')]))
  for (let i = 0; i < 20; i += 1) sources.push(title(`Common ${i}`, [keyword('common')]))
  sources.push(title('Hospital', [keyword('psychiatric hospital')]))
  const { view, at } = build(sources)
  const [candidate] = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(at(close)),
    record: new Map(),
    exclude: () => false,
  })
  const themes = candidate.reasons.find((r) => r.kind === 'themes')
  assert.ok(themes && themes.kind === 'themes')
  assert.equal(themes.entities.length, THEMES_SHOWN)
  // abandoned building (two titles), then asylum and psychiatric hospital
  // (three each, by name); horror (five) is past the three shown.
  assert.deepEqual(
    themes.entities.map((e) => view.index.entities[e].name),
    ['abandoned building', 'asylum', 'psychiatric hospital']
  )
})

test('people rows: major roles only, a favourite first, unseen before seen, the start left out', () => {
  const start = title('Session 9', [
    director('Brad Anderson'),
    lead('David Caruso'),
    actor('Larry Fessenden'),
    writer('Stephen Gevedon'),
    keyword('asylum'),
    { role: 'franchise', name: 'Nine Collection', key: '99' },
  ])
  const machinist = { ...title('The Machinist', [director('Brad Anderson')]), year: 2004 }
  const transsiberian = { ...title('Transsiberian', [director('Brad Anderson')]), year: 2008 }
  const beirut = { ...title('Beirut', [director('Brad Anderson')]), year: 2018 }
  const kingOfNY = title('King of New York', [lead('David Caruso')])
  const twins = title('Twins', [lead('David Caruso')])
  const fessenden = title('Carnage Park', [actor('Larry Fessenden')])
  const gevedon = title('Gevedon solo', [writer('Stephen Gevedon')])
  const sequel = title('Session 10', [{ role: 'franchise', name: 'Nine Collection', key: '99' }])
  const pad = title('Asylum two', [keyword('asylum')])
  const { view, at, entity } = build([
    start,
    machinist,
    transsiberian,
    beirut,
    kingOfNY,
    twins,
    fessenden,
    gevedon,
    sequel,
    pad,
  ])
  // The viewer keeps coming back to David Caruso (both his titles they rated,
  // at 9) and has seen The Machinist.
  const record = new Map<number, ViewerTitle>([
    [at(kingOfNY), liked(9)],
    [at(twins), liked(9)],
    [at(machinist), liked(null)],
  ])
  const rows = peopleRows({
    view,
    start: at(start),
    record,
    seen: (t) => record.has(t),
    scores: new Map([[at(beirut), 0.9]]),
  })
  const names = rows.map((r) => view.index.entities[r.entity].name)
  // A bit part and a keyword open no row.
  assert.equal(names.includes('Larry Fessenden'), false)
  assert.equal(names.includes('asylum'), false)
  // A lead the viewer keeps coming back to outranks the director.
  assert.equal(names[0], 'David Caruso')
  assert.ok(rows[0].person)
  assert.ok(names.indexOf('Brad Anderson') < names.indexOf('Stephen Gevedon'))
  // The franchise is the weakest row.
  assert.equal(names[names.length - 1], 'Nine Collection')
  const anderson = rows.find((r) => r.entity === entity('person:brad anderson'))!
  // Scored unseen first, then unseen by year, then seen.
  assert.deepEqual(
    anderson.members.map((m) => view.index.titles[m.title].title),
    ['Beirut', 'Transsiberian', 'The Machinist']
  )
  assert.deepEqual(
    anderson.members.map((m) => m.seen),
    [false, false, true]
  )
  assert.equal(anderson.total, 3)
  assert.equal(anderson.seenCount, 1)
  assert.ok(rows.every((r) => r.members.every((m) => m.title !== at(start))))
})

test('a company has a row only when the viewer favours it, and rows and members are capped', () => {
  const start = title('Start', [studio('Niche'), studio('Everywhere'), lead('Prolific')])
  const sources: TitleSource[] = [start]
  const niche: TitleSource[] = []
  for (let i = 0; i < 4; i += 1) niche.push(title(`Niche ${i}`, [studio('Niche')]))
  for (let i = 0; i < 40; i += 1) sources.push(title(`Everywhere ${i}`, [studio('Everywhere')]))
  for (let i = 0; i < ROW_MEMBERS + 5; i += 1) sources.push(title(`Prolific ${i}`, [lead('Prolific')]))
  sources.push(...niche)
  const { view, at } = build(sources)
  const record = new Map<number, ViewerTitle>(niche.slice(0, 3).map((s) => [at(s), liked(null)]))
  const rows = peopleRows({ view, start: at(start), record, seen: (t) => record.has(t), scores: new Map() })
  const names = rows.map((r) => view.index.entities[r.entity].name)
  assert.ok(names.includes('Niche'))
  assert.equal(names.includes('Everywhere'), false)
  const prolific = rows.find((r) => view.index.entities[r.entity].name === 'Prolific')!
  assert.equal(prolific.members.length, ROW_MEMBERS)
  assert.equal(prolific.more, 5)
  // Every one of them unseen, so hiding the seen leaves all five out still.
  assert.equal(prolific.moreUnseen, 5)
  assert.ok(rows.length <= PEOPLE_ROWS)
})

test('a row leaves out the trail, and counts only the unseen it could not send', () => {
  const start = title('Start', [director('Prolific')])
  const sources: TitleSource[] = [start]
  for (let i = 0; i < ROW_MEMBERS + 3; i += 1) sources.push(title(`Film ${i}`, [director('Prolific')]))
  const { view, at } = build(sources)
  const earlierStep = at(sources[1])
  // Three seen titles past the unseen: only seen ones fall past the cap.
  const seenTitles = new Set(sources.slice(-3).map(at))
  const [row] = peopleRows({
    view,
    start: at(start),
    record: new Map(),
    seen: (t) => seenTitles.has(t),
    scores: new Map(),
    exclude: (t) => t === earlierStep,
  })
  assert.ok(row.members.every((m) => m.title !== earlierStep))
  assert.equal(row.total, ROW_MEMBERS + 2)
  assert.equal(row.more, 2)
  assert.equal(row.moreUnseen, 0)
})

test('a person past the Trails rarity cap still joins their own titles on the map', () => {
  const sources: TitleSource[] = []
  // Twelve titles: past the floor cap of eight a person links nothing in Trails.
  for (let i = 0; i < 12; i += 1) sources.push(title(`Busy ${i}`, [director('Busy Director')]))
  const { view, at } = build(sources)
  const links = mapLinks(view, [at(sources[0]), at(sources[1])])
  assert.equal(links.length, 1)
  assert.equal(view.index.entities[links[0].entity].name, 'Busy Director')
})

test('the map joins a pair once, by the strongest thing it shares, a person before a theme', () => {
  const a = title('A', [director('Brad Anderson'), keyword('train')])
  const b = title('B', [director('Brad Anderson'), keyword('train')])
  const c = title('C', [keyword('train')])
  const d = title('D', [actor('Bit Part')])
  const e = title('E', [actor('Bit Part')])
  const { view, at } = build([a, b, c, d, e])
  const links = mapLinks(view, [at(a), at(b), at(c), at(d), at(e), at(a)])
  const named = links.map((l) => [
    view.index.titles[l.a].title,
    view.index.titles[l.b].title,
    view.index.entities[l.entity].name,
  ])
  // A bit part draws no line; A and B are joined by their director, not the theme.
  assert.deepEqual(named, [
    ['A', 'B', 'Brad Anderson'],
    ['A', 'C', 'train'],
    ['B', 'C', 'train'],
  ])
})

test('the rank a reason quotes is within the media type, and a lone franchise link stays off the different side', () => {
  const start = title('Alien', [director('Ridley Scott'), { role: 'franchise', name: 'Alien Collection', key: '8091' }])
  const film = title('Near Film', [])
  const show = title('Near Show', [], 'series')
  const sequel = title('Aliens', [{ role: 'franchise', name: 'Alien Collection', key: '8091' }])
  const other = title('Prometheus', [director('Ridley Scott')])
  const { view, at } = build([start, film, show, sequel, other, title('Pad', [director('Ridley Scott')])])
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(at(show), at(film)),
    record: new Map(),
    exclude: () => false,
  })
  const byTitle = new Map(candidates.map((c) => [view.index.titles[c.title].title, c]))
  // The show came first in the merged list; each is still the closest of its kind.
  assert.deepEqual(byTitle.get('Near Show')?.reasons[0], { kind: 'feel', rank: 1 })
  assert.deepEqual(byTitle.get('Near Film')?.reasons[0], { kind: 'feel', rank: 1 })
  assert.equal(byTitle.has('Aliens'), false)
  assert.equal(byTitle.get('Prometheus')?.quadrant, 'linkedDifferent')
})

test('only listable titles use up the allowance for a credit, so watched work never crowds out the unseen', () => {
  const start = title('Start', [director('Prolific')])
  const seen = Array.from({ length: LINKED_PER_ENTITY + 5 }, (_, i) => title(`Seen ${i}`, [director('Prolific')]))
  const unseen = title('Unseen', [director('Prolific')])
  const { view, at } = build([start, ...seen, unseen])
  const watched = new Set(seen.map(at))
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: [],
    record: new Map(),
    exclude: (t) => watched.has(t),
  })
  assert.deepEqual(
    candidates.map((c) => view.index.titles[c.title].title),
    ['Unseen']
  )
})

test('more rows: the start’s linking themes rarest first, then its studios, never a row already taken', () => {
  const start = title('Session 9', [
    keyword('asylum'),
    keyword('abandoned building'),
    keyword('everywhere'),
    studio('USA Films'),
    director('Brad Anderson'),
  ])
  const sources: TitleSource[] = [start]
  sources.push(title('Asylum A', [keyword('asylum')]), title('Asylum B', [keyword('asylum')]))
  sources.push(title('Ruin', [keyword('abandoned building')]))
  for (let i = 0; i < 30; i += 1) sources.push(title(`Common ${i}`, [keyword('everywhere')]))
  sources.push(title('USA one', [studio('USA Films')]))
  sources.push(title('Machinist', [director('Brad Anderson')]))
  const { view, at, entity } = build(sources)
  const rows = moreRows({ view, start: at(start), record: new Map(), seen: () => false, scores: new Map() })
  const names = rows.map((r) => view.index.entities[r.entity].name)
  // A keyword past the rarity cap names nothing; a person is a people row, not one of these.
  assert.deepEqual(names, ['abandoned building', 'asylum', 'USA Films'])
  assert.equal(rows[1].members.length, 2)
  assert.ok(rows.every((r) => r.person === null && r.company === null))
  const taken = moreRows({
    view,
    start: at(start),
    record: new Map(),
    seen: () => false,
    scores: new Map(),
    taken: new Set([entity('company:usa films')]),
  })
  assert.equal(taken.some((r) => r.entity === entity('company:usa films')), false)
})

test('more rows are capped per kind', () => {
  const credits: CreditSource[] = []
  for (let i = 0; i < THEME_ROWS + 2; i += 1) credits.push(keyword(`theme ${i}`))
  for (let i = 0; i < STUDIO_ROWS + 2; i += 1) credits.push(studio(`Studio ${i}`))
  const start = title('Start', credits)
  const sources: TitleSource[] = [start]
  for (const credit of credits) sources.push(title(`Shares ${credit.name}`, [credit]))
  const { view, at } = build(sources)
  const rows = moreRows({ view, start: at(start), record: new Map(), seen: () => false, scores: new Map() })
  const kinds = rows.map((r) => view.index.entities[r.entity].kind)
  assert.equal(kinds.filter((k) => k === 'keyword').length, THEME_ROWS)
  assert.equal(kinds.filter((k) => k === 'company').length, STUDIO_ROWS)
})

function candidate(titleId: number, score: number, sharedEntities: number[] = []): Candidate {
  return { title: titleId, quadrant: 'close', score, reasons: [], sharedEntities }
}

test('what the viewer has seen stands at its place among the suggestions, and changes none of them', () => {
  const count = CLOSE_ITEMS + 8
  const start = title('Start', [director('One')])
  const near = Array.from({ length: count }, (_, i) => title(`Near ${i + 1}`, i < 4 ? [director('One')] : []))
  const { view, at } = build([start, ...near])
  const neighbours: Neighbour[] = near.map((source, i) => ({ title: at(source), similarity: 0.9 - i * 0.01 }))
  const picks = near.map(at)
  const watched = (...places: number[]) => new Set(places.map((place) => at(near[place - 1])))
  const score = (exclude: (title: number) => boolean) =>
    scoreCandidates({ view, start: at(start), neighbours, picks, record: new Map(), exclude })
  const list = (seen: ReadonlySet<number>) => {
    const close = pickClose(score((t) => seen.has(t)))
    return { close, seen: seenAmongClose(score(() => false), close, (t) => seen.has(t)) }
  }
  const nameOf = (candidate: Candidate) => view.index.titles[candidate.title].title

  // 1 to 4 share the director: seen, they use none of the two places one person may fill.
  const first = list(watched(1, 2, 7, count))
  assert.deepEqual(first.close.slice(0, 4).map(nameOf), ['Near 3', 'Near 4', 'Near 5', 'Near 6'])
  assert.equal(first.close.length, CLOSE_ITEMS)
  assert.deepEqual(first.seen.map(({ candidate, position }) => [nameOf(candidate), position]), [['Near 1', 0], ['Near 2', 0], ['Near 7', 4]])

  // Nothing left past them: a short list still says what the rest was.
  const most = list(new Set(near.slice(0, count - 1).map(at)))
  assert.equal(most.close.length, 1)
  assert.equal(most.seen.length, CLOSE_SEEN_ITEMS, 'the closest ones only')
  assert.deepEqual(list(new Set()).seen, [])
})

test('a second copy of a title is never listed beside the first, nor the start’s own', () => {
  const work = (id: string, source: TitleSource): TitleSource => ({ ...source, externalIds: [`tmdb:${id}`] })
  const start = work('1', title('Alien', [director('Scott')]))
  const startCopy = work('1', title('Alien (Remastered)', [director('Scott')]))
  const blade = work('2', title('Blade Runner', [director('Scott')]))
  const bladeCopy = work('2', title('Blade Runner (Final Cut)', [director('Scott')]))
  const mirror = work('3', title('Black Mirror', [], 'series'))
  const mirrorCopy = work('3', title('Black Mirror', [], 'series'))
  const rain = work('4', title('Black Rain', [director('Scott')]))
  const rainCopy = work('4', title('Black Rain (Remastered)', [director('Scott')]))
  const other = title('Other', [])
  const { view, at } = build([start, startCopy, blade, bladeCopy, mirror, mirrorCopy, rain, rainCopy, other])
  const neighbours: Neighbour[] = [startCopy, blade, mirrorCopy, bladeCopy, mirror, other].map((s, i) => ({
    title: at(s),
    similarity: 0.9 - i * 0.01,
  }))
  const list = (picks: TitleSource[] = [], exclude: (title: number) => boolean = () => false) =>
    scoreCandidates({ view, start: at(start), neighbours, picks: picks.map(at), record: new Map(), exclude })
  const names = (candidates: Candidate[]) => candidates.map((c) => c.title)

  const plain = list()
  assert.deepEqual(new Set(names(plain)), new Set([blade, mirrorCopy, other, rain].map(at)), 'the closest copy of each')
  const feel = plain.find((c) => c.title === at(blade))!.reasons.find((r) => r.kind === 'feel')
  assert.deepEqual(feel, { kind: 'feel', rank: 1 }, 'a copy of the start takes no place')
  assert.deepEqual(
    new Set(names(list([bladeCopy, mirror]))),
    new Set([bladeCopy, mirror, other, rain].map(at)),
    'the copy a model picked stands for the work'
  )
  // Rated one copy: no copy is suggested.
  const seen = anyCopyOf(view.index, [at(mirror)])
  assert.equal(names(list([], seen)).some((t) => t === at(mirror) || t === at(mirrorCopy)), false)

  const [row] = peopleRows({ view, start: at(start), record: new Map(), seen: anyCopyOf(view.index, [at(bladeCopy)]), scores: new Map() })
  assert.deepEqual(row.members.map((m) => [view.index.workOf[m.title], m.seen]), [[at(rain), false], [at(blade), true]])
  assert.deepEqual([row.total, row.seenCount, row.more], [2, 1, 0])
})

test('a walk step takes the best suggestion off the trail that shares nobody already followed', () => {
  const list = [candidate(1, 0.9, [10]), candidate(2, 0.8, [10]), candidate(3, 0.7, [11])]
  assert.equal(chooseWalkStep(list, new Set(), new Set())?.title, 1)
  assert.equal(chooseWalkStep(list, new Set([1]), new Set())?.title, 2)
  assert.equal(chooseWalkStep(list, new Set(), new Set([10]))?.title, 3)
  // When every suggestion repeats a followed credit, the best off the trail still goes.
  assert.equal(chooseWalkStep(list.slice(0, 2), new Set(), new Set([10]))?.title, 1)
  assert.equal(chooseWalkStep(list, new Set([1, 2, 3]), new Set()), null)
  // A series hides behind a shared lead: 10 is the lead of each part, 20 the
  // series, and the third part has another lead. The series is still followed.
  const parts = [candidate(1, 0.9, [12, 20]), candidate(2, 0.5)]
  assert.equal(chooseWalkStep(parts, new Set(), new Set([10, 20]))?.title, 2)
})

test('a walk never revisits a title, stops when nothing is left, and does not follow one person twice', async () => {
  const from: Record<number, Candidate[]> = {
    0: [candidate(1, 0.9, [10]), candidate(2, 0.5, [11])],
    1: [candidate(0, 0.99), candidate(3, 0.9, [10]), candidate(4, 0.4, [12])],
    4: [candidate(1, 0.9)],
  }
  const seenVisited: number[][] = []
  const walked = await walkSteps(0, 5, async (titleId, visited) => {
    seenVisited.push([...visited])
    return from[titleId] ?? []
  })
  // 0 → 1 (via 10); from 1, 3 would follow 10 again, so 4; from 4 only 1, already walked.
  // (Every credit a step shares is followed, see chooseWalkStep.)
  assert.deepEqual(
    walked.map((step) => [step.from, step.to.title]),
    [
      [0, 1],
      [1, 4],
    ]
  )
  assert.deepEqual(seenVisited[0], [0])
  const capped = await walkSteps(0, 1, async (titleId) => from[titleId] ?? [])
  assert.equal(capped.length, 1)
  const before = await walkSteps(0, 5, async (titleId) => from[titleId] ?? [], [1])
  assert.equal(before[0].to.title, 2)
  // Past its budget a walk keeps the steps it took; the first is always taken.
  const stopped = await walkSteps(0, 5, async (titleId) => from[titleId] ?? [], [], () => true)
  assert.equal(stopped.length, 1)
})

test("a title page's suggestion count: refused out of range, never clamped, and capped by the neighbour pool", () => {
  // The ceiling is the pool's titles of the start's own type: a longer list
  // could not stay closest-first.
  assert.equal(SUMMARY_SIZE_MAX, NEIGHBOUR_POOL - crossMediaSlots(NEIGHBOUR_POOL))
  assert.equal(SPREAD_NEIGHBOURS, SUMMARY_SIZE_MAX)
  assert.equal(SUMMARY_SIZE_MIN, 1)
  assert.ok(SUMMARY_SIZE_DEFAULT >= SUMMARY_SIZE_MIN && SUMMARY_SIZE_DEFAULT <= SUMMARY_SIZE_MAX)
  assert.equal(summarySizeProblem(SUMMARY_SIZE_MIN), null)
  assert.equal(summarySizeProblem(SUMMARY_SIZE_MAX), null)
  assert.notEqual(summarySizeProblem(0), null)
  assert.notEqual(summarySizeProblem(SUMMARY_SIZE_MAX + 1), null)
  assert.notEqual(summarySizeProblem(6.5), null)
  assert.notEqual(summarySizeProblem('12'), null)
  assert.notEqual(summarySizeProblem(null), null)
  // A stored value reads back as itself; anything unusable as the default.
  assert.equal(readSummarySize('24'), 24)
  assert.equal(readSummarySize(null), SUMMARY_SIZE_DEFAULT)
  assert.equal(readSummarySize(''), SUMMARY_SIZE_DEFAULT)
  assert.equal(readSummarySize('0'), SUMMARY_SIZE_DEFAULT)
  assert.equal(readSummarySize(String(SUMMARY_SIZE_MAX + 1)), SUMMARY_SIZE_DEFAULT)
  assert.equal(readSummarySize('twelve'), SUMMARY_SIZE_DEFAULT)
})

test('a show by the same creator climbs, and a network the viewer favours moves nothing', () => {
  // The Lowdown case: the closest show shares nothing with the start but comes
  // from a network this viewer finishes far more of than its share. That is
  // said on its card and is no part of the order. The creator's other show,
  // middling in feel, moves up past the ones it nearly matches.
  const start = title('Start', [creator('Sterlin Harjo'), network('Start Net')], 'series')
  const favoured = Array.from({ length: 4 }, (_, i) => title(`Fav ${i}`, [network('Fav Net')], 'series'))
  const others = Array.from({ length: 30 }, (_, i) => title(`Other ${i}`, [network(`Net ${i}`)], 'series'))
  const closest = title('Closest', [network('Fav Net')], 'series')
  const sameCreator = title('Same Creator', [creator('Sterlin Harjo')], 'series')
  const { view, at } = build([start, ...favoured, ...others, closest, sameCreator])
  const record = new Map<number, ViewerTitle>(favoured.slice(0, 3).map((t) => [at(t), liked(null)]))
  for (const t of others.slice(0, 6)) record.set(at(t), liked(null))
  const neighbours = near(...[others[10], closest, ...others.slice(11, 15), sameCreator, ...others.slice(15, 19)].map(at))
  const exclude = (t: number) => record.has(t)
  const candidates = scoreCandidates({ view, start: at(start), neighbours, record, exclude })
  const order = names(view, candidates)
  assert.ok(
    candidates[order.indexOf('Closest')].reasons.some((r) => r.kind === 'company'),
    'the network is a favourite here'
  )
  assert.equal(order[0], 'Other 10')
  assert.ok(order.indexOf('Same Creator') < 4, order.join(', '))
  // The same page for a viewer with no record at all.
  const blank = scoreCandidates({ view, start: at(start), neighbours, record: new Map(), exclude })
  assert.deepEqual(names(view, blank), order)
})

test('one scale for films and shows: the closest show with the same lead does not pass closer films', () => {
  // The Christopher Robin case: Obi-Wan Kenobi, the second closest SHOW and led
  // by the same actor, opened the list above every film about the subject.
  const start = title('Christopher Robin', [lead('Ewan McGregor'), keyword('winnie the pooh')])
  const films = Array.from({ length: 10 }, (_, i) => title(`Film ${i}`, []))
  const show = title('Obi-Wan Kenobi', [lead('Ewan McGregor')], 'series')
  const { view, at } = build([start, ...films, show])
  const neighbours: Neighbour[] = [
    ...films.map((film, i) => ({ title: at(film), similarity: 0.855 - i * 0.008 })),
    { title: at(show), similarity: 0.753 },
  ]
  const candidates = scoreCandidates({ view, start: at(start), neighbours, record: new Map(), exclude: () => false })
  const order = names(view, candidates)
  assert.deepEqual(order, [...films.map((f) => f.title), 'Obi-Wan Kenobi'])
  // What they share is still said; it only stopped deciding.
  assert.ok(candidates.at(-1)!.reasons.some((r) => r.kind === 'shared'))
  // A show that really is closer takes its place by that alone.
  const closer = neighbours.map((n) => (n.title === at(show) ? { ...n, similarity: 0.86 } : n))
  const again = scoreCandidates({ view, start: at(start), neighbours: closer, record: new Map(), exclude: () => false })
  assert.equal(names(view, again)[0], 'Obi-Wan Kenobi')
})

test('themes in common lift by rarity, and a catch-all keyword lifts nothing', () => {
  const start = title('Start', [keyword('asylum'), keyword('everywhere')])
  const first = title('First', [])
  const catchAll = title('Catch-all', [keyword('everywhere')])
  const rare = title('Rare', [keyword('asylum')])
  const fillers = Array.from({ length: 6 }, (_, i) => title(`F ${i}`, []))
  const library = Array.from({ length: 200 }, (_, i) => title(`L ${i}`, [keyword('everywhere')]))
  const { view, at } = build([start, first, catchAll, rare, ...fillers, ...library])
  const neighbours = near(...[first, catchAll, rare, ...fillers].map(at))
  const order = names(
    view,
    scoreCandidates({ view, start: at(start), neighbours, record: new Map(), exclude: () => false })
  )
  // It passes the one just above it, and not one further off: themes nudge.
  assert.deepEqual(order.slice(0, 3), ['First', 'Rare', 'Catch-all'])

  assert.equal(keywordRarity(200, 200), 0)
  assert.ok(keywordRarity(2, 200) > keywordRarity(50, 200))
  // More titles than the scope counts, or none, is no signal rather than a negative one.
  assert.equal(keywordRarity(300, 200), 0)
  assert.equal(keywordRarity(0, 200), 0)
  assert.equal(themeLift(0), 0)
  // The first theme says most: ten times the rarity is nowhere near ten times the lift.
  assert.ok(themeLift(50) < 2.5 * themeLift(5))
  // No tie is worth the whole spread, however many themes two titles share, or
  // Christopher Robin's page opens with live-action remakes (F-226).
  assert.ok(themeLift(80) < 1 && TIE_WEIGHTS.author < 1)
})

test('only an author lifts: not a lead, a camera credit or the next part of a series', () => {
  assert.equal(creditLift(roleBit('director')), TIE_WEIGHTS.author)
  assert.equal(creditLift(roleBit('creator')), TIE_WEIGHTS.author)
  assert.equal(creditLift(roleBit('writer')), TIE_WEIGHTS.writer)
  for (const role of ['lead', 'cinematographer', 'composer', 'franchise', 'actor', 'editor', 'studio'] as const) {
    assert.equal(creditLift(roleBit(role)), 0, role)
  }
  // The weaker side decides: wrote one and directed the other counts as a writer.
  const start = title('Start', [writer('Two Hats')])
  const first = title('First', [])
  const directed = title('Directed', [director('Two Hats')])
  const fillers = Array.from({ length: 8 }, (_, i) => title(`F ${i}`, []))
  const { view, at } = build([start, first, directed, ...fillers])
  const neighbours = near(...[first, directed, ...fillers].map(at))
  const candidates = scoreCandidates({ view, start: at(start), neighbours, record: new Map(), exclude: () => false })
  const scoreOf = (name: string) => candidates[names(view, candidates).indexOf(name)].score
  // Nine steps from first to last, five of them the spread: a step is a fifth.
  assert.ok(Math.abs(scoreOf('Directed') - (scoreOf('First') - 1 / 5 + TIE_WEIGHTS.writer)) < 1e-9)
})

test('a shared cinematographer is a reason on the card and moves nothing', () => {
  const start = title('Start', [cinematographer('Roger Deakins')])
  const closest = title('Closest', [])
  const shot = title('Shot', [cinematographer('Roger Deakins')])
  const fillers = Array.from({ length: 8 }, (_, i) => title(`F ${i}`, []))
  const { view, at } = build([start, closest, shot, ...fillers])
  const listed = [closest, ...fillers.slice(0, 4), shot, ...fillers.slice(4)]
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(...listed.map(at)),
    record: new Map(),
    exclude: () => false,
  })
  assert.deepEqual(names(view, candidates), listed.map((t) => t.title))
  assert.ok(candidates[5].reasons.some((r) => r.kind === 'shared'))
})

test('the order does not depend on how wide or how high the cosine band sits', () => {
  // Another embedding model puts the same neighbours in another band.
  const start = title('Start', [director('Author'), keyword('heist')])
  const titles = Array.from({ length: 20 }, (_, i) =>
    title(`T ${i}`, [...(i === 7 ? [director('Author')] : []), ...(i % 6 === 5 ? [keyword('heist')] : [])])
  )
  const { view, at } = build([start, ...titles])
  const order = (scale: number, offset: number) =>
    names(
      view,
      scoreCandidates({
        view,
        start: at(start),
        neighbours: titles.map((t, i) => ({ title: at(t), similarity: offset + scale * (1 - i / 20) ** 2 })),
        record: new Map(),
        exclude: () => false,
      })
    )
  const narrow = order(0.05, 0.75)
  assert.notDeepEqual(narrow, titles.map((t) => t.title), 'the lifts do something')
  assert.deepEqual(order(0.4, 0.2), narrow)
})

test('the spread is the neighbours past the first few, and without one the embedding order stands', () => {
  assert.equal(neighbourSpread([]), 0)
  assert.equal(neighbourSpread([0.9]), 0)
  assert.equal(neighbourSpread([0.8, 0.8, 0.8]), 0)
  // Four near-copies at the top do not stretch the unit.
  assert.ok(Math.abs(neighbourSpread([0.99, 0.98, 0.97, 0.96, 0.8, 0.78, 0.76]) - 0.04) < 1e-9)
  assert.ok(Math.abs(neighbourSpread([0.8, 0.7]) - 0.1) < 1e-9)
  // A deeper search does not change it: it stops at the fiftieth.
  const deep = Array.from({ length: 200 }, (_, i) => 0.9 - i / 1000)
  assert.equal(neighbourSpread(deep), neighbourSpread(deep.slice(0, SPREAD_NEIGHBOURS)))
  // One neighbour of its own type: nothing to measure, so no lift.
  const start = title('Start', [director('Author')])
  const film = title('Film', [director('Author')])
  const show = title('Show', [], 'series')
  const { view, at } = build([start, film, show])
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(at(show), at(film)),
    record: new Map(),
    exclude: () => false,
  })
  assert.deepEqual(names(view, candidates), ['Show', 'Film'])
  assert.ok(candidates.every((c) => Number.isFinite(c.score)))
})

test('a title off the neighbour list never passes one on it, however strong the credit', () => {
  const start = title('Start', [director('Author')])
  const neighbours = Array.from({ length: 6 }, (_, i) => title(`N ${i}`, []))
  const off = title('Off', [director('Author')])
  const { view, at } = build([start, ...neighbours, off])
  const candidates = scoreCandidates({
    view,
    start: at(start),
    neighbours: near(...neighbours.map(at)),
    record: new Map(),
    exclude: () => false,
  })
  assert.equal(names(view, candidates).at(-1), 'Off')
  assert.equal(candidates.at(-1)!.quadrant, 'linkedDifferent')
})

test('one shared person fills at most MAX_PER_SHARED_ENTITY places in a list; the rest move up', () => {
  const candidate = (id: number, ...entities: number[]): Candidate => ({
    title: id,
    quadrant: entities.length === 0 ? 'close' : 'closeLinked',
    score: 1 - id / 100,
    reasons: [],
    sharedEntities: entities,
  })
  const ranked = [candidate(1, 7), candidate(2, 7), candidate(3, 7), candidate(4), candidate(5, 8), candidate(6, 7)]
  const taken = takeCapped(ranked, 4)
  assert.deepEqual(
    taken.map((c) => c.title),
    [1, 2, 4, 5]
  )
  assert.equal(taken.filter((c) => c.sharedEntities[0] === 7).length, MAX_PER_SHARED_ENTITY)
  // A person counts wherever they are shared, not only as the strongest
  // credit: two films by director 7 starring lead 9 use up lead 9's places too.
  const both = takeCapped([candidate(1, 7, 9), candidate(2, 7, 9), candidate(3, 9), candidate(4, 9), candidate(5)], 5)
  assert.deepEqual(
    both.map((c) => c.title),
    [1, 2, 5]
  )
  // The close list keeps the same rule.
  const director7 = Array.from({ length: CLOSE_ITEMS }, (_, i) => candidate(i + 1, 7))
  assert.equal(pickClose(director7).length, MAX_PER_SHARED_ENTITY)
})

/** A lookup's answer: films from 0.90 down and shows from 0.80 down, a thousandth apart, cut as the real one cuts them. */
function lookup(films: number, shows: number, limit: number) {
  const at = (type: 'movie' | 'series', top: number) => (_: unknown, i: number) => ({ type, similarity: top - i / 1000 })
  const reserved = Math.min(crossMediaSlots(limit), shows)
  const own = Array.from({ length: Math.min(films, limit - reserved) }, at('movie', 0.9))
  const other = Array.from({ length: Math.min(shows, limit - own.length) }, at('series', 0.8))
  return [...own, ...other].sort((a, b) => b.similarity - a.similarity)
}
const isFilm = (n: { type: string }) => n.type === 'movie'

test('a show further than the last film searched is not listed, since closer films were never asked for', () => {
  // 50 films reach down to 0.851, and every show is further away than that.
  const cut = comparableNeighbours(lookup(400, 100, NEIGHBOUR_POOL), isFilm, NEIGHBOUR_POOL)
  assert.equal(cut.kept.length, 50)
  assert.ok(cut.kept.every(isFilm))
  assert.equal(cut.more, true)
  // Deeper, the films reach 0.701: the shows closer than that are listed again.
  const deep = comparableNeighbours(lookup(400, 100, MAX_NEIGHBOUR_POOL), isFilm, MAX_NEIGHBOUR_POOL)
  assert.equal(deep.kept.filter(isFilm).length, 200)
  assert.equal(deep.kept.filter((n) => !isFilm(n)).length, 100)
  // Every film of a small library was returned, so no closer one is missing.
  const small = comparableNeighbours(lookup(20, 100, NEIGHBOUR_POOL), isFilm, NEIGHBOUR_POOL)
  assert.equal(small.kept.length, NEIGHBOUR_POOL)
  assert.equal(small.more, true)
  const whole = comparableNeighbours(lookup(20, 10, NEIGHBOUR_POOL), isFilm, NEIGHBOUR_POOL)
  assert.equal(whole.kept.length, 30)
  assert.equal(whole.more, false)
  assert.deepEqual(comparableNeighbours([], isFilm, NEIGHBOUR_POOL), { kept: [], more: false })
})

test('a viewer who has seen most of the nearest titles gets a deeper search, never a short or a padded list', async () => {
  const start = title('Start', [])
  const films = Array.from({ length: 200 }, (_, i) => title(`Film ${i}`, []))
  const { view, at } = build([start, ...films])
  const neighbours = films.map((film, i): Neighbour => ({ title: at(film), similarity: 0.9 - i / 1000 }))
  const within = (own: number, more = true): NeighbourSearch => ({ neighbours: neighbours.slice(0, own), more })
  const run = async (seen: number, wanted: number, answer = (limit: number) => within((limit * 2) / 3)) => {
    const asked: number[] = []
    const watched = new Set(films.slice(0, seen).map(at))
    const candidates = await candidatesWithin(
      within(50),
      wanted,
      (found) =>
        scoreCandidates({ view, start: at(start), neighbours: found, record: new Map(), exclude: (t) => watched.has(t) }),
      async (limit) => {
        asked.push(limit)
        return answer(limit)
      }
    )
    return { asked, listed: names(view, pickClose(candidates, wanted)) }
  }
  // Enough unseen in the first search: nothing more is asked.
  assert.deepEqual((await run(30, 12)).asked, [])
  // 42 of the 50 seen: one deeper search fills the list, still closest first.
  const filled = await run(42, 12)
  assert.deepEqual(filled.asked, [150])
  assert.deepEqual(filled.listed, films.slice(42, 54).map((film) => film.title))
  // It doubles once more, then stops: what there is, is the list.
  const most = await run(180, 50)
  assert.deepEqual(most.asked, [150, MAX_NEIGHBOUR_POOL])
  assert.equal(most.listed.length, 20)
  // A deeper search that fails, or adds nothing, keeps what the first one found.
  for (const answer of [() => within(0, false), () => within(50)]) {
    const kept = await run(42, 12, answer)
    assert.deepEqual(kept.asked, [150])
    assert.equal(kept.listed.length, 8)
  }
  // Nothing left in the library: no second search.
  const asked: number[] = []
  await candidatesWithin(within(3, false), 12, () => [], async (limit) => (asked.push(limit), within(3)))
  assert.deepEqual(asked, [])
})
