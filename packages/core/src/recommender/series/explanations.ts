/**
 * Series AI Explanation Generator
 *
 * Generates personalized explanations for TV series recommendations using
 * actual embedding-based evidence showing which watched series are most
 * similar to each recommendation.
 */

import { query } from '../../lib/db.js'
import { createChildLogger } from '../../lib/logger.js'
import {
  getTextGenerationModelInstance,
  getFunctionConfig,
  getReasoningProviderOptions,
} from '../../lib/ai-provider.js'
import { generateText } from 'ai'
import { CallAbandonedError, callUnlessStopped } from '../../lib/streamStall.js'
import {
  buildAiLanguageInstruction,
  DEFAULT_LOCALE,
  type AppLocaleCode,
} from '../../lib/locales.js'
import { resolveEffectiveAiLanguage } from '../../lib/userSettings.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../watchedExclusion.js'
import {
  formatAuthorLine,
  formatWatchlistLine,
  historyExplainsPick,
  WATCHLIST_SHOWN,
} from '../shared/explanationPrompt.js'
import type { StoredAuthorMatch } from '../shared/authorAffinity.js'
import { evidenceLabel, storedSeriesEvidenceKind, type EvidenceKind } from '../shared/evidenceKind.js'
import { libraryEpisodeCountSql, REGULAR_EPISODE_SQL, seriesCompletionRate } from './libraryEpisodes.js'
import { resolveAuthorTitles } from '../authorRecord.js'
import {
  buildEvidenceRules,
  buildTasteFactRule,
  contextOnlyReasonLine,
  receptionLabel,
  buildSlotLines,
  buildSlotRules,
  evidenceHeading,
  SERIES_NOUNS,
  type OwnStanding,
} from '../shared/explanationPrompt.js'
import { formatEvidenceTags, type InterestEvidence } from '../shared/interestEvidence.js'
import { evidenceSupportsCause } from '../evidenceStrength.js'
import {
  EXPLANATION_DEADLINE_MS,
  describeExplanationBatch,
  explanationBatchSettings,
  parseExplanationResponse,
  type ExplanationBatchSettings,
} from '../shared/explanationParsing.js'
import {
  EVIDENCE_PLOT_CHARS,
  KEYWORD_LIMIT,
  PICK_PLOT_CHARS,
  buildAnalysisRules,
  clip,
  noveltyPromptEntry,
} from '../shared/explanationPrompt.js'
import {
  formatAnalysisGrounding,
  loadAnalysisGrounding,
  type AnalysisGroundingPart,
} from '../../analysis/grounding.js'
import {
  explanationFingerprint,
  numberBlocks,
  readBatchAnswers,
  templateAnswers,
  type PreparedPick,
  type WrittenExplanation,
} from '../shared/explanationReuse.js'
import {
  explainWithReuse,
  explanationWriterKey,
  rememberExplanations,
  type ExplanationReuseOptions,
} from '../explanationCache.js'

const logger = createChildLogger('series-explanations')

/** The configured provider's batch settings. The numbers live in shared/. */
async function getExplanationBatchSize(): Promise<ExplanationBatchSettings> {
  const config = await getFunctionConfig('textGeneration')
  return explanationBatchSettings(config?.provider)
}

