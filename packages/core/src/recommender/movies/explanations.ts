/**
 * AI Explanation Generator
 *
 * Generates personalized explanations using actual embedding-based evidence
 * showing which watched movies are most similar to each recommendation.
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
import { buildAiLanguageInstruction, DEFAULT_LOCALE, type AppLocaleCode } from '../../lib/locales.js'
import { resolveEffectiveAiLanguage } from '../../lib/userSettings.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../watchedExclusion.js'
import { byFavoriteThenPlays, getPlayedFilms, type PlayedFilms } from './taste.js'
import {
  formatAuthorLine,
  formatLikedLine,
  formatWatchlistLine,
  historyExplainsPick,
  WATCHLIST_SHOWN,
} from '../shared/explanationPrompt.js'
import type { StoredAuthorMatch } from '../shared/authorAffinity.js'
import { likedIsReason, type StoredLikedMatch } from '../shared/likedLists.js'
import { resolveLikedTitles } from '../likedListsLoad.js'
import { evidenceLabel, storedFilmEvidenceKind, type EvidenceKind } from '../shared/evidenceKind.js'
import { resolveAuthorTitles } from '../authorRecord.js'
import {
  buildEvidenceRules,
  buildTasteFactRule,
  contextOnlyReasonLine,
  receptionLabel,
  buildSlotLines,
  buildSlotRules,
  evidenceHeading,
  MOVIE_NOUNS,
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

const logger = createChildLogger('explanations')

/** The configured provider's batch settings. The numbers live in shared/. */
async function getExplanationBatchSize(): Promise<ExplanationBatchSettings> {
  const config = await getFunctionConfig('textGeneration')
  return explanationBatchSettings(config?.provider)
}

export interface MovieForExplanation {
  movieId: string
  title: string
  year: number | null
  genres: string[]
  overview: string | null
  similarity: number
  /**
   * Similarity read against the run's own candidate pool rather than as an
   * absolute cosine. Every comparative claim below uses this: raw cosine within
   * one library sits in a cone (~0.60-0.64 on a live instance), so an absolute
   * threshold either fires for every pick or for none, and "62% match" was
   * printed for the entire list.
   */
  normalizedSimilarity: number
  /** Null when the run gave novelty no weight (noveltyForExplanation). */
  novelty: number | null
  ratingScore: number
  /**
   * Set when this pick came from a reserved custom-interest slot rather than
   * from the ranking (recommender/shared/interestSlots.ts). Without it the
   * explanation would justify the film purely on taste similarity, which for
   * an interest pick is exactly the signal that did *not* put it here.
   */
  interestText?: string | null
  /**
   * The genres/keywords that back an interest pick (shared/interestEvidence.ts).
   * Absent on an interest pick means nothing confirms the match, and the
   * prompt and the fallback must not claim it.
   */
  interestEvidence?: InterestEvidence | null
  /**
   * True when this pick came from a reserved taste-twin slot
   * (recommender/shared/twinSlots.ts). Same reasoning as interestText: what put
   * the film here is that a viewer with demonstrably overlapping taste watched
   * it, not the user's own similarity ranking, so an explanation built on
   * similarity alone would be describing a reason that did not apply.
   *
   * Deliberately a flag and not the donor's name. The panel says "someone with
   * taste like yours", so an identity must not be able to reach the prompt.
   */
  fromTasteTwin?: boolean
  /**
   * Set when the pick holds a reserved acclaimed slot. Same reasoning as the
   * two flags above: the ranking is exactly what did NOT choose this title, so
   * without the marker the model reaches for the similarity evidence and
   * invents a taste connection that was never the reason.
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
  /**
   * The author term's tie (shared/authorAffinity.ts): who made this pick that
   * the viewer keeps coming back to, from score_breakdown.authorMatch. Absent
   * when there is none; the pick block then carries no author line at all.
   */
  authorMatch?: StoredAuthorMatch | null
  /** The liked films it stands close to (shared/likedLists.ts), from score_breakdown.likedMatch. */
  likedMatch?: StoredLikedMatch | null
}

export interface EvidenceMovie {
  title: string
  year: number | null
  similarity: number
  evidenceType: EvidenceKind
  /**
   * What this film is about. Carried so the model can say what the pick and
   * this share instead of asserting a link from two titles — see
   * shared/explanationPrompt.ts.
   */
  overview: string | null
  /**
   * The optional decision model's verdict on this row (judgeEvidence.ts), or
   * null when none was asked. Read only through evidenceSupportsCause.
   */
  judgedConnection: number | null
}

