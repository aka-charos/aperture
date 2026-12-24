import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRecapTitle, readingFitsSeason, titleNamesShow, foldTitle } from './titleRules.js'
import { readWatchPage, sliceJsonObject, youtubeVideoId, type VideoFacts } from './watchPage.js'
import {
  checkCandidate,
  chooseRecap,
  orderCandidates,
  precheckTitle,
  seasonIsBarren,
  MIN_RECAP_VIEWS,
  type CheckedRecap,
  type RecapCandidate,
  type SeasonFacts,
} from './choose.js'
import { numberingAgrees, recapCovered, seasonDue, FAILURE_BACKOFF_HOURS } from './due.js'
import { seasonFinishedOn } from './job.js'
import { isRecapReportReason, recapReportNote, RECAP_REPORT_NOTE_MAX } from './reportRules.js'

const covers = (title: string, names: string[] = []) => {
  const v = readRecapTitle(title, names)
  return v.ok ? `${v.reading.covers.from}-${v.reading.covers.to}` : v.reason
}

// Titles below are real: from fastCRW's YouTube search and TMDb's listing (2026-12).
test('reads the season a recap covers', () => {
  assert.equal(covers('Silo RECAP: Season 1', ['Silo']), '1-1')
  assert.equal(covers('Reacher - Season 2 | RECAP', ['Reacher']), '2-2')
  assert.equal(covers('THE BEAR Season 3 Recap | Things To Remeber Before you Watch Season 4', ['The Bear']), '3-3')
  assert.equal(covers('SILO Season 1 Recap | Must Watch Before Season 2 | Series Explained', ['Silo']), '1-1')
  assert.equal(covers('Vikings Valhalla: Season 2 Recap !', ['Vikings: Valhalla']), '2-2')
  assert.equal(covers('Special Ops: Lioness |  Season 1 Recap | All you need to Know', ['Special Ops: Lioness']), '1-1')
  assert.equal(covers('Star Trek Strange New Worlds Season 2 Recap - in Just 10 Minutes!', ['Star Trek: Strange New Worlds']), '2-2')
  assert.equal(covers('All Creatures Great and Small: Season 5 Recap', ['All Creatures Great & Small']), '5-5')
  assert.equal(covers('Season 3 In 29 Minutes - Recap'), '3-3')
  assert.equal(covers('House of Cards Season 5 Explained In 2 Minutes | Netflix'), '5-5')
  assert.equal(covers('Stranger Things 1 Recap'), 'noSeason')
  assert.equal(covers('Shrinking Season One Recap'), '1-1')
})

test('reads ranges, and refuses what it cannot vouch for', () => {
  assert.equal(covers('THE BEAR Season 1-3 Recap | Must Watch Before Season 4 | Series Explained', ['The Bear']), '1-3')
  assert.equal(covers('SILO Season 1 & 2 Recap | Must Watch Before Season 3 | Series Explained', ['Silo']), '1-2')
  assert.equal(covers('Season 1-10 Recap'), '1-10')
  assert.equal(covers('Special Ops: Lioness Seasons 1 & 2 Recap Before Season 3', ['Special Ops: Lioness']), '1-2')
  // "before season 4" after a season 1 recap: something was skipped.
  assert.equal(covers('Season 1 Recap Before Season 4'), 'seasonsUnclear')
  assert.equal(covers('Season 1 and 3 Recap'), 'seasonsUnclear')
  // A channel prefix naming the coming season and the recapped one: a run 5-6, which
  // only fits season 6, where the date rule then catches it.
  assert.equal(covers('Game of Thrones - Season 6: Season 5 Recap - Official HBO UK'), '5-6')
  assert.equal(covers('Alice in Borderland RECAP before Season 3', ['Alice in Borderland']), 'noSeason')
  assert.equal(covers('MAD MEN Full Series Recap | Season 1-7 Ending Explained', ['Mad Men']), '1-7')
  assert.equal(covers('The Entire Story of The Office in 180 Minutes'), 'wholeSeries')
})

