/**
 * What a model is asked when it orders a title's nearest neighbours, and how
 * its answer is read (F-228). Pure, pinned by modelOrder.test.ts.
 *
 * It answers with one list from two sources (F-230): the candidates, which the
 * embeddings chose and which hold for the corners of a library a model knows
 * little about, and titles of its own, for what a search over descriptions
 * misses. namedTitles.ts finds those in the library.
 *
 * Two askers use it: the app's own job, one title a call, answering with
 * numbers; and an agent working outside the app through a file of many titles
 * (`batchText`), answering with "number|title" so a miscounted line is caught.
 * Both see the candidates shuffled, so the order they already stand in never
 * leaks into the answer.
 */

import { parseModelJson } from '../lib/modelJson.js'
import { PICKS_ASKED } from './modelOrder.js'

/** One title as the prompt states it. */
export interface OrderTitle {
  ref: string
  type: 'movie' | 'series'
  title: string
  year: number | null
  genres: string[]
  overview: string | null
}

export interface OrderSubject extends OrderTitle {
  keywords: string[]
}

/** A title the model named itself, not one of its candidates. */
export interface NamedTitle {
  type: 'movie' | 'series'
  title: string
  /** Its name in its own language and script; the same as `title` when there is no other. */
  original: string
  year: number
}

/** One entry of an answer: a candidate's ref, or a title of the model's own. */
export type OrderEntry = string | NamedTitle

export const isNamed = (entry: OrderEntry | number): entry is NamedTitle => typeof entry === 'object'

/** The start and what it is compared with, in the order they are numbered. */
export interface OrderQuestion {
  subject: OrderSubject
  candidates: OrderTitle[]
}

/** Characters of the start's own synopsis, and of a candidate's. */
const SUBJECT_SYNOPSIS = 700
const CANDIDATE_SYNOPSIS = 170
const KEYWORDS = 18
/** Fewer than this and there is nothing to choose between: the title keeps the order it has. */
export const MIN_CANDIDATES = 15

/** How many a model is asked to pick: never more than a third, or it is ranking what it would leave out. */
export function picksWanted(candidates: number): number {
  return Math.min(PICKS_ASKED, Math.max(1, Math.floor(candidates / 3)))
}

/** Titles of its own a model may add to one list. */
export const OWN_TITLES = 15

const JUDGE = `Judge what watching them is like: the premise and kind of story, tone, mood, themes, pace, style, and who it is made for.
A shared surface detail is not closeness: a word or number in the title, a place, a country, a network, a studio, a year, one actor. A title that shares only that belongs behind any title that feels alike.
Use what you know about the titles as well as the text given.`

/** Without this a model's own titles for a foreign film were half American, against a tenth of its candidates. */
const OWN_RULE = `Do not favour titles for being American, in English or well known. For your own, think as widely as the title deserves: its own country's films and shows, other countries', older ones and small ones.`
const OWN_EXIST = `Name only titles you are sure exist; the library may not hold them, and those are left out afterwards. Do not name the title itself.`
const OWN_FORMAT = `"+|title in English|year|film|original title" or "+|title in English|year|show|original title", with the year it first came out and the original title in its own script`

/**
 * `own` false asks for candidates only: for a small model on the operator's own
 * machine, whose knowledge of titles is thin and was never measured.
 */
export function orderSystemPrompt(wanted: number, { own = true }: { own?: boolean } = {}): string {
  const role = `You choose what to watch next after a given title, for someone who liked it and wants something that feels like it.`
  if (!own) {
    return `${role}
You get the title and a numbered list of candidates. Pick the ${wanted} that come closest to it, best first.
${JUDGE}
Answer with only a JSON array of ${wanted} candidate numbers, best first.`
  }
  return `${role}
You get the title and a numbered list of candidates: the titles of one library whose descriptions are nearest to its own. That search misses some that feel alike, so write ONE list, best first, holding both:
- the ${wanted} candidates that come closest to it;
- up to ${OWN_TITLES} films or TV shows of your own that are not among the candidates, each placed where it belongs in the order, before or after the candidates around it.
${JUDGE}
${OWN_RULE}
${OWN_EXIST}
Answer with only a JSON array, best first. A candidate is its number. One of your own is a string: ${OWN_FORMAT}.
Example: [17, "+|Another Title|1974|film|Ein anderer Titel", 4]`
}

function clip(text: string | null, max: number): string {
  const flat = (text ?? '').split(/\s+/).join(' ').trim()
  if (flat.length <= max) return flat
  const short = flat.slice(0, max)
  const space = short.lastIndexOf(' ')
  return `${space > 0 ? short.slice(0, space) : short}…`
}