export interface SeriesForExplanation {
  seriesId: string
  title: string
  year: number | null
  genres: string[]
  overview: string | null
  network: string | null
  status: string | null
  similarity: number
  /**
   * Pool-relative similarity, which is what every comparative claim below
   * reads. Mirrors MovieForExplanation.normalizedSimilarity.
   */
  normalizedSimilarity: number
  /** Null when the run gave novelty no weight (noveltyForExplanation). */
  novelty: number | null
  ratingScore: number
  /**
   * Set when this pick came from a reserved custom-interest slot rather than
   * from the ranking (recommender/shared/interestSlots.ts). Mirrors
   * MovieForExplanation.interestText.
   */
  interestText?: string | null
  /**
   * The genres/keywords that back an interest pick (shared/interestEvidence.ts).
   * Absent on an interest pick means nothing confirms the match, and the
   * prompt and the fallback must not claim it.
   */
  interestEvidence?: InterestEvidence | null
  /**
   * True when this pick came from a reserved taste-twin slot. Mirrors
   * MovieForExplanation.fromTasteTwin, including that it is a flag rather than
   * the donor's identity: the panel says "someone with taste like yours", so a
   * name must not be able to reach the prompt.
   */
  fromTasteTwin?: boolean
  /**
   * Set when the pick holds a reserved acclaimed slot. Mirrors
   * MovieForExplanation.fromAcclaimed: the ranking is exactly what did NOT
   * choose this title, so without the marker the model invents a taste
   * connection that was never the reason.
   */
  fromAcclaimed?: boolean
  /**
   * Ids of the titles this viewer and the taste twin have both watched, from
   * score_breakdown.twinMatch.sharedIds. Resolved to titles below, because
   * this -- not the similarity evidence -- is why a borrowed pick is here.
   */
  twinSharedIds?: string[]
  /**
   * A twin pick's own place in the run (see twinStandingLine in
   * shared/explanationPrompt.ts), so the prose can say how close it came
   * without the twin. Absent for every other pick.
   */
  ownStanding?: OwnStanding
  /** The author term's tie; see MovieForExplanation.authorMatch. */
  authorMatch?: StoredAuthorMatch | null
}

export interface EvidenceSeries {
  title: string
  year: number | null
  similarity: number
  evidenceType: EvidenceKind
  /** See EvidenceMovie.overview — the model needs to know what these shows are. */
  overview: string | null
  /** See EvidenceMovie.judgedConnection. */
  judgedConnection: number | null
}

/** Mirrors the movie generator's TitleContext; series carry no director column. */
interface SeriesTitleContext {
  keywords: string[]
  /** Two clipped runs of the stored analysis. Absent leaves the prompt as it was. */
  analysis?: AnalysisGroundingPart[]
}

export interface SeriesWithEvidence extends SeriesForExplanation {
  evidence: EvidenceSeries[]
  /** Resolved from twinSharedIds; absent unless this is a twin pick. */
  twinSharedTitles?: string[]
  /** formatAuthorLine's output for this pick; absent without a tie. */
  authorLine?: string | null
}

export interface SeriesExplanationResult {
  seriesId: string
  explanation: string
  /** See ExplanationResult in the movie generator: model-written text only. */
  fingerprint?: string
}

export interface UserSeriesTasteContext {
  topGenres: string[]
  /** Shows they watched most (never bookmarks). */
  favoriteSeries: { title: string; year: number | null; genres: string[]; network: string | null }[]
  /** Shows favourited and never started (F-201). */
  watchlist: { title: string; year: number | null }[]
  tasteSynopsis: string | null
}

/**
 * Fetch embedding-based evidence for series recommendations
 * Shows which watched series are most similar to each recommendation
 */
async function fetchSeriesEvidenceForRecommendations(
  runId: string,
  seriesIds: string[]
): Promise<Map<string, EvidenceSeries[]>> {
  // How much of each show the viewer has watched is read NOW, as the series
  // history reads it (played regular episodes over the library's), not
  // trusted from the stored kind: rows stored by an older run under an older
  // rule reach the writer through the explanation refresh
  // (storedSeriesEvidenceKind, evidenceKind.ts).
  const result = await query<{
    series_id: string
    similar_title: string
    similar_year: number | null
    similar_overview: string | null
    similarity: number
    evidence_type: string
    judged_connection: number | null
    regular_watched: number | string | null
    library_episodes: number | null
  }>(
    `SELECT
       rc.series_id,
       s.title as similar_title,
       s.year as similar_year,
       s.overview as similar_overview,
       re.similarity,
       re.evidence_type,
       re.judged_connection,
       (SELECT COUNT(DISTINCT wh.episode_id)
          FROM watch_history wh
          JOIN episodes e ON e.id = wh.episode_id
         WHERE wh.user_id = r.user_id AND e.series_id = re.similar_series_id
           AND ${REGULAR_EPISODE_SQL} AND ${WATCH_HISTORY_PLAYED_SQL}) AS regular_watched,
       ${libraryEpisodeCountSql('re.similar_series_id')} AS library_episodes
     FROM recommendation_evidence re
     JOIN recommendation_candidates rc ON rc.id = re.candidate_id
     JOIN recommendation_runs r ON r.id = rc.run_id
     JOIN series s ON s.id = re.similar_series_id
     WHERE rc.run_id = $1 AND rc.series_id = ANY($2)
     ORDER BY rc.series_id, re.similarity DESC, re.similar_series_id`,
    [runId, seriesIds]
  )

  const evidenceMap = new Map<string, EvidenceSeries[]>()

  for (const row of result.rows) {
    if (!evidenceMap.has(row.series_id)) {
      evidenceMap.set(row.series_id, [])
    }
    evidenceMap.get(row.series_id)!.push({
      title: row.similar_title,
      year: row.similar_year,
      similarity: row.similarity,
      evidenceType: storedSeriesEvidenceKind(
        row.evidence_type,
        seriesCompletionRate(row.regular_watched, row.library_episodes)
      ),
      overview: row.similar_overview,
      judgedConnection: row.judged_connection,
    })
  }

  return evidenceMap
}

