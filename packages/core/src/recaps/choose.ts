/**
 * Which candidate becomes a season's recap, if any. Pure, pinned by
 * recaps.test.ts.
 *
 * Every rule is a fact about the video, checked against a fact about the
 * season; a video that fails one, or whose facts could not be read, is out.
 * Nothing here ranks by popularity: views are a floor (as vote counts are a
 * gate and never a score elsewhere), so a better recap with fewer views is
 * not beaten by an older one with more.
 */
import { readRecapTitle, readingFitsSeason, type TitleRefusal } from './titleRules.js'
import type { EnglishCaptions, VideoFacts } from './watchPage.js'

/** Shorter is a clip or a short; longer is a supercut or a stream. */
export const MIN_RECAP_SECONDS = 150
export const MAX_RECAP_SECONDS = 45 * 60
/** A floor against near-empty uploads; TMDb-listed videos are exempt (an official upload can be new). */
export const MIN_RECAP_VIEWS = 5000
/**
 * A recap of season N is made once N has finished airing. Slack for a recap
 * uploaded on the finale's day in another time zone.
 */
export const FINALE_SLACK_MS = 2 * 24 * 60 * 60 * 1000

export type CandidateSource = 'tmdb' | 'search'

export interface RecapCandidate {
  videoId: string
  /** The title the candidate came with (TMDb's name, or the search hit's). */
  listedTitle: string
  source: CandidateSource
}

export interface SeasonFacts {
  season: number
  /** Air date of the season's last episode, else its first; null when TMDb gives neither. */
  finishedOn: string | null
  showNames: string[]
}

export type Refusal =
  | TitleRefusal
  | 'otherSeason' // a recap, but of other seasons
  | 'unread' // its page could not be read
  | 'tooShort'
  | 'tooLong'
  | 'fewViews'
  | 'live'
  | 'notPlayable'
  | 'notEmbeddable'
  | 'beforeFinale'
  | 'seasonUnaired'

export interface CheckedRecap {
  facts: VideoFacts
  source: CandidateSource
  covers: { from: number; to: number }
}

export type CandidateCheck = { ok: true; recap: CheckedRecap } | { ok: false; reason: Refusal }

/**
 * The title alone, before the page is fetched: weeds out what can never pass,
 * so only plausible candidates cost a page read. A TMDb video is tied to the
 * show by TMDb, so its title need not name the show.
 */
export function precheckTitle(
  candidate: RecapCandidate,
  season: SeasonFacts
): { ok: true } | { ok: false; reason: Refusal } {
  const verdict = readRecapTitle(candidate.listedTitle, candidate.source === 'tmdb' ? [] : season.showNames)
  if (!verdict.ok) return verdict
  if (!readingFitsSeason(verdict.reading, season.season)) return { ok: false, reason: 'otherSeason' }
  return { ok: true }
}

/** Every rule, against the facts its page gave. The page's own title is read again (a search hit's can be cut short). */
export function checkCandidate(
  candidate: RecapCandidate,
  facts: VideoFacts | null,
  season: SeasonFacts
): CandidateCheck {
  if (!facts) return { ok: false, reason: 'unread' }
  const verdict = readRecapTitle(facts.title, candidate.source === 'tmdb' ? [] : season.showNames)
  if (!verdict.ok) return verdict
  if (!readingFitsSeason(verdict.reading, season.season)) return { ok: false, reason: 'otherSeason' }
  if (facts.live) return { ok: false, reason: 'live' }
  if (!facts.playable) return { ok: false, reason: 'notPlayable' }
  if (!facts.embeddable) return { ok: false, reason: 'notEmbeddable' }
  if (facts.lengthSeconds < MIN_RECAP_SECONDS) return { ok: false, reason: 'tooShort' }
  if (facts.lengthSeconds > MAX_RECAP_SECONDS) return { ok: false, reason: 'tooLong' }
  if (candidate.source !== 'tmdb' && facts.viewCount < MIN_RECAP_VIEWS) return { ok: false, reason: 'fewViews' }
  if (!season.finishedOn) return { ok: false, reason: 'seasonUnaired' }
  const finished = Date.parse(season.finishedOn)
  if (Number.isNaN(finished)) return { ok: false, reason: 'seasonUnaired' }
  if (Date.parse(facts.publishedAt) < finished - FINALE_SLACK_MS) return { ok: false, reason: 'beforeFinale' }
  return { ok: true, recap: { facts, source: candidate.source, covers: verdict.reading.covers } }
}

const CAPTION_ORDER: Record<EnglishCaptions, number> = { manual: 0, auto: 1, none: 2 }

/**
 * The best of the recaps that passed, or null. A recap of this season alone
 * beats one running from earlier seasons; then TMDb's listing (official)
 * beats a search hit; then captions someone wrote beat speech recognition,
 * which beats none; then the order the candidates came in (TMDb's, then the
 * search engine's ranking). `passed` is in that arrival order.
 */
export function chooseRecap(passed: readonly CheckedRecap[], season: number): CheckedRecap | null {
  const ranked = passed
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const single = Number(a.r.covers.from !== season) - Number(b.r.covers.from !== season)
      if (single) return single
      const source = Number(a.r.source !== 'tmdb') - Number(b.r.source !== 'tmdb')
      if (source) return source
      const captions = CAPTION_ORDER[a.r.facts.englishCaptions] - CAPTION_ORDER[b.r.facts.englishCaptions]
      if (captions) return captions
      return a.i - b.i
    })
  return ranked[0]?.r ?? null
}

/** Candidates in the order they are tried: TMDb's first, then search; each id once; reported ids never. */
export function orderCandidates(
  lists: readonly (readonly RecapCandidate[])[],
  rejected: readonly string[]
): RecapCandidate[] {
  const seen = new Set(rejected)
  const out: RecapCandidate[] = []
  for (const list of lists) {
    for (const c of list) {
      if (seen.has(c.videoId)) continue
      seen.add(c.videoId)
      out.push(c)
    }
  }
  return out
}

/**
 * Refusals that say a video is not a season recap of this show at all: no
 * recap word, another kind of video, one episode, or another show. Every
 * other refusal (a season run that does not fit, a short or unembeddable
 * recap, a page not read) means season recaps of this show exist or might.
 */
const NOT_A_SEASON_RECAP: ReadonlySet<Refusal> = new Set<Refusal>(['notRecap', 'otherKind', 'episode', 'otherShow'])

/**
 * Seasons of one show in a row that come back barren before the run stops
 * searching that show: a show nobody recaps (a case-of-the-week procedural)
 * is not recapped for its later seasons either.
 */
export const BARREN_SEASONS_BEFORE_SKIP = 2

/**
 * Whether a season's answer showed YouTube holds no season recap of this
 * show at all: nothing chosen, and every candidate refused for a reason in
 * `NOT_A_SEASON_RECAP`. The counts must cover every candidate, so a season
 * with titles left unchecked (more plausible ones than pages read) is never
 * barren.
 */
export function seasonIsBarren(
  recap: CheckedRecap | null,
  refusals: Readonly<Record<string, number>>,
  candidatesSeen: number
): boolean {
  if (recap || candidatesSeen <= 0) return false
  let counted = 0
  for (const [reason, n] of Object.entries(refusals)) {
    if (!NOT_A_SEASON_RECAP.has(reason as Refusal)) return false
    counted += n
  }
  return counted === candidatesSeen
}
