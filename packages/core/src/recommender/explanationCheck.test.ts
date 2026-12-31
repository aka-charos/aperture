import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  buildExplanationCheckRequest,
  explanationFailures,
  explanationHash,
  historyExplainsOrigin,
  isExplanationLabel,
  pickOrigin,
  readExplanationChecks,
  receptionLabel,
  tallyExplanationAgreement,
  type ExplanationCheckInput,
} from './explanationCheck.js'
import type { JudgedTitleFacts } from './evidenceJudgment.js'

const facts = (title: string, extra: Partial<JudgedTitleFacts> = {}): JudgedTitleFacts => ({
  title,
  year: 2020,
  genres: ['Drama'],
  creators: ['Someone'],
  themes: ['grief'],
  synopsis: `${title} synopsis.`,
  ...extra,
})

const input = (over: Partial<ExplanationCheckInput> = {}): ExplanationCheckInput => ({
  mediaType: 'movie',
  explanation: 'Because you watched Deadpool, you will love this.',
  heading: 'contextOnly',
  origin: 'ranked',
  reception: 'highly acclaimed',
  pick: facts('Blade Runner 2049'),
  watched: [facts('Deadpool')],
  ...over,
})

// ------------------------------------------------------------- the request

test('a context-only heading asks all four checks; a reason heading skips the first', () => {
  assert.deepEqual(buildExplanationCheckRequest(input()).checks, [
    'claimsContextAsReason',
    'unsupportedLink',
    'inventedFact',
    'spoiler',
  ])
  const reason = buildExplanationCheckRequest(input({ heading: 'reason' }))
  assert.deepEqual(reason.checks, ['unsupportedLink', 'inventedFact', 'spoiler'])
  assert.equal(reason.questions.claimsContextAsReason, undefined)
})

test('every question is a yes/no where yes is the failure', () => {
  const request = buildExplanationCheckRequest(input())
  for (const id of request.checks) {
    const q = request.questions[id]
    assert.equal(q.type, 'noul')
    assert.ok(q.criteria?.true && q.criteria?.false, `${id} has criteria`)
  }
})

test('the checker is shown what the writer was shown', () => {
  const request = buildExplanationCheckRequest(
    input({
      analysis: 'What it is doing: a meditation on memory.',
      origin: 'statedInterest',
      interestText: 'slow-burn sci-fi',
    })
  )
  const recommended = request.state.recommended as Record<string, unknown>
  assert.equal(recommended.reception, 'highly acclaimed')
  assert.equal(recommended.analysis, 'What it is doing: a meditation on memory.')
  assert.match(String(request.state.pickedBecause), /slow-burn sci-fi/)
  assert.match(String(request.state.watchedTitlesShownAs), /NOT the reason/)
  assert.equal(request.state.explanation, 'Because you watched Deadpool, you will love this.')
})

test('the viewer block and twin titles the writer saw are in the state, so citing them is not invented', () => {
  // The audit's finding: an explanation citing a favourite outside the three
  // evidence titles was otherwise read as an unsupported link.
  const request = buildExplanationCheckRequest(
    input({
      viewer: {
        topGenres: ['Thriller'],
        titles: {
          heading: 'Films they have watched, their favourites first and marked, then those they played most:',
          entries: Array.from({ length: 14 }, (_, i) =>
            i === 0 ? `"Film 1" (2001) (⭐ a favorite of theirs)` : `"Film ${i + 1}" (2001)`
          ),
        },
        tasteProfile: '  Drawn to slow, patient crime stories.  ',
      },
      sharedWithKindredViewer: ['Heat (1995)', ''],
      origin: 'kindredViewer',
    })
  )
  const viewer = request.state.viewer as Record<string, unknown>
  assert.deepEqual(viewer.topGenres, ['Thriller'])
  // The writers list ten, under their own heading, so the checker sees the
  // same ten under it: never the whole list called favourites, which let a
  // false "your favourite X" pass. Only the marked entry is one.
  const own = viewer.ownTitles as { heading: string; titles: string[] }
  assert.equal(own.titles.length, 10)
  assert.match(own.heading, /favourites first and marked/)
  assert.equal(own.titles.filter((t) => t.includes('a favorite of theirs')).length, 1)
  assert.equal(viewer.favourites, undefined)
  assert.equal(viewer.tasteProfile, 'Drawn to slow, patient crime stories.')
  assert.deepEqual(request.state.sharedWithKindredViewer, ['Heat (1995)'])
  assert.match(request.questions.unsupportedLink.instructions, /ownTitles; only entries marked as one are favourites/)
  // The explanation is still the last thing in the state.
  assert.equal(Object.keys(request.state).at(-1), 'explanation')
})