/** Mirrors fetchTitleContext in the movie generator. */
async function fetchSeriesTitleContext(
  seriesIds: string[]
): Promise<Map<string, SeriesTitleContext>> {
  if (seriesIds.length === 0) return new Map()

  const result = await query<{ id: string; keywords: string[] | null }>(
    `SELECT id, keywords FROM series WHERE id = ANY($1)`,
    [seriesIds]
  )

  return new Map(result.rows.map((row) => [row.id, { keywords: row.keywords ?? [] }]))
}

/**
 * Get rich user taste context for series
 */
// Exported for the explanation checker, as the movie one is.
export async function getUserSeriesTasteContext(userId: string): Promise<UserSeriesTasteContext> {
  // Gated on the taste predicate for the same reason the movie generator is:
  // the sync stores a row for any episode with playback position, so an ungated
  // count let shows the viewer sampled and abandoned outrank ones they finished.
  // Matches taste-profile/builder.ts and series/pipeline.ts.

  // Every ORDER BY ends on a unique key, as in the movie generator: this block
  // is part of each explanation's reuse fingerprint.

  // Get top genres by watch frequency from series watch history
  const genreResult = await query<{ genre: string }>(
    `SELECT unnest(s.genres) as genre, COUNT(*) as count
     FROM watch_history wh
     JOIN episodes e ON e.id = wh.episode_id
     JOIN series s ON s.id = e.series_id
     WHERE wh.user_id = $1 AND wh.media_type = 'episode' AND ${WATCH_HISTORY_PLAYED_SQL}
     GROUP BY genre
     ORDER BY count DESC, genre
     LIMIT 8`,
    [userId]
  )

  // Get top favorite series (by episodes watched and engagement)
  const favoritesResult = await query<{
    title: string
    year: number | null
    genres: string[]
    network: string | null
  }>(
    `SELECT s.title, s.year, s.genres, s.network,
            COUNT(wh.id) as episodes_watched
     FROM watch_history wh
     JOIN episodes e ON e.id = wh.episode_id
     JOIN series s ON s.id = e.series_id
     WHERE wh.user_id = $1 AND wh.media_type = 'episode' AND ${WATCH_HISTORY_PLAYED_SQL}
     GROUP BY s.id, s.title, s.year, s.genres, s.network
     ORDER BY episodes_watched DESC, MAX(wh.last_played_at) DESC NULLS LAST, s.id
     LIMIT 15`,
    [userId]
  )

  // Shows favourited at show level (user_watching_series) with no episode
  // played: bookmarks, listed apart from what they watched (F-201).
  const watchlistResult = await query<{ title: string; year: number | null }>(
    `SELECT s.title, s.year
     FROM user_watching_series uws
     JOIN series s ON s.id = uws.series_id
     WHERE uws.user_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM watch_history wh JOIN episodes e ON e.id = wh.episode_id
          WHERE wh.user_id = uws.user_id AND e.series_id = s.id AND ${WATCH_HISTORY_PLAYED_SQL}
       )
     ORDER BY uws.added_at DESC NULLS LAST, s.id
     LIMIT ${WATCHLIST_SHOWN}`,
    [userId]
  )

  // Get series taste synopsis if available
  const synopsisResult = await query<{ series_taste_synopsis: string | null }>(
    `SELECT series_taste_synopsis FROM user_preferences WHERE user_id = $1`,
    [userId]
  )

  return {
    topGenres: genreResult.rows.map((r) => r.genre),
    favoriteSeries: favoritesResult.rows.map((r) => ({
      title: r.title,
      year: r.year,
      genres: r.genres || [],
      network: r.network,
    })),
    watchlist: watchlistResult.rows.map((r) => ({ title: r.title, year: r.year })),
    tasteSynopsis: synopsisResult.rows[0]?.series_taste_synopsis || null,
  }
}