/**
 * The enriched fields that describe a title beyond its genre list. Fetched for
 * the picks themselves; the evidence rows carry their own overview from the
 * evidence query.
 */
interface TitleContext {
  keywords: string[]
  directors: string[]
  /**
   * Two clipped runs of the stored analysis, when one exists. Absent is the
   * ordinary case and leaves the prompt byte-identical to what it was.
   */
  analysis?: AnalysisGroundingPart[]
}

export interface MovieWithEvidence extends MovieForExplanation {
  evidence: EvidenceMovie[]
  /** Resolved from twinSharedIds; absent unless this is a twin pick. */
  twinSharedTitles?: string[]
  /** formatAuthorLine's output for this pick; absent without a tie. */
  authorLine?: string | null
  /** formatLikedLine's output for this pick; absent when the lists are not part of why it is here. */
  likedLine?: string | null
}

export interface ExplanationResult {
  movieId: string
  explanation: string
  /**
   * The inputs' fingerprint, set only on text a model wrote (now or on an
   * earlier run). Absent on the template written when a call fails, which is
   * never remembered for reuse.
   */
  fingerprint?: string
}

export interface UserTasteContext {
  topGenres: string[]
  /**
   * Watched films (never bookmarks): settled favourites first, then by plays.
   * `favorite` marks a settled favourite, the only entry the writer may call
   * one; the rest are simply among the most played.
   */
  watchedFilms: { title: string; year: number | null; genres: string[]; favorite: boolean }[]
  /** Favourited, never played (F-201). */
  watchlist: { title: string; year: number | null }[]
  tasteSynopsis: string | null
}

/**
 * Fetch embedding-based evidence for recommendations
 * This shows which watched movies are most similar to each recommendation
 */
async function fetchEvidenceForRecommendations(
  runId: string,
  movieIds: string[]
): Promise<Map<string, EvidenceMovie[]>> {
  // The play count is read NOW, not trusted from the stored kind: rows stored
  // by an older run under an older rule reach the writer through the
  // explanation refresh (storedFilmEvidenceKind, evidenceKind.ts).
  const result = await query<{
    movie_id: string
    similar_title: string
    similar_year: number | null
    similar_overview: string | null
    similarity: number
    evidence_type: string
    judged_connection: number | null
    play_count: number | null
  }>(
    `SELECT
       rc.movie_id,
       m.title as similar_title,
       m.year as similar_year,
       m.overview as similar_overview,
       re.similarity,
       re.evidence_type,
       re.judged_connection,
       wh.play_count
     FROM recommendation_evidence re
     JOIN recommendation_candidates rc ON rc.id = re.candidate_id
     JOIN recommendation_runs r ON r.id = rc.run_id
     JOIN movies m ON m.id = re.similar_movie_id
     LEFT JOIN watch_history wh
       ON wh.user_id = r.user_id AND wh.movie_id = re.similar_movie_id AND ${WATCH_HISTORY_PLAYED_SQL}
     WHERE rc.run_id = $1 AND rc.movie_id = ANY($2)
     ORDER BY rc.movie_id, re.similarity DESC, re.similar_movie_id`,
    [runId, movieIds]
  )

  const evidenceMap = new Map<string, EvidenceMovie[]>()

  for (const row of result.rows) {
    if (!evidenceMap.has(row.movie_id)) {
      evidenceMap.set(row.movie_id, [])
    }
    evidenceMap.get(row.movie_id)!.push({
      title: row.similar_title,
      year: row.similar_year,
      similarity: row.similarity,
      evidenceType: storedFilmEvidenceKind(row.evidence_type, row.play_count),
      overview: row.similar_overview,
      judgedConnection: row.judged_connection,
    })
  }

  return evidenceMap
}

/**
 * Themes and crew for the picks being explained.
 *
 * A separate round trip because the picks arrive from the pipeline (or from the
 * refresh job) as already-scored candidates that carry neither. One query for
 * the whole batch set, not one per title.
 */
