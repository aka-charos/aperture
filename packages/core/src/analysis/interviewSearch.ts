/**
 * A third search, for what the people who made the work said about it.
 *
 * WHY. The making question asks first for what a maker SAID they were trying
 * to do, and the two searches before this one cannot find that on purpose: the
 * general search ends in `RETRIEVAL_TERM` ("review", one word, because every
 * other word tried pulled in generated analysis pages) and the curated search
 * asks critics' publications. Both bring back criticism. A maker's own words
 * reach the prompt only when a review happens to quote them, or when an older
 * work has an encyclopedia page or a Criterion essay that does.
 *
 * MEASURED on the first titles Qwen4 wrote with version 19, 2026-12-18:
 *
 *   Backrooms (2026)            12 sources, every one a review. The making
 *                               paragraph had one line of what the director
 *                               said and filled the rest with production
 *                               facts, and the operator called it useless.
 *   Fanny and Alexander (1983)  Criterion and Wikipedia among its 8, both
 *                               quoting Bergman and his working journal. The
 *                               best making paragraph of the three.
 *
 * The same title, year and "film" with `INTERVIEW_TERM` in place of "review",
 * asked of the same CRW: Backrooms came back with seven interviews with its
 * director in eight results (The Atlantic, Variety, IndieWire, The Playlist,
 * the Guardian twice, W Magazine) and a YouTube page; The Drama with two (an
 * editing making-of and two of its actors) among reviews and news; Fanny and
 * Alexander with Wikipedia, JSTOR and video, so an old, well-documented film
 * gains little and loses nothing. The decision model, asked about those pages
 * through `filterSourcesByJudgment`, kept every written interview at 0.88 to
 * 1.00 and dropped the two video pages at 0.00 and 0.01. Video pages are now
 * left out of the query itself - see {@link INTERVIEW_EXCLUDED_SITES}.
 *
 * IT IS PURELY ADDITIVE, on the curated search's contract (./curatedSearch.ts):
 * the general and criticism searches keep everything they found, this one's
 * hits are appended after them, and `CrwConfig.interviewMaxResults` is its own
 * number, 0 meaning the search is not made. What bounds the prompt is still
 * `sourceBudgetChars`.
 *
 * THE MAKER'S WORDS STILL NEED THE ATTRIBUTION RULE. An interview with an actor
 * is a page in which the actor speaks, and the making question already says
 * whoever is asked is whoever speaks (version 18's fix, after a Jessica Harper
 * remark in an email interview was given to Daria Nicolodi). This search makes
 * that rule matter more often; it does not change it.
 *
 * PURE AND DB-FREE, like the modules around it.
 */
import { buildSearchQuery, type AnalysisSource, type AnalysisSubject } from './prompt.js'
import { keepOnePerDomain } from './duplicateSources.js'
import { budgetSources, type BudgetOptions } from './budget.js'
import { MIN_SUBSTANTIVE_SOURCE_CHARS } from './sourceFloor.js'

/**
 * The word that asks for interviews, in the place `RETRIEVAL_TERM` holds in the
 * general query.
 *
 * ONE WORD, for the general query's reason: every word added is another chance
 * to name a content farm's headings. "interview" is also what the publications
 * that run them put in their headlines and URLs, which is why it finds them.
 */
export const INTERVIEW_TERM = 'interview'

/**
 * Left out of the interview query by a `-site:` operator.
 *
 * MEASURED, the one host here: on the first trial in the live retrieval,
 * Backrooms' four interview results were The Atlantic, The Playlist and TWO
 * YouTube pages, and a video page is the shape the decision model is told to
 * drop (it did, at 0.00) and that no free filter catches - so half the search
 * was spent on pages that could never reach the prompt. The same query with
 * `-site:youtube.com` returned eight written interviews in eight results.
 * Only YouTube, because only YouTube was measured taking slots; a longer
 * blocklist would be guessing.
 */
export const INTERVIEW_EXCLUDED_SITES: readonly string[] = ['youtube.com']

/**
 * The interview query: title, original title when it differs, year, "film" or
 * "TV series", then {@link INTERVIEW_TERM} and the exclusions.
 *
 * Built by the SAME function as the general query, so the two cannot disagree
 * about whether to carry an original title or which noun to use - the
 * curated search gets that guarantee by building on `queryText`, and this one
 * gets it by sharing the builder.
 */