/**
 * Resolve the ids a twin pick carries into display titles, in one round trip
 * for the whole batch.
 *
 * These are titles out of the READER's own watch history -- the rarest ones
 * they and the donor both watched -- so naming them in the prompt leaks nothing
 * about the other viewer, which the donor id itself would.
 */
async function fetchTwinSharedTitles(
  recommendations: SeriesForExplanation[]
): Promise<Map<string, string[]>> {
  const byPick = new Map<string, string[]>()

  const allIds = new Set<string>()
  for (const rec of recommendations) {
    for (const id of rec.twinSharedIds ?? []) allIds.add(id)
  }
  if (allIds.size === 0) return byPick

  const result = await query<{ id: string; title: string; year: number | null }>(
    `SELECT id, title, year FROM series WHERE id = ANY($1)`,
    [[...allIds]]
  )
  const titleById = new Map(
    result.rows.map((row) => [row.id, row.year ? `${row.title} (${row.year})` : row.title])
  )

  for (const rec of recommendations) {
    const titles = (rec.twinSharedIds ?? [])
      .map((id) => titleById.get(id))
      .filter((title): title is string => Boolean(title))
    if (titles.length > 0) byPick.set(rec.seriesId, titles)
  }

  return byPick
}

/**
 * Generate AI explanations for series using actual embedding evidence
 */
export async function generateSeriesExplanations(
  runId: string,
  userId: string,
  recommendations: SeriesForExplanation[],
  /** See the movie generator: checked between batches so Cancel lands quickly. */
  shouldCancel: (() => boolean) | undefined,
  options: ExplanationReuseOptions
): Promise<SeriesExplanationResult[]> {
  if (recommendations.length === 0) {
    return []
  }

  logger.info(
    { runId, count: recommendations.length },
    '🤖 Generating AI explanations for series with embedding evidence'
  )

  const aiLocale = await resolveEffectiveAiLanguage(userId)

  // Fetch the actual embedding-based evidence
  const seriesIds = recommendations.map((r) => r.seriesId)
  const [evidenceMap, titleContext, tasteContext, twinSharedTitles, analysisGrounding, authorTitles] =
    await Promise.all([
      fetchSeriesEvidenceForRecommendations(runId, seriesIds),
      fetchSeriesTitleContext(seriesIds),
      getUserSeriesTasteContext(userId),
      fetchTwinSharedTitles(recommendations),
      // One query for the run; see the movie generator.
      loadAnalysisGrounding('series', seriesIds),
      // Only for picks that get the line (historyExplainsPick, below).
      resolveAuthorTitles(
        recommendations.filter((r) => historyExplainsPick(r)).map((r) => r.authorMatch),
        'series'
      ),
    ])

  for (const [id, parts] of analysisGrounding) {
    const existing = titleContext.get(id)
    if (existing) existing.analysis = parts
    else titleContext.set(id, { keywords: [], analysis: parts })
  }

  // Attach evidence to each recommendation
  const seriesWithEvidence: SeriesWithEvidence[] = recommendations.map((r) => ({
    ...r,
    evidence: evidenceMap.get(r.seriesId) || [],
    twinSharedTitles: twinSharedTitles.get(r.seriesId),
    // Only where the viewer's own history may be the reason: never on an
    // acclaimed, interest or twin-brought pick, whose own CRITICAL rule says
    // the history is not why it is here. The lift still applied there; the
    // panel still names the tie as a fact.
    authorLine: historyExplainsPick(r)
      ? formatAuthorLine(r.authorMatch?.people, authorTitles, SERIES_NOUNS, 'creator')
      : null,
  }))

  // Mirrors the movie generator: each block rendered once, hashed and sent.
  const system = buildSeriesSystemPrompt(aiLocale)
  const userContext = buildSeriesUserContext(tasteContext)
  const writer = await explanationWriterKey()
  const prepared: PreparedSeries[] = seriesWithEvidence.map((item) => {
    const block = renderSeriesBlock(item, titleContext)
    return {
      item,
      id: item.seriesId,
      block,
      fingerprint: explanationFingerprint({ writer, system, userContext, pick: block }),
    }
  })

  // Generate explanations in batches - size depends on provider context window
  const { batchSize, maxTokens } = await getExplanationBatchSize()
  const results = await explainWithReuse({
    runId,
    userId,
    mediaType: 'series',
    prepared,
    options,
    batchSize,
    writeBatch: (batch) =>
      generateBatchSeriesExplanations(batch, system, userContext, maxTokens, shouldCancel),
    shouldCancel,
  })
  return results.map((r) => ({ seriesId: r.id, explanation: r.explanation, fingerprint: r.fingerprint }))
}

