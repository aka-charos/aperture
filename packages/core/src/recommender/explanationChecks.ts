/**
 * Check the written recommendation explanations with the decision model, and
 * read the checks back beside the operator's labels. The rules — what the
 * model is shown and asked, how answers and labels are read — are pure and
 * live in ./explanationCheck.ts.
 *
 * SHADOW ONLY. Nothing a viewer sees reads these results. The job measures;
 * the card shows how often each check fails and asks the operator to accept or
 * reject explanations blind, which is what says whether the checks can be
 * trusted. Only then is acting on them (regenerating a failing explanation,
 * or fixing the prompt) a decision with evidence behind it.
 *
 * The explanations are the ones every reader resolves: the newest completed
 * run per viewer and media type. The context each was written from is rebuilt
 * from the same sources the writer used — the fact loader, the analysis
 * grounding, the reception wording, the reserved-slot origin, and the heading
 * evidenceSupportsCause decides — so "not in the data" means the data the
 * writer actually had.
 */
import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import {
  askDecisionModel,
  getDecisionModelConfig,
  resolveDecisionEndpoint,
  DecisionModelError,
} from '../lib/decisionModel.js'
import { isSystemicDecisionFailure, sanitizeDecisionModelConfig } from '../lib/decisionModelRules.js'
import {
  createJobProgress,
  setJobStep,
  updateJobProgress,
  addLog,
  completeJob,
  failJob,
  isJobCancelled,
} from '../jobs/progress.js'
import { formatAnalysisGrounding, loadAnalysisGrounding } from '../analysis/grounding.js'
import type { JudgedTitleFacts } from './evidenceJudgment.js'
import { evidenceSupportsCause } from './evidenceStrength.js'
import { labellingOrder } from './evidenceLabelling.js'
import {
  EXPLANATION_CHECKS,
  buildExplanationCheckRequest,
  explanationFailures,
  explanationHash,
  historyExplainsOrigin,
  pickOrigin,
  readExplanationChecks,
  receptionLabel,
  tallyExplanationAgreement,
  isExplanationLabel,
  type ExplanationAgreement,
  type ExplanationCheckId,
  type ExplanationCheckInput,
  type ExplanationCheckScores,
  type ExplanationHeading,
  type ExplanationLabel,
  type PickOrigin,
  type ViewerContext,
} from './explanationCheck.js'
import { getUserTasteContext, WATCHED_FILMS_HEADING, watchedFilmEntry } from './movies/explanations.js'
import {
  getUserSeriesTasteContext,
  MOST_WATCHED_SERIES_HEADING,
  watchedSeriesEntry,
} from './series/explanations.js'
import { NEWEST_RUNS_SQL, loadJudgedTitleFacts } from './judgeEvidence.js'
import { authorTieTexts, describeStanding, likedTieTexts, type OwnStanding } from './shared/explanationPrompt.js'
import { readAuthorMatch, type StoredAuthorMatch } from './shared/authorAffinity.js'
import { likedIsReason, readLikedMatch, type StoredLikedMatch } from './shared/likedLists.js'
import { resolveAuthorTitles } from './authorRecord.js'
import { resolveLikedTitles } from './likedListsLoad.js'
import type { InterestEvidence } from './shared/interestEvidence.js'

const logger = createChildLogger('explanation-checks')

export const CHECK_EXPLANATIONS_JOB = 'check-recommendation-explanations'
const CONSECUTIVE_FAILURE_LIMIT = 3

type MediaType = 'movie' | 'series'