export function buildInterviewQuery(subject: AnalysisSubject): string {
  const excluded = INTERVIEW_EXCLUDED_SITES.map((site) => ` -site:${site}`).join('')
  return `${buildSearchQuery(subject, INTERVIEW_TERM)}${excluded}`
}

/** Anything with a domain that may have come from the interview search. */
export interface InterviewMarkable {
  domain: string
  interview?: boolean
}

/**
 * One page per host, counted separately for the interview search.
 *
 * `keepOnePerDomain` exists because two pages from one host were one voice
 * taking two slots. An interview is not a second review: IndieWire's interview
 * with a director and IndieWire's review of the film are different kinds of
 * document, and on the measured retrieval above the plain rule would have cut
 * the IndieWire and Guardian interviews for arriving after those papers'
 * reviews - the very pages this search exists to bring.
 *
 * So the rule holds INSIDE each group: at most one page per host among the
 * general and criticism results, as before, and at most one per host among
 * the interview results. A host can therefore reach the prompt twice, once
 * from each group, and no more.
 *
 * Order is preserved, and the first of each host within a group is the one
 * kept, because the order is relevance order (see `keepOnePerDomain`).
 */
export function keepOnePerDomainPerSearch<T extends InterviewMarkable>(
  sources: readonly T[]
): { kept: T[]; dropped: { domain: string }[] } {
  const others = keepOnePerDomain(sources.filter((source) => source.interview !== true))
  const interviews = keepOnePerDomain(sources.filter((source) => source.interview === true))
  const survivors = new Set<T>([...others.kept, ...interviews.kept])
  return {
    kept: sources.filter((source) => survivors.has(source)),
    dropped: [...others.dropped, ...interviews.dropped],
  }
}

/**
 * The hosts that appear more than once in a list of pages.
 *
 * Until the interview search a host reached the prompt at most once, so logs
 * and the bench report named a page by its domain alone. Now a review and an
 * interview can share one, and "indiewire.com 0.98" beside "indiewire.com 0.41"
 * says nothing about which page scored what. Callers add the page's title for
 * these hosts only, so every other line reads as it did.
 */
export function hostsSeenTwice(pages: readonly { domain: string }[]): Set<string> {
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const page of pages) {
    const host = page.domain.trim().toLowerCase().replace(/^www\./, '')
    if (seen.has(host)) twice.add(host)
    seen.add(host)
  }
  return twice
}

/** `domain`, plus the page's title when its host appears twice in the list. */
export function pageLabel(
  page: { domain: string; title?: string },
  twice: ReadonlySet<string>
): string {
  const host = page.domain.trim().toLowerCase().replace(/^www\./, '')
  if (!twice.has(host) || !page.title) return page.domain
  const title = page.title.length > 50 ? `${page.title.slice(0, 50).trimEnd()}…` : page.title
  return `${page.domain} "${title}"`
}

/**
 * The character budget, with interview pages served LAST from what is left.
 *
 * THE RULE IT KEEPS: F-124 measured that the writer's material sits 35 to 68%
 * into a document, so "more documents at smaller slices would cut material the
 * model demonstrably reaches". Water-filling the interviews in with the rest
 * would do exactly that wherever the budget binds: at the shipped 16,000
 * characters two long interviews would shorten every review by about a
 * quarter. So the other pages are budgeted first, exactly as they were before
 * the interview search existed, and the interviews divide only the remainder.
 * Where the budget is roomy (the live install reads up to 150,000 characters)
 * they arrive whole; where it is tight they are left out, never the reviews.
 *
 * A remainder under `minSlice` is not offered at all: `budgetSources` keeps at
 * least one page however small the budget, and a 300-character interview
 * fragment would read as a document to the floor and as noise to the writer.
 *
 * Retrieval appends interview pages after every other page, and every filter
 * keeps order, so the result - the others, then the interviews - is still the
 * relevance order.
 */
export function budgetInterviewsLast(
  sources: AnalysisSource[],
  options: BudgetOptions
): AnalysisSource[] {
  const others = sources.filter((source) => source.interview !== true)
  const interviews = sources.filter((source) => source.interview === true)
  const first = budgetSources(others, options)
  if (interviews.length === 0) return first
  const minSlice = options.minSlice ?? MIN_SUBSTANTIVE_SOURCE_CHARS
  const used = first.reduce((sum, source) => sum + source.text.length, 0)
  const left = Math.max(0, Math.trunc(options.budget) - used)
  const second = left >= minSlice ? budgetSources(interviews, { ...options, budget: left }) : []
  return [...first, ...second]
}