/** One pick ready to send: its rendered block and that block's fingerprint. */
type PreparedSeries = PreparedPick<SeriesWithEvidence>

/**
 * The heading of the viewer's series list: ordered by episodes watched, so
 * "most watched" is what it is. The explanation checker shows its judge the
 * same heading and entries (explanationChecks.ts).
 */
export const MOST_WATCHED_SERIES_HEADING = 'Most watched series:'

/** How many of the list the writer's prompt shows. */
export const MOST_WATCHED_SERIES_SHOWN = 10

/** One show of the list as the writer reads it. */
export function watchedSeriesEntry(show: { title: string; year: number | null }): string {
  return `"${show.title}" (${show.year || 'N/A'})`
}

function buildSeriesUserContext(tasteContext: UserSeriesTasteContext): string {
  const userContextLines = [
    `Top genres: ${tasteContext.topGenres.join(', ')}`,
    '',
    MOST_WATCHED_SERIES_HEADING,
    ...tasteContext.favoriteSeries
      .slice(0, MOST_WATCHED_SERIES_SHOWN)
      .map(
        (s) =>
          `- ${watchedSeriesEntry(s)} - ${s.genres.join(', ')}${s.network ? ` on ${s.network}` : ''}`
      ),
  ]

  const watchlistLine = formatWatchlistLine(tasteContext.watchlist, SERIES_NOUNS)
  if (watchlistLine) userContextLines.push('', watchlistLine)

  if (tasteContext.tasteSynopsis) {
    userContextLines.unshift(`Taste Profile: ${tasteContext.tasteSynopsis}`, '')
  }

  return userContextLines.join('\n')
}

/**
 * One pick's block, without its position in the batch (see renderMovieBlock).
 *
 * Mirrors the movie generator, including dropping the raw cosine percentages:
 * they sit in a band a few points wide, so they read as grades while carrying
 * almost no information. Order is the usable part and is preserved.
 */
function renderSeriesBlock(
  s: SeriesWithEvidence,
  titleContext: Map<string, SeriesTitleContext>
): string {
  const evidenceStr =
    s.evidence.length > 0
      ? s.evidence
          .map((e) => {
            // Only facts the rule established; the model repeats them (evidenceKind.ts).
            const typeLabel = evidenceLabel('series', e.evidenceType)
            const plot = clip(e.overview, EVIDENCE_PLOT_CHARS)
            return `      - "${e.title}" (${e.year || 'N/A'}, ${typeLabel})${plot ? `: ${plot}` : ''}`
          })
          .join('\n')
      : '      (none — say so by writing about the show itself, not about a connection)'

  // Shared with the movie generator; see explanationPrompt.ts.
  const slotLines = buildSlotLines(s, SERIES_NOUNS)

  const context = titleContext.get(s.seriesId)
  const keywords = context?.keywords
  const themes = keywords?.length
    ? `\n   Themes: ${keywords.slice(0, KEYWORD_LIMIT).join(', ')}`
    : ''
  // Mirrors the movie generator: the author line, empty without a tie.
  const author = s.authorLine ? `\n${s.authorLine}` : ''
  // One decision for the heading and the reason line, and one reception
  // word for the Rating line and the reason line, so each pair agrees.
  const reception = receptionLabel('series', s.ratingScore)
  const evidenceIsClose = evidenceSupportsCause(s.evidence)
  const reasonLine = contextOnlyReasonLine(s, SERIES_NOUNS, evidenceIsClose, {
    reception,
    authorRole: s.authorLine ? 'creator' : null,
  })
  // Mirrors the movie generator exactly: under the plot, above the evidence.
  const analysisLines = formatAnalysisGrounding(context?.analysis ?? []) ?? ''

  return `"${s.title}" (${s.year || 'N/A'})
   Genres: ${s.genres.join(', ')}${s.network ? `\n   Network: ${s.network}` : ''}${s.status ? `\n   Status: ${s.status}` : ''}${themes}${author}
   ${noveltyPromptEntry(s.novelty)}Rating: ${reception}${slotLines}${reasonLine}
   Plot: ${clip(s.overview, PICK_PLOT_CHARS) ?? 'No overview available'}${analysisLines}
${evidenceHeading(s, SERIES_NOUNS, evidenceIsClose)}
${evidenceStr}`
}

