/**
 * The pure middle of Next from here: what the viewer's own record says about
 * the people and companies on a title, and how a candidate is scored and
 * explained. Reads a Trails view (trails/graph.ts) and plain numbers; no DB.
 *
 * Pinned by nextFromHere.test.ts.
 */

import { MIN_SKEW_SCORE, skewOf } from '../lib/tasteEvidence.js'
import type { TrailView } from '../trails/graph.js'
import { roleBit } from '../trails/rules.js'
import { closestFirst, picksFirst } from './modelOrder.js'
import {
  CLOSE_ITEMS,
  CLOSE_SEEN_ITEMS,
  LIKED_WEIGHT,
  LINKED_PER_ENTITY,
  MAJOR_MASK,
  MAX_PER_SHARED_ENTITY,
  MIN_PERSON_TITLES,
  THEMES_SHOWN,
  creditLift,
  keywordRarity,
  neighbourSpread,
  sharedRoleStrength,
  themeLift,
} from './rules.js'

/** What the viewer's record says about one indexed title. */
export interface ViewerTitle {
  /** rules.ts `titleWeight`. */
  weight: number
  rating: number | null
  finished: boolean
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

/** How much the viewer's record favours one person, when it does. */
export interface PersonAffinity {
  /** In [0, 1]. */
  score: number
  /** Titles with them (in a major role) the viewer liked. */
  liked: number
  /** The viewer's mean rating over every title of theirs they rated; null when none were. */
  averageRating: number | null
}

/** Shrinks a thin record toward nothing: two titles say less than ten. */
const PERSON_SHRINK = 2

/**
 * A person's standing with this viewer, from the titles where they had a
 * major role (rules.ts MAJOR_ROLES) and the viewer has a record. Null below
 * MIN_PERSON_TITLES liked titles, or when the record is mixed to negative:
 * "you keep coming back to them" has to be true to be said.
 */
export function personAffinity(
  view: TrailView,
  entity: number,
  record: ReadonlyMap<number, ViewerTitle>
): PersonAffinity | null {
  const node = view.index.entities[entity]
  if (node.kind !== 'person') return null
  let total = 0
  let counted = 0
  let liked = 0
  let ratingSum = 0
  let rated = 0
  for (let i = 0; i < node.titles.length; i += 1) {
    if ((node.masks[i] & MAJOR_MASK) === 0) continue
    const title = node.titles[i]
    if (!view.allowed[title]) continue
    const mine = record.get(title)
    if (!mine) continue
    total += mine.weight
    counted += 1
    if (mine.weight >= LIKED_WEIGHT) liked += 1
    // Every rating of theirs, not only the liked ones: an average said to the
    // viewer's face must not leave out the ones they rated low.
    if (mine.rating != null) {
      ratingSum += mine.rating
      rated += 1
    }
  }
  if (liked < MIN_PERSON_TITLES || counted === 0) return null
  const mean = total / counted
  if (mean <= 0) return null
  return {
    score: Math.min(1, mean * (counted / (counted + PERSON_SHRINK))),
    liked,
    averageRating: rated > 0 ? Math.round((ratingSum / rated) * 10) / 10 : null,
  }
}

// ---------------------------------------------------------------------------
// Companies: studios and networks, by skew
// ---------------------------------------------------------------------------

/** How much more of a company's titles the viewer finishes than its library share predicts. */
export interface CompanyAffinity {
  /** In [0, 1]. */
  score: number
  /** The viewer's finished titles of this type carrying it. */
  finished: number
  /** finished ÷ what the library share predicts, e.g. 3.1 for "three times". */
  ratio: number
}

/** `FACET_RULES.network` in the Watcher Identity: the same measure, the same bar. */
export const COMPANY_MIN_FINISHED = 2
export const COMPANY_SHRINK = 3
/** A skew score this high or more is full strength (log2: four times, before shrinking). */
const COMPANY_FULL_SCORE = 2

/**
 * Per media type, what the skew is measured against: the titles in scope of
 * that type, and the viewer's finished-and-not-disliked titles of it. A
 * catch-all studio on two hundred films finishes as often as the library
 * predicts and scores nothing, which is the point.
 */
export interface CompanyBase {
  availableByType: Record<'movie' | 'series', number>
  finishedByType: Record<'movie' | 'series', number>
}

export function companyBase(view: TrailView, record: ReadonlyMap<number, ViewerTitle>): CompanyBase {
  const availableByType = { movie: 0, series: 0 }
  const finishedByType = { movie: 0, series: 0 }
  for (let title = 0; title < view.index.titles.length; title += 1) {
    if (!view.allowed[title]) continue
    const type = view.index.titles[title].type
    availableByType[type] += 1
    if (countsAsFinished(record.get(title))) finishedByType[type] += 1
  }
  return { availableByType, finishedByType }
}

function countsAsFinished(mine: ViewerTitle | undefined): boolean {
  return mine != null && mine.finished && mine.weight > 0
}

export function companyAffinity(
  view: TrailView,
  entity: number,
  type: 'movie' | 'series',
  record: ReadonlyMap<number, ViewerTitle>,
  base: CompanyBase
): CompanyAffinity | null {
  const node = view.index.entities[entity]
  if (node.kind !== 'company') return null
  let available = 0
  let finished = 0
  for (const title of node.titles) {
    if (!view.allowed[title] || view.index.titles[title].type !== type) continue
    available += 1
    if (countsAsFinished(record.get(title))) finished += 1
  }
  if (finished < COMPANY_MIN_FINISHED) return null
  const skew = skewOf(finished, available, base.finishedByType[type], base.availableByType[type], COMPANY_SHRINK)
  if (!skew || skew.score < MIN_SKEW_SCORE) return null
  return {
    score: Math.min(1, skew.score / COMPANY_FULL_SCORE),
    finished,
    ratio: Math.round(skew.ratio * 10) / 10,
  }
}

/**
 * What one request works out once and every part of it reads: the company
 * base (a pass over the whole index) and each person's and company's
 * affinity. Shared by `scoreCandidates` and `peopleRows`.
 */
export interface TasteContext {
  base: CompanyBase
  person(entity: number): PersonAffinity | null
  company(entity: number, type: 'movie' | 'series'): CompanyAffinity | null
}

export function tasteContext(view: TrailView, record: ReadonlyMap<number, ViewerTitle>): TasteContext {
  const base = companyBase(view, record)
  const persons = new Map<number, PersonAffinity | null>()
  const companies = new Map<string, CompanyAffinity | null>()
  return {
    base,
    person(entity) {
      if (!persons.has(entity)) persons.set(entity, personAffinity(view, entity, record))
      return persons.get(entity) ?? null
    },
    company(entity, type) {
      const key = `${entity}:${type}`
      if (!companies.has(key)) companies.set(key, companyAffinity(view, entity, type, record, base))
      return companies.get(key) ?? null
    },
  }
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

export type Reason =
  | { kind: 'feel'; rank: number }
  | { kind: 'shared'; entity: number; rolesStartMask: number; rolesHereMask: number }
  | { kind: 'favourite'; entity: number; rolesHereMask: number; liked: number; averageRating: number | null }
  | { kind: 'company'; entity: number; finished: number; ratio: number }
  /**
   * Themes the two share: TMDb keywords on both that still link in the
   * viewer's scope (a keyword on too many titles says nothing, trails/rules.ts
   * `linkCap`), rarest first. What "close in feel" is made of, where a rank
   * alone says only that it is close.
   */
  | { kind: 'themes'; entities: number[] }

/** Close in feel only, close and sharing someone, or sharing someone and feeling different. */
export type Quadrant = 'close' | 'closeLinked' | 'linkedDifferent'

export interface Candidate {
  title: number
  quadrant: Quadrant
  /**
   * Only its order means anything. A neighbour scores 1 or more: how far it is
   * from the furthest neighbour, in the start's own spread, plus its lifts
   * (rules.ts `TIE_WEIGHTS`). A title off the neighbour list scores below 1,
   * by the role it shares, so it never passes one that feels close. Where a
   * model ordered the start's neighbours, a neighbour scores by its place in
   * that order instead (modelOrder.ts `picksFirst`).
   */
  score: number
  reasons: Reason[]
  /** The shared credits, for keeping one person from filling a list. */
  sharedEntities: number[]
}

/** One of the start's neighbours by embedding: its index position and cosine similarity. */
export interface Neighbour {
  title: number
  similarity: number
}

export interface CandidateInput {
  view: TrailView
  start: number
  /**
   * The start's neighbours by embedding, closest first within each media type,
   * less those `comparableNeighbours` leaves out (neighbours.ts). All are
   * ORDERED on one scale, their similarity to the start: a show takes a film's
   * place only by being closer. (Ranking each type apart gave the
   * closest show full marks however far off it was, F-226.) The rank a reason
   * QUOTES is still among its own type.
   */
  neighbours: readonly Neighbour[]
  /**
   * What a language model put closest to the start, closest first (modelOrder.ts):
   * these come before everything else. Absent or empty, the order is the one
   * described above.
   */
  picks?: readonly number[]
  /** Neighbours no model compared with the start: each keeps its place beside the picks. */
  neverCompared?: ReadonlySet<number>
  record: ReadonlyMap<number, ViewerTitle>
  /** Titles never to suggest: the viewer's finished ones. */
  exclude: (title: number) => boolean
  /** The request's shared affinities; built here when absent. */
  context?: TasteContext
}

/** The major-role credits a title carries, as entity → mask. */
function majorCredits(view: TrailView, title: number, extraMask = 0): Map<number, number> {
  const out = new Map<number, number>()
  const entities = view.index.titleEntities[title]
  const masks = view.index.titleMasks[title]
  for (let i = 0; i < entities.length; i += 1) {
    if ((masks[i] & (MAJOR_MASK | extraMask)) !== 0) out.set(entities[i], masks[i])
  }
  return out
}

const COMPANY_MASK = roleBit('studio') | roleBit('network')

/**
 * The neighbours with one copy of each work and none of the start's own: a
 * second copy is as close as the first and says the same thing. The copy a
 * pick names stands for the work, else the closest.
 */
function oneCopyEach(
  view: TrailView,
  start: number,
  neighbours: readonly Neighbour[],
  picks: readonly number[]
): Neighbour[] {
  const { workOf } = view.index
  const near = new Set(neighbours.map(({ title }) => title))
  const copyOf = new Map<number, number>([[workOf[start], start]])
  for (const title of [...picks.filter((pick) => near.has(pick)), ...near]) {
    if (!copyOf.has(workOf[title])) copyOf.set(workOf[title], title)
  }
  return neighbours.filter(({ title }) => copyOf.get(workOf[title]) === title)
}

/**
 * Every candidate worth listing from one start, scored and explained. A
 * neighbour by embedding is a candidate; so is any title sharing a major-role
 * credit with the start, in a major role there too — an actor directing
 * counts, a lead turning up four names down a cast list does not.
 */
export function scoreCandidates(input: CandidateInput): Candidate[] {
  const { view, start, record, exclude } = input
  const { workOf } = view.index
  const fromStart = majorCredits(view, start)
  const startThemes = linkingKeywords(view, start)
  const context = input.context ?? tasteContext(view, record)
  const picks = input.picks ?? []
  const neighbours = oneCopyEach(view, start, input.neighbours, picks)
  const similarityOf = new Map<number, number>()
  const startType = view.index.titles[start].type
  const ownType: number[] = []
  let furthest = Infinity
  for (const { title, similarity } of neighbours) {
    if (similarityOf.has(title)) continue
    similarityOf.set(title, similarity)
    if (view.index.titles[title].type === startType) ownType.push(similarity)
    if (similarity < furthest) furthest = similarity
  }
  // Rank within the neighbour's own media type, 0 the closest.
  const rankOf = new Map<number, number>()
  const typeCount = { movie: 0, series: 0 }
  for (const title of closestFirst(neighbours, picks, input.neverCompared)) {
    if (rankOf.has(title)) continue
    const type = view.index.titles[title].type
    rankOf.set(title, typeCount[type])
    typeCount[type] += 1
  }
  const spread = neighbourSpread(ownType)
  const libraryTitles = context.base.availableByType.movie + context.base.availableByType.series
  const startKeywords = keywordsOf(view, start)

  const eligible = (title: number) => title !== start && view.allowed[title] === 1 && !exclude(title)
  const pool = new Set<number>(rankOf.keys())
  const works = new Set<number>([start, ...pool].map((title) => workOf[title]))
  for (const [entity] of fromStart) {
    const node = view.index.entities[entity]
    let taken = 0
    // Only titles that could be listed use up the allowance, or a prolific
    // person's unseen work is crowded out by what the viewer already saw.
    for (let i = 0; i < node.titles.length && taken < LINKED_PER_ENTITY; i += 1) {
      const title = node.titles[i]
      if ((node.masks[i] & MAJOR_MASK) === 0 || !eligible(title)) continue
      if (!pool.has(title)) {
        // Another copy of the start, or of a title already in the pool.
        if (works.has(workOf[title])) continue
        works.add(workOf[title])
        pool.add(title)
      }
      taken += 1
    }
  }

  const out: Candidate[] = []

  /** See `Candidate.score`. The viewer's own favourites are reasons, never part of it. */
  const scoreOf = (title: number, sharedStrength: number, credit: number): number => {
    const similarity = similarityOf.get(title)
    // Strengths run to 1, so halving keeps every one of these below a neighbour.
    if (similarity === undefined) return sharedStrength / 2
    // Nothing to measure a lift against: the embedding's order as it stands.
    if (spread === 0) return 1 + (similarity - furthest)
    let rarity = 0
    for (const entity of keywordsOf(view, title)) {
      if (startKeywords.has(entity)) rarity += keywordRarity(view.count(entity), libraryTitles)
    }
    return 1 + (similarity - furthest) / spread + themeLift(rarity) + credit
  }

  for (const title of pool) {
    if (!eligible(title)) continue
    const type = view.index.titles[title].type
    const credits = majorCredits(view, title, COMPANY_MASK)
    const reasons: Reason[] = []

    const rank = rankOf.get(title)
    if (rank != null) reasons.push({ kind: 'feel', rank: rank + 1 })

    // What it shares with the start, strongest first.
    const shared: Array<{ entity: number; startMask: number; hereMask: number; strength: number }> = []
    let lift = 0
    for (const [entity, hereMask] of credits) {
      const startMask = fromStart.get(entity)
      if (startMask === undefined || (hereMask & MAJOR_MASK) === 0) continue
      const strength = Math.min(sharedRoleStrength(startMask), sharedRoleStrength(hereMask))
      if (strength > 0) shared.push({ entity, startMask, hereMask, strength })
      lift = Math.max(lift, Math.min(creditLift(startMask), creditLift(hereMask)))
    }
    shared.sort((a, b) => b.strength - a.strength)
    for (const link of shared.slice(0, 2)) {
      reasons.push({ kind: 'shared', entity: link.entity, rolesStartMask: link.startMask, rolesHereMask: link.hereMask })
    }

    // The viewer's own favourites on it, not already named as shared.
    const sharedSet = new Set(shared.map((link) => link.entity))
    let favourite: { entity: number; mask: number; affinity: PersonAffinity } | null = null
    let company: { entity: number; affinity: CompanyAffinity } | null = null
    for (const [entity, hereMask] of credits) {
      const kind = view.index.entities[entity].kind
      if (kind === 'person' && (hereMask & MAJOR_MASK) !== 0) {
        const affinity = context.person(entity)
        if (affinity && (!favourite || affinity.score > favourite.affinity.score)) {
          favourite = { entity, mask: hereMask, affinity }
        }
      } else if (kind === 'company') {
        const affinity = context.company(entity, type)
        if (affinity && (!company || affinity.score > company.affinity.score)) company = { entity, affinity }
      }
    }
    if (favourite && !sharedSet.has(favourite.entity)) {
      reasons.push({
        kind: 'favourite',
        entity: favourite.entity,
        rolesHereMask: favourite.mask,
        liked: favourite.affinity.liked,
        averageRating: favourite.affinity.averageRating,
      })
    }
    if (company) {
      reasons.push({
        kind: 'company',
        entity: company.entity,
        finished: company.affinity.finished,
        ratio: company.affinity.ratio,
      })
    }
    const themes = sharedThemes(view, title, startThemes)
    if (themes.length > 0) reasons.push({ kind: 'themes', entities: themes })

    const sharedStrength = shared[0]?.strength ?? 0
    if (rank == null && sharedStrength === 0) continue
    // Off the neighbour list it is "the same PEOPLE, a different feel": a
    // franchise alone is not people, and its next part is the one suggestion
    // nobody needs.
    if (rank == null && !shared.some((link) => view.index.entities[link.entity].kind === 'person')) continue

    out.push({
      title,
      quadrant: rank == null ? 'linkedDifferent' : sharedStrength > 0 ? 'closeLinked' : 'close',
      score: scoreOf(title, sharedStrength, lift),
      reasons,
      sharedEntities: shared.map((link) => link.entity),
    })
  }

  // Deterministic: score, then index position.
  out.sort((a, b) => b.score - a.score || a.title - b.title)
  return picksFirst(out, picks, input.neverCompared)
}

/** Every keyword on a title, the common ones too: a rarity of near nothing adds near nothing. */
function keywordsOf(view: TrailView, title: number): Set<number> {
  const out = new Set<number>()
  for (const entity of view.index.titleEntities[title]) {
    if (view.index.entities[entity].kind === 'keyword') out.add(entity)
  }
  return out
}

/** The keywords on a title that link in this scope. */
function linkingKeywords(view: TrailView, title: number): Set<number> {
  const out = new Set<number>()
  for (const entity of view.index.titleEntities[title]) {
    if (view.index.entities[entity].kind === 'keyword' && view.links(entity)) out.add(entity)
  }
  return out
}

/** The start's linking keywords also on `title`, rarest first (then by name), at most THEMES_SHOWN. */
export function sharedThemes(view: TrailView, title: number, startThemes: ReadonlySet<number>): number[] {
  if (startThemes.size === 0) return []
  const shared: number[] = []
  for (const entity of view.index.titleEntities[title]) if (startThemes.has(entity)) shared.push(entity)
  shared.sort(
    (a, b) =>
      view.count(a) - view.count(b) || view.index.entities[a].name.localeCompare(view.index.entities[b].name)
  )
  return shared.slice(0, THEMES_SHOWN)
}

/**
 * The "close in feel" list: the embedding's side, with or without a shared
 * credit. What the same people made in a different feel is not a list of its
 * own any more: it is the people rows (people.ts), where a director's other
 * work is read as theirs rather than scattered two at a time.
 */
export function pickClose(candidates: readonly Candidate[], limit: number = CLOSE_ITEMS): Candidate[] {
  return takeCapped(
    candidates.filter((c) => c.quadrant !== 'linkedDifferent'),
    limit
  )
}

/** A title the viewer has seen, and where it stands among the suggestions. */
export interface SeenClose {
  candidate: Candidate
  /** How many of the listed suggestions stand before it. */
  position: number
}

/**
 * The titles close in feel that the viewer has seen, each at its place among
 * the suggestions listed: shown so a list that starts at #2 says what #1 was.
 * They are never suggestions, so they take no suggestion's place and no
 * person's allowance (`takeCapped`). `all` is every candidate, the seen ones
 * among them, in order; `close` the suggestions already picked. A seen title
 * past the last suggestion is left out, unless the list came up short because
 * nothing else is left; the closest `limit` are kept.
 */
export function seenAmongClose(
  all: readonly Candidate[],
  close: readonly Candidate[],
  seen: (title: number) => boolean,
  limit: number = CLOSE_SEEN_ITEMS
): SeenClose[] {
  const listed = new Set(close.map((candidate) => candidate.title))
  const out: SeenClose[] = []
  let position = 0
  for (const candidate of all) {
    if (out.length >= limit || (position >= close.length && close.length >= CLOSE_ITEMS)) break
    if (listed.has(candidate.title)) position += 1
    else if (candidate.quadrant !== 'linkedDifferent' && seen(candidate.title)) out.push({ candidate, position })
  }
  return out
}

/**
 * The first `limit` candidates in order, with at most `perEntity` sharing any
 * one person or franchise with the start. Every shared credit of a candidate
 * counts, not only the one its card names: a film by the start's director
 * that also stars its lead uses up a place for both. A candidate passed over
 * leaves room for the next.
 */
export function takeCapped(
  candidates: readonly Candidate[],
  limit: number,
  perEntity: number = MAX_PER_SHARED_ENTITY
): Candidate[] {
  const out: Candidate[] = []
  const taken = new Map<number, number>()
  for (const candidate of candidates) {
    if (out.length >= limit) break
    if (candidate.sharedEntities.some((entity) => (taken.get(entity) ?? 0) >= perEntity)) continue
    for (const entity of candidate.sharedEntities) taken.set(entity, (taken.get(entity) ?? 0) + 1)
    out.push(candidate)
  }
  return out
}
