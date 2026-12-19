/**
 * The batch pass: walk the library writing grounded analysis, in priority
 * order, inside a daily call budget.
 *
 * Three properties are load-bearing and each one is a bug this repo has already
 * paid for once:
 *
 * 1. EVERY ROW IS ATTEMPTED AT MOST ONCE PER RUN. A transport failure writes no
 *    row, deliberately, so the title stays pending — which means a loop reading
 *    until the pending selection empties would spin on it forever. That is
 *    exactly how `enrichMetadata`'s `while (true)` loops became non-terminating,
 *    and over-stamping failures was the accident that had been hiding it.
 *
 * 2. CANCELLATION IS POLLED BETWEEN TITLES. Cancelling is cooperative: it sets
 *    a status and nothing interrupts an in-flight HTTP call. For a job that is
 *    minutes long and every step of which is a paid grounded request, the poll
 *    has to sit between calls, not between phases.
 *
 * 3. THE CAP COUNTS ATTEMPTS, NOT STORED ROWS. Declines and failures cost the
 *    same retrieval and inference time a success does, so counting only stored
 *    analyses would let a run of declines take many times longer than asked.
 *
 * WHAT THE CAP IS FOR NOW. It used to ration a per-day grounding quota. With
 * retrieval and inference both self-hosted there is no quota — the limit is
 * wall-clock time, since a title costs one search, several page fetches and a
 * few thousand tokens through a local model, so ~1-3 minutes each. The default
 * is therefore sized as "a long overnight run", not as anyone's allowance.
 */
import { createChildLogger } from '../lib/logger.js'
import { AnalysisCancelledError, NamesakeSourcesError, analyseTitle } from './generate.js'
import { checkModeReadiness } from './mode.js'
import { getSourceWeedingStatus } from './judgeSources.js'
import { sourceWeedingLogLine } from '../lib/decisionModelRules.js'
import { countPendingAnalysis, selectPendingTitles } from './titles.js'
import { totalAnalysisMs } from './timing.js'

const logger = createChildLogger('title-analysis-job')

/**
 * Titles attempted per run, unless the caller says otherwise.
 *
 * The operator can override it per run in the job's schedule dialog
 * (`job_config.max_items_per_run`); this is what an unset value means.
 *
 * 200 is roughly an overnight pass at 1-3 minutes a title. Nothing breaks if it
 * is raised — there is no quota to overrun — but a run that outlives the gap to
 * its next schedule gets its next firing skipped (the scheduler will not start a
 * job that is still in flight), so on a short cadence the cap should shrink
 * with it. The real throughput limits are the operator's GPU and, more likely,
 * SearXNG's upstream engines throttling a fast crawl.
 */
export const DEFAULT_MAX_TITLES_PER_RUN = 200

/** How many pending rows to fetch at a time. Small — priority order shifts. */
export const SELECT_BATCH = 25

/**
 * Consecutive failures that mean the fault is systemic, not the titles.
 *
 * WHAT THIS IS FOR, measured on the first real pass: three titles succeeded,
 * then the retrieval container stopped answering. Every remaining title failed
 * in about ten milliseconds with `fetch failed`, so the run burned its entire
 * 200-title budget in six seconds, wrote 197 identical stack traces, and
 * reported success. Nothing was corrupted — a failure stores no row, so all 197
 * stayed pending exactly as designed — but the run was worthless and said so
 * nowhere, and a scheduled overnight pass would have done the same thing and
 * filed another green tick.
 *
 * DELIBERATELY COUNTS ANY FAILURE, not just transport. The three storms this
 * job can suffer look identical from here and want the same response: the
 * retrieval service is unreachable; its metasearch is blocked, which answers
 * 200 with zero results for every title; or the writing model cannot follow the
 * output contract, which rejects every response. A genuinely difficult title is
 * isolated and rare, so a single blip must not end an overnight run — but five
 * in a row is a system, not a coincidence, and the right move is to stop and
 * say which one broke rather than to keep asking 195 more times.
 */
export const CONSECUTIVE_FAILURE_LIMIT = 5