test('refuses episodes and other kinds of video', () => {
  assert.equal(covers('Mad Men Recap: Season 6, Episode 13 - In Care Of', ['Mad Men']), 'episode')
  assert.equal(covers('Don Draper Confesses To Hershey - Mad Men Season 6 Finale Recap', ['Mad Men']), 'episode')
  assert.equal(covers('ALL CREATURES GREAT AND SMALL Season 4 Episode 6 Recap | Ending Explained'), 'episode')
  assert.equal(covers('Special Ops: Lioness Season 1 Trailer'), 'notRecap')
  assert.equal(covers('Star Trek: Strange New Worlds Series 2 | Official Trailer | Paramount+'), 'notRecap')
  assert.equal(covers('Why The White Lotus Season 2 Is Perfect'), 'notRecap')
  assert.equal(covers('Domina Season 1 & 2 | Series Review'), 'notRecap')
  assert.equal(covers('Breaking Bad Season 2 Recap Reaction'), 'otherKind')
  // Number words are folded to digits before these patterns run.
  assert.equal(covers('Silo Season 1 Recap - FIRST TIME WATCHING', ['Silo']), 'otherKind')
  assert.equal(covers("Livia & Augustus's story in 'Domina' - Part 1"), 'notRecap')
  // "before the season 3 premiere" is the coming season, not an episode recap.
  assert.equal(covers('Severance Season 2 Recap Before the Season 3 Premiere'), '2-2')
})

test('the show must be there as a name of its own', () => {
  assert.equal(covers('The Summer I Turned Pretty Season 2 Recap: Everything You Need Before Season 3!', ['Summertime']), 'otherShow')
  assert.equal(covers('Paradise RECAP: Season 1', ['Domina']), 'otherShow')
  assert.equal(titleNamesShow('Dark Matter Season 1 Recap', ['Dark']), false)
  assert.equal(titleNamesShow('Dark Season 1 Recap', ['Dark']), true)
  assert.equal(titleNamesShow('Archer 2009 Season 3 Recap', ['Archer (2009)']), true)
  assert.equal(titleNamesShow('What happened in Silo season 1? Full recap', ['Silo']), true)
  assert.equal(titleNamesShow('The Last of Us Season 1 Recap', ['The Last of Us']), true)
  assert.equal(titleNamesShow('Silo — Season 1 Recap | Apple TV', ['Silo']), true)
})

test('a reading fits a season only when it ends at it', () => {
  const r = (from: number, to: number) => ({ covers: { from, to }, before: null })
  assert.equal(readingFitsSeason(r(1, 1), 1), true)
  assert.equal(readingFitsSeason(r(1, 3), 3), true)
  assert.equal(readingFitsSeason(r(1, 3), 2), false)
  assert.equal(readingFitsSeason(r(2, 2), 1), false)
})

test('folding keeps ranges and number words', () => {
  assert.equal(foldTitle('Season 1–3 Recap'), 'season 1 to 3 recap')
  assert.equal(foldTitle('S1-S3'), 's1 to s3')
  assert.equal(foldTitle('Season Two, Part One'), 'season 2 part 1')
})

const page = (player: object) =>
  `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(player)};var meta = {};</script></html>`

const player = (over: Record<string, unknown> = {}) => ({
  playabilityStatus: { status: 'OK', playableInEmbed: true },
  videoDetails: {
    videoId: 'Fkt4PODtHMU',
    title: 'Silo RECAP: Season 1 {with a brace}',
    lengthSeconds: '662',
    channelId: 'UC123',
    author: 'Man of Recaps',
    viewCount: '487421',
    isLiveContent: false,
  },
  microformat: { playerMicroformatRenderer: { publishDate: '2024-11-15T07:00:19-08:00' } },
  captions: {
    playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'en', kind: 'asr' }] },
  },
  ...over,
})

test('reads a watch page', () => {
  const r = readWatchPage(page(player()), 'Fkt4PODtHMU')
  assert.ok(r.ok)
  assert.equal(r.facts.lengthSeconds, 662)
  assert.equal(r.facts.viewCount, 487421)
  assert.equal(r.facts.channelName, 'Man of Recaps')
  assert.equal(r.facts.englishCaptions, 'auto')
  assert.equal(r.facts.embeddable, true)
  assert.equal(r.facts.title, 'Silo RECAP: Season 1 {with a brace}')
})