function buildSeriesSystemPrompt(aiLocale: AppLocaleCode = DEFAULT_LOCALE): string {
  const langBlock = `\n\n${buildAiLanguageInstruction(aiLocale)}`

  return `You are an expert TV curator writing personalized recommendation explanations for TV series. You have access to:
1. The user's taste profile and favorite series
2. For each recommendation, the SPECIFIC watched series it's most similar to (via AI embedding analysis), with a short synopsis of each

Write compelling 3-4 sentence explanations for each recommendation. Your explanations MUST:
- Be warm and conversational, like a knowledgeable friend recommending their favorite shows
- Be specific rather than superlative. Naming what two shows share is more persuasive than praising either one, and never spoil an ending
- Mention if it's from a network/streaming service they seem to enjoy
${buildEvidenceRules(SERIES_NOUNS)}
${buildTasteFactRule(SERIES_NOUNS)}
${buildAnalysisRules(SERIES_NOUNS)}

${buildSlotRules(SERIES_NOUNS)}

CRITICAL: Some of these shows will be obscure and you will not recognise them. That is expected. Work only from the data given - the plot summaries, themes, genres and network above. Do NOT state awards, ratings performance, critical reception, cancellation history or production trivia unless it appears in the data. If all you have is two plot summaries, connect them on subject, tone and theme, and say nothing about how either was received. An honest sentence about what a show is beats a confident one about what it achieved.

Format: Return JSON with an "explanations" array containing objects with "index" (1-based) and "explanation" fields.

CRITICAL: Never write a double quote inside the explanation text. Titles are shown in quotes above for readability, but repeating that in your answer breaks the JSON - write series titles as plain text, or in single quotes.${langBlock}`
}

async function generateBatchSeriesExplanations(
  batch: PreparedSeries[],
  system: string,
  userContext: string,
  maxOutputTokens: number = 3000,
  shouldCancel?: () => boolean
): Promise<WrittenExplanation[]> {
  const seriesList = batch.map((p) => p.item)
  const seriesListStr = numberBlocks(batch)

  try {
    const model = await getTextGenerationModelInstance()
    // A reasoning model bills its scratchpad from the SAME allowance as these
    // explanations, which is what `explanationBatchSettings` buys headroom for.
    // Absent unless an operator chose one, so the request is unchanged by default.
    const reasoning = await getReasoningProviderOptions('textGeneration')
    const { text, finishReason } = await callUnlessStopped(
      { deadlineMs: EXPLANATION_DEADLINE_MS, shouldCancel },
      (abortSignal) =>
        generateText({
          model,
          abortSignal,
          ...(reasoning ? { providerOptions: reasoning } : {}),
          system,
          prompt: `=== USER'S TV TASTE PROFILE ===
${userContext}

=== RECOMMENDED SERIES WITH SIMILARITY EVIDENCE ===
For each series below, I've included which of the user's watched series it's most similar to based on AI analysis, with a short synopsis of each so you can see what they actually share:

${seriesListStr}

Generate personalized explanations, referencing the specific similar series shown where a recommendation's heading gives them as the reason.`,
          temperature: 0.7,
          maxOutputTokens,
        })
    )

    const { byIndex, mode, rejected } = parseExplanationResponse(text)

    // Mirrors the movie generator: see the note there for why any response the
    // strict reader rejected is worth a line, not only a short one.
    const warning = describeExplanationBatch({
      mode,
      parsed: byIndex.size,
      rejected,
      expected: seriesList.length,
      finishReason,
    })
    if (warning) {
      logger.warn(
        {
          mode,
          parsed: byIndex.size,
          rejected,
          expected: seriesList.length,
          finishReason,
          maxOutputTokens,
          rawTail: text?.slice(-160) ?? null,
        },
        `Series: ${warning}`
      )
    }

    // 1-based, matching how the prompt numbers them. A missing entry gets the
    // template, so a partial response costs only the items it left out.
    return readBatchAnswers(batch, byIndex, generateFallbackSeriesExplanation)
  } catch (error) {
    // Stopped mid-call: nothing is returned for these picks. A refresh leaves
    // them the text they had, and a new run is not completed (shared/stoppedRun.ts).
    if (error instanceof CallAbandonedError && error.reason === 'cancelled') return []
    // Extract meaningful error information - AI SDK errors don't serialize well
    const errorInfo = {
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : 'Unknown',
      cause: error instanceof Error && error.cause ? String(error.cause) : undefined,
    }
    logger.error({ error: errorInfo }, 'Failed to generate series explanations')
    return templateAnswers(batch, generateFallbackSeriesExplanation)
  }
}