export interface AnalysisJobOptions {
  /** Maximum titles this run may attempt. */
  maxTitles?: number
  /** Media types to cover, in order. */
  mediaTypes?: Array<'movie' | 'series'>
  /** Polled between titles; returning true stops the run cleanly. */
  shouldCancel?: () => Promise<boolean> | boolean
  /** Progress reporting, for the jobs console. */
  onProgress?: (progress: {
    processed: number
    stored: number
    declined: number
    failed: number
    total: number
    /**
     * The title currently being worked on.
     *
     * Load-bearing for a job of this shape, not decoration. A title takes 45
     * seconds to three minutes, so a bare counter moves once in that window and
     * a run genuinely working looks identical to one wedged. The console has a
     * label field for exactly this (`updateJobProgress`'s `currentItem`) and
     * this job was passing nothing into it.
     */
    currentTitle?: string
  }) => void
  /**
   * A line for the job console, which mirrors it to the container log.
   *
   * Separate from `onProgress` because a counter answers "how far" and this
   * answers "what is happening" — and for this job the second question is the
   * one that was unanswerable. A run spent minutes per title with the app log
   * completely silent between "Starting job" and the next title's outcome,
   * while CRW's own log showed it fetching pages the whole time. Two systems,
   * one of them working, no way to tell from ours.
   */
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void
}

export interface AnalysisJobResult {
  processed: number
  stored: number
  declined: number
  failed: number
  cancelled: boolean
  budgetExhausted: boolean
}