function heading(title: OrderTitle): string {
  const facts = [title.year, title.type === 'series' ? 'series' : null].filter((fact) => fact != null)
  return `${title.title}${facts.length ? ` (${facts.join(', ')})` : ''} | ${title.genres.join(', ')}`
}

function candidateLine(title: OrderTitle, number: number, withSynopsis: boolean): string {
  const synopsis = withSynopsis ? clip(title.overview, CANDIDATE_SYNOPSIS) : ''
  return `${number}. ${heading(title)}${synopsis ? ` | ${synopsis}` : ''}`
}

function questionLines(question: OrderQuestion, withSynopsis: (title: OrderTitle) => boolean): string[] {
  const { subject, candidates } = question
  return [
    clip(subject.overview, SUBJECT_SYNOPSIS),
    `Keywords: ${subject.keywords.slice(0, KEYWORDS).join(', ')}`,
    '',
    'CANDIDATES:',
    ...candidates.map((title, i) => candidateLine(title, i + 1, withSynopsis(title))),
  ]
}

/**
 * The whole question is about 5,500 tokens, most of them the candidates'
 * synopses, and about 2,000 without. `synopses` false is for a model server on
 * the operator's own machine: its window is often 4,096 tokens (Ollama's
 * default) and a longer prompt is cut without an error, so the model would
 * answer a question it never saw whole. Titles, years and genres chose as well
 * (F-228).
 */
export function orderPrompt(question: OrderQuestion, { synopses = true }: { synopses?: boolean } = {}): string {
  return [`TITLE: ${heading(question.subject)}`, ...questionLines(question, () => synopses)].join('\n')
}

/** The window a hosted model needs for the whole question, its thinking and its answer. */
export const MIN_CONTEXT_TOKENS = 16_000

/** Field names that say outright they hold a candidate's number. */
const NUMBER_FIELD = /^(candidate[ _-]?)?(number|num|no|id)$|^candidate$/i

/**
 * Of an object answer's fields, the one that names candidates. A model may put
 * its position, a score or a year beside each number, and those are whole
 * numbers too, some of them within the list. So: the field named for it; else
 * the only one that could be it (every value a different candidate, and not
 * merely counting 1, 2, 3); with two such fields there is no telling, and no
 * answer is better than an unrelated list.
 */
function numberField(entries: readonly unknown[], fields: readonly string[], candidates: number): number[] | null {
  const values = (field: string) =>
    entries.map((entry) => wholeNumber((entry as Record<string, unknown> | null)?.[field]))
  const named = fields
    .filter((field) => NUMBER_FIELD.test(field))
    .map(values)
    .find((column) => !column.some(Number.isNaN) && !countsUp(column))
  if (named) return named
  const possible = fields
    .map(values)
    .filter(
      (column) =>
        column.every((n) => n >= 1 && n <= candidates) && new Set(column).size === column.length && !countsUp(column)
    )
  return possible.length === 1 ? possible[0] : null
}

const wholeNumber = (value: unknown): number => {
  const n = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN
  return Number.isInteger(n) ? n : NaN
}

/** 1, 2, 3 and on: the positions of an answer, not the answer. */
const countsUp = (numbers: readonly number[]) => numbers.length > 2 && numbers.every((n, i) => n === i + 1)

/** "+|title|year|film|original title", the "+" and the original title left out by some. */
const NAMED = /^\s*(?:\+\s*\|)?\s*(.+?)\s*\|\s*(\d{4})\s*\|\s*(film|movie|show|series|tv[^|]*)\s*(?:\|\s*(.*?)\s*)?$/i
/** Marked as one of the model's own, whether or not it can be read. */
const MARKED_OWN = /^\s*\+\s*\|/

export function readNamed(text: string): NamedTitle | null {
  const match = NAMED.exec(text)
  if (!match) return null
  const title = withoutFacts(match[1])
  return {
    type: /^(film|movie)$/i.test(match[3].trim()) ? 'movie' : 'series',
    title,
    original: withoutFacts(match[4] ?? '') || title,
    year: Number(match[2]),
  }
}

/** The last JSON array in a text. A title may hold brackets itself ("[REC]"), so each "[" is tried, last first. */
function lastArray(text: string): unknown[] {
  const to = text.lastIndexOf(']')
  for (let from = text.lastIndexOf('[', to); from >= 0; from = from > 0 ? text.lastIndexOf('[', from - 1) : -1) {
    try {
      const parsed = parseModelJson(text.slice(from, to + 1))
      if (Array.isArray(parsed)) return parsed
    } catch {
      // Not where the array starts.
    }
  }
  return brokenArray(text)
}