interface CandidateExplanation {
  hash: string
  mediaType: MediaType
  pickId: string
  /** Whose recommendation it is: the writer opened its prompt with their taste. */
  userId: string | null
  explanation: string
  heading: ExplanationHeading
  origin: PickOrigin
  interestText: string | null
  /** A taste-twin pick's shared title ids, which the writer was given as titles. */
  sharedIds: string[]
  /** A taste-twin pick's own standing, which the writer was told. */
  standing?: OwnStanding
  /** A stated-interest pick's evidence, which the writer was told. */
  interestEvidence?: InterestEvidence
  /** A stated-interest pick stored before evidence existed. */
  interestLegacy?: boolean
  ratingScore: number | null
  watchedIds: string[]
  /** The author-term tie the writer was given, from score_breakdown. */
  authorMatch: StoredAuthorMatch | null
  /** The liked films the writer was given with it, from score_breakdown (films only). */
  likedMatch: StoredLikedMatch | null
  /**
   * Whether the writer was allowed to give the viewer's own history as the
   * reason (shared/explanationPrompt.ts historyExplainsPick): a ranked pick,
   * or a twin pick their own score had already placed. Decides the heading and
   * whether the writer saw the author tie, exactly as the generators decide.
   */
  historyExplains: boolean
}


/**
 * Every explanation on the newest runs, with the heading its writer was given.
 * One query for the picks and one for their evidence; the same text appearing
 * twice (it should not) is kept once.
 */
async function loadCandidateExplanations(): Promise<CandidateExplanation[]> {
  const picks = await query<{
    candidate_id: string
    media_type: string
    user_id: string | null
    pick_id: string
    ai_explanation: string
    rating_score: number | string | null
    score_breakdown: unknown
  }>(
    `WITH latest AS (${NEWEST_RUNS_SQL})
     SELECT rc.id AS candidate_id, l.media_type, l.user_id,
            COALESCE(rc.movie_id, rc.series_id) AS pick_id,
            rc.ai_explanation, rc.rating_score, rc.score_breakdown
     FROM latest l
     JOIN recommendation_candidates rc ON rc.run_id = l.id AND rc.is_selected = true
     WHERE rc.ai_explanation IS NOT NULL AND length(trim(rc.ai_explanation)) > 0`
  )
  if (picks.rows.length === 0) return []

  const evidence = await query<{
    candidate_id: string
    watched_id: string
    similarity: number | string | null
    judged_connection: number | string | null
  }>(
    `SELECT re.candidate_id,
            COALESCE(re.similar_movie_id, re.similar_series_id) AS watched_id,
            re.similarity, re.judged_connection
     FROM recommendation_evidence re
     WHERE re.candidate_id = ANY($1::uuid[])
     ORDER BY re.candidate_id, re.similarity DESC`,
    [picks.rows.map((p) => p.candidate_id)]
  )
  const evidenceByCandidate = new Map<string, typeof evidence.rows>()
  for (const row of evidence.rows) {
    const list = evidenceByCandidate.get(row.candidate_id)
    if (list) list.push(row)
    else evidenceByCandidate.set(row.candidate_id, [row])
  }

  const out = new Map<string, CandidateExplanation>()
  for (const p of picks.rows) {
    const mediaType = p.media_type === 'series' ? 'series' : p.media_type === 'movie' ? 'movie' : null
    if (!mediaType || !p.pick_id) continue
    const hash = explanationHash(p.ai_explanation)
    if (out.has(hash)) continue
    const rows = evidenceByCandidate.get(p.candidate_id) ?? []
    const { origin, interestText, sharedIds, standing, ownTasteLeads, interestEvidence, interestLegacy } = pickOrigin(
      p.score_breakdown
    )
    // The heading the writer saw: a pick the history may not explain (a
    // reserved slot, unless a twin pick the viewer's own score had placed)
    // always gets the hedged one; the rest get whatever evidenceSupportsCause
    // decides, which is the same read the explanation prompt makes.
    const historyExplains = historyExplainsOrigin(origin, ownTasteLeads)
    const heading: ExplanationHeading =
      !historyExplains
        ? 'contextOnly'
        : evidenceSupportsCause(
              rows.map((r) => ({ similarity: r.similarity, judgedConnection: r.judged_connection }))
            )
          ? 'reason'
          : 'contextOnly'
    const rating = p.rating_score == null ? null : Number.parseFloat(String(p.rating_score))
    out.set(hash, {
      hash,
      mediaType,
      pickId: p.pick_id,
      userId: p.user_id,
      explanation: p.ai_explanation,
      heading,
      origin,
      interestText,
      sharedIds,
      standing,
      interestEvidence,
      interestLegacy,
      ratingScore: Number.isFinite(rating) ? rating : null,
      watchedIds: rows.map((r) => r.watched_id).filter(Boolean),
      authorMatch: readAuthorMatch(p.score_breakdown),
      likedMatch: readLikedMatch(p.score_breakdown),
      historyExplains,
    })
  }
  return [...out.values()]
}