export async function generateTitleAnalyses(
  options: AnalysisJobOptions = {}
): Promise<AnalysisJobResult> {
  const budget = options.maxTitles ?? DEFAULT_MAX_TITLES_PER_RUN
  const mediaTypes = options.mediaTypes ?? ['movie', 'series']

  const result: AnalysisJobResult = {
    processed: 0,
    stored: 0,
    declined: 0,
    failed: 0,
    cancelled: false,
    budgetExhausted: false,
  }

  // Fail the whole run once, before any work, when the mode cannot run at all.
  // `analyseTitle` checks this too — it is the choke point every path goes
  // through — but discovering it per title would spend the entire budget on
  // identical failures and bury the reason under 200 stack traces. The message
  // is the operator-facing sentence from `checkModeReadiness`, and the executor
  // puts it on the job card.
  const readiness = await checkModeReadiness()
  if (!readiness.ready) {
    logger.error({ mode: readiness.mode, reason: readiness.reason }, 'Title analysis cannot run')
    throw new Error(readiness.reason ?? 'Title analysis is not configured')
  }

  // Totals come from the same predicate the selection uses, so the progress
  // bar cannot describe a total the loop never reaches.
  let total = 0
  for (const mediaType of mediaTypes) {
    total += await countPendingAnalysis(mediaType)
  }
  const capped = Math.min(total, budget)

  const report = (currentTitle?: string) =>
    options.onProgress?.({
      processed: result.processed,
      stored: result.stored,
      declined: result.declined,
      failed: result.failed,
      total: capped,
      currentTitle,
    })

  report()

  const say = (level: 'info' | 'warn' | 'error', message: string) => options.onLog?.(level, message)

  say(
    'info',
    `📚 ${total.toLocaleString()} title(s) pending — analysing up to ${capped.toLocaleString()} this run ` +
      `(limit ${budget.toLocaleString()} per run, ${readiness.mode === 'crw' ? 'self-hosted retrieval' : 'built-in search'})`
  )
  if (capped === 0) {
    say('info', 'Nothing pending — every title already has an analysis or a stored decline.')
  } else {
    // The same answer the Title Analysis and fastCRW cards draw. A line that
    // cannot be worked out is left out: it describes the run, it never gates it.
    const status = await getSourceWeedingStatus().catch(() => null)
    const line = status ? sourceWeedingLogLine(status) : null
    if (line) say(line.level, line.message)
  }

  // Reset by any title that produces a row, so this only ever counts an
  // unbroken run of failures rather than a total. Declared outside the media
  // type loop: an outage does not respect the movie/series boundary.
  let consecutiveFailures = 0
  let lastFailure = ''

  for (const mediaType of mediaTypes) {
    // Per media type, since a movie id and a series id are different keyspaces.
    const attempted = new Set<string>()

    while (result.processed < budget) {
      if (await isCancelled(options)) {
        result.cancelled = true
        return result
      }

      const remaining = budget - result.processed
      const titles = await selectPendingTitles(
        mediaType,
        Math.min(SELECT_BATCH, remaining),
        [...attempted]
      )
      if (titles.length === 0) break

      for (const title of titles) {
        if (result.processed >= budget) break
        if (await isCancelled(options)) {
          result.cancelled = true
          return result
        }

        attempted.add(title.mediaId)
        // Announced BEFORE the work, so the console names what it is chewing on
        // for the minute it takes rather than only after it finishes.
        report(title.subject.title)
        say('info', `🔎 [${result.processed + 1}/${capped}] ${describe(title.subject)}`)
        result.processed++

        try {
          const stored = await analyseTitle(title.mediaType, title.mediaId, title.subject, {
            shouldCancel: options.shouldCancel,
            // Free-tier pacing pauses for up to a minute between model calls.
            // Routed into the job console because a silent minute inside a run
            // whose other steps are also minutes long reads as a wedged job —
            // and an operator reaching for `docker stop` is exactly how the
            // last failure storm started.
            onWait: (seconds) =>
              say('info', `⏸️ Free-tier pacing — waiting ${seconds}s before the next model call`),
          })
          // The panel's own figure, so the console and the title can't disagree.
          const secs = ((totalAnalysisMs(stored) ?? 0) / 1000).toFixed(0)
          const found = `${stored.sourceCount ?? 0} source(s)${
            stored.retrievedChars != null ? `, ${stored.retrievedChars.toLocaleString()} chars` : ''
          }`
          // A row was written, so whatever the last failure was, it was not
          // systemic.
          consecutiveFailures = 0
          if (stored.analysis) {
            result.stored++
            say(
              'info',
              `✅ ${title.subject.title} — stored ${stored.analysis.length.toLocaleString()} chars from ${found} in ${secs}s`
            )
          } else {
            result.declined++
            // A decline is a result, not a fault — but it is the number that
            // says whether the source floor is set right, so it has to be
            // visible while a run is happening rather than only in SQL after.
            say(
              'info',
              `➖ ${title.subject.title} — declined (${stored.declineReason ?? 'no reason recorded'}) after ${secs}s; found ${found}`
            )
          }
        } catch (err) {
          // Stopped on request part-way through, not a broken title. The row is
          // unwritten either way, so it stays pending; the difference is that
          // this ends the run instead of counting against it.
          if (err instanceof AnalysisCancelledError) {
            result.processed--
            result.cancelled = true
            say('info', `🛑 Stopped during "${title.subject.title}" — it stays pending`)
            report()
            return result
          }

          // Not this run's fault and not a fault at all: see the class. Given
          // back to the budget, like a cancelled title, so a few of them at
          // the front of the queue cannot eat the run.
          if (err instanceof NamesakeSourcesError) {
            result.processed--
            say('info', `⏭️ ${title.subject.title} — passed over: ${err.message}`)
            report()
            continue
          }

          // No row was written, so this title stays pending and the NEXT run
          // picks it up — which is the entire reason a failure must not be
          // stored as a decline. `attempted` is what keeps this run finite.
          result.failed++
          const reason = err instanceof Error ? err.message : String(err)
          logger.warn(
            { err, mediaType, mediaId: title.mediaId, title: title.subject.title },
            'Title analysis failed; leaving it pending for the next run'
          )
          say('warn', `⚠️ ${title.subject.title} — failed, staying pending: ${reason}`)

          consecutiveFailures++
          lastFailure = reason
          if (consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT) {
            // Stop the run rather than spend the rest of the budget proving the
            // same thing 195 more times. Every title touched here stays
            // pending, so the next run resumes with nothing lost.
            const message =
              `Stopped after ${consecutiveFailures} failures in a row — this is the retrieval ` +
              `service or the Title Analysis model, not these titles. ` +
              `Last error: ${lastFailure}`
            logger.error(
              { consecutiveFailures, processed: result.processed, stored: result.stored, lastFailure },
              'Title analysis aborted: consecutive failures'
            )
            say(
              'error',
              `🛑 ${message} — ${result.stored} stored before this; the rest stay pending.`
            )
            throw new Error(message)
          }
        }

        report()
      }
    }
  }

  result.budgetExhausted = result.processed >= budget

  logger.info(
    {
      processed: result.processed,
      stored: result.stored,
      declined: result.declined,
      failed: result.failed,
      budget,
      budgetExhausted: result.budgetExhausted,
    },
    'Title analysis pass finished'
  )
  say(
    'info',
    `🏁 Finished: ${result.stored} stored, ${result.declined} declined, ${result.failed} failed out of ${result.processed} attempted` +
      (result.budgetExhausted ? ` (hit this run's limit of ${budget})` : '')
  )

  return result
}

/** "Title (Year)" when the year is known, so a log line identifies one film. */
function describe(subject: { title: string; year?: number | null }): string {
  return subject.year ? `${subject.title} (${subject.year})` : subject.title
}

async function isCancelled(options: AnalysisJobOptions): Promise<boolean> {
  if (!options.shouldCancel) return false
  return (await options.shouldCancel()) === true
}

/** Pending counts per media type, for the jobs console and the settings page. */
export async function getAnalysisStatus(): Promise<{
  pendingMovies: number
  pendingSeries: number
}> {
  const [pendingMovies, pendingSeries] = await Promise.all([
    countPendingAnalysis('movie'),
    countPendingAnalysis('series'),
  ])
  return { pendingMovies, pendingSeries }
}
