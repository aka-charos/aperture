/**
 * Job `find-season-recaps`: for the shows people watch here, find one
 * YouTube recap per season that has a next season, check it, store it.
 *
 * Per season: candidates from TMDb (its `Recap` videos filed under this
 * season and the next, since TMDb often files a recap under the season it
 * comes before) and from fastCRW's YouTube search; each title read first
 * (./titleRules.ts), the plausible ones' pages read for their facts
 * (./youtube.ts), every rule applied (./choose.ts), the best one stored.
 * One answer per season, shared by every viewer and library copy.
 */
import { createChildLogger } from '../lib/logger.js'
import { getCrwConfig, isCrwEnabled, type CrwConfig } from '../lib/crw.js'
import { tmdbLookup } from '../tmdb/client.js'
import type { TMDbTVDetails, TMDbVideo } from '../tmdb/types.js'
import {
  BARREN_SEASONS_BEFORE_SKIP,
  checkCandidate,
  chooseRecap,
  orderCandidates,
  precheckTitle,
  seasonIsBarren,
  type CheckedRecap,
  type RecapCandidate,
  type SeasonFacts,
} from './choose.js'
import { seasonDue } from './due.js'
import {
  listWatchedShows,
  loadSeasonStates,
  storeSeasonAnswer,
  storeSeasonFailure,
  type TmdbNumbering,
} from './store.js'
import { readVideoPage, searchYoutube } from './youtube.js'

const logger = createChildLogger('recaps')

/** Seasons looked up per run, unless the job's schedule sets another cap. */
export const DEFAULT_MAX_RECAP_SEASONS_PER_RUN = 25
/** Watch pages read per season, in candidate order, after the title check. */
export const MAX_PAGE_READS_PER_SEASON = 6
/** fastCRW failing this many seasons in a row ends the run: it is down, not unlucky. */
const MAX_CONSECUTIVE_FAILURES = 3

interface TmdbSeason {
  air_date: string | null
  episodes?: { air_date: string | null }[]
  videos?: { results: TMDbVideo[] }
}

type ShowDetails = TMDbTVDetails & {
  seasons?: { season_number: number; air_date: string | null; episode_count?: number | null }[]
}

export interface RecapRunResult {
  shows: number
  seasons: number
  found: number
  none: number
  failed: number
  /**
   * Due seasons of shows with no season recaps on YouTube, stored as none
   * without a search (see `BARREN_SEASONS_BEFORE_SKIP`); not counted in `seasons`.
   */
  skippedSeasons: number
  cancelled: boolean
  /** Nothing to do here: fastCRW is not set up. A completed run that says why, not a failure. */
  skipped: string | null
  /** fastCRW failed season after season; the run stopped as failed. */
  stopped: string | null
}

export interface RecapRunOptions {
  maxSeasons?: number
  shouldCancel?: () => boolean
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void
  onProgress?: (p: { processed: number; total: number; current: string }) => void
}

/** The season's last aired episode date, else its premiere. */
export function seasonFinishedOn(season: TmdbSeason): string | null {
  const dates = (season.episodes ?? [])
    .map((e) => e.air_date)
    .filter((d): d is string => !!d && !Number.isNaN(Date.parse(d)))
    .sort()
  return dates[dates.length - 1] ?? season.air_date ?? null
}

function tmdbRecaps(videos: TMDbVideo[] | undefined): RecapCandidate[] {
  return (videos ?? [])
    .filter((v) => v.type === 'Recap' && v.site === 'YouTube' && /^[A-Za-z0-9_-]{11}$/.test(v.key))
    .map((v) => ({ videoId: v.key, listedTitle: v.name, source: 'tmdb' as const }))
}

type SeasonOutcome =
  | { kind: 'answer'; recap: CheckedRecap | null }
  | { kind: 'failed'; message: string }