interface CheckContext {
  facts: Map<string, JudgedTitleFacts>
  analysis: Map<string, string>
  /** Series status, keyed series:id. Only loaded for checking. */
  status: Map<string, string>
  /** The writer's taste block per viewer and media type, keyed media:user. Only loaded for checking. */
  viewers: Map<string, ViewerContext>
  /** Titles named by author ties, keyed media:id, resolved as the writer resolves them. Only loaded for checking. */
  authorTitles: Map<string, string>
  /** Films named by liked-titles matches, by id, resolved as the writer resolves them. */
  likedTitles: Map<string, string>
}

const withYear = (title: string, year: number | null) => (year != null ? `${title} (${year})` : title)

/**
 * The taste block each writer opens its prompt with, from the writers' own
 * loaders — never a copy of their queries. One load per viewer and media type.
 */
async function loadViewerContexts(items: CandidateExplanation[]): Promise<Map<string, ViewerContext>> {
  const out = new Map<string, ViewerContext>()
  const wanted = new Map<string, { mediaType: MediaType; userId: string }>()
  for (const item of items) {
    if (item.userId) wanted.set(`${item.mediaType}:${item.userId}`, { mediaType: item.mediaType, userId: item.userId })
  }
  for (const [key, { mediaType, userId }] of wanted) {
    try {
      if (mediaType === 'movie') {
        const taste = await getUserTasteContext(userId)
        out.set(key, {
          topGenres: taste.topGenres,
          // The writer's own heading and entries, favourites marked as it saw them.
          titles: { heading: WATCHED_FILMS_HEADING, entries: taste.watchedFilms.map(watchedFilmEntry) },
          watchlist: taste.watchlist.map((m) => withYear(m.title, m.year)),
          tasteProfile: taste.tasteSynopsis,
        })
      } else {
        const taste = await getUserSeriesTasteContext(userId)
        out.set(key, {
          topGenres: taste.topGenres,
          titles: { heading: MOST_WATCHED_SERIES_HEADING, entries: taste.favoriteSeries.map(watchedSeriesEntry) },
          watchlist: taste.watchlist.map((s) => withYear(s.title, s.year)),
          tasteProfile: taste.tasteSynopsis,
        })
      }
    } catch (err) {
      // Without it the check would over-flag this viewer's explanations; the
      // log says so rather than the check silently changing meaning.
      logger.warn({ err, userId, mediaType }, 'Could not load the viewer taste block for checking')
    }
  }
  return out
}

/**
 * `full` loads everything the writer saw (for checking); without it, only
 * what the queue displays — titles and years.
 */