function generateFallbackSeriesExplanation(series: SeriesWithEvidence): string {
  // Checked before the evidence branch: for a reserved interest pick the
  // stated interest is the actual reason it's here, so leading with watch
  // history would misattribute it.
  if (series.interestText) {
    // Mirrors the movie fallback: the tags, or only "close to" without them.
    return series.interestEvidence
      ? `You told us you like ${series.interestText.toLowerCase()}, and this ${series.genres[0]?.toLowerCase() || 'series'} is tagged ${formatEvidenceTags(series.interestEvidence)} — one you haven't started yet.`
      : `You told us you like ${series.interestText.toLowerCase()} — this ${series.genres[0]?.toLowerCase() || 'series'} is one of the shows in your library closest to that, and one you haven't started yet.`
  }

  // Same reasoning one step down: a twin pick is here because a like-minded
  // viewer watched it, so the evidence branch below would credit the wrong
  // thing. Kept deliberately anonymous.
  // Highest precedence of the three, for the same reason as movies.
  if (series.fromAcclaimed) {
    return `One of the highest-rated shows in your library that you have not started yet — widely regarded, and still waiting for you.`
  }

  if (series.fromTasteTwin) {
    return `Someone here whose taste closely overlaps yours has been watching this ${series.genres[0]?.toLowerCase() || 'series'} — it's the kind of thing the two of you keep landing on independently.`
  }

  if (series.evidence.length > 0) {
    const topMatch = series.evidence[0]
    return `Based on your enjoyment of "${topMatch.title}", this ${series.genres[0] || 'series'} shares similar qualities you'll likely appreciate.`
  }

  const reasons: string[] = []

  if (series.normalizedSimilarity > 0.7) {
    reasons.push('strongly matches your viewing history')
  } else if (series.normalizedSimilarity > 0.5) {
    reasons.push('aligns with your taste')
  }

  if (series.novelty != null && series.novelty > 0.5) {
    reasons.push('introduces some fresh genres you might enjoy exploring')
  }

  if (series.ratingScore > 0.7) {
    reasons.push('is critically acclaimed')
  }

  if (reasons.length === 0) {
    return `This ${series.genres[0] || 'series'} offers something different from your usual picks.`
  }

  return `This ${series.genres[0] || 'series'} ${reasons.join(' and ')}.`
}

/**
 * Store series explanations in the database
 * OPTIMIZED: Uses bulk UPDATE with unnest() instead of N individual queries
 */
export async function storeSeriesExplanations(
  runId: string,
  userId: string,
  explanations: SeriesExplanationResult[]
): Promise<void> {
  if (explanations.length === 0) return

  // Bulk UPDATE using unnest and a subquery
  await query(
    `UPDATE recommendation_candidates rc
     SET ai_explanation = t.explanation
     FROM unnest($2::uuid[], $3::text[]) AS t(series_id, explanation)
     WHERE rc.run_id = $1 AND rc.series_id = t.series_id AND rc.is_selected = true`,
    [runId, explanations.map((e) => e.seriesId), explanations.map((e) => e.explanation)]
  )

  await rememberExplanations(
    userId,
    runId,
    'series',
    explanations.map((e) => ({ id: e.seriesId, explanation: e.explanation, fingerprint: e.fingerprint }))
  )

  logger.info({ runId, count: explanations.length }, 'Stored series AI explanations')
}