async function lookUpSeason(input: {
  config: CrwConfig
  tmdbId: number
  showName: string
  facts: SeasonFacts
  tmdbCandidates: RecapCandidate[]
  rejected: string[]
  refusals: Record<string, number>
  seen: { count: number }
}): Promise<SeasonOutcome> {
  let searched: RecapCandidate[]
  try {
    searched = await searchYoutube(input.config, `${input.showName} season ${input.facts.season} recap`)
  } catch (err) {
    return { kind: 'failed', message: err instanceof Error ? err.message : String(err) }
  }
  // YouTube answers every "<show> season N recap" with something, so an
  // empty list is the engine failing (a changed page, a silent block), not
  // the web having nothing: stored as a failure, or it would read as "no
  // recap" until the next check, weeks away.
  if (searched.length === 0) {
    return { kind: 'failed', message: 'The YouTube search answered no videos at all' }
  }

  const candidates = orderCandidates([input.tmdbCandidates, searched], input.rejected)
  input.seen.count = candidates.length
  const plausible: RecapCandidate[] = []
  for (const c of candidates) {
    const pre = precheckTitle(c, input.facts)
    if (pre.ok) plausible.push(c)
    else input.refusals[pre.reason] = (input.refusals[pre.reason] ?? 0) + 1
  }

  const passed: CheckedRecap[] = []
  let read = 0
  let unread = 0
  for (const c of plausible.slice(0, MAX_PAGE_READS_PER_SEASON)) {
    let facts = null
    try {
      const page = await readVideoPage(input.config, c.videoId)
      facts = page.ok ? page.facts : null
    } catch (err) {
      // fastCRW itself failed: this season's answer would be a guess.
      return { kind: 'failed', message: err instanceof Error ? err.message : String(err) }
    }
    read++
    if (!facts) unread++
    const check = checkCandidate(c, facts, input.facts)
    if (check.ok) passed.push(check.recap)
    else input.refusals[check.reason] = (input.refusals[check.reason] ?? 0) + 1
  }
  // Every page unreadable is YouTube's page changing or fastCRW being
  // blocked, not "no recap": stored as a failure, so the answer is not lost.
  if (read > 0 && unread === read) {
    return { kind: 'failed', message: `None of the ${read} watch pages could be read` }
  }
  return { kind: 'answer', recap: chooseRecap(passed, input.facts.season) }
}

