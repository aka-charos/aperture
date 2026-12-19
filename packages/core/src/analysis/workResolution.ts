/**
 * Where a checked mention links: a library title, a TMDb title the library
 * lacks, a library person, or nowhere. Pure; pinned by
 * `workResolution.test.ts`. The reads behind it are `./mentionsJob.ts`.
 *
 * A WRONG LINK IS WORSE THAN NONE, so every rule here refuses when unsure
 * (measured on 50 analyses, F-213):
 *
 *  - A library title is linked when exactly one candidate survives the
 *    model's year (within one: release and production years disagree) and
 *    maker. A maker the library's candidates do not match means another film
 *    of that name: it goes to TMDb ("Haggis's Crash" never lands on
 *    Cronenberg's). Several candidates nothing tells apart link none; copies
 *    of one title (same TMDb id: two libraries, two editions) are one.
 *  - A TMDb title needs its director (or a series' creator) to match the
 *    model's maker. Only when TMDb lists no maker at all (many older and
 *    foreign shows) does an exact title and year stand in. A mention the
 *    model gave no maker for gets no TMDb link: in the pilot that rule cost
 *    one right link and one wrong one ("Celebrity Hunted", the wrong edition).
 *    A maker's several works of one name (a remake of their own, a film in
 *    two parts) are told apart by year or not linked: TMDb's order chose
 *    "Nymphomaniac: Vol. II" for the work as a whole.
 *  - A TMDb title the library holds after all (an alternate title missed the
 *    name match) is linked as the library title, by TMDb id: 8 of the pilot's
 *    67 library links came that way (Kusturica's "Underground").
 *  - A person the model names in full is linked when that name is credited in
 *    the library, exactly, or loosely (accents, a first-name variant) with a
 *    single candidate.
 */

import { foldNameWords, sameFirstName } from './personLinks.js'
import { foldTitle, type CheckedMention, type ExtractedMention } from './mentionExtraction.js'

export type WorkMediaType = 'movie' | 'series'

/** What a mention links to once resolved. Stored; the viewer's scope is applied on read. */
export type MentionTarget =
  | {
      kind: 'title'
      mediaType: WorkMediaType
      id: string
      label: string
      year: number | null
      /**
       * TMDb's id for it, when the library row carries one. The library may
       * hold the title more than once (two libraries, two editions); on read
       * the copy this viewer may open is linked (`./mentionsLoad.ts`).
       */
      tmdbId?: number
    }
  | {
      kind: 'external'
      mediaType: WorkMediaType
      tmdbId: number
      label: string
      year: number | null
    }
  | { kind: 'person'; name: string; refs: string[] }

/** A checked mention with where it links (null: nowhere) and why, for the job's log. */
export interface ResolvedMention extends ExtractedMention {
  target: MentionTarget | null
  why: string
  /** TMDb could not be asked: the next run tries this mention again. */
  retry?: boolean
}

export const mediaTypeOfKind = (kind: ExtractedMention['kind']): WorkMediaType | null =>
  kind === 'film' ? 'movie' : kind === 'series' ? 'series' : null

/** The names a work is looked up under, original title first. */
export function lookupNames(mention: ExtractedMention): string[] {
  return [
    ...new Set(
      [mention.original, mention.title, mention.surface].filter((n): n is string => Boolean(n))
    ),
  ]
}

const surnameOf = (name: string): string => foldNameWords(name).at(-1) ?? ''

/** A maker matches one of `makers` when the surname is the same, accents and case aside. */
export function makerMatches(maker: string, makers: readonly string[]): boolean {
  const wanted = surnameOf(maker)
  return wanted.length > 0 && makers.some((name) => surnameOf(name) === wanted)
}

export interface LibraryCandidate {
  mediaType: WorkMediaType
  id: string
  title: string
  year: number | null
  /** Directors (films) or creators (shows); empty when the library holds none. */
  makers: readonly string[]
  /** TMDb's id, when the row carries one: copies of one title share it. */
  tmdbId?: number | null
}