async function fetchTitleContext(movieIds: string[]): Promise<Map<string, TitleContext>> {
  if (movieIds.length === 0) return new Map()

  const result = await query<{
    id: string
    keywords: string[] | null
    directors: string[] | null
  }>(`SELECT id, keywords, directors FROM movies WHERE id = ANY($1)`, [movieIds])

  return new Map(
    result.rows.map((row) => [
      row.id,
      { keywords: row.keywords ?? [], directors: row.directors ?? [] },
    ])
  )
}

/**
 * Get rich user taste context
 */
// Exported for the explanation checker, which must see the taste block this
// prompt opens with (recommender/explanationChecks.ts). One copy, not two.
export async function getUserTasteContext(
  userId: string,
  /** The run's one read of the played history (movies/taste.ts PlayedFilms). */
  playedFilms?: PlayedFilms
): Promise<UserTasteContext> {
  // Both queries are gated on the taste predicate, the same one the taste
  // vector, the genre familiarity baseline and the series pipeline all use.
  // Ungated they counted every watch_history row, including films abandoned
  // after two minutes — so a genre someone bounced off repeatedly could be
  // presented to the model as one of their favourites.

  // Every ORDER BY here ends on a unique key: this block is part of each
  // explanation's reuse fingerprint (shared/explanationReuse.ts), and a tie
  // resolved differently on the next run would rewrite every pick for nothing.

  // Get top genres by watch frequency. PLAYED films only: the block is
  // presented as what they watch, and bookmarks are listed apart (F-201).
  const genreResult = await query<{ genre: string }>(
    `SELECT unnest(m.genres) as genre, COUNT(*) as count
     FROM watch_history wh
     JOIN movies m ON m.id = wh.movie_id
     WHERE wh.user_id = $1 AND ${WATCH_HISTORY_PLAYED_SQL}
     GROUP BY genre
     ORDER BY count DESC, genre
     LIMIT 8`,
    [userId]
  )

  // Films they watched, all of them PLAYED: settled favourites
  // first (taste-profile/favoriteStanding.ts: a flag still set after the
  // viewer moved on), then play count. Ordering used to be `is_favorite DESC`
  // over the taste population, so for one viewer nine of the ten films shown
  // as favourites were bookmarks they had never played. The played history is
  // read narrow (getPlayedFilms) and titles fetched for the 15 shown only.
  const shownFilms = [...(await (playedFilms ?? getPlayedFilms(userId)))].sort(byFavoriteThenPlays).slice(0, 15)
  const shownIds = shownFilms.map((film) => film.movieId)
  const titleRows = await query<{ id: string; title: string; year: number | null; genres: string[] }>(
    `SELECT id, title, year, genres FROM movies WHERE id = ANY($1)`,
    [shownIds]
  )
  const titleById = new Map(titleRows.rows.map((r) => [r.id, r]))
  // Each entry says whether IT is a favourite: a heading naming favourites
  // let the writer call any film near the top one (evidenceKind.ts).
  const watchedRows = shownFilms.flatMap((film) => {
    const row = titleById.get(film.movieId)
    return row ? [{ ...row, favorite: film.isFavorite }] : []
  })

  // Bookmarks: favourited, never played. Taste input, so the writer may know
  // them, on their own line with a rule never to call them watched.
  const watchlistResult = await query<{ title: string; year: number | null }>(
    `SELECT m.title, m.year
     FROM watch_history wh
     JOIN movies m ON m.id = wh.movie_id
     WHERE wh.user_id = $1 AND wh.is_favorite = true AND NOT ${WATCH_HISTORY_PLAYED_SQL}
     ORDER BY wh.created_at DESC, m.id
     LIMIT ${WATCHLIST_SHOWN}`,
    [userId]
  )

  // Get taste synopsis if available
  const synopsisResult = await query<{ taste_synopsis: string | null }>(
    `SELECT taste_synopsis FROM user_preferences WHERE user_id = $1`,
    [userId]
  )

  return {
    topGenres: genreResult.rows.map((r) => r.genre),
    watchedFilms: watchedRows.map((r) => ({
      title: r.title,
      year: r.year,
      genres: r.genres || [],
      favorite: r.favorite,
    })),
    watchlist: watchlistResult.rows.map((r) => ({ title: r.title, year: r.year })),
    tasteSynopsis: synopsisResult.rows[0]?.taste_synopsis || null,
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
  recommendations: MovieForExplanation[]
): Promise<Map<string, string[]>> {
  const byPick = new Map<string, string[]>()

  const allIds = new Set<string>()
  for (const rec of recommendations) {
    for (const id of rec.twinSharedIds ?? []) allIds.add(id)
  }
  if (allIds.size === 0) return byPick

  const result = await query<{ id: string; title: string; year: number | null }>(
    `SELECT id, title, year FROM movies WHERE id = ANY($1)`,
    [[...allIds]]
  )
  const titleById = new Map(
    result.rows.map((row) => [row.id, row.year ? `${row.title} (${row.year})` : row.title])
  )

  for (const rec of recommendations) {
    const titles = (rec.twinSharedIds ?? [])
      .map((id) => titleById.get(id))
      .filter((title): title is string => Boolean(title))
    if (titles.length > 0) byPick.set(rec.movieId, titles)
  }

  return byPick
}

/**
 * Generate AI explanations using actual embedding evidence
 */
export async function generateExplanations(
  runId: string,
  userId: string,
  recommendations: MovieForExplanation[],
  /**
   * Checked between batches so an admin's Cancel lands within one request
   * rather than at the end of the user. Optional because the single-user paths
   * have no job to cancel; every batch caller passes one.
   */
  shouldCancel: (() => boolean) | undefined,
  options: ExplanationReuseOptions & { playedFilms?: PlayedFilms }
): Promise<ExplanationResult[]> {
  if (recommendations.length === 0) {
    return []
  }

  logger.info(
    { runId, count: recommendations.length },
    '🤖 Generating AI explanations with embedding evidence'
  )

  const aiLocale = await resolveEffectiveAiLanguage(userId)

  // Fetch the actual embedding-based evidence
  const movieIds = recommendations.map((r) => r.movieId)
  const [evidenceMap, titleContext, tasteContext, twinSharedTitles, analysisGrounding, authorTitles, likedTitles] =
    await Promise.all([
      fetchEvidenceForRecommendations(runId, movieIds),
      fetchTitleContext(movieIds),
      getUserTasteContext(userId, options.playedFilms),
      fetchTwinSharedTitles(recommendations),
      // One query for the whole run, beside the others rather than inside the
      // batch loop: ten picks a batch would otherwise be ten round trips each.
      loadAnalysisGrounding('movie', movieIds),
      // Only for picks that get the line (historyExplainsPick, below).
      resolveAuthorTitles(
        recommendations.filter((r) => historyExplainsPick(r)).map((r) => r.authorMatch),
        'movie'
      ),
      resolveLikedTitles(recommendations.filter((r) => historyExplainsPick(r)).map((r) => r.likedMatch)),
    ])

  // Folded into the context map the batch builder already receives, so a batch
  // cannot be handed the keywords without the analysis or the other way round.
  for (const [id, parts] of analysisGrounding) {
    const existing = titleContext.get(id)
    if (existing) existing.analysis = parts
    else titleContext.set(id, { keywords: [], directors: [], analysis: parts })
  }

  // Attach evidence to each recommendation
  const moviesWithEvidence: MovieWithEvidence[] = recommendations.map((r) => ({
    ...r,
    evidence: evidenceMap.get(r.movieId) || [],
    twinSharedTitles: twinSharedTitles.get(r.movieId),
    // Only where the viewer's own history may be the reason: never on an
    // acclaimed, interest or twin-brought pick, whose own CRITICAL rule says
    // the history is not why it is here. The lift still applied there; the
    // panel still names the tie as a fact.
    authorLine: historyExplainsPick(r)
      ? formatAuthorLine(r.authorMatch?.people, authorTitles, MOVIE_NOUNS, 'director')
      : null,
    likedLine:
      historyExplainsPick(r) && likedIsReason(r.likedMatch)
        ? formatLikedLine(r.likedMatch, likedTitles, MOVIE_NOUNS)
        : null,
  }))

  // Each pick's block is rendered once, here, and that same string is both
  // hashed and sent, so the fingerprint cannot describe a prompt other than the
  // one the model reads.
  const system = buildMovieSystemPrompt(aiLocale)
  const userContext = buildMovieUserContext(tasteContext)
  const writer = await explanationWriterKey()
  const prepared: PreparedMovie[] = moviesWithEvidence.map((item) => {
    const block = renderMovieBlock(item, titleContext)
    return {
      item,
      id: item.movieId,
      block,
      fingerprint: explanationFingerprint({ writer, system, userContext, pick: block }),
    }
  })

  // Generate explanations in batches - size depends on provider context window
  const { batchSize, maxTokens } = await getExplanationBatchSize()
  const results = await explainWithReuse({
    runId,
    userId,
    mediaType: 'movie',
    prepared,
    options,
    batchSize,
    writeBatch: (batch) =>
      generateBatchExplanations(batch, system, userContext, maxTokens, shouldCancel),
    shouldCancel,
  })
  return results.map((r) => ({ movieId: r.id, explanation: r.explanation, fingerprint: r.fingerprint }))
}

/** One pick ready to send: its rendered block and that block's fingerprint. */
type PreparedMovie = PreparedPick<MovieWithEvidence>

/**
 * The heading of the viewer's film list. Not "love or rewatch": past a
 * viewer's few settled favourites the list runs on by play count, down to
 * films played once. Favourites are marked per entry, so the writer can tell
 * which ones it may call favourites. The explanation checker shows its judge
 * the same heading and entries (explanationChecks.ts).
 */
export const WATCHED_FILMS_HEADING = 'Films they have watched, their favourites first and marked, then those they played most:'

/** How many of the list the writer's prompt shows. */
export const WATCHED_FILMS_SHOWN = 10

/** One film of the list as the writer reads it: title, year, and the favourite mark when it is one. */
export function watchedFilmEntry(film: { title: string; year: number | null; favorite: boolean }): string {
  return `"${film.title}" (${film.year || 'N/A'})${film.favorite ? ` (${evidenceLabel('movie', 'favorite')})` : ''}`
}

function buildMovieUserContext(tasteContext: UserTasteContext): string {
  const userContextLines = [
    `Top genres: ${tasteContext.topGenres.join(', ')}`,
    '',
    WATCHED_FILMS_HEADING,
    ...tasteContext.watchedFilms
      .slice(0, WATCHED_FILMS_SHOWN)
      .map((m) => `- ${watchedFilmEntry(m)} - ${m.genres.join(', ')}`),
  ]

  const watchlistLine = formatWatchlistLine(tasteContext.watchlist, MOVIE_NOUNS)
  if (watchlistLine) userContextLines.push('', watchlistLine)

  if (tasteContext.tasteSynopsis) {
    userContextLines.unshift(`Taste Profile: ${tasteContext.tasteSynopsis}`, '')
  }

  return userContextLines.join('\n')
}

/**
 * One pick's block, without its position in the batch: the position is added
 * when the batch is assembled, and leaving it out here is what lets the same
 * pick hash alike whichever batch it lands in.
 *
 * The similarity percentages that used to sit on each evidence line are gone.
 * They were raw cosines, which inside one library occupy a band roughly 0.04
 * wide — so 74 and 69 are not the meaningfully different numbers they look
 * like, and there is nothing useful a model can do with either except repeat
 * it as though it were a grade. The list is ordered closest-first, which is
 * the only part of that signal it can actually use.
 */
function renderMovieBlock(m: MovieWithEvidence, titleContext: Map<string, TitleContext>): string {
  const evidenceStr =
    m.evidence.length > 0
      ? m.evidence
          .map((e) => {
            // Only facts the rule established; the model repeats them (evidenceKind.ts).
            const typeLabel = evidenceLabel('movie', e.evidenceType)
            const plot = clip(e.overview, EVIDENCE_PLOT_CHARS)
            return `      - "${e.title}" (${e.year || 'N/A'}, ${typeLabel})${plot ? `: ${plot}` : ''}`
          })
          .join('\n')
      : '      (none — say so by writing about the film itself, not about a connection)'

  // One builder for all three markers, shared with the series generator so
  // a rule cannot exist in one prompt and not the other.
  const slotLines = buildSlotLines(m, MOVIE_NOUNS)

  const context = titleContext.get(m.movieId)
  const directors = context?.directors?.length
    ? `\n   Director: ${context.directors.slice(0, 3).join(', ')}`
    : ''
  const keywords = context?.keywords?.length
    ? `\n   Themes: ${context.keywords.slice(0, KEYWORD_LIMIT).join(', ')}`
    : ''
  // Beside the director line it explains; empty without a tie, so the block
  // is byte-identical to what it was for every other pick.
  const author = m.authorLine ? `\n${m.authorLine}` : ''
  // One decision for the heading and the reason line, and one reception
  // word for the Rating line and the reason line, so each pair agrees.
  const reception = receptionLabel('movie', m.ratingScore)
  const evidenceIsClose = evidenceSupportsCause(m.evidence)
  // Never beside evidence that is context only (formatLikedLine says why).
  const liked = evidenceIsClose && m.likedLine ? `\n${m.likedLine}` : ''
  const reasonLine = contextOnlyReasonLine(m, MOVIE_NOUNS, evidenceIsClose, {
    reception,
    authorRole: m.authorLine ? 'director' : null,
  })
  // Sits directly under the plot, which is the other material about the
  // film itself. The evidence below is about the VIEWER, and keeping the
  // two visually apart is part of what stops the reason drifting into a
  // description of the film. Empty string when there is no analysis, so
  // the block is byte-identical to what it was.
  const analysisLines = formatAnalysisGrounding(context?.analysis ?? []) ?? ''

  return `"${m.title}" (${m.year || 'N/A'})
   Genres: ${m.genres.join(', ')}${directors}${keywords}${author}${liked}
   ${noveltyPromptEntry(m.novelty)}Rating: ${reception}${slotLines}${reasonLine}
   Plot: ${clip(m.overview, PICK_PLOT_CHARS) ?? 'No overview available'}${analysisLines}
${evidenceHeading(m, MOVIE_NOUNS, evidenceIsClose)}
${evidenceStr}`
}

function buildMovieSystemPrompt(aiLocale: AppLocaleCode = DEFAULT_LOCALE): string {
  const langBlock = `\n\n${buildAiLanguageInstruction(aiLocale)}`

  return `You are an expert film curator writing personalized recommendation explanations. You have access to:
1. The user's taste profile and favorite films
2. For each recommendation, the SPECIFIC watched movies it's most similar to (via AI embedding analysis), with a short synopsis of each

Write compelling 3-4 sentence explanations for each recommendation. Your explanations MUST:
- Be warm and conversational, like a knowledgeable friend
- Be specific rather than superlative. Naming what two films share is more persuasive than praising either one, and never spoil an ending
${buildEvidenceRules(MOVIE_NOUNS)}
${buildTasteFactRule(MOVIE_NOUNS)}
${buildAnalysisRules(MOVIE_NOUNS)}

${buildSlotRules(MOVIE_NOUNS)}

CRITICAL: Some of these films will be obscure and you will not recognise them. That is expected. Work only from the data given - the plot summaries, themes, genres and crew above. Do NOT state awards, box office, critical reception, festival history, cultural impact or production trivia unless it appears in the data. If all you have is two plot summaries, connect them on subject, tone and theme, and say nothing about how either was received. An honest sentence about what a film is beats a confident one about what it achieved.

Format: Return JSON with an "explanations" array containing objects with "index" (1-based) and "explanation" fields.

CRITICAL: Never write a double quote inside the explanation text. Titles are shown in quotes above for readability, but repeating that in your answer breaks the JSON - write film titles as plain text, or in single quotes.${langBlock}`
}

async function generateBatchExplanations(
  batch: PreparedMovie[],
  system: string,
  userContext: string,
  maxOutputTokens: number = 3000,
  shouldCancel?: () => boolean
): Promise<WrittenExplanation[]> {
  const movies = batch.map((p) => p.item)
  const movieList = numberBlocks(batch)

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
          prompt: `=== USER'S TASTE PROFILE ===
${userContext}

=== RECOMMENDATIONS WITH SIMILARITY EVIDENCE ===
For each movie below, I've included which of the user's watched films it's most similar to based on AI analysis, with a short synopsis of each so you can see what they actually share:

${movieList}

Generate personalized explanations, referencing the specific similar movies shown where a recommendation's heading gives them as the reason.`,
          temperature: 0.7,
          maxOutputTokens,
        })
    )

    const { byIndex, mode, rejected } = parseExplanationResponse(text)

    // Any response the strict reader would not accept gets a line, not just a
    // short one. The first version warned only on a short batch, which is
    // exactly the condition ten recovered fragments satisfy -- the page was
    // full of half-sentences while the log read `generated: 20`.
    //
    // Token counts are deliberately not repeated here: llm_inference_calls
    // already records them per request, with the reasoning split.
    const warning = describeExplanationBatch({
      mode,
      parsed: byIndex.size,
      rejected,
      expected: movies.length,
      finishReason,
    })
    if (warning) {
      logger.warn(
        {
          mode,
          parsed: byIndex.size,
          rejected,
          expected: movies.length,
          finishReason,
          maxOutputTokens,
          rawTail: text?.slice(-160) ?? null,
        },
        warning
      )
    }

    // 1-based, matching how the prompt numbers them. A missing entry gets the
    // template, so a partial response costs only the items it left out. Only
    // the model's own text carries a fingerprint, so a template is never
    // remembered and handed back on the next run.
    return readBatchAnswers(batch, byIndex, generateFallbackExplanation)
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
    logger.error({ error: errorInfo }, 'Failed to generate explanations')
    return templateAnswers(batch, generateFallbackExplanation)
  }
}