export async function findSeasonRecaps(options: RecapRunOptions = {}): Promise<RecapRunResult> {
  const log = options.onLog ?? (() => {})
  const result: RecapRunResult = {
    shows: 0,
    seasons: 0,
    found: 0,
    none: 0,
    failed: 0,
    skippedSeasons: 0,
    cancelled: false,
    skipped: null,
    stopped: null,
  }
  const maxSeasons = options.maxSeasons ?? DEFAULT_MAX_RECAP_SEASONS_PER_RUN

  const config = await getCrwConfig()
  if (!isCrwEnabled(config)) {
    result.skipped = 'fastCRW is not set up (Admin > Integrations > fastCRW); recaps are found through it.'
    log('warn', result.skipped)
    return result
  }

  const shows = await listWatchedShows()
  log('info', `${shows.length} shows watched or followed; up to ${maxSeasons} seasons this run`)
  let consecutiveFailures = 0
  const now = Date.now()

  for (const show of shows) {
    if (result.seasons >= maxSeasons) break
    if (options.shouldCancel?.()) {
      result.cancelled = true
      break
    }

    const details = await tmdbLookup<ShowDetails>(`/tv/${show.tmdbId}`)
    if (details.status !== 'ok') continue
    result.shows++
    const listedSeasons = (details.data.seasons ?? []).filter((s) => s.season_number > 0)
    const seasonNumbers = listedSeasons.map((s) => s.season_number).sort((a, b) => a - b)
    const tmdbLastSeason = seasonNumbers[seasonNumbers.length - 1] ?? null
    const episodeCountOf = (n: number): number | null => {
      const c = listedSeasons.find((s) => s.season_number === n)?.episode_count
      return typeof c === 'number' && c > 0 ? c : null
    }
    const stored = await loadSeasonStates(show.tmdbId)
    const due = seasonNumbers.filter(
      (n) => seasonNumbers.includes(n + 1) && seasonDue(stored.get(n) ?? null, now)
    )
    if (due.length === 0) continue

    const showName = details.data.name || show.names[0] || ''
    const showNames = [...new Set([details.data.name, details.data.original_name, ...show.names].filter(Boolean))]
    const seasonCache = new Map<number, TmdbSeason | null>()
    const seasonDetails = async (n: number): Promise<TmdbSeason | null> => {
      if (!seasonCache.has(n)) {
        const r = await tmdbLookup<TmdbSeason>(
          `/tv/${show.tmdbId}/season/${n}?append_to_response=videos&include_video_language=en,null`
        )
        seasonCache.set(n, r.status === 'ok' ? r.data : null)
      }
      return seasonCache.get(n) ?? null
    }

    // Seasons of this show that came back barren in a row, this run: past
    // `BARREN_SEASONS_BEFORE_SKIP` the show's other due seasons are not
    // searched (see `skipBarrenShow`).
    let barrenInARow = 0
    const barrenSeasons: number[] = []

    for (const [i, n] of due.entries()) {
      if (barrenInARow >= BARREN_SEASONS_BEFORE_SKIP) {
        await skipBarrenShow({
          tmdbId: show.tmdbId,
          showName,
          barren: barrenSeasons,
          rest: due.slice(i),
          nextAirDate: async (m) => (await seasonDetails(m + 1))?.air_date ?? null,
          numbering: (m) => ({ episodeCount: episodeCountOf(m), lastSeason: tmdbLastSeason }),
        })
        break
      }
      if (result.seasons >= maxSeasons) break
      if (options.shouldCancel?.()) {
        result.cancelled = true
        break
      }
      const label = `${showName} S${n}`
      options.onProgress?.({ processed: result.seasons, total: maxSeasons, current: label })
      result.seasons++

      const [season, next] = [await seasonDetails(n), await seasonDetails(n + 1)]
      if (!season) {
        result.failed++
        await storeSeasonFailure(show.tmdbId, n, 'TMDb season details could not be read')
        continue
      }
      const refusals: Record<string, number> = {}
      const seen = { count: 0 }
      const outcome = await lookUpSeason({
        config,
        tmdbId: show.tmdbId,
        showName,
        facts: { season: n, finishedOn: seasonFinishedOn(season), showNames },
        tmdbCandidates: [...tmdbRecaps(season.videos?.results), ...tmdbRecaps(next?.videos?.results)],
        rejected: stored.get(n)?.rejected ?? [],
        refusals,
        seen,
      })

      if (outcome.kind === 'failed') {
        result.failed++
        consecutiveFailures++
        await storeSeasonFailure(show.tmdbId, n, outcome.message)
        log('warn', `${label}: lookup failed (${outcome.message})`)
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          result.stopped = `fastCRW failed ${consecutiveFailures} seasons in a row; the run stopped. Last: ${outcome.message}`
          log('error', result.stopped)
          return result
        }
        continue
      }
      consecutiveFailures = 0
      if (seasonIsBarren(outcome.recap, refusals, seen.count)) {
        barrenInARow++
        barrenSeasons.push(n)
      } else {
        barrenInARow = 0
        barrenSeasons.length = 0
      }
      await storeSeasonAnswer({
        tmdbId: show.tmdbId,
        season: n,
        recap: outcome.recap,
        nextSeasonAirDate: next?.air_date ?? null,
        refusals,
        candidatesSeen: seen.count,
        numbering: { episodeCount: episodeCountOf(n), lastSeason: tmdbLastSeason },
      })
      if (outcome.recap) {
        result.found++
        const r = outcome.recap
        log(
          'info',
          `${label}: "${r.facts.title}" by ${r.facts.channelName} (${Math.round(r.facts.lengthSeconds / 60)} min, ${r.source})`
        )
      } else {
        result.none++
        const why = Object.entries(refusals)
          .map(([k, v]) => `${k} ${v}`)
          .join(', ')
        log('info', `${label}: no recap passed (${seen.count} candidates${why ? `; refused: ${why}` : ''})`)
      }
    }
  }

  /**
   * A show whose last `BARREN_SEASONS_BEFORE_SKIP` seasons found no video
   * titled as a season recap of it: nobody recaps it (a case-of-the-week
   * procedural), so its other due seasons are stored as none without a
   * search, and asked again on none's own cadence (`seasonDue`). A season
   * holding a found recap is left alone: it is searched on the next run that
   * reaches it, never overwritten from its neighbours' answers. Costs no
   * fastCRW request, so these seasons do not count toward `maxSeasons`.
   */
  async function skipBarrenShow(input: {
    tmdbId: number
    showName: string
    barren: number[]
    rest: number[]
    nextAirDate: (season: number) => Promise<string | null>
    numbering: (season: number) => TmdbNumbering
  }): Promise<void> {
    const { tmdbId, showName, barren, rest } = input
    const stored = await loadSeasonStates(tmdbId)
    const skipped: number[] = []
    for (const n of rest) {
      if (stored.get(n)?.status === 'found') continue
      await storeSeasonAnswer({
        tmdbId,
        season: n,
        recap: null,
        nextSeasonAirDate: await input.nextAirDate(n),
        refusals: { showWithoutRecaps: 1 },
        candidatesSeen: 0,
        numbering: input.numbering(n),
      })
      skipped.push(n)
    }
    if (skipped.length === 0) return
    result.skippedSeasons += skipped.length
    log(
      'info',
      `${showName}: no season recaps on YouTube for S${barren.join(', S')}; S${skipped.join(', S')} stored as none without a search`
    )
  }

  logger.info(result, 'Season recap run finished')
  return result
}