/**
 * One candidate per title: copies of a title the library holds twice (two
 * libraries, two editions) share a TMDb id and are one work, not two works
 * nothing tells apart. Rows without a TMDb id stay apart by their own id.
 */
function oneCandidatePerTitle(candidates: readonly LibraryCandidate[]): LibraryCandidate[] {
  const byTitle = new Map<string, LibraryCandidate>()
  for (const candidate of candidates) {
    const key =
      candidate.tmdbId != null
        ? `${candidate.mediaType}:tmdb:${candidate.tmdbId}`
        : `${candidate.mediaType}:${candidate.id}`
    if (!byTitle.has(key)) byTitle.set(key, candidate)
  }
  return [...byTitle.values()]
}

export type LibraryDecision =
  | { decision: 'library'; candidate: LibraryCandidate; why: string }
  | { decision: 'ambiguous'; why: string }
  | { decision: 'not-in-library'; why: string }

const withinAYear = (a: number | null, b: number | null) =>
  a != null && b != null && Math.abs(a - b) <= 1

/** The library title a work mention names, from the candidates its names matched. */
export function decideLibraryWork(
  mention: ExtractedMention,
  candidates: readonly LibraryCandidate[]
): LibraryDecision {
  let pool = oneCandidatePerTitle(candidates)
  if (pool.length === 0) return { decision: 'not-in-library', why: 'no title match' }
  if (mention.year != null) {
    pool = pool.filter((c) => withinAYear(c.year, mention.year))
    if (pool.length === 0)
      return {
        decision: 'not-in-library',
        why: `no library title within a year of ${mention.year}`,
      }
  }
  if (mention.maker) {
    const byMaker = pool.filter((c) => makerMatches(mention.maker!, c.makers))
    if (byMaker.length === 1)
      return { decision: 'library', candidate: byMaker[0], why: 'title and maker' }
    if (byMaker.length > 1)
      return { decision: 'ambiguous', why: `${byMaker.length} titles by the same maker` }
    const unknown = pool.filter((c) => c.makers.length === 0)
    // Every candidate names its maker and none is this one: another work.
    if (unknown.length === 0)
      return { decision: 'not-in-library', why: `the library's titles are not by ${mention.maker}` }
    // Shows often carry no creator: one such candidate on its title (and year) will do.
    if (pool.length === 1)
      return { decision: 'library', candidate: pool[0], why: 'title, no maker in the library' }
    return { decision: 'ambiguous', why: `${pool.length} titles, makers unknown` }
  }
  // A bare title proves nothing: the 1946 "The Vow" matched a 2012 romance (F-215).
  if (mention.year == null)
    return { decision: 'ambiguous', why: 'neither a year nor a maker to check the title against' }
  if (pool.length === 1) return { decision: 'library', candidate: pool[0], why: 'title and year' }
  return { decision: 'ambiguous', why: `${pool.length} titles and no maker to choose` }
}

export interface TmdbCandidate {
  tmdbId: number
  title: string
  originalTitle: string | null
  year: number | null
  /** Directors or creators; null when TMDb could not be asked, [] when it lists none. */
  makers: string[] | null
}

/**
 * The TMDb title a work mention names, or null. Candidates come in TMDb's
 * order, best first. One title by the maker is the work, whatever year the
 * model gave (it misremembers years: 1991 for Oshima's 1995 "100 Years of
 * Japanese Cinema"). A maker with several works of that name (Haneke's two
 * "Funny Games", the two parts of "Mesrine") is told apart by the year: the
 * one within a year of the model's, else the one of exactly its year. Nothing
 * to tell them apart links none; TMDb's order never decides.
 */
