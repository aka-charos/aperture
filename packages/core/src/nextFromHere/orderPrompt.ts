/**
 * What a model is asked when it orders a title's nearest neighbours, and how
 * its answer is read (F-228). Pure, pinned by modelOrder.test.ts.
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

const JUDGE = `Judge what watching them is like: the premise and kind of story, tone, mood, themes, pace, style, and who it is made for.
A shared surface detail is not closeness: a word or number in the title, a place, a country, a network, a studio, a year, one actor. A title that shares only that belongs behind any title that feels alike.
Use what you know about the titles as well as the text given.`

export function orderSystemPrompt(wanted: number): string {
  return `You choose what to watch next after a given title, for someone who liked it and wants something that feels like it.
You get the title and a numbered list of candidates. Pick the ${wanted} that come closest to it, best first.
${JUDGE}
Answer with only a JSON array of ${wanted} candidate numbers, best first.`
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

/**
 * The candidate numbers a model answered with, first mention kept; empty when
 * nothing usable came back. It is asked for bare numbers, and some models wrap
 * each in an object (`{"rank":1,"number":46}`, see `numberField`).
 */
export function readNumbers(text: string, candidates: number): number[] {
  const from = text.lastIndexOf('[')
  const to = text.lastIndexOf(']')
  if (from < 0 || to < from) return []
  let parsed: unknown
  try {
    parsed = parseModelJson(text.slice(from, to + 1))
  } catch {
    return []
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return []
  const first: unknown = parsed[0]
  const numbers =
    first !== null && typeof first === 'object'
      ? numberField(parsed, Object.keys(first), candidates)
      : parsed.map(wholeNumber)
  if (!numbers || numbers.some(Number.isNaN) || countsUp(numbers)) return []
  return [...new Set(numbers)].filter((n) => n >= 1 && n <= candidates)
}

/** Whether an answer has enough picks to keep: half of what was asked. */
export function enoughPicks(picks: number, candidates: number): boolean {
  return picks >= Math.ceil(picksWanted(candidates) / 2)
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
Below are ${questions.length} titles, numbered ${firstNumber} to ${last}. Each has a synopsis, keywords and a numbered list of candidates. For each one, pick the candidates that come closest to it, best first, as many as its heading asks for.
${JUDGE}
Work from your own judgement, one title at a time, from that title's own list: no scripts and no keyword matching.

Write the result to ${picksFile} as one JSON object. The key is the title's number as a string; the value is an array of strings, best first, each "candidate number|title" copied from that title's own list. The number and the title must come from the same line, so a miscounted line can be caught.
Example: {"${firstNumber}": ["17|Some Title", "4|Another Title"], "${Math.min(firstNumber + 1, last)}": ["8|A Third Title"]}`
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
  /** Refs, closest first. */
  picks: string[]
  /** Entries whose number and title disagreed: taken by title when only one line has it, else dropped. */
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
    const picks = new Set<string>()
    let mismatched = 0
    for (const entry of entries) {
      const text = String(entry)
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
    out.push({
      number: asked.number,
      ref: asked.ref,
      title: asked.title,
      picks: [...picks],
      mismatched,
      usable: enoughPicks(picks.size, asked.candidates.length),
    })
  }
  return out
}