async function loadContext(items: CandidateExplanation[], full = false): Promise<CheckContext> {
  const ids: Record<MediaType, Set<string>> = { movie: new Set(), series: new Set() }
  const pickIds: Record<MediaType, Set<string>> = { movie: new Set(), series: new Set() }
  for (const item of items) {
    ids[item.mediaType].add(item.pickId)
    pickIds[item.mediaType].add(item.pickId)
    for (const w of item.watchedIds) ids[item.mediaType].add(w)
    if (full) for (const s of item.sharedIds) ids[item.mediaType].add(s)
  }
  const [movieFacts, seriesFacts, movieAnalysis, seriesAnalysis] = await Promise.all([
    loadJudgedTitleFacts('movie', [...ids.movie]),
    loadJudgedTitleFacts('series', [...ids.series]),
    loadAnalysisGrounding('movie', [...pickIds.movie]),
    loadAnalysisGrounding('series', [...pickIds.series]),
  ])
  const facts = new Map<string, JudgedTitleFacts>()
  for (const [id, f] of movieFacts) facts.set(`movie:${id}`, f)
  for (const [id, f] of seriesFacts) facts.set(`series:${id}`, f)
  const analysis = new Map<string, string>()
  for (const [mediaType, grounding] of [
    ['movie', movieAnalysis],
    ['series', seriesAnalysis],
  ] as const) {
    for (const [id, parts] of grounding) {
      const text = formatAnalysisGrounding(parts, '')
      if (text) analysis.set(`${mediaType}:${id}`, text.trim())
    }
  }

  const status = new Map<string, string>()
  let viewers = new Map<string, ViewerContext>()
  const authorTitles = new Map<string, string>()
  let likedTitles = new Map<string, string>()
  if (full) {
    // Independent reads, run together. Author titles only for ranked picks:
    // a reserved-slot pick's writer was never given the tie (writerSawAuthorTie).
    const tieTitles = (mediaType: 'movie' | 'series') =>
      resolveAuthorTitles(
        items
          .filter((item) => item.mediaType === mediaType && writerSawAuthorTie(item))
          .map((item) => item.authorMatch),
        mediaType
      )
    const [movieTitles, seriesTitles, statusRows, viewerContexts, likedNames] = await Promise.all([
      tieTitles('movie'),
      tieTitles('series'),
      pickIds.series.size > 0
        ? query<{ id: string; status: string | null }>(
            `SELECT id, status FROM series WHERE id = ANY($1::uuid[]) AND status IS NOT NULL`,
            [[...pickIds.series]]
          ).then((result) => result.rows)
        : Promise.resolve([]),
      loadViewerContexts(items),
      resolveLikedTitles(items.filter(writerSawLikedFilms).map((item) => item.likedMatch)),
    ])
    likedTitles = likedNames
    for (const [id, title] of movieTitles) authorTitles.set(`movie:${id}`, title)
    for (const [id, title] of seriesTitles) authorTitles.set(`series:${id}`, title)
    for (const row of statusRows) if (row.status) status.set(`series:${row.id}`, row.status)
    viewers = viewerContexts
  }
  return { facts, analysis, status, viewers, authorTitles, likedTitles }
}

/**
 * Whether the writer was given this pick's author tie: only where the history
 * may explain the pick (historyExplainsPick), and the checker must see exactly
 * what the writer saw.
 */
function writerSawAuthorTie(item: CandidateExplanation): boolean {
  return item.historyExplains && item.authorMatch != null
}

/** The same for the liked films it stands close to, which need the "reason" heading too (movies/explanations.ts). */
function writerSawLikedFilms(item: CandidateExplanation): boolean {
  return item.heading === 'reason' && likedIsReason(item.likedMatch)
}