export function chooseTmdbWork(
  mention: ExtractedMention,
  candidates: readonly TmdbCandidate[]
): { candidate: TmdbCandidate; why: string } | null {
  if (!mention.maker) return null
  const byMaker = candidates.filter((c) => c.makers != null && makerMatches(mention.maker!, c.makers))
  if (byMaker.length === 1) return { candidate: byMaker[0], why: 'TMDb title and maker' }
  if (byMaker.length > 1) {
    if (mention.year == null) return null
    const near = byMaker.filter((c) => withinAYear(c.year, mention.year))
    if (near.length === 1) return { candidate: near[0], why: 'TMDb title, maker and year' }
    const exact = near.filter((c) => c.year === mention.year)
    return exact.length === 1 ? { candidate: exact[0], why: 'TMDb title, maker and year' } : null
  }
  const names = lookupNames(mention).map(foldTitle)
  const exact = candidates.filter(
    (c) =>
      c.makers != null &&
      c.makers.length === 0 &&
      [c.title, c.originalTitle].some((t) => names.includes(foldTitle(t))) &&
      withinAYear(c.year, mention.year)
  )
  return exact.length === 1
    ? { candidate: exact[0], why: 'TMDb exact title and year, TMDb lists no maker' }
    : null
}

/** A person credited in the library: their name as stored, and some titles crediting them. */
export interface CreditedPerson {
  name: string
  refs: string[]
}

export interface PersonIndex {
  /** Lower-cased name -> the person. */
  byName: ReadonlyMap<string, CreditedPerson>
  /** Folded surname -> everyone carrying it. */
  bySurname: ReadonlyMap<string, readonly CreditedPerson[]>
}

/** The index the people step reads, from every credited name. */
export function buildPersonIndex(people: readonly CreditedPerson[]): PersonIndex {
  const byName = new Map<string, CreditedPerson>()
  const bySurname = new Map<string, CreditedPerson[]>()
  for (const person of people) {
    byName.set(person.name.toLowerCase(), person)
    const surname = surnameOf(person.name)
    if (!surname) continue
    if (!bySurname.has(surname)) bySurname.set(surname, [])
    bySurname.get(surname)!.push(person)
  }
  return { byName, bySurname }
}

/** Initials of the given names: "F.W. Murnau" and "Friedrich Wilhelm Murnau" both read "fw". */
const initialsOf = (name: string): string =>
  foldNameWords(name)
    .slice(0, -1)
    .map((word) => word[0] ?? '')
    .join('')

/** Given names written as initials only ("F.W."), the one case initials may stand for a name. */
const givenAsInitials = (name: string): boolean => {
  const given = foldNameWords(name).slice(0, -1)
  return given.length > 0 && given.every((word) => word.length === 1)
}

/** "F.W. Murnau" against "Friedrich Wilhelm Murnau": one side initials, the initials equal. */
const sameInitials = (a: string, b: string): boolean =>
  (givenAsInitials(a) || givenAsInitials(b)) &&
  initialsOf(a) !== '' &&
  initialsOf(a) === initialsOf(b)

/**
 * The library person a person mention names. The surface must be part of the
 * full name the model gave (a surname, or a short form of it), and that name
 * must be credited: exactly, or with the same surname and the same first name
 * spelled another way (or the same initials), when only one candidate fits.
 */
export function resolveMentionedPerson(
  mention: ExtractedMention,
  index: PersonIndex
): CreditedPerson | null {
  if (!mention.title) return null
  const full = foldNameWords(mention.title)
  if (full.length < 2) return null
  const written = foldNameWords(mention.surface)
  if (written.length === 0 || !written.every((word) => full.includes(word))) return null
  const exact = index.byName.get(mention.title.toLowerCase())
  if (exact) return exact
  const sameSurname = index.bySurname.get(full.at(-1)!) ?? []
  const firstName = mention.title.split(/\s+/)[0]
  const fits = sameSurname.filter((person) => {
    const theirs = foldNameWords(person.name)
    if (theirs.length < 2) return false
    if (theirs.join(' ') === full.join(' ')) return true
    return sameFirstName(firstName, person.name) || sameInitials(person.name, mention.title!)
  })
  return fits.length === 1 ? fits[0] : null
}

/** Only these kinds are linked; books, plays and other works stay text. */
export function isLinkableKind(mention: CheckedMention): boolean {
  return mention.kind === 'film' || mention.kind === 'series' || mention.kind === 'person'
}