test('a watch page that does not say is not read as yes', () => {
  assert.deepEqual(readWatchPage('<html>consent</html>', 'Fkt4PODtHMU'), { ok: false, reason: 'noPlayerData' })
  assert.deepEqual(readWatchPage(page(player()), 'AAAAAAAAAAA'), { ok: false, reason: 'otherVideo' })
  const noViews = player()
  delete (noViews.videoDetails as Record<string, unknown>).viewCount
  assert.deepEqual(readWatchPage(page(noViews), 'Fkt4PODtHMU'), { ok: false, reason: 'missingFacts' })
  const noEmbedFlag = readWatchPage(page(player({ playabilityStatus: { status: 'OK' } })), 'Fkt4PODtHMU')
  assert.ok(noEmbedFlag.ok)
  assert.equal(noEmbedFlag.facts.embeddable, false)
  const manual = readWatchPage(
    page(player({ captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'en', kind: 'asr' }, { languageCode: 'en-GB' }] } } })),
    'Fkt4PODtHMU'
  )
  assert.ok(manual.ok)
  assert.equal(manual.facts.englishCaptions, 'manual')
  const none = readWatchPage(page(player({ captions: undefined })), 'Fkt4PODtHMU')
  assert.ok(none.ok)
  assert.equal(none.facts.englishCaptions, 'none')
})

test('slices a JSON object past braces in strings', () => {
  const text = 'x = {"a":"}{","b":{"c":1}};'
  assert.equal(sliceJsonObject(text, 4), '{"a":"}{","b":{"c":1}}')
})

test('youtube ids', () => {
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=Fkt4PODtHMU&pp=ygUT'), 'Fkt4PODtHMU')
  assert.equal(youtubeVideoId('https://youtu.be/Fkt4PODtHMU'), 'Fkt4PODtHMU')
  assert.equal(youtubeVideoId('https://www.youtube.com/playlist?list=PLNPTeeMcff7'), null)
  assert.equal(youtubeVideoId('https://example.com/watch?v=Fkt4PODtHMU'), null)
})

const season: SeasonFacts = { season: 1, finishedOn: '2023-06-30', showNames: ['Silo'] }
const facts = (over: Partial<VideoFacts> = {}): VideoFacts => ({
  videoId: 'Fkt4PODtHMU',
  title: 'Silo RECAP: Season 1',
  channelName: 'Man of Recaps',
  channelId: 'UC1',
  lengthSeconds: 662,
  viewCount: 487421,
  publishedAt: '2024-11-15T07:00:19-08:00',
  live: false,
  playable: true,
  embeddable: true,
  englishCaptions: 'auto',
  ...over,
})
const search: RecapCandidate = { videoId: 'Fkt4PODtHMU', listedTitle: 'Silo RECAP: Season 1', source: 'search' }

test('every rule is a fact about the video', () => {
  assert.equal(checkCandidate(search, facts(), season).ok, true)
  const reason = (f: VideoFacts | null, s = season, c = search) => {
    const r = checkCandidate(c, f, s)
    return r.ok ? 'ok' : r.reason
  }
  assert.equal(reason(null), 'unread')
  assert.equal(reason(facts({ lengthSeconds: 110 })), 'tooShort')
  assert.equal(reason(facts({ lengthSeconds: 5 * 3600 })), 'tooLong')
  assert.equal(reason(facts({ viewCount: MIN_RECAP_VIEWS - 1 })), 'fewViews')
  assert.equal(reason(facts({ embeddable: false })), 'notEmbeddable')
  assert.equal(reason(facts({ playable: false })), 'notPlayable')
  assert.equal(reason(facts({ live: true })), 'live')
  assert.equal(reason(facts({ publishedAt: '2023-05-01T00:00:00Z' })), 'beforeFinale')
  assert.equal(reason(facts(), { ...season, finishedOn: null }), 'seasonUnaired')
  assert.equal(reason(facts({ title: 'Silo RECAP: Season 2' })), 'otherSeason')
  // TMDb's own listing: no view floor, and the show's name need not be in the title.
  const tmdb: RecapCandidate = { videoId: 'x', listedTitle: 'Season 1 Recap', source: 'tmdb' }
  assert.equal(reason(facts({ title: 'Season 1 Recap', viewCount: 10 }), season, tmdb), 'ok')
  assert.equal(reason(facts({ title: 'Season 1 Recap' }), season, search), 'otherShow')
})