function toInput(item: CandidateExplanation, context: CheckContext): ExplanationCheckInput | null {
  const pick = context.facts.get(`${item.mediaType}:${item.pickId}`)
  if (!pick) return null
  return {
    mediaType: item.mediaType,
    explanation: item.explanation,
    heading: item.heading,
    origin: item.origin,
    interestText: item.interestText,
    interestEvidence: item.interestEvidence ?? null,
    interestLegacy: item.interestLegacy === true,
    reception: receptionLabel(item.mediaType, item.ratingScore),
    pick,
    analysis: context.analysis.get(`${item.mediaType}:${item.pickId}`) ?? null,
    status: context.status.get(`${item.mediaType}:${item.pickId}`) ?? null,
    watched: item.watchedIds
      .map((id) => context.facts.get(`${item.mediaType}:${id}`))
      .filter((f): f is JudgedTitleFacts => f != null),
    viewer: item.userId ? (context.viewers.get(`${item.mediaType}:${item.userId}`) ?? null) : null,
    sharedWithKindredViewer: item.sharedIds
      .map((id) => context.facts.get(`${item.mediaType}:${id}`))
      .filter((f): f is JudgedTitleFacts => f != null)
      .map((f) => withYear(f.title, f.year)),
    kindredViewerStanding: describeStanding(item.standing) ?? undefined,
    kindredViewerOwnTasteLeads: item.origin === 'kindredViewer' && item.historyExplains,
    sameMakerAs: authorTieTexts(
      writerSawAuthorTie(item) ? item.authorMatch?.people : undefined,
      new Map(
        (item.authorMatch?.people ?? []).flatMap((p) =>
          p.titleIds.flatMap((id) => {
            const title = context.authorTitles.get(`${item.mediaType}:${id}`)
            return title ? [[id, title] as const] : []
          })
        )
      )
    ),
    closeToWatched: writerSawLikedFilms(item) ? likedTieTexts(item.likedMatch, context.likedTitles) : [],
  }
}

export interface ExplanationCheckRunResult {
  explanations: number
  checked: number
  skipped: number
  failed: number
  flagged: number
  cancelled: boolean
}

/**
 * The job: check every explanation on the newest runs that has not already
 * been checked with this model. Uses the decision model as configured on the
 * card whether or not judging is switched on — this is a measurement, not a
 * feature, and it is run by hand.
 */
