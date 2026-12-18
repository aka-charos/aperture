import assert from 'node:assert/strict'
import { test } from 'node:test'

import { budgetSources } from './budget.js'
import { keepOnePerDomain } from './duplicateSources.js'
import {
  INTERVIEW_TERM,
  budgetInterviewsLast,
  buildInterviewQuery,
  hostsSeenTwice,
  keepOnePerDomainPerSearch,
  pageLabel,
} from './interviewSearch.js'
import { buildAnalysisQuery, type AnalysisSource, type AnalysisSubject } from './prompt.js'

function subject(overrides: Partial<AnalysisSubject> = {}): AnalysisSubject {
  return {
    mediaType: 'movie',
    title: 'Backrooms',
    originalTitle: null,
    year: 2026,
    reception: {},
    ...overrides,
  }
}

test('the interview query is the measured one: title, year, film, interview, no YouTube', () => {
  assert.equal(INTERVIEW_TERM, 'interview')
  assert.equal(buildInterviewQuery(subject()), 'Backrooms 2026 film interview -site:youtube.com')
})

/**
 * ONE BUILDER FOR BOTH, so they cannot drift: a film searched under its
 * original title for reviews is searched under it for interviews too, and a
 * series is a "TV series" in both.
 */
test('the interview query differs from the general query only after the title part', () => {
  for (const s of [
    subject(),
    subject({ title: 'Sentimental Value', originalTitle: 'Affeksjonsverdi', year: 2025 }),
    subject({ mediaType: 'series', title: 'Only Murders in the Building', year: 2021 }),
    subject({ year: null }),
  ]) {
    const general = buildAnalysisQuery(s)
    const interview = buildInterviewQuery(s)
    assert.equal(interview, general.replace(/ review$/, ' interview -site:youtube.com'), general)
  }
  assert.ok(
    buildInterviewQuery(subject({ mediaType: 'series', title: 'Severance', year: 2022 })).includes(
      'TV series interview -site:youtube.com'
    )
  )
})

type Page = { domain: string; title: string; interview?: boolean }
const page = (domain: string, title: string, interview?: boolean): Page =>
  interview ? { domain, title, interview: true } : { domain, title }

/**
 * The case that made the rule necessary, from the measured Backrooms and The
 * Drama retrievals: IndieWire and the Guardian each had a review in the first
 * two searches and an interview in the third, and the plain one-per-host rule
 * would have cut both interviews.
 */
test('an interview survives beside a review from the same host', () => {
  const pages = [
    page('indiewire.com', 'Backrooms review'),
    page('theguardian.com', 'Backrooms review'),
    page('theatlantic.com', 'The Backrooms director found hell in empty hallways', true),
    page('indiewire.com', 'Kane Parsons on choosing Backrooms', true),
    page('theguardian.com', 'How Backrooms upended the horror movie', true),
  ]
  const { kept, dropped } = keepOnePerDomainPerSearch(pages)
  assert.deepEqual(kept, pages, 'all five are kept, in their order')
  assert.deepEqual(dropped, [])
  assert.equal(keepOnePerDomain(pages).kept.length, 3, 'the plain rule would have kept three')
})

test('within each search the rule is unchanged: the first page of a host wins', () => {
  const pages = [
    page('rogerebert.com', 'Review'),
    page('rogerebert.com', 'Another review'),
    page('theplaylist.net', 'Kane Parsons on lore bloat', true),
    page('theplaylist.net', 'Chiwetel Ejiofor on the torment', true),
  ]
  const { kept, dropped } = keepOnePerDomainPerSearch(pages)
  assert.deepEqual(
    kept.map((p) => p.title),
    ['Review', 'Kane Parsons on lore bloat']
  )
  assert.deepEqual(dropped, [{ domain: 'rogerebert.com' }, { domain: 'theplaylist.net' }])
})

/**
 * WITH THE SEARCH OFF NOTHING CHANGES: no page carries the mark, and the
 * result is exactly `keepOnePerDomain`'s, order and drops included.
 */