test('an empty viewer block, no twin titles and no status leave the state as it was', () => {
  const request = buildExplanationCheckRequest(
    input({
      viewer: { topGenres: [], titles: { heading: 'Most watched series:', entries: [] }, tasteProfile: null },
      sharedWithKindredViewer: [],
    })
  )
  assert.equal(request.state.viewer, undefined)
  assert.equal(request.state.sharedWithKindredViewer, undefined)
  assert.equal((request.state.recommended as Record<string, unknown>).status, undefined)
})

test('a series carries its status, which the series prompt prints', () => {
  const request = buildExplanationCheckRequest(input({ mediaType: 'series', status: 'Ended' }))
  assert.equal((request.state.recommended as Record<string, unknown>).status, 'Ended')
})

test('the invented-fact question exempts what is about the viewer', () => {
  const q = buildExplanationCheckRequest(input()).questions.inventedFact
  assert.match(q.instructions, /viewer and their taste is not a fact about the title/)
})

// ------------------------------------------------------------- the answers

test('answers are read in full or not at all', () => {
  const checks = ['unsupportedLink', 'inventedFact', 'spoiler'] as const
  assert.deepEqual(
    readExplanationChecks(
      { unsupportedLink: { noul: 0.1 }, inventedFact: { noul: 0.8 }, spoiler: { noul: 0.02 } },
      checks
    ),
    { unsupportedLink: 0.1, inventedFact: 0.8, spoiler: 0.02 }
  )
  assert.equal(readExplanationChecks({ unsupportedLink: { noul: 0.1 } }, checks), null)
  assert.equal(readExplanationChecks(null, checks), null)
})

test('a check fails at the model own boundary, and an unasked check never fails', () => {
  assert.deepEqual(explanationFailures({ unsupportedLink: 0.5, inventedFact: 0.49, spoiler: 0 }), [
    'unsupportedLink',
  ])
  assert.deepEqual(explanationFailures({ claimsContextAsReason: 0.9 }), ['claimsContextAsReason'])
  assert.deepEqual(explanationFailures({}), [])
})

// ---------------------------------------------------------------- context

test('the hash is of the text, so a rewrite is a new item and whitespace is not', () => {
  assert.equal(explanationHash('A good film.'), explanationHash('  A good film.\n'))
  assert.notEqual(explanationHash('A good film.'), explanationHash('A great film.'))
  assert.match(explanationHash('x'), /^[0-9a-f]{40}$/)
})

test('the reception wording matches each writer prompt, which differ', () => {
  assert.equal(receptionLabel('movie', 0.8), 'highly acclaimed')
  assert.equal(receptionLabel('series', 0.8), 'critically acclaimed')
  assert.equal(receptionLabel('movie', 0.6), 'well received')
  assert.equal(receptionLabel('series', null), 'mixed')
})

test('the origin is read from the stored breakdown as the refresh reads it', () => {
  assert.deepEqual(pickOrigin({ interestMatch: { interestText: 'heists' } }), {
    origin: 'statedInterest',
    interestText: 'heists',
    sharedIds: [],
  })
  assert.deepEqual(pickOrigin({ twinMatch: { sharedIds: ['a', 7, 'b'] } }), {
    origin: 'kindredViewer',
    interestText: null,
    sharedIds: ['a', 'b'],
  })
  assert.equal(pickOrigin({ acclaimedMatch: {} }).origin, 'acclaimed')
  assert.equal(pickOrigin({ twinMatch: null }).origin, 'ranked')
  assert.equal(pickOrigin(null).origin, 'ranked')
})