function generateFallbackExplanation(movie: MovieWithEvidence): string {
  // Checked before the evidence branch: for a reserved interest pick the
  // stated interest is the actual reason it's here, so leading with watch
  // history would misattribute it.
  if (movie.interestText) {
    // Says what the title's own tags say and no more; an unverified pick (an
    // older run whose title carries no such tag) is only "close to" it.
    return movie.interestEvidence
      ? `You told us you like ${movie.interestText.toLowerCase()}, and this ${movie.genres[0]?.toLowerCase() || 'film'} is tagged ${formatEvidenceTags(movie.interestEvidence)} — one you haven't seen yet.`
      : `You told us you like ${movie.interestText.toLowerCase()} — this ${movie.genres[0]?.toLowerCase() || 'film'} is one of the titles in your library closest to that, and one you haven't seen yet.`
  }

  // Same reasoning one step down: a twin pick is here because a like-minded
  // viewer watched it, so the evidence branch below would credit the wrong
  // thing. Kept deliberately anonymous.
  // Highest precedence of the three: if a title took an acclaimed slot, that
  // is the reason it is here, and the evidence branch below would credit the
  // ranking that declined to pick it.
  if (movie.fromAcclaimed) {
    return `One of the highest-rated ${movie.genres[0]?.toLowerCase() || 'film'}s in your library that you have not seen yet — widely regarded, and still waiting for you.`
  }

  if (movie.fromTasteTwin) {
    return `Someone here whose taste closely overlaps yours watched this ${movie.genres[0]?.toLowerCase() || 'film'} — it's the kind of thing the two of you keep landing on independently.`
  }

  if (movie.evidence.length > 0) {
    const topMatch = movie.evidence[0]
    return `Based on your enjoyment of "${topMatch.title}", this ${movie.genres[0] || 'film'} shares similar qualities you'll likely appreciate.`
  }

  const reasons: string[] = []

  if (movie.normalizedSimilarity > 0.7) {
    reasons.push('strongly matches your viewing history')
  } else if (movie.normalizedSimilarity > 0.5) {
    reasons.push('aligns with your taste')
  }

  if (movie.novelty != null && movie.novelty > 0.5) {
    reasons.push('introduces some fresh genres you might enjoy exploring')
  }

  if (movie.ratingScore > 0.7) {
    reasons.push('is highly acclaimed')
  }

  if (reasons.length === 0) {
    return `This ${movie.genres[0] || 'film'} offers something different from your usual picks.`
  }

  return `This ${movie.genres[0] || 'film'} ${reasons.join(' and ')}.`
}

/**
 * Store explanations in the database
 * OPTIMIZED: Uses bulk UPDATE with unnest() instead of N individual queries
 */
export async function storeExplanations(
  runId: string,
  userId: string,
  explanations: ExplanationResult[]
): Promise<void> {
  if (explanations.length === 0) return

  // Bulk UPDATE using unnest and a subquery
  await query(
    `UPDATE recommendation_candidates rc
     SET ai_explanation = t.explanation
     FROM unnest($2::uuid[], $3::text[]) AS t(movie_id, explanation)
     WHERE rc.run_id = $1 AND rc.movie_id = t.movie_id AND rc.is_selected = true`,
    [runId, explanations.map((e) => e.movieId), explanations.map((e) => e.explanation)]
  )

  await rememberExplanations(
    userId,
    runId,
    'movie',
    explanations.map((e) => ({ id: e.movieId, explanation: e.explanation, fingerprint: e.fingerprint }))
  )

  logger.info({ runId, count: explanations.length }, 'Stored AI explanations')
}

// Legacy export for backwards compatibility - will be removed
export type WatchedMovieForExplanation = {
  title: string
  year: number | null
  genres: string[]
  isFavorite: boolean
}
