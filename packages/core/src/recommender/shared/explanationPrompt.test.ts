/**
 * The prompt budget helper.
 *
 * `clip` is small, but it is the thing standing between a synopsis and a model
 * that has been told not to invent: a summary that *looks* cut off is an
 * invitation to continue it, which is exactly what the surrounding change is
 * trying to stop.
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  clip,
  noveltyForExplanation,
  noveltyPromptEntry,
  PICK_PLOT_CHARS,
  EVIDENCE_PLOT_CHARS,
  buildEvidenceRules,
  buildTasteFactRule,
  contextOnlyReasonLine,
  receptionLabel,
  CONTEXT_ONLY_REASON_LABEL,
  formatWatchlistLine,
  formatAuthorLine,
  formatLikedLine,
  likedTieTexts,
  authorTieTexts,
  AUTHOR_TITLES_SHOWN,
  MOVIE_NOUNS,
  SERIES_NOUNS,
  WATCHLIST_LABEL,
  WATCHLIST_SHOWN,
} from './explanationPrompt.js'
import { noveltyCounted } from './scoring.js'

describe('clip', () => {
  test('leaves a short text exactly as written', () => {
    // No ellipsis, because nothing was removed. The generators previously
    // appended '...' unconditionally, so a complete two-sentence synopsis was
    // handed over looking as though it trailed off.
    const text = 'A fixer for a Seoul crime family discovers his employer is his father.'
    assert.equal(clip(text, 200), text)
  })

  test('trims whitespace rather than counting it toward the budget', () => {
    assert.equal(clip('   spaced out   ', 50), 'spaced out')
  })

  test('an empty or missing overview is null, not an empty string', () => {
    // The callers branch on null to omit the line entirely; '' would render as
    // a dangling colon.
    assert.equal(clip(null, 100), null)
    assert.equal(clip(undefined, 100), null)
    assert.equal(clip('', 100), null)
    assert.equal(clip('   ', 100), null)
  })

  test('cuts on a word boundary and marks the cut', () => {
    const text = 'one two three four five six seven eight nine ten eleven twelve'
    const result = clip(text, 20)!

    assert.ok(result.endsWith('…'))
    assert.ok(result.length <= 21)
    // The last kept token is whole.
    assert.ok(text.startsWith(result.slice(0, -1)))
    assert.ok(!result.slice(0, -1).endsWith(' '))
  })

  test('does not strand most of the budget when there is no nearby space', () => {
    // A long unbroken token — a URL, a run-on caption — must not collapse the
    // output to a couple of characters just because the only space is early.
    const text = `a ${'x'.repeat(200)}`
    const result = clip(text, 50)!

    assert.ok(result.length >= 45, `expected a full-ish clip, got ${result.length}`)
  })

  test('no trailing punctuation is left hanging before the ellipsis', () => {
    const result = clip('Berlin, 1929, and the vice squad, overwhelmed, gives up entirely', 15)!

    assert.ok(!/[\s,;:]…$/.test(result), result)
  })

  test('the two budgets stay ordered, and a pick outweighs its evidence', () => {
    // Three evidence synopses ride along with every pick. At parity the films
    // being explained would be outweighed by the films they are compared to.
    assert.ok(EVIDENCE_PLOT_CHARS < PICK_PLOT_CHARS)
    assert.ok(EVIDENCE_PLOT_CHARS * 3 <= PICK_PLOT_CHARS * 1.2)
  })
})

describe('the watchlist line (F-201)', () => {
  test('is absent, rule and all, when there is no watchlist', () => {
    assert.equal(formatWatchlistLine([], MOVIE_NOUNS), null)
    assert.doesNotMatch(buildEvidenceRules(MOVIE_NOUNS), new RegExp(WATCHLIST_LABEL))
  })

  test('carries its rule and never more than it shows', () => {
    const titles = Array.from({ length: WATCHLIST_SHOWN + 3 }, (_, i) => ({ title: `Film ${i}`, year: 2000 + i }))
    const line = formatWatchlistLine(titles, MOVIE_NOUNS)!
    assert.ok(line.startsWith(`${WATCHLIST_LABEL}: "Film 0" (2000)`))
    assert.match(line, /has NOT watched/)
    assert.match(line, /never say or imply they watched, enjoyed, loved or rewatched one/)
    assert.ok(line.includes(`"Film ${WATCHLIST_SHOWN - 1}"`))
    assert.ok(!line.includes(`"Film ${WATCHLIST_SHOWN}"`))
  })
})

describe('the author line', () => {
  const titles = new Map([
    ['a', 'Moonrise Kingdom (2012)'],
    ['b', 'Isle of Dogs (2018)'],
    ['c', 'The French Dispatch (2021)'],
    ['d', 'Fantastic Mr. Fox (2009)'],
  ])
  const wes = { name: 'Wes Anderson', titleIds: ['a', 'b', 'c', 'd'], liked: 5 }

  test('names the person and a few watched titles, and counts the rest', () => {
    const [text] = authorTieTexts([wes], titles)
    assert.equal(
      text,
      'Wes Anderson (they watched "Moonrise Kingdom (2012)", "Isle of Dogs (2018)", "The French Dispatch (2021)" and 2 more)'
    )
    assert.equal(AUTHOR_TITLES_SHOWN, 3)
  })

  test('is a director line for films and a creator line for shows, with its rule', () => {
    const film = formatAuthorLine([wes], titles, MOVIE_NOUNS, 'director')!
    assert.match(film, /Same director as movies they keep coming back to: Wes Anderson/)
    assert.match(film, /Do not say they loved or rewatched them/)
    assert.match(formatAuthorLine([wes], titles, SERIES_NOUNS, 'creator')!, /^ {3}Same creator as series/)
  })

  test('is absent without a tie or without a title that resolves', () => {
    assert.equal(formatAuthorLine(undefined, titles, MOVIE_NOUNS, 'director'), null)
    assert.equal(formatAuthorLine([{ name: 'X', titleIds: ['zz'], liked: 1 }], titles, MOVIE_NOUNS, 'director'), null)
  })
})

describe('novelty in the explanation', () => {
  const off = { similarityWeight: 0.6, noveltyWeight: 0, ratingWeight: 0.3 }

  test('a run that gave novelty no share hands the writer none', () => {
    // Movies run with novelty off (F-205): "expands taste" would be a reason
    // the score never read.
    assert.equal(noveltyForExplanation(0.9, off), null)
    assert.equal(noveltyPromptEntry(noveltyForExplanation(0.9, off)), '')
  })

  test('a weighted run keeps the score and the entry', () => {
    assert.equal(noveltyForExplanation(0.9, { ...off, noveltyWeight: 0.12 }), 0.9)
    assert.equal(noveltyPromptEntry(0.9), 'Novelty: expands taste | ')
    assert.equal(noveltyPromptEntry(0.2), 'Novelty: familiar | ')
  })

  test('a run that recorded no weights keeps the old behaviour', () => {
    // Absent is not zero: runs older than 0147 stored no weights.
    assert.equal(noveltyForExplanation(0.4, null), 0.4)
    assert.equal(noveltyForExplanation(0.4, undefined), 0.4)
    assert.equal(noveltyForExplanation(0.4, { ...off, noveltyWeight: null }), 0.4)
  })
})

describe('whether novelty counted in a run', () => {
  test('all three weights at zero average the terms, so novelty counts', () => {
    assert.equal(noveltyCounted({ similarityWeight: 0, noveltyWeight: 0, ratingWeight: 0 }), true)
  })

  test('a weight too small to survive the run row counts as none, in memory too', () => {
    // NUMERIC(6,4): the rewrite reads 0.0000, so the run itself must decide alike.
    const tiny = { similarityWeight: 0.6, noveltyWeight: 0.00004, ratingWeight: 0.3 }
    assert.equal(noveltyCounted(tiny), false)
    assert.equal(noveltyCounted({ ...tiny, noveltyWeight: 0.00006 }), true)
  })

  test('the stored row, read back as numbers, decides the same', () => {
    assert.equal(noveltyCounted({ similarityWeight: 0.7, noveltyWeight: 0, ratingWeight: 0.3 }), false)
    assert.equal(noveltyCounted({ similarityWeight: 0.7, noveltyWeight: 0.0812, ratingWeight: 0.3 }), true)
  })
})

describe('formatLikedLine (F-236)', () => {
  const titles = new Map([
    ['r', 'Rififi (1955)'],
    ['g', 'Ghost Dog (1999)'],
    ['s', 'Le Cercle Rouge (1970)'],
    ['t', 'Thief (1981)'],
  ])

  test('names three watched films, counts the rest, and claims only that they were watched', () => {
    const line = formatLikedLine({ titleIds: ['r', 'g', 's', 't'], count: 9 }, titles, MOVIE_NOUNS)!
    assert.match(line, /^ {3}Among the closest to "Rififi \(1955\)", "Ghost Dog \(1999\)", "Le Cercle Rouge \(1970\)", 6 more, which they watched\n/)
    assert.match(line, /Do not say they loved or rewatched them/)
    assert.match(line, /only where the data given here shows it/)
  })

  test('no line when no film can be named, so the block and its reuse fingerprint stay as they were', () => {
    assert.equal(formatLikedLine(null, titles, MOVIE_NOUNS), null)
    assert.equal(formatLikedLine({ titleIds: [], count: 4 }, titles, MOVIE_NOUNS), null)
    assert.equal(formatLikedLine({ titleIds: ['gone'], count: 1 }, titles, MOVIE_NOUNS), null)
  })

  test('a count is printed only past the films named', () => {
    assert.deepEqual(likedTieTexts({ titleIds: ['r', 'g'], count: 2 }, titles), ['"Rififi (1955)"', '"Ghost Dog (1999)"'])
  })
})

describe('contextOnlyReasonLine (F-210)', () => {
  const plain = { reception: 'mixed', authorRole: null }

  test('a ranked pick whose evidence is not a reason gets the true one', () => {
    const line = contextOnlyReasonLine({}, MOVIE_NOUNS, false, plain)
    assert.match(line, new RegExp(CONTEXT_ONLY_REASON_LABEL))
    assert.match(line, /close match to their viewing as a whole/)
    assert.match(line, /no single movie in their history is the reason/)
    assert.match(line, /Never present a title listed below as the reason/)
    assert.doesNotMatch(line, /and it is/, 'reception only when the block says better than mixed')
  })

  test('repeats the block reception word, and names a maker tie', () => {
    const line = contextOnlyReasonLine({}, SERIES_NOUNS, false, { reception: receptionLabel('series', 0.8), authorRole: 'creator' })
    assert.match(line, /and it is critically acclaimed/)
    assert.match(contextOnlyReasonLine({}, MOVIE_NOUNS, false, { reception: receptionLabel('movie', 0.6), authorRole: null }), /and it is well received/)
    assert.match(line, /"Same creator as" line above is a real tie/)
    assert.match(line, /no single show/)
  })

  test('close to films they watched: those are the reason, and it no longer says that no film is', () => {
    const line = contextOnlyReasonLine({}, MOVIE_NOUNS, false, { ...plain, closeToWatched: true })
    assert.match(line, /standing close to the movies its "Among the closest to" line names: give those as the reason/)
    assert.doesNotMatch(line, /no single movie/)
    assert.match(line, /Never present any other title listed below as the reason/)
    assert.equal(contextOnlyReasonLine({}, MOVIE_NOUNS, true, { ...plain, closeToWatched: true }), '')
  })

  test('nothing for a pick whose evidence is a reason, or a reserved slot with its own marker', () => {
    // '' keeps those blocks, and their reuse fingerprints, byte-identical.
    assert.equal(contextOnlyReasonLine({}, MOVIE_NOUNS, true, plain), '')
    assert.equal(contextOnlyReasonLine({ fromAcclaimed: true }, MOVIE_NOUNS, false, plain), '')
    assert.equal(contextOnlyReasonLine({ interestText: 'heists' }, MOVIE_NOUNS, false, plain), '')
    assert.equal(contextOnlyReasonLine({ fromTasteTwin: true }, MOVIE_NOUNS, false, plain), '')
  })

  test("a twin pick led by the viewer's own taste keeps only its kindred-viewer marker", () => {
    // That marker already says what leads; a second lead instruction would compete.
    const slot = { fromTasteTwin: true, ownStanding: { rank: 30, scored: 4000, listSize: 25 } }
    assert.equal(contextOnlyReasonLine(slot, MOVIE_NOUNS, false, plain), '')
  })

  test('the evidence rule points the writer at the line', () => {
    assert.match(buildEvidenceRules(MOVIE_NOUNS), new RegExp(`"${CONTEXT_ONLY_REASON_LABEL}" line`))
  })
})

describe('buildTasteFactRule (F-210)', () => {
  test('a taste statement must name the quality of the pick it refers to, or go', () => {
    const rule = buildTasteFactRule(SERIES_NOUNS)
    assert.match(rule, /must name the quality of this show it refers to/)
    assert.match(rule, /leave the statement out/)
    assert.match(rule, /network/, 'the series prompt asks for the network a viewer enjoys')
  })
})