test('the checker allows a history reason exactly where the writer was allowed one', () => {
  // The heading and the author tie the checker assumes must be the writers'
  // (shared/explanationPrompt.ts historyExplainsPick, F-203): a ranked pick,
  // or a twin pick STAMPED as explained under the own-taste lead.
  const ownStanding = { rank: 8, scored: 12451, listSize: 20 }
  const stamped = pickOrigin({ twinMatch: { ownStanding, ownTasteLeads: true } })
  assert.equal(stamped.ownTasteLeads, true)
  assert.equal(historyExplainsOrigin(stamped.origin, stamped.ownTasteLeads), true)
  // Same standing, no stamp: written before the rule, so the twin led and the
  // checker must read it that way (F-144 rule 1).
  const before = pickOrigin({ twinMatch: { ownStanding } })
  assert.equal(before.ownTasteLeads, undefined)
  assert.equal(historyExplainsOrigin(before.origin, before.ownTasteLeads), false)
  // Only a literal true is a stamp.
  assert.equal(pickOrigin({ twinMatch: { ownTasteLeads: 'true' } }).ownTasteLeads, undefined)
  assert.equal(historyExplainsOrigin('ranked', undefined), true)
  // Interest wins over a twin on the same pick, as it does for the writer.
  const both = pickOrigin({
    interestMatch: { interestText: 'heists' },
    twinMatch: { ownStanding, ownTasteLeads: true },
  })
  assert.equal(historyExplainsOrigin(both.origin, both.ownTasteLeads), false)
  for (const origin of ['statedInterest', 'acclaimed'] as const) {
    assert.equal(historyExplainsOrigin(origin, true), false)
  }
})

test('a twin pick the viewer’s own taste placed is not described as picked by the twin', () => {
  const led = buildExplanationCheckRequest(input({ origin: 'kindredViewer', kindredViewerOwnTasteLeads: true }))
  assert.match(String(led.state.pickedBecause), /ranked highly against the viewer’s own taste/)
  assert.match(String(led.state.pickedBecause), /also watched it/)
  const brought = buildExplanationCheckRequest(input({ origin: 'kindredViewer' }))
  assert.equal(brought.state.pickedBecause, 'another viewer whose taste closely overlaps theirs watched it')
})

// ------------------------------------------------------------- agreement

test('flags are compared with accept/reject labels; unsure and unchecked never count', () => {
  const tally = tallyExplanationAgreement([
    { label: 'reject', flagged: true },
    { label: 'accept', flagged: true },
    { label: 'reject', flagged: false },
    { label: 'accept', flagged: false },
    { label: 'accept', flagged: false },
    { label: 'unsure', flagged: true },
    { label: 'reject', flagged: null },
    { label: null, flagged: true },
  ])
  assert.deepEqual(tally, {
    labelled: 7,
    unsure: 1,
    scored: 5,
    flaggedRejected: 1,
    flaggedAccepted: 1,
    passedRejected: 1,
    passedAccepted: 2,
  })
})

test('only the three labels are accepted', () => {
  assert.ok(isExplanationLabel('accept') && isExplanationLabel('reject') && isExplanationLabel('unsure'))
  assert.ok(!isExplanationLabel('yes') && !isExplanationLabel(undefined))
})

