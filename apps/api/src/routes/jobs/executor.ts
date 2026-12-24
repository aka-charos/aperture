/**
 * Job Executor
 * Central job execution logic
 */

import {
  syncMovies,
  generateMissingEmbeddings,
  syncWatchHistoryForAllUsers,
  generateRecommendationsForAllUsers,
  clearAndRebuildAllRecommendations,
  processStrmForAllUsers,
  syncSeries,
  generateMissingSeriesEmbeddings,
  syncSeriesWatchHistoryForAllUsers,
  generateSeriesRecommendationsForAllUsers,
  clearAndRebuildAllSeriesRecommendations,
  processSeriesStrmForAllUsers,
  removeGeneratedLibraries,
  refreshTopPicks,
  enrichMetadata,
  enrichStudioLogos,
  enrichMDBListMetadata,
  processWatchingFavoritesForAllUsers,
  createBackup,
  refreshPricingCache,
  getPricingCacheStatus,
  cleanupExpiredAuthState,
  generateDiscoveryForAllUsers,
  reconcileDiscoveryRequests,
  getDiscoveryConfig,
  createJobProgress,
  createQueuedJobProgress,
  startQueuedJob,
  setJobStep,
  addLog,
  completeJob,
  failJob,
  isJobCancelled,
  getJobProgress,
  updateJobProgress,
  generateTitleAnalyses,
  getHouseholdLibraryScope,
  linkAnalysisMentions,
  orderNextFromHere,
  mentionsRoleLabel,
  generateTitleTranslations,
  generateAnalysisTranslations,
  generateBiographyTranslations,
  analysisLinkedPeople,
  getJobConfig,
  refreshRatings,
  RATING_SOURCE_IDS,
  syncUsersFromMediaServer,
  syncLldapEmails,
  sendNotificationEmails,
  createChildLogger,
  runLibraryGapAnalysis,
  runSeriesGapAnalysis,
  rebuildAllTasteProfiles,
  refreshCenteredEmbeddings,
  getEmbeddingSetsReport,
  runEvaluation,
  getEvaluationSeedTitles,
  saveEvaluationReport,
  type EmbeddingSetRef,
  refreshAllExplanations,
  checkRecommendationExplanations,
  withInferenceContext,
  refreshQualityRatingsSafely,
  findSeasonRecaps,
  type JobProgress,
} from '@aperture/core'
import { syncAllTraktRatings } from '../trakt/index.js'
import { refreshAssistantSuggestions } from '../assistant/jobs/refreshSuggestions.js'
import { releaseJob, runTriggers } from './state.js'
import { MEDIA_SERVER_JOBS, mediaServerTurns, runInTurn } from './mediaServerTurns.js'
import { jobDefinitions } from './definitions.js'
import { resolveRunLimit } from './runLimit.js'
import { UNANSWERED_IN_A_ROW_LIMIT, refreshAnalysisPeople } from '../discover/refreshAnalysisPeople.js'
import { storedShownBiographies } from '../discover/personPage.js'

const logger = createChildLogger('jobs-executor')

/**
 * What caused this run. The only thing it currently decides is whether the
 * recommendation pipelines consult the activity gate, but that one decision was
 * previously impossible to express: the gate was hardcoded on inside the
 * all-users loop, so pressing Run in the Jobs console skipped every user whose
 * inputs had not moved and reported success having done nothing.
 *
 * Defaults to 'manual' at every entry point, and only the scheduler's injected
 * executor passes 'scheduled'. That direction matters -- a caller that forgets
 * gets the work done rather than silently getting nothing.
 */
export type JobTrigger = 'scheduled' | 'manual'

/**
 * Run a job, tagging every LLM call it makes — at any depth — with the job that
 * caused it. Almost all background inference goes through here, so this one
 * wrapper is what lets the spend dashboard answer "which job is costing me
 * money" without threading a label through every recommender and enrichment
 * function. See core `lib/inferenceContext.ts`.
 */
export async function runJob(
  name: string,
  jobId: string,
  trigger: JobTrigger = 'manual'
): Promise<void> {
  // Read by a job chain deciding whether this run may stand for its step.
  runTriggers.set(jobId, trigger)
  try {
    return await withInferenceContext({ feature: `job:${name}` }, () =>
      MEDIA_SERVER_JOBS.has(name)
        ? executeInTurn(name, jobId, trigger)
        : executeJob(name, jobId, trigger)
    )
  } finally {
    runTriggers.delete(jobId)
  }
}

/** Runs a media-server job when its turn comes (mediaServerTurns.ts runInTurn). */
function executeInTurn(name: string, jobId: string, trigger: JobTrigger): Promise<void> {
  return runInTurn<JobProgress>(name, jobId, () => executeJob(name, jobId, trigger), {
    turns: mediaServerTurns,
    isCancelled: isJobCancelled,
    createQueued: createQueuedJobProgress,
    startQueued: startQueuedJob,
    current: getJobProgress,
    complete: (id) => completeJob(id),
    releaseSlot: releaseJob,
    log: (message) => logger.info({ job: name, jobId }, message),
  })
}