test('without interview pages it is exactly keepOnePerDomain', () => {
  const pages = [
    page('a.com', '1'),
    page('www.b.com', '2'),
    page('a.com', '3'),
    page('b.com', '4'),
    page('c.com', '5'),
  ]
  assert.deepEqual(keepOnePerDomainPerSearch(pages), keepOnePerDomain(pages))
})

const doc = (domain: string, chars: number, interview?: boolean): AnalysisSource => ({
  title: `${domain} page`,
  domain,
  text: 'word '.repeat(Math.ceil(chars / 5)).slice(0, chars),
  ...(interview ? { interview: true } : {}),
})
const total = (docs: AnalysisSource[]) => docs.reduce((sum, d) => sum + d.text.length, 0)

/**
 * F-124's rule: more documents at smaller slices cut material the writer
 * reaches. Where the budget binds, the reviews must read exactly as they did
 * before the interview search existed, and the interviews get nothing.
 */
test('under a binding budget the reviews are budgeted as before and interviews get nothing', () => {
  const reviews = [doc('a.com', 9000), doc('b.com', 9000), doc('c.com', 9000)]
  const interviews = [doc('x.com', 12000, true), doc('y.com', 12000, true)]
  const out = budgetInterviewsLast([...reviews, ...interviews], { budget: 16000 })
  assert.deepEqual(out, budgetSources(reviews, { budget: 16000 }))
  assert.ok(out.every((d) => d.interview !== true))
})

test('interviews divide only what the reviews leave', () => {
  const reviews = [doc('a.com', 5000), doc('b.com', 5000)]
  const interviews = [doc('x.com', 20000, true), doc('y.com', 20000, true)]
  const out = budgetInterviewsLast([...reviews, ...interviews], { budget: 30000 })
  assert.deepEqual(out.slice(0, 2), reviews, 'the reviews arrive whole')
  assert.equal(out.length, 4)
  assert.ok(total(out) <= 30000, 'the budget still holds')
  assert.ok(out.slice(2).every((d) => d.interview === true && d.text.length >= 600))
})

test('a roomy budget keeps everything whole, interviews last', () => {
  const pages = [doc('a.com', 4000), doc('x.com', 6000, true)]
  assert.deepEqual(budgetInterviewsLast(pages, { budget: 150000 }), pages)
})

test('a remainder under the minimum slice is not offered as a fragment', () => {
  const reviews = [doc('a.com', 15700)]
  const out = budgetInterviewsLast([...reviews, doc('x.com', 9000, true)], { budget: 16000 })
  assert.deepEqual(out, reviews, '300 characters left is no interview')
})

test('with no interview pages it is exactly budgetSources', () => {
  const pages = [doc('a.com', 9000), doc('b.com', 9000), doc('c.com', 9000)]
  assert.deepEqual(budgetInterviewsLast(pages, { budget: 16000 }), budgetSources(pages, { budget: 16000 }))
})

test('a host seen twice is named with its title, every other host by domain alone', () => {
  const pages = [
    { domain: 'indiewire.com', title: "'Backrooms' Review: Kane Parsons Delivers Freaky Liminal Horror" },
    { domain: 'www.IndieWire.com', title: 'Kane Parsons on Choosing Backrooms and A24 Over College' },
    { domain: 'theatlantic.com', title: 'The Backrooms Director Found Hell in Empty Hallways' },
  ]
  const twice = hostsSeenTwice(pages)
  assert.deepEqual([...twice], ['indiewire.com'])
  assert.equal(pageLabel(pages[2], twice), 'theatlantic.com')
  assert.equal(
    pageLabel(pages[1], twice),
    'www.IndieWire.com "Kane Parsons on Choosing Backrooms and A24 Over Co…"'
  )
  assert.equal(pageLabel({ domain: 'indiewire.com' }, twice), 'indiewire.com', 'no title, no label')
})