test('the Summertime case: a season 1 recap uploaded before season 2 never recaps season 2', () => {
  const s2: SeasonFacts = { season: 2, finishedOn: '2021-06-03', showNames: ['Summertime'] }
  const c: RecapCandidate = { videoId: 'x', listedTitle: 'Summertime  Season 2 - Recap Season 1', source: 'search' }
  const r = checkCandidate(c, facts({ title: c.listedTitle, publishedAt: '2021-05-20T00:00:00Z' }), s2)
  assert.deepEqual(r, { ok: false, reason: 'beforeFinale' })
})

test('the title check runs before any page is read', () => {
  assert.equal(precheckTitle(search, season).ok, true)
  assert.equal(precheckTitle({ ...search, listedTitle: 'Silo Season 2 Recap' }, season).ok, false)
})

test('choosing: one season, then TMDb, then written captions, then arrival order', () => {
  const r = (id: string, from: number, source: 'tmdb' | 'search', captions: VideoFacts['englishCaptions']): CheckedRecap => ({
    facts: facts({ videoId: id, englishCaptions: captions }),
    source,
    covers: { from, to: 3 },
  })
  assert.equal(chooseRecap([r('range', 1, 'tmdb', 'manual'), r('single', 3, 'search', 'none')], 3)?.facts.videoId, 'single')
  assert.equal(chooseRecap([r('a', 3, 'search', 'manual'), r('b', 3, 'tmdb', 'none')], 3)?.facts.videoId, 'b')
  assert.equal(chooseRecap([r('a', 3, 'search', 'auto'), r('b', 3, 'search', 'manual')], 3)?.facts.videoId, 'b')
  assert.equal(chooseRecap([r('a', 3, 'search', 'auto'), r('b', 3, 'search', 'auto')], 3)?.facts.videoId, 'a')
  assert.equal(chooseRecap([], 3), null)
})

test('candidates: TMDb first, each once, reported ones never', () => {
  const c = (id: string, source: 'tmdb' | 'search'): RecapCandidate => ({ videoId: id, listedTitle: id, source })
  const out = orderCandidates([[c('a', 'tmdb')], [c('b', 'search'), c('a', 'search'), c('x', 'search')]], ['x'])
  assert.deepEqual(out.map((o) => `${o.videoId}:${o.source}`), ['a:tmdb', 'b:search'])
})

const DAY = 86_400_000
test('when a season is due', () => {
  const now = Date.parse('2026-12-22T00:00:00Z')
  const iso = (ms: number) => new Date(ms).toISOString()
  assert.equal(seasonDue(null, now), true)
  const base = { checkedAt: iso(now - 10 * DAY), attemptedAt: iso(now - 10 * DAY), nextSeasonAirDate: null }
  assert.equal(seasonDue({ ...base, status: 'found' }, now), false)
  assert.equal(seasonDue({ ...base, status: 'found', checkedAt: iso(now - 31 * DAY), attemptedAt: iso(now - 31 * DAY) }, now), true)
  assert.equal(seasonDue({ ...base, status: 'none' }, now), false)
  assert.equal(seasonDue({ ...base, status: 'none', nextSeasonAirDate: '2027-01-15' }, now), true)
  assert.equal(seasonDue({ status: 'unknown', checkedAt: null, attemptedAt: iso(now - 1 * 3600_000), nextSeasonAirDate: null }, now), false)
  assert.equal(
    seasonDue({ status: 'unknown', checkedAt: null, attemptedAt: iso(now - (FAILURE_BACKOFF_HOURS + 1) * 3600_000), nextSeasonAirDate: null }, now),
    true
  )
  // A failure after an answer backs off too, and keeps the answer.
  assert.equal(seasonDue({ status: 'found', checkedAt: iso(now - 40 * DAY), attemptedAt: iso(now - 3600_000), nextSeasonAirDate: null }, now), false)
  // A recap under an open report waits for the admin, however old; absent means not reported.
  const stale = { ...base, status: 'found' as const, checkedAt: iso(now - 90 * DAY), attemptedAt: iso(now - 90 * DAY) }
  assert.equal(seasonDue({ ...stale, underReport: true }, now), false)
  assert.equal(seasonDue({ ...stale, underReport: false }, now), true)
  assert.equal(seasonDue(stale, now), true)
})