async function executeJob(name: string, jobId: string, trigger: JobTrigger): Promise<void> {
  const startTime = Date.now()

  try {
    logger.info({ job: name, jobId }, `🚀 Starting job: ${name}`)

    switch (name) {
      case 'sync-users': {
        const result = await syncUsersFromMediaServer(jobId)
        logger.info(
          {
            job: name,
            jobId,
            imported: result.imported,
            updated: result.updated,
            total: result.total,
          },
          `✅ User sync complete`
        )
        break
      }
      case 'sync-movies': {
        const result = await syncMovies(jobId)
        logger.info(
          {
            job: name,
            jobId,
            added: result.added,
            updated: result.updated,
            unchanged: result.unchanged,
            removed: result.removed,
            total: result.total,
          },
          `✅ Movie sync complete`
        )
        // A sync writes community_rating and adds titles: refresh the stored
        // unified rating (F-167). Never throws.
        await refreshQualityRatingsSafely('movie')
        break
      }
      case 'generate-movie-embeddings': {
        const result = await generateMissingEmbeddings(jobId)
        logger.info(
          {
            job: name,
            jobId,
            generated: result.generated,
            failed: result.failed,
          },
          `✅ Movie embeddings complete`
        )
        break
      }
      case 'sync-movie-watch-history': {
        const result = await syncWatchHistoryForAllUsers(jobId, true)
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
            totalItems: result.totalItems,
          },
          `✅ Movie watch history sync complete`
        )
        break
      }
      case 'generate-movie-recommendations': {
        // The gate belongs to the schedule, not to the job. Pressing Run is
        // someone asking for the work -- including after a deploy that changed
        // what a run stores, which is not one of the gate's signals.
        const result = await generateRecommendationsForAllUsers(jobId, {
          skipIfUnchanged: trigger === 'scheduled',
        })
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
            skipped: result.skipped,
          },
          `✅ Movie recommendations complete`
        )
        break
      }
      case 'full-reset-movie-recommendations': {
        const result = await clearAndRebuildAllRecommendations(jobId)
        logger.info(
          {
            job: name,
            jobId,
            cleared: result.cleared,
            success: result.success,
            failed: result.failed,
          },
          `✅ Movie recommendations fully reset`
        )
        break
      }
      case 'sync-movie-libraries': {
        const result = await processStrmForAllUsers(jobId)
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
          },
          `✅ Movie libraries sync complete`
        )
        break
      }
      // === Series Jobs ===
      case 'sync-series': {
        const result = await syncSeries(jobId)
        logger.info(
          {
            job: name,
            jobId,
            seriesAdded: result.seriesAdded,
            seriesUpdated: result.seriesUpdated,
            seriesUnchanged: result.seriesUnchanged,
            episodesAdded: result.episodesAdded,
            episodesUpdated: result.episodesUpdated,
            episodesUnchanged: result.episodesUnchanged,
          },
          `✅ Series sync complete`
        )
        await refreshQualityRatingsSafely('series')
        break
      }
      case 'generate-series-embeddings': {
        const result = await generateMissingSeriesEmbeddings(jobId)
        logger.info(
          {
            job: name,
            jobId,
            seriesGenerated: result.seriesGenerated,
            episodesGenerated: result.episodesGenerated,
            failed: result.failed,
          },
          `✅ Series embeddings complete`
        )
        break
      }
      case 'sync-series-watch-history': {
        const result = await syncSeriesWatchHistoryForAllUsers(jobId, true)
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
            totalItems: result.totalItems,
          },
          `✅ Series watch history sync complete`
        )
        break
      }
      case 'generate-series-recommendations': {
        const result = await generateSeriesRecommendationsForAllUsers(jobId, {
          skipIfUnchanged: trigger === 'scheduled',
        })
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
            skipped: result.skipped,
          },
          `✅ Series recommendations complete`
        )
        break
      }
      case 'full-reset-series-recommendations': {
        const result = await clearAndRebuildAllSeriesRecommendations(jobId)
        logger.info(
          {
            job: name,
            jobId,
            cleared: result.cleared,
            success: result.success,
            failed: result.failed,
          },
          `✅ Series recommendations fully reset`
        )
        break
      }
      case 'sync-series-libraries': {
        const result = await processSeriesStrmForAllUsers(jobId)
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
          },
          `✅ Series libraries sync complete`
        )
        break
      }
      // === Explanations only ===
      case 'refresh-recommendation-explanations': {
        const result = await refreshAllExplanations(jobId)
        logger.info(
          {
            job: name,
            jobId,
            runs: result.runs,
            explanations: result.explanations,
            skipped: result.skipped,
            failed: result.failed,
          },
          `✅ Recommendation explanations refreshed`
        )
        break
      }
      // === Explanation checks (shadow measurement, decision model) ===
      // The core function owns its progress record and its completeJob, and
      // skips the latter when cancelled (cancelJob has filed the row).
      case 'check-recommendation-explanations': {
        const result = await checkRecommendationExplanations(jobId)
        logger.info({ job: name, jobId, ...result }, `✅ Recommendation explanations checked`)
        break
      }
      // === Title analysis (per title, from retrieved sources, cached forever) ===
      case 'generate-title-analysis': {
        // THE registration this job was missing. Without it `activeJobs` has no
        // entry for this id, and every function in jobs/progress.ts opens with
        // `activeJobs.get(jobId)` and returns silently — so updateJobProgress
        // and addLog were no-ops, completeJob returned before writing the
        // job_runs row (hence "No run history found for this job"), and
        // isJobCancelled was `undefined?.status === 'cancelled'`, which is
        // always false, so Stop could not work however diligently the work
        // polled it. One line missing, every symptom at once.
        //
        // One step, because this job is a single pass over a list; the item
        // counter carries the detail. `setJobStep` leaves itemsTotal at 0 and
        // the first progress report fills it in, since the pending count is not
        // known until the job has done its own counting.
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Analysing titles')

        // The operator's per-run cap, from the same row as the schedule. Read
        // per run rather than at scheduling time, so a change in the dialog
        // applies to the next run however it is started.
        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxTitles = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined

        const result = await generateTitleAnalyses({
          maxTitles,
          onLog: (level, message) => addLog(jobId, level, message),
          // Cancellation has to be polled BETWEEN titles: a title costs a
          // search, several page fetches and a few thousand tokens of local
          // inference, so per-phase granularity would mean cancelling still
          // costs the rest of the batch.
          shouldCancel: () => isJobCancelled(jobId),
          // The title goes into `currentItem`. Without it the console shows a
          // bar that moves once every 45s-3min and nothing else, which is
          // indistinguishable from a wedged run.
          onProgress: ({ processed, total, currentTitle }) =>
            updateJobProgress(jobId, processed, total, currentTitle),
        })
        logger.info(
          {
            job: name,
            jobId,
            processed: result.processed,
            stored: result.stored,
            declined: result.declined,
            failed: result.failed,
            cancelled: result.cancelled,
            budgetExhausted: result.budgetExhausted,
          },
          `✅ Title analysis pass complete`
        )
        // Reaching a terminal status is what writes the `job_runs` row, so
        // without this the run would sit at 'running' until the five-minute
        // eviction and still leave the history dialog empty. Skipped when
        // cancelled: `cancelJob` has already filed the row, and completing over
        // it would flip a cancelled run to 'completed' — the exact double
        // transition `hasFinished` exists to refuse.
        if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // The works and people each analysis names, read once per analysis text.
      case 'link-analysis-mentions': {
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Reading analyses for the titles and people they name')

        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxTitles = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined

        const result = await linkAnalysisMentions({
          maxTitles,
          onLog: (level, message) => addLog(jobId, level, message),
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: ({ processed, total, current }) =>
            updateJobProgress(jobId, processed, total, current),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Analysis mentions pass complete`)
        // Stopped after five failed reads in a row: a provider problem, so the
        // run reads as failed rather than completed.
        if (result.stopped) {
          failJob(
            jobId,
            `Five analyses in a row could not be read; check ${result.role ? mentionsRoleLabel(result.role) : 'the Analysis links role'} in Admin > AI`
          )
        } else if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // The language model's order of each title's nearest neighbours, read by
      // Next from here (core nextFromHere/orderJob.ts).
      case 'order-next-from-here': {
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Ordering the titles closest to each title')

        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxTitles = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined

        const result = await orderNextFromHere({
          scope: await getHouseholdLibraryScope(),
          maxTitles,
          onLog: (level, message) => addLog(jobId, level, message),
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: ({ processed, total, current }) =>
            updateJobProgress(jobId, processed, total, current),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Next from here ordering complete`)
        if (result.stopped) {
          failJob(
            jobId,
            'Five titles in a row could not be ordered. The log says why; if the model did not answer, check the Text Generation role in Admin > AI'
          )
        } else if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // TMDb data for every person the analyses link, so a hover card answers
      // from the cache (routes/discover/refreshAnalysisPeople.ts). Asks TMDb
      // only about people never looked up or older than 90 days.
      case 'refresh-analysis-people': {
        createJobProgress(jobId, name, 2)
        setJobStep(jobId, 0, 'Listing the people the analyses link')
        const result = await refreshAnalysisPeople({
          log: logger,
          onLog: (level, message) => addLog(jobId, level, message),
          onListed: (due) => setJobStep(jobId, 1, 'Asking TMDb about people due', due),
          onProgress: (done, total, current) => updateJobProgress(jobId, done, total, current || undefined),
          shouldCancel: () => isJobCancelled(jobId),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Analysis people refresh complete`)
        if (result.stopped) {
          failJob(
            jobId,
            `TMDb answered for none of ${UNANSWERED_IN_A_ROW_LIMIT} people in a row; check the TMDb key in Admin > Integrations`
          )
        } else if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // === Synopsis translation (per title × language, cached until the source changes) ===
      // Owns its progress record here, like title analysis: without
      // createJobProgress every progress call no-ops and Stop cannot work.
      case 'translate-title-synopses': {
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Translating synopses')

        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxPairs = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined

        const result = await generateTitleTranslations({
          maxPairs,
          onLog: (level, message) => addLog(jobId, level, message),
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: ({ processed, total, current }) =>
            updateJobProgress(jobId, processed, total, current),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Synopsis translation pass complete`)
        // Skipped when cancelled: cancelJob has already filed the run.
        if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // Film analyses: same loop in core (`runTranslationPass`), own switch and cap.
      case 'translate-title-analyses': {
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Translating film analyses')

        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxPairs = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined

        const result = await generateAnalysisTranslations({
          maxPairs,
          onLog: (level, message) => addLog(jobId, level, message),
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: ({ processed, total, current }) =>
            updateJobProgress(jobId, processed, total, current),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Film analysis translation pass complete`)
        // Skipped when cancelled: cancelJob has already filed the run.
        if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // People's biographies: the people the analyses link, listed as
      // refresh-analysis-people lists them (the household's scope); same loop.
      case 'find-season-recaps': {
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Finding season recaps')
        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxSeasons = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined
        const result = await findSeasonRecaps({
          maxSeasons,
          onLog: (level, message) => addLog(jobId, level, message),
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: ({ processed, total, current }) =>
            updateJobProgress(jobId, processed, total, current),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Season recap run complete`)
        if (result.cancelled) break
        if (result.stopped) {
          failJob(jobId, result.stopped)
        } else {
          completeJob(jobId, { ...result })
        }
        break
      }
      case 'translate-person-biographies': {
        createJobProgress(jobId, name, 2)
        setJobStep(jobId, 0, 'Listing the people the analyses link')

        const runLimit = jobDefinitions.find((j) => j.name === name)?.runLimit
        const maxPairs = runLimit
          ? resolveRunLimit(runLimit, (await getJobConfig(name)).maxItemsPerRun)
          : undefined

        const result = await generateBiographyTranslations({
          maxPairs,
          // The biography each profile shows, decided by the profile's own rule
          // from stored answers, so the job translates what readers see.
          listPeople: async () => {
            const scope = await getHouseholdLibraryScope()
            const shouldCancel = () => isJobCancelled(jobId)
            const listed = await analysisLinkedPeople(scope, { shouldCancel })
            if (listed.cancelled) {
              return { names: listed.names, biographies: [], withoutBiography: [], complete: false, cancelled: true }
            }
            const shown = await storedShownBiographies(scope, listed.names, shouldCancel)
            return { names: listed.names, complete: listed.complete, ...shown }
          },
          onListed: () => setJobStep(jobId, 1, 'Translating biographies'),
          onLog: (level, message) => addLog(jobId, level, message),
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: ({ processed, total, current }) =>
            updateJobProgress(jobId, processed, total, current),
        })
        logger.info({ job: name, jobId, ...result }, `✅ Biography translation pass complete`)
        // Skipped when cancelled: cancelJob has already filed the run.
        if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // === Evaluation (reads only; writes nothing anywhere) ===
      case 'evaluate-recommender': {
        // Same registration the title-analysis job was missing: without it
        // every function in jobs/progress.ts silently no-ops on this id.
        createJobProgress(jobId, name, 1)
        setJobStep(jobId, 0, 'Evaluating retrieval')

        // Measure EVERY stored embedding set, not only the active one.
        // Rows are keyed (item, model) inside a per-dimension table, so
        // changing model leaves the previous set in place rather than deleting
        // it -- which is the whole reason two models can be compared without a
        // re-embed in between. An instance holding one set behaves exactly as
        // before; the extra cost is paid only when there is something to
        // compare against.
        // Seeds for the neighbour dump, which the module header calls the
        // PRIMARY instrument. The default is popularSeedIds -- whatever the
        // most people finished -- and that is precisely where two embedding
        // models agree, because a canonical, heavily-written-about film is the
        // easy case both handle. The discriminating seeds are the obscure, the
        // stylistic and the non-English, and popularity structurally excludes
        // all three. So they have to be choosable.
        //
        // Newline-separated, because a film title may contain a comma. Misses
        // are already reported by run.ts, so a wrongly-split list diagnoses
        // itself on the next run rather than silently falling back.
        const seedTitles = await getEvaluationSeedTitles()
        if (seedTitles.length > 0) {
          addLog(jobId, 'info', `🌱 Seeds from settings: ${seedTitles.join(' | ')}`)
        }

        const setsReport = await getEmbeddingSetsReport()
        const stored = setsReport.sets.filter((s) => s.movieCount > 0)
        // No stored set at all falls through to the implicit active-model
        // path, which owns the "nothing to evaluate" message.
        const targets: Array<EmbeddingSetRef | undefined> =
          stored.length > 0
            ? stored.map((s) => ({ modelId: s.model, dimensions: s.dimensions }))
            : [undefined]

        const measured: Array<{ modelId: string; dimensions: number; poolSize: number }> = []
        const reports: NonNullable<Awaited<ReturnType<typeof runEvaluation>>>[] = []
        let result: Awaited<ReturnType<typeof runEvaluation>> = null

        for (const set of targets) {
          if (isJobCancelled(jobId)) break
          const one = await runEvaluation({
            mediaType: 'movie',
            set,
            seedTitles: seedTitles.length > 0 ? seedTitles : undefined,
            // The whole report is written through addLog, because the job log is
            // where it gets read -- in the console and in `docker logs` -- and a
            // structured return value nothing renders would be invisible.
            onLog: (line) => addLog(jobId, 'info', line),
            shouldCancel: () => isJobCancelled(jobId),
          })
          if (one) {
            measured.push({
              modelId: one.modelId,
              dimensions: one.dimensions,
              poolSize: one.poolSize,
            })
            reports.push(one)
            result = one

            // Archived because the log cannot hold this. The report is ~450
            // entries per set and the log is trimmed to 500 live / 300 stored,
            // so a two-set run -- the only kind that can answer a comparison --
            // loses one of the two summary tables every time.
            //
            // Swallowed like pruneOldRecommendationRuns: forty minutes of
            // measurement has already happened, and failing the job over the
            // bookkeeping would throw away the log report as well.
            try {
              const runId = await saveEvaluationReport(one, { jobId })
              addLog(jobId, 'info', `💾 Archived as run ${runId} (${one.modelId})`)
            } catch (err) {
              logger.warn({ job: name, jobId, err }, 'Failed to archive evaluation report')
              addLog(
                jobId,
                'warn',
                `⚠️  Could not archive this set's results — the report below is the only copy.`
              )
            }
          }
        }

        // The comparison, re-stated at the very end.
        //
        // Each set's own report is ~450 log entries and the log keeps a 30-entry
        // head plus a tail, so on a two-set run the second set's summary table
        // is always in the discarded middle. What survived was one set's table
        // sitting above ANOTHER set's neighbour dump, with nothing on screen
        // saying they were different sets -- a report that reads as coherent
        // and is not. The tail is the half that survives, so the numbers go
        // here, with the set named on every row.
        if (reports.length > 0) {
          const asPct = (value: number | undefined) => `${((value ?? 0) * 100).toFixed(1)}%`

          addLog(jobId, 'info', '')
          addLog(jobId, 'info', '═══ Comparison — every set measured in this run ═══')
          reports.forEach((report, index) => {
            addLog(
              jobId,
              'info',
              `  [${index + 1}] ${report.modelId} — ${report.poolSize} titles, ${report.dimensions}d`
            )
          })

          addLog(jobId, 'info', '')
          addLog(
            jobId,
            'info',
            `  set ${'variant'.padEnd(10)} ${'med pct'.padStart(8)} ${'ndcg@20'.padStart(9)} ` +
              `${'ndcg@100'.padStart(9)} ${'ndcg@500'.padStart(9)}`
          )
          reports.forEach((report, index) => {
            for (const variant of report.variants) {
              const aggregate = variant.aggregate
              addLog(
                jobId,
                'info',
                `  [${index + 1}] ${variant.variant.padEnd(10)} ` +
                  `${asPct(aggregate.medianPercentile).padStart(8)} ` +
                  `${asPct(aggregate.ndcg[20]).padStart(9)} ` +
                  `${asPct(aggregate.ndcg[100]).padStart(9)} ` +
                  `${asPct(aggregate.ndcg[500]).padStart(9)}`
              )
            }
          })
          addLog(jobId, 'info', '')
          addLog(
            jobId,
            'info',
            '📥 Per-viewer figures and the full neighbour dump are archived — download them as CSV from Admin → Recommendations → Evaluation.'
          )
        }

        // Ranking two sets over two different libraries is not a comparison.
        // A set the embedding job never finished is a smaller pool, and both
        // medianPercentile and ndcg at a deep cutoff read better on one -- so
        // say so rather than letting the table imply a winner.
        if (new Set(measured.map((m) => m.poolSize)).size > 1) {
          addLog(
            jobId,
            'warn',
            `⚠️  Sets cover different numbers of titles (${measured
              .map((m) => `${m.modelId}: ${m.poolSize}`)
              .join(', ')}). Those figures are NOT directly comparable — finish the shorter set first.`
          )
        }

        logger.info(
          {
            job: name,
            jobId,
            // Per set, because poolSize is the confound that decides whether
            // any of these numbers are comparable -- and a bare figure taken
            // from whichever set happened to run last names nothing. The
            // addLog report carries the detail, but this is the line that
            // gets grepped out of docker logs.
            sets: measured,
            // Run-level, and correctly so: the splits are built from watch
            // history and never from a matrix, so every set was scored
            // against the same viewers and the same answer key.
            qualifiedUsers: result?.qualifiedUsers ?? 0,
            skippedUsers: result?.skippedUsers ?? 0,
          },
          `✅ Recommender evaluation complete`
        )
        if (!isJobCancelled(jobId)) {
          completeJob(jobId, {
            qualifiedUsers: result?.qualifiedUsers ?? 0,
            skippedUsers: result?.skippedUsers ?? 0,
          })
        }
        break
      }
      case 'refresh-embedding-centering': {
        // createJobProgress is mandatory: without it every function in
        // jobs/progress.ts silently no-ops on this id -- empty bar, empty log,
        // no job_runs row, and a Stop button that cannot work.
        createJobProgress(jobId, name, 2)

        let step = 0
        const totals: Record<string, number> = {}
        for (const mediaType of ['movie', 'series'] as const) {
          if (isJobCancelled(jobId)) break
          setJobStep(jobId, step++, `Centring ${mediaType} embeddings`)
          addLog(jobId, 'info', `Recomputing the library mean for ${mediaType}...`)
          const { updated, skipped } = await refreshCenteredEmbeddings(mediaType)
          totals[mediaType] = updated
          addLog(
            jobId,
            'info',
            skipped
              ? `No embedding model configured; skipped ${mediaType}`
              : `Recentred ${updated} ${mediaType} embeddings`
          )
        }

        // A rebuild is REQUIRED before any of this reaches a recommendation:
        // profiles keep the space they were built in, so nothing changes until
        // someone runs rebuild-taste-profiles. Said in the log because that is
        // where an operator will look for what to do next.
        addLog(
          jobId,
          'info',
          'Done. No recommendation changes until rebuild-taste-profiles runs -- profiles keep the space they were built in.'
        )

        if (!isJobCancelled(jobId)) {
          completeJob(jobId, totals)
        }
        break
      }
      // === Taste Profiles ===
      case 'rebuild-taste-profiles': {
        const result = await rebuildAllTasteProfiles(jobId)
        logger.info(
          {
            job: name,
            jobId,
            usersProcessed: result.usersProcessed,
            rebuilt: result.rebuilt,
            skippedLocked: result.skippedLocked,
            skippedNoData: result.skippedNoData,
            failed: result.failed,
          },
          `✅ Taste profile rebuild complete`
        )
        break
      }
      // === Top Picks Jobs ===
      case 'refresh-top-picks': {
        const result = await refreshTopPicks(jobId)
        logger.info(
          {
            job: name,
            jobId,
            moviesCount: result.moviesCount,
            seriesCount: result.seriesCount,
            usersUpdated: result.usersUpdated,
          },
          `✅ Top Picks refresh complete`
        )
        break
      }
      case 'auto-request-top-picks': {
        const { runAutoRequestJob } = await import('@aperture/core')
        const result = await runAutoRequestJob(jobId)
        logger.info(
          {
            job: name,
            jobId,
            moviesRequested: result.moviesRequested,
            seriesRequested: result.seriesRequested,
            moviesSkipped: result.moviesSkipped,
            seriesSkipped: result.seriesSkipped,
          },
          `✅ Auto-request Top Picks complete`
        )
        break
      }
      // === Legacy library output removal ===
      case 'remove-legacy-libraries': {
        // Completes, fails or (when cancelled) leaves the run record to
        // cancelJob itself, like the library jobs it undoes.
        const result = await removeGeneratedLibraries(jobId)
        logger.info({ job: name, jobId, ...result }, `✅ Legacy library removal finished`)
        break
      }
      // === Emby Home Screen Rows ===
      case 'sync-home-sections': {
        const { syncHomeSections } = await import('@aperture/core')
        const result = await syncHomeSections(jobId)
        logger.info(
          {
            job: name,
            jobId,
            skipped: result.skipped,
            viewersProcessed: result.viewersProcessed,
            sectionsCreated: result.sectionsCreated,
            sectionsUpdated: result.sectionsUpdated,
            sectionsRemoved: result.sectionsRemoved,
            tagsApplied: result.tagsApplied,
            tagsRemoved: result.tagsRemoved,
            errorCount: result.errorCount,
          },
          `✅ Home sections sync complete`
        )
        break
      }
      // === LLDAP Email Sync Job ===
      case 'sync-lldap-emails': {
        const result = await syncLldapEmails(jobId)
        logger.info(
          {
            job: name,
            jobId,
            matched: result.matched,
            updated: result.updated,
            skipped: result.skipped,
          },
          `✅ LLDAP email sync complete`
        )
        break
      }
      // === Notification emails ===
      case 'send-notification-emails': {
        createJobProgress(jobId, 'send-notification-emails', 1)
        setJobStep(jobId, 0, 'Sending notification emails')
        const result = await sendNotificationEmails({
          shouldCancel: () => isJobCancelled(jobId),
          log: (level, message) => addLog(jobId, level, message),
        })
        if (result.cancelled) break
        addLog(
          jobId,
          'info',
          `${result.sent} sent, ${result.nothingNew} with nothing new, ${result.started} started, ${result.failed} not sent`
        )
        completeJob(jobId, { ...result })
        logger.info({ job: name, jobId, ...result }, `✅ Notification emails complete`)
        break
      }
      // === Trakt Sync Job ===
      case 'sync-trakt-ratings': {
        const result = await syncAllTraktRatings(jobId)
        logger.info(
          {
            job: name,
            jobId,
            usersProcessed: result.usersProcessed,
            ratingsImported: result.ratingsImported,
            errors: result.errors,
          },
          `✅ Trakt ratings sync complete`
        )
        break
      }
      case 'sync-watching-favorites': {
        const result = await processWatchingFavoritesForAllUsers(jobId)
        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
            users: result.users.length,
          },
          `✅ Watching favorites sync complete`
        )
        break
      }
      // === Assistant Suggestions Job ===
      case 'refresh-assistant-suggestions': {
        const result = await refreshAssistantSuggestions(jobId)
        logger.info(
          {
            job: name,
            jobId,
            usersProcessed: result.usersProcessed,
            errors: result.errors,
          },
          `✅ Assistant suggestions refresh complete`
        )
        break
      }
      // === Ratings refresh (the numbers that move, unlike metadata) ===
      case 'refresh-ratings': {
        // Sized from RATING_SOURCE_IDS rather than a literal, because the
        // executor has to create the progress record before the job reads its
        // own config: a hand-written count here is the second copy that stops
        // matching, and the bar then finishes at 50% or runs past 100%.
        // Disabled sources still report a step, so the bar advances past them.
        createJobProgress(jobId, name, RATING_SOURCE_IDS.length)

        const result = await refreshRatings({
          onLog: (level, message) => addLog(jobId, level, message),
          onStep: (index, label) => setJobStep(jobId, index, label),
          // Cancellation is polled inside the scan and between writes. An 8 MB
          // download plus 1.5M lines is a minute or so, which is long enough
          // that Stop has to do something observable.
          shouldCancel: () => isJobCancelled(jobId),
          onProgress: (processed, total, currentItem) =>
            updateJobProgress(jobId, processed, total, currentItem),
        })
        logger.info(
          {
            job: name,
            jobId,
            sourcesRun: result.sourcesRun,
            sourcesFailed: result.sourcesFailed,
            sourcesSkipped: result.sourcesSkipped,
            imdbMatched: result.imdb?.matched,
            imdbMoviesUpdated: result.imdb?.moviesUpdated,
            imdbSeriesUpdated: result.imdb?.seriesUpdated,
            cancelled: result.cancelled,
          },
          `✅ Ratings refresh complete`
        )
        // The IMDb figures the unified rating leads with just moved (F-167).
        await refreshQualityRatingsSafely('movie')
        await refreshQualityRatingsSafely('series')
        // Skipped when cancelled: cancelJob has already filed the job_runs row,
        // and completing over it would flip a cancelled run to 'completed'.
        if (!result.cancelled) {
          completeJob(jobId, { ...result })
        }
        break
      }
      // === Metadata Enrichment Job ===
      case 'enrich-metadata': {
        const result = await enrichMetadata(jobId)
        logger.info(
          {
            job: name,
            jobId,
            moviesEnriched: result.moviesEnriched,
            seriesEnriched: result.seriesEnriched,
            collectionsCreated: result.collectionsCreated,
          },
          `✅ Metadata enrichment complete`
        )
        // OMDb and TMDb write the ratings the unified one is made of (F-167).
        await refreshQualityRatingsSafely('movie')
        await refreshQualityRatingsSafely('series')
        break
      }
      // === Studio Logo Enrichment Job ===
      case 'enrich-studio-logos': {
        const result = await enrichStudioLogos(jobId)
        logger.info(
          {
            job: name,
            jobId,
            studiosEnriched: result.studiosEnriched,
            networksEnriched: result.networksEnriched,
            mediaServerImages: result.mediaServerImages,
          },
          `✅ Studio logo enrichment complete`
        )
        break
      }
      // === MDBList Enrichment Job ===
      case 'enrich-mdblist': {
        const result = await enrichMDBListMetadata(jobId)
        logger.info(
          {
            job: name,
            jobId,
            moviesEnriched: result.moviesEnriched,
            seriesEnriched: result.seriesEnriched,
          },
          // Not "complete": a run MDBList stopped answering fails its own job
          // and still returns, so what it wrote is rated below (F-171).
          `MDBList enrichment finished`
        )
        // MDBList writes RT and Metacritic (F-167).
        await refreshQualityRatingsSafely('movie')
        await refreshQualityRatingsSafely('series')
        break
      }
      // === Database Backup Job ===
      case 'backup-database': {
        const result = await createBackup()
        if (!result.success) {
          throw new Error(result.error || 'Backup failed')
        }
        logger.info(
          {
            job: name,
            jobId,
            filename: result.filename,
            sizeBytes: result.sizeBytes,
            duration: result.duration,
          },
          `✅ Database backup complete`
        )
        break
      }
      // === Auth Cleanup Job ===
      case 'cleanup-auth-state': {
        const result = await cleanupExpiredAuthState()
        completeJob(jobId, { ...result })
        logger.info({ job: name, jobId, ...result }, `✅ Auth cleanup complete`)
        break
      }
      // === AI Pricing Cache Job ===
      case 'refresh-ai-pricing': {
        createJobProgress(jobId, 'refresh-ai-pricing', 2)

        setJobStep(jobId, 0, 'Checking cache status')
        const statusBefore = await getPricingCacheStatus()
        addLog(
          jobId,
          'info',
          `Current cache: ${statusBefore.cached ? `${statusBefore.modelCount} models` : 'empty'}${statusBefore.isStale ? ' (stale)' : ''}`
        )

        setJobStep(jobId, 1, 'Fetching pricing data from Helicone API')
        addLog(jobId, 'info', '🔄 Fetching latest pricing data...')

        await refreshPricingCache()

        const statusAfter = await getPricingCacheStatus()
        addLog(jobId, 'info', `✅ Loaded ${statusAfter.modelCount} model pricing entries`)

        completeJob(jobId, {
          modelCount: statusAfter.modelCount,
          fetchedAt: statusAfter.fetchedAt?.toISOString(),
          cached: statusAfter.cached,
        })

        logger.info(
          {
            job: name,
            jobId,
            cached: statusAfter.cached,
            modelCount: statusAfter.modelCount,
            fetchedAt: statusAfter.fetchedAt,
          },
          `✅ AI pricing cache refreshed`
        )
        break
      }
      // === Discovery Suggestions Job ===
      case 'refresh-library-gaps': {
        createJobProgress(jobId, 'refresh-library-gaps', 4)
        const result = await runLibraryGapAnalysis({ jobId })
        // A cancelled scan kept nothing, and cancelJob already wrote its job_runs row.
        if (!result.cancelled) {
          completeJob(jobId, {
            runId: result.runId,
            collectionsScanned: result.collectionsScanned,
            totalParts: result.totalParts,
            ownedParts: result.ownedParts,
            missingCount: result.missingCount,
          })
          logger.info(
            {
              job: name,
              jobId,
              runId: result.runId,
              missingCount: result.missingCount,
            },
            `✅ Library gap analysis complete`
          )
        }
        break
      }
      case 'refresh-series-gaps': {
        createJobProgress(jobId, 'refresh-series-gaps', 3)
        const result = await runSeriesGapAnalysis({ jobId })
        // A cancelled scan kept nothing, and cancelJob already wrote its job_runs row.
        if (!result.cancelled) {
          completeJob(jobId, {
            runId: result.runId,
            showsScanned: result.showsScanned,
            showsListed: result.showsListed,
            missingSeasons: result.missingSeasons,
            partialSeasons: result.partialSeasons,
          })
          logger.info(
            { job: name, jobId, runId: result.runId, missingSeasons: result.missingSeasons },
            `✅ TV gap analysis complete`
          )
        }
        break
      }
      case 'generate-discovery-suggestions': {
        createJobProgress(jobId, 'generate-discovery-suggestions', 2)

        setJobStep(jobId, 0, 'Checking prerequisites')
        addLog(jobId, 'info', '🔍 Checking Seerr configuration and user enablement...')

        const result = await generateDiscoveryForAllUsers(await getDiscoveryConfig(), jobId)

        if (result.success === 0 && result.failed === 0 && !result.cancelled) {
          addLog(
            jobId,
            'warn',
            '⚠️ No users have discovery enabled. Enable discovery for users in Admin → Users.'
          )
        }

        // A cancelled run keeps what it already generated but must not call
        // completeJob -- cancelJob has already written the job_runs row, and
        // reporting completion would overwrite the fact that it was stopped.
        if (result.cancelled) {
          logger.info(
            { job: name, jobId, success: result.success, failed: result.failed },
            `🛑 Discovery suggestions generation cancelled`
          )
          break
        }

        setJobStep(jobId, 1, 'Complete')
        completeJob(jobId, {
          success: result.success,
          failed: result.failed,
        })

        logger.info(
          {
            job: name,
            jobId,
            success: result.success,
            failed: result.failed,
          },
          `✅ Discovery suggestions generation complete`
        )
        break
      }
      case 'reconcile-discovery-requests': {
        createJobProgress(jobId, 'reconcile-discovery-requests', 1)

        setJobStep(jobId, 0, 'Reconciling request statuses')
        addLog(jobId, 'info', '🔄 Checking Seerr for request status changes...')

        const result = await reconcileDiscoveryRequests(() => isJobCancelled(jobId))

        addLog(
          jobId,
          'info',
          `📋 Checked ${result.checked}, updated ${result.updated}` +
            (result.strandedFailed > 0
              ? `, wrote off ${result.strandedFailed} submission(s) that never reached Seerr`
              : '') +
            (result.unconfirmedFound > 0
              ? `, found ${result.unconfirmedFound} unanswered request(s) in Seerr`
              : '') +
            (result.unconfirmedFailed > 0
              ? `, ${result.unconfirmedFailed} unanswered request(s) Seerr has no record of`
              : '') +
            (result.unreachable > 0 ? `, ${result.unreachable} unreachable` : '')
        )

        if (result.cancelled) {
          logger.info({ job: name, jobId, ...result }, `🛑 Discovery request reconciliation cancelled`)
          break
        }

        completeJob(jobId, {
          checked: result.checked,
          updated: result.updated,
          strandedFailed: result.strandedFailed,
          unconfirmedFound: result.unconfirmedFound,
          unconfirmedFailed: result.unconfirmedFailed,
          unreachable: result.unreachable,
        })

        logger.info({ job: name, jobId, ...result }, `✅ Discovery request reconciliation complete`)
        break
      }
      default:
        throw new Error(`Unknown job: ${name}`)
    }

    const duration = Date.now() - startTime
    logger.info({ job: name, jobId, duration }, `🏁 Job completed: ${name} (${duration}ms)`)
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Unknown error'
    logger.error({ job: name, jobId, err }, `❌ Job failed: ${name}`)
    failJob(jobId, error)
    throw err
  } finally {
    releaseJob(name, jobId)
  }
}
