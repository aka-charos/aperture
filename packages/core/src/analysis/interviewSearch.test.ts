import assert from 'node:assert/strict'
import { test } from 'node:test'

import { keepOnePerDomain } from './duplicateSources.js'
import {
  INTERVIEW_TERM,
  buildInterviewQuery,
  keepOnePerDomainPerSearch,
} from './interviewSearch.js'
import { buildAnalysisQuery, type AnalysisSubject } from './prompt.js'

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