test('what a report may say', () => {
  for (const r of ['wrongSeason', 'wrongShow', 'notRecap', 'unavailable', 'other']) assert.equal(isRecapReportReason(r), true)
  for (const r of ['spoiler', '', null, undefined, 3, 'WrongSeason']) assert.equal(isRecapReportReason(r), false)
  assert.equal(recapReportNote(undefined), null)
  assert.equal(recapReportNote('   \n  '), null)
  assert.equal(recapReportNote('  it is   season\n2 '), 'it is season 2')
  assert.equal(recapReportNote('x'.repeat(RECAP_REPORT_NOTE_MAX + 50))?.length, RECAP_REPORT_NOTE_MAX)
})

test('the spoiler cover never hides, only covers', () => {
  assert.equal(recapCovered(2, null, null), true)
  assert.equal(recapCovered(2, 1, null), true)
  assert.equal(recapCovered(2, 2, null), false)
  assert.equal(recapCovered(2, 3, null), false)
  assert.equal(recapCovered(2, null, 2), false)
  assert.equal(recapCovered(3, null, 2), true)
})

test('a season is finished on its last aired episode', () => {
  assert.equal(seasonFinishedOn({ air_date: '2023-05-05', episodes: [{ air_date: '2023-05-05' }, { air_date: '2023-06-30' }, { air_date: null }] }), '2023-06-30')
  assert.equal(seasonFinishedOn({ air_date: '2023-05-05', episodes: [] }), '2023-05-05')
  assert.equal(seasonFinishedOn({ air_date: null }), null)
})

test('a recap is drawn only where the library numbers seasons as TMDb does', () => {
  const tmdb = new Map([[1, 10], [2, 10], [3, 8]])
  const agrees = (held: [number, number][], season = 2, last: number | null = 4) =>
    numberingAgrees({ season, heldEpisodes: new Map(held), tmdbEpisodeCounts: tmdb, tmdbLastSeason: last })
  assert.equal(agrees([[1, 10], [2, 10]]), true)
  // Fewer held than TMDb lists is a gap, not another numbering.
  assert.equal(agrees([[1, 4], [2, 9]]), true)
  // A library season past TMDb's last: absolute or split numbering.
  assert.equal(agrees([[1, 10], [2, 10], [5, 6]]), false)
  // A library season fuller than TMDb's: seasons merged differently.
  assert.equal(agrees([[1, 20], [2, 10]]), false)
  // Specials don't count.
  assert.equal(agrees([[0, 40], [1, 10], [2, 10]]), true)
  // TMDb's count for the season, or its last season, unknown: can't vouch.
  assert.equal(agrees([[1, 10]], 4), false)
  assert.equal(agrees([[1, 10]], 2, null), false)
})

// Counts from the first real run (2026-12-24): The Brokenwood Mysteries has
// no season recaps on YouTube, only episodes, marathons and compilations.
test('a season is barren only when every candidate is not a season recap of the show', () => {
  assert.equal(seasonIsBarren(null, { notRecap: 10 }, 10), true) // Brokenwood S3
  assert.equal(seasonIsBarren(null, { episode: 1, notRecap: 9 }, 10), true) // Brokenwood S11
  assert.equal(seasonIsBarren(null, { notRecap: 7, otherKind: 2, episode: 1 }, 10), true) // The Lowdown S1
  assert.equal(seasonIsBarren(null, { notRecap: 9, otherShow: 1 }, 10), true)
  // A recap of the show exists, just not one that fits or passes.
  assert.equal(seasonIsBarren(null, { notRecap: 9, otherSeason: 1 }, 10), false)
  assert.equal(seasonIsBarren(null, { notRecap: 9, noSeason: 1 }, 10), false)
  assert.equal(seasonIsBarren(null, { notRecap: 9, tooShort: 1 }, 10), false)
  assert.equal(seasonIsBarren(null, { notRecap: 9, unread: 1 }, 10), false)
  // Candidates left unchecked (plausible titles past the page-read cap).
  assert.equal(seasonIsBarren(null, { notRecap: 2 }, 10), false)
  assert.equal(seasonIsBarren(null, {}, 0), false)
  // A season that found one is never barren, whatever else was refused.
  const found: CheckedRecap = { facts: facts({ videoId: 'x' }), source: 'search', covers: { from: 3, to: 3 } }
  assert.equal(seasonIsBarren(found, { notRecap: 9 }, 10), false)
})