test('a twin pick’s standing reaches the checker as a plain fact, before the explanation', () => {
  // The writer is told where the pick ranked on its own; without the same fact
  // the checker reads "it nearly made your list on its own" as invented.
  const request = buildExplanationCheckRequest(
    input({
      origin: 'kindredViewer',
      kindredViewerStanding:
        'On its own score it ranked #26 of 12,451 titles scored, against a list of 20: just outside the list — it nearly made it by itself',
    })
  )
  assert.match(String(request.state.kindredViewerStanding), /#26 of 12,451/)
  assert.equal(Object.keys(request.state).at(-1), 'explanation')
  // No standing, no key.
  assert.equal(buildExplanationCheckRequest(input({})).state.kindredViewerStanding, undefined)
})

test('pickOrigin reads a stored standing off a twin pick, and only a well-formed one', () => {
  const ownStanding = { rank: 26, scored: 12451, listSize: 20 }
  assert.deepEqual(pickOrigin({ twinMatch: { sharedIds: [], ownStanding } }).standing, ownStanding)
  assert.equal(pickOrigin({ twinMatch: { ownStanding: { rank: 0, scored: 1, listSize: 1 } } }).standing, undefined)
  assert.equal(pickOrigin({ twinMatch: {} }).standing, undefined)
  assert.equal(pickOrigin({}).standing, undefined)
})

test('a stated-interest pick reaches the checker with its tags, or as unconfirmed', () => {
  const tagged = buildExplanationCheckRequest(
    input({
      origin: 'statedInterest',
      interestText: 'dark comedy',
      interestEvidence: { strength: 'phrase', matched: ['dark comedy'] },
    })
  )
  assert.match(String(tagged.state.pickedBecause), /"dark comedy" — its genres and keywords include "dark comedy"/)

  const unconfirmed = buildExplanationCheckRequest(
    input({ origin: 'statedInterest', interestText: 'dark comedy', interestEvidence: null })
  )
  assert.match(String(unconfirmed.state.pickedBecause), /nothing in its genres or keywords confirms it is one/)
})

test('pickOrigin reads stored interest evidence, and only a well-formed one', () => {
  assert.deepEqual(
    pickOrigin({ interestMatch: { interestText: 'dark comedy', evidence: { strength: 'phrase', matched: ['dark comedy'] } } })
      .interestEvidence,
    { strength: 'phrase', matched: ['dark comedy'] }
  )
  // An older row: a similarity and no evidence.
  assert.equal(pickOrigin({ interestMatch: { interestText: 'x', weightedSimilarity: 0.61 } }).interestEvidence, undefined)
})

test('a stated-interest pick from before evidence is checked against what its writer was told', () => {
  // Stored with a similarity: its prose was written under "they like X".
  const origin = pickOrigin({ interestMatch: { interestText: 'dark comedy', weightedSimilarity: 0.61 } })
  assert.equal(origin.interestLegacy, true)
  const request = buildExplanationCheckRequest(
    input({ origin: 'statedInterest', interestText: 'dark comedy', interestLegacy: true })
  )
  assert.equal(String(request.state.pickedBecause).endsWith('"dark comedy"'), true)
  assert.doesNotMatch(String(request.state.pickedBecause), /confirms/)
  // A refreshed or new unconfirmed pick has neither evidence nor a similarity.
  assert.equal(pickOrigin({ interestMatch: { interestText: 'x' } }).interestLegacy, undefined)
})

test('a ranked pick with context-only titles is checked against the reason its writer was given (F-210)', () => {
  const hedged = buildExplanationCheckRequest(input({ origin: 'ranked', heading: 'contextOnly' }))
  assert.match(String(hedged.state.pickedBecause), /close match to the viewer’s viewing as a whole/)
  assert.match(String(hedged.state.pickedBecause), /no single watched title is the reason/)
  const reasoned = buildExplanationCheckRequest(input({ origin: 'ranked', heading: 'reason' }))
  assert.equal(reasoned.state.pickedBecause, 'it ranked highly against the viewer’s taste')
})

test('the liked films a pick stands close to are a stated reason, not an invented one (F-236)', () => {
  const closeToWatched = ['"Rififi (1955)"', '"Ghost Dog (1999)"', '6 more']
  const request = buildExplanationCheckRequest(input({ origin: 'ranked', heading: 'contextOnly', closeToWatched }))
  assert.deepEqual(request.state.closeToTheyWatched, closeToWatched)
  assert.match(String(request.state.pickedBecause), /standing close to the titles in closeToTheyWatched/)
  assert.doesNotMatch(String(request.state.pickedBecause), /no single watched title/)
  assert.match(JSON.stringify(request), /closeToTheyWatched ARE a stated reason/)
  // Without one the request is what it was.
  const plain = buildExplanationCheckRequest(input({ origin: 'ranked', heading: 'contextOnly' }))
  assert.equal('closeToTheyWatched' in plain.state, false)
  assert.doesNotMatch(JSON.stringify(plain), /closeToTheyWatched/)
})