export async function checkRecommendationExplanations(jobId: string): Promise<ExplanationCheckRunResult> {
  const result: ExplanationCheckRunResult = {
    explanations: 0,
    checked: 0,
    skipped: 0,
    failed: 0,
    flagged: 0,
    cancelled: false,
  }
  createJobProgress(jobId, CHECK_EXPLANATIONS_JOB, 2)

  try {
    setJobStep(jobId, 0, 'Loading explanations')
    const config = sanitizeDecisionModelConfig({ ...(await getDecisionModelConfig()), enabled: true })
    const endpoint = await resolveDecisionEndpoint(config)
    if (!endpoint.ok) {
      addLog(jobId, 'error', `❌ The decision model cannot be called: ${endpoint.reason}`)
      failJob(jobId, endpoint.reason)
      return result
    }

    const items = await loadCandidateExplanations()
    result.explanations = items.length
    // A check is reused only when it was made with this model AND under the
    // heading the explanation is judged against now: the heading follows the
    // stored verdicts, which can be cleared or re-judged, and a check made
    // against the other heading answers a different question.
    const done = await query<{ explanation_hash: string; heading: string }>(
      `SELECT explanation_hash, heading FROM explanation_checks WHERE requested_model = $1`,
      [config.model]
    )
    const headingByHash = new Map(done.rows.map((r) => [r.explanation_hash, r.heading]))
    const todo = items.filter((i) => headingByHash.get(i.hash) !== i.heading)
    result.skipped = items.length - todo.length
    addLog(
      jobId,
      'info',
      `🔎 ${items.length} explanation(s) on the newest runs; ${result.skipped} already checked with ${config.model}, ${todo.length} to check`
    )
    if (todo.length === 0) {
      completeJob(jobId, { ...result })
      return result
    }

    const context = await loadContext(todo, true)
    setJobStep(jobId, 1, 'Checking explanations', todo.length)

    let next = 0
    let processed = 0
    let consecutiveFailures = 0
    let stopped: string | null = null

    const worker = async () => {
      for (;;) {
        if (stopped) return
        if (isJobCancelled(jobId)) {
          result.cancelled = true
          return
        }
        const item = todo[next++]
        if (!item) return
        const input = toInput(item, context)
        if (!input) {
          result.failed++
          processed++
          continue
        }
        const request = buildExplanationCheckRequest(input)
        try {
          const answer = await askDecisionModel(
            config,
            endpoint.endpoint,
            { state: request.state, questions: request.questions },
            config.timeoutMs
          )
          const scores = readExplanationChecks(answer.answers, request.checks)
          if (!scores) throw new DecisionModelError('The answer was missing a check')
          await query(
            `INSERT INTO explanation_checks
               (explanation_hash, media_type, pick_id, heading, claims_context_as_reason,
                unsupported_link, invented_fact, spoiler, requested_model, answered_model, checked_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
             ON CONFLICT (explanation_hash) DO UPDATE SET
               media_type = EXCLUDED.media_type, pick_id = EXCLUDED.pick_id, heading = EXCLUDED.heading,
               claims_context_as_reason = EXCLUDED.claims_context_as_reason,
               unsupported_link = EXCLUDED.unsupported_link, invented_fact = EXCLUDED.invented_fact,
               spoiler = EXCLUDED.spoiler, requested_model = EXCLUDED.requested_model,
               answered_model = EXCLUDED.answered_model, checked_at = NOW()`,
            [
              item.hash,
              item.mediaType,
              item.pickId,
              item.heading,
              scores.claimsContextAsReason ?? null,
              scores.unsupportedLink ?? null,
              scores.inventedFact ?? null,
              scores.spoiler ?? null,
              // The model ASKED, which is the fallback when it answered: reuse
              // is keyed on this column, so recording the primary here would
              // pass a fallback's check off as the primary's on every later run.
              answer.usedFallback ? config.fallbackModel : config.model,
              answer.model,
            ]
          )
          result.checked++
          if (explanationFailures(scores).length > 0) result.flagged++
          consecutiveFailures = 0
        } catch (err) {
          result.failed++
          consecutiveFailures++
          const status = err instanceof DecisionModelError ? err.status : undefined
          const message = err instanceof Error ? err.message : String(err)
          logger.debug({ err, hash: item.hash }, 'Explanation check failed')
          if (isSystemicDecisionFailure(status)) stopped = message
          else if (consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT) {
            stopped = `${consecutiveFailures} calls failed in a row (last: ${message})`
          }
        }
        processed++
        updateJobProgress(jobId, processed, todo.length)
      }
    }
    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(config.concurrency, todo.length)) }, worker)
    )

    if (stopped) addLog(jobId, 'warn', `⚠️ Stopped early: ${stopped}`)
    addLog(
      jobId,
      'info',
      `✅ Checked ${result.checked} explanation(s): ${result.flagged} flagged by at least one check, ${result.failed} not checked`
    )
    // A cancelled job has its row written by cancelJob; completing over it
    // would turn a cancelled run into a completed one.
    if (!result.cancelled) completeJob(jobId, { ...result })
    return result
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logger.error({ err }, 'Explanation check job failed')
    failJob(jobId, message)
    return result
  }
}

// ============================================================================
// Read back: the queue the operator labels, and the summary beside it
// ============================================================================

export type ExplanationFilter = 'toLabel' | 'flagged' | 'passed' | 'labelled'
export const EXPLANATION_FILTERS: readonly ExplanationFilter[] = ['toLabel', 'flagged', 'passed', 'labelled']

export function isExplanationFilter(value: unknown): value is ExplanationFilter {
  return typeof value === 'string' && (EXPLANATION_FILTERS as readonly string[]).includes(value)
}

export interface ExplanationItem {
  hash: string
  mediaType: MediaType
  pickId: string
  pickTitle: string
  pickYear: number | null
  explanation: string
  heading: ExplanationHeading | null
  origin: PickOrigin | null
  watchedTitles: string[]
  /** Null when not checked yet. */
  scores: ExplanationCheckScores | null
  failures: ExplanationCheckId[]
  flagged: boolean | null
  label: ExplanationLabel | null
  /** False for a labelled explanation no longer on the newest runs. */
  current: boolean
}