/**
 * The entries of an array that is not valid JSON, read one by one: a title
 * with a bare quote in it (`"+|The "Burbs"|1989|film|…"`) must not cost the
 * rest. A string ends at a quote only where another entry, or the end, follows.
 */
function brokenArray(text: string): unknown[] {
  const from = text.search(/\[\s*(?:\d+\s*,|")(?!.*\[\s*(?:\d+\s*,|"))/s)
  const to = text.lastIndexOf(']')
  if (from < 0 || to < from) return []
  const entry = /(?<=^|,)\s*(?:(\d+)\s*(?=,|$)|"(.*?)"\s*(?=,\s*(?:\d+\s*(?:,|$)|"|$)|$))/gs
  return [...text.slice(from + 1, to).matchAll(entry)].map(([, number, string]) => {
    if (number !== undefined) return Number(number)
    try {
      return parseModelJson(`"${string}"`)
    } catch {
      return string
    }
  })
}

/**
 * What a model answered, best first: candidate numbers, first mention kept,
 * and titles of its own between them. Empty when no usable number came back.
 * It is asked for bare numbers, and some models wrap each in an object
 * (`{"rank":1,"number":46}`, see `numberField`). A string that is neither a
 * number nor a title it can read is dropped, never the answer.
 */
export function readPicks(text: string, candidates: number): Array<number | NamedTitle> {
  const own = (entry: unknown): entry is string =>
    typeof entry === 'string' && (MARKED_OWN.test(entry) || readNamed(entry) !== null)
  const parsed = lastArray(text).filter(
    (entry) => typeof entry !== 'string' || own(entry) || !Number.isNaN(wholeNumber(entry))
  )
  const offered = parsed.filter((entry) => !own(entry))
  if (offered.length === 0) return []
  const first = offered[0]
  const numbers =
    first !== null && typeof first === 'object'
      ? numberField(offered, Object.keys(first), candidates)
      : offered.map(wholeNumber)
  if (!numbers || numbers.some(Number.isNaN) || countsUp(numbers)) return []
  const given = new Set<number>()
  let next = 0
  return parsed.flatMap((entry) => {
    if (own(entry)) return readNamed(entry) ?? []
    const n = numbers[next++]
    if (n < 1 || n > candidates || given.has(n)) return []
    given.add(n)
    return n
  })
}

/** Whether an answer has enough picks to keep: half of the candidates asked for. A model's own titles do not count. */
export function enoughPicks(picks: number, candidates: number): boolean {
  return picks >= Math.ceil(picksWanted(candidates) / 2)
}

/** An answer cut to so many candidates, and to the titles of its own a model may add. */
export function withinAsked<T>(entries: readonly T[], isOwn: (entry: T) => boolean, offered: number): T[] {
  const room = { own: OWN_TITLES, offered }
  return entries.filter((entry) => room[isOwn(entry) ? 'own' : 'offered']-- > 0)
}

// ---------------------------------------------------------------------------
// Batches worked through outside the app
// ---------------------------------------------------------------------------

/** What an import needs to turn a batch's numbers back into titles; kept beside the text the agent reads. */
export interface OrderBatchKey {
  version: 1
  /** When the candidates were read: a later order of the same title wins over this one. */
  exportedAt: string
  titles: Array<{
    /** The number this title has in the text. */
    number: number
    ref: string
    title: string
    /** [ref, title], in the order the text numbers them. */
    candidates: Array<[string, string]>
  }>
}

/**
 * Titles released within this many years carry a synopsis in a batch; the rest
 * go by title, year and genres, which chose as well at a third of the reading
 * (F-228). A recent title may be newer than what the model knows.
 */
const RECENT_YEARS = 2

export function batchKey(questions: readonly OrderQuestion[], firstNumber: number, exportedAt: string): OrderBatchKey {
  return {
    version: 1,
    exportedAt,
    titles: questions.map(({ subject, candidates }, i) => ({
      number: firstNumber + i,
      ref: subject.ref,
      title: subject.title,
      candidates: candidates.map((candidate): [string, string] => [candidate.ref, candidate.title]),
    })),
  }
}

/** The file an agent reads: what to do, then every title with its candidates. */
export function batchText(
  questions: readonly OrderQuestion[],
  firstNumber: number,
  thisYear: number,
  picksFile: string
): string {
  const recent = (title: OrderTitle) => title.year == null || title.year >= thisYear - RECENT_YEARS
  const last = firstNumber + questions.length - 1
  const intro = `You choose what to watch next after a given title, for someone who liked it and wants something that feels like it.
Below are ${questions.length} titles, numbered ${firstNumber} to ${last}. Each has a synopsis, keywords and a numbered list of candidates: the titles of one library whose descriptions are nearest to its own. That search misses some that feel alike, so write ONE list for each title, best first, holding both:
- the candidates that come closest to it, as many as its heading asks for;
- up to ${OWN_TITLES} films or TV shows of your own that are not among its candidates, each placed where it belongs in the order, before or after the candidates around it.
${JUDGE}
${OWN_RULE}
Work from your own judgement, one title at a time: no scripts, no searching and no keyword matching. ${OWN_EXIST}

Write the result to ${picksFile} as one JSON object. The key is the title's number as a string; the value is an array of strings, best first. A candidate is "number|title", both copied from the same line of that title's own list, so a miscounted line can be caught. One of your own is ${OWN_FORMAT}.
Example: {"${firstNumber}": ["17|Some Title", "+|Another Title|1974|film|Ein anderer Titel", "4|A Third Title"], "${Math.min(firstNumber + 1, last)}": ["8|A Fourth Title"]}`
  return [
    intro,
    ...questions.map((question, i) =>
      [
        `=== TITLE ${firstNumber + i}: ${heading(question.subject)} === pick ${picksWanted(question.candidates.length)}`,
        ...questionLines(question, recent),
      ].join('\n')
    ),
  ].join('\n\n')
}

const comparable = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** Drops the "(1999)" or "(2017, series)" an agent may copy along with a title. */
const withoutFacts = (title: string) => title.replace(/\s*\(\d{4}(?:, series)?\)(?:\s*\|.*)?\s*$/, '')
/**
 * Drops every bracket a title ends with. A library's own titles carry them
 * ("Kingdom Of Heaven (Directors Cut)", "The Outsider (2020)") and an agent
 * leaves them off, so the two sides are also compared without them. "(500)
 * Days of Summer" keeps its own, and a title that is all bracket stays whole.
 */
const withoutEnding = (title: string) => withoutFacts(title).replace(/(?:\s*\([^()]*\))+\s*$/, '') || title

/** One title of a batch, read back. */
export interface BatchAnswer {
  number: number
  ref: string
  title: string
  /** Closest first: candidates by ref, and titles of the agent's own. */
  entries: OrderEntry[]
  /** Candidates whose number and title disagreed: taken by title when only one line has it, else dropped. */
  mismatched: number
  /** Enough to store. */
  usable: boolean
}

/** An agent's answers against the key they were asked with. A title it did not answer is absent. */
export function readBatchAnswers(key: OrderBatchKey, answers: unknown): BatchAnswer[] {
  if (answers === null || typeof answers !== 'object' || Array.isArray(answers)) return []
  const given = answers as Record<string, unknown>
  const out: BatchAnswer[] = []
  for (const asked of key.titles) {
    const entries = given[String(asked.number)]
    if (!Array.isArray(entries)) continue
    const picks = new Set<OrderEntry>()
    let mismatched = 0
    for (const entry of entries) {
      const text = String(entry)
      if (MARKED_OWN.test(text)) {
        const own = readNamed(text)
        if (own) picks.add(own)
        continue
      }
      const bar = text.indexOf('|')
      const said = text.slice(bar + 1)
      const named = [said, withoutFacts(said)].map(comparable)
      const inFull = ([, title]: [string, string]) => named.includes(comparable(title))
      const shortened = ([, title]: [string, string]) =>
        comparable(withoutEnding(title)) === comparable(withoutEnding(said))
      const line = bar > 0 ? asked.candidates[Number(text.slice(0, bar)) - 1] : undefined
      // The number says which "Dune" was meant, so here the shorter name is enough.
      if (line && (inFull(line) || shortened(line))) {
        picks.add(line[0])
        continue
      }
      mismatched += 1
      if (bar <= 0) continue
      const full = asked.candidates.filter(inFull)
      const byTitle = full.length > 0 ? full : asked.candidates.filter(shortened)
      if (byTitle.length === 1) picks.add(byTitle[0][0])
    }
    const kept = withinAsked([...picks], isNamed, PICKS_ASKED)
    out.push({
      number: asked.number,
      ref: asked.ref,
      title: asked.title,
      entries: kept,
      mismatched,
      usable: enoughPicks(kept.filter((entry) => !isNamed(entry)).length, asked.candidates.length),
    })
  }
  return out
}