export interface ExplanationQueue {
  explanations: number
  checked: number
  flagged: number
  /** Per check: how many explanations it was asked of, and how many it failed. */
  perCheck: Record<ExplanationCheckId, { asked: number; failed: number }>
  counts: Record<ExplanationFilter, number>
  agreement: ExplanationAgreement
  total: number
  items: ExplanationItem[]
}

interface CheckRow {
  explanation_hash: string
  heading: string
  claims_context_as_reason: number | null
  unsupported_link: number | null
  invented_fact: number | null
  spoiler: number | null
}

function scoresOf(row: CheckRow): ExplanationCheckScores {
  const scores: ExplanationCheckScores = {}
  if (row.claims_context_as_reason != null) scores.claimsContextAsReason = row.claims_context_as_reason
  if (row.unsupported_link != null) scores.unsupportedLink = row.unsupported_link
  if (row.invented_fact != null) scores.inventedFact = row.invented_fact
  if (row.spoiler != null) scores.spoiler = row.spoiler
  return scores
}

export async function getExplanationQueue(
  options: { filter?: ExplanationFilter; offset?: number; limit?: number } = {}
): Promise<ExplanationQueue> {
  const filter = options.filter ?? 'toLabel'
  const offset = Math.max(0, options.offset ?? 0)
  const limit = Math.min(50, Math.max(0, options.limit ?? 10))

  const config = await getDecisionModelConfig()
  const [candidates, checks, labels] = await Promise.all([
    loadCandidateExplanations(),
    query<CheckRow>(
      `SELECT explanation_hash, heading, claims_context_as_reason, unsupported_link, invented_fact, spoiler
       FROM explanation_checks WHERE requested_model = $1`,
      [config.model]
    ),
    query<{
      explanation_hash: string
      media_type: string
      pick_id: string
      explanation: string
      label: string
      labelled_at: Date
    }>(`SELECT explanation_hash, media_type, pick_id, explanation, label, labelled_at FROM explanation_labels`),
  ])
  const checkByHash = new Map(checks.rows.map((r) => [r.explanation_hash, r]))
  const labelByHash = new Map(labels.rows.map((r) => [r.explanation_hash, r]))

  // Labelled explanations that have left the newest runs stay reviewable.
  const currentHashes = new Set(candidates.map((c) => c.hash))
  const orphans = labels.rows.filter(
    (l) => !currentHashes.has(l.explanation_hash) && (l.media_type === 'movie' || l.media_type === 'series')
  )

  const context = await loadContext([
    ...candidates,
    ...orphans.map(
      (l): CandidateExplanation => ({
        hash: l.explanation_hash,
        mediaType: l.media_type as MediaType,
        pickId: l.pick_id,
        userId: null,
        explanation: l.explanation,
        heading: 'contextOnly',
        origin: 'ranked',
        interestText: null,
        sharedIds: [],
        ratingScore: null,
        watchedIds: [],
        authorMatch: null,
        likedMatch: null,
        historyExplains: true,
      })
    ),
  ])

  const items: ExplanationItem[] = []
  const add = (base: {
    hash: string
    mediaType: MediaType
    pickId: string
    explanation: string
    heading: ExplanationHeading | null
    origin: PickOrigin | null
    watchedIds: string[]
    current: boolean
  }) => {
    const pick = context.facts.get(`${base.mediaType}:${base.pickId}`)
    const check = checkByHash.get(base.hash)
    const scores = check ? scoresOf(check) : null
    const failures = scores ? explanationFailures(scores) : []
    const labelRow = labelByHash.get(base.hash)
    items.push({
      hash: base.hash,
      mediaType: base.mediaType,
      pickId: base.pickId,
      pickTitle: pick?.title ?? '—',
      pickYear: pick?.year ?? null,
      explanation: base.explanation,
      heading: base.heading ?? (check?.heading === 'reason' ? 'reason' : check ? 'contextOnly' : null),
      origin: base.origin,
      watchedTitles: base.watchedIds
        .map((id) => context.facts.get(`${base.mediaType}:${id}`)?.title)
        .filter((t): t is string => !!t),
      scores,
      failures,
      flagged: scores ? failures.length > 0 : null,
      label: labelRow && isExplanationLabel(labelRow.label) ? labelRow.label : null,
      current: base.current,
    })
  }
  for (const c of candidates) add({ ...c, current: true })
  for (const l of orphans) {
    add({
      hash: l.explanation_hash,
      mediaType: l.media_type as MediaType,
      pickId: l.pick_id,
      explanation: l.explanation,
      heading: null,
      origin: null,
      watchedIds: [],
      current: false,
    })
  }

  const perCheck = Object.fromEntries(
    EXPLANATION_CHECKS.map((id) => [id, { asked: 0, failed: 0 }])
  ) as ExplanationQueue['perCheck']
  const counts: ExplanationQueue['counts'] = { toLabel: 0, flagged: 0, passed: 0, labelled: 0 }
  let checked = 0
  for (const item of items) {
    if (item.current && !item.label) counts.toLabel++
    if (item.label) counts.labelled++
    if (item.flagged === true) counts.flagged++
    if (item.flagged === false) counts.passed++
    if (!item.scores || !item.current) continue
    checked++
    for (const id of EXPLANATION_CHECKS) {
      const p = item.scores[id]
      if (p == null) continue
      perCheck[id].asked++
      if (item.failures.includes(id)) perCheck[id].failed++
    }
  }

  const selected = items.filter((item) => {
    switch (filter) {
      case 'toLabel':
        return item.current && !item.label
      case 'flagged':
        return item.flagged === true
      case 'passed':
        return item.flagged === false
      case 'labelled':
        return item.label != null
    }
  })
  if (filter === 'labelled') {
    const at = (hash: string) => new Date(labelByHash.get(hash)?.labelled_at ?? 0).getTime()
    selected.sort((a, b) => at(b.hash) - at(a.hash))
  } else {
    // Blind order, as for the evidence pairs: nothing about a check or a label
    // decides where an explanation appears.
    selected.sort((a, b) => labellingOrder(a.hash) - labellingOrder(b.hash))
  }

  return {
    explanations: candidates.length,
    checked,
    flagged: items.filter((i) => i.current && i.flagged === true).length,
    perCheck,
    counts,
    agreement: tallyExplanationAgreement(items),
    total: selected.length,
    items: selected.slice(offset, offset + limit),
  }
}

export class ExplanationNotFoundError extends Error {}

/**
 * Record, change or (with null) remove a label. The text is read from the
 * newest runs by its hash rather than taken from the request, so a label is
 * always on words the app actually wrote; a label on an explanation that has
 * since left the runs can still be changed or removed.
 */
export async function setExplanationLabel(input: {
  hash: string
  label: ExplanationLabel | null
  userId: string | null
}): Promise<void> {
  if (input.label === null) {
    await query(`DELETE FROM explanation_labels WHERE explanation_hash = $1`, [input.hash])
    return
  }
  const current = (await loadCandidateExplanations()).find((c) => c.hash === input.hash)
  if (current) {
    await query(
      `INSERT INTO explanation_labels (explanation_hash, media_type, pick_id, explanation, label, labelled_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (explanation_hash)
       DO UPDATE SET label = EXCLUDED.label, labelled_by = EXCLUDED.labelled_by, labelled_at = NOW()`,
      [current.hash, current.mediaType, current.pickId, current.explanation, input.label, input.userId]
    )
    return
  }
  const updated = await query(
    `UPDATE explanation_labels SET label = $2, labelled_by = $3, labelled_at = NOW()
     WHERE explanation_hash = $1`,
    [input.hash, input.label, input.userId]
  )
  if ((updated.rowCount ?? 0) === 0) throw new ExplanationNotFoundError('No such explanation')
}
