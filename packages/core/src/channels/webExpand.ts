/**
 * Expand a channel's list with titles the web names as like its seeds.
 *
 * Two sources, asked concurrently: the Web Search role (Google grounding) and fastCRW (a
 * "movies like X" search for a few seeds, pages read through `searchCrwForWebPicks`). Their
 * material goes through one structuring pass, then only titles the owner's library holds are
 * kept. This surfaces franchise / creator / thematic neighbours that embedding similarity can
 * miss. Best-effort: [] when neither source is configured, there are no seeds, or nothing
 * resolves. Whether a generate asks at all is the channel's `web_expand` switch (`build.ts`).
 *
 * Media types follow the channel: a movie-only channel gets movies, a series-only channel gets
 * shows, a mixed channel can get both.
 */
import { generateObject, generateText, type LanguageModel } from 'ai'
import { z } from 'zod'
import { createChildLogger } from '../lib/logger.js'
import { query } from '../lib/db.js'
import type { LibraryScope } from '../lib/libraryScope.js'
import {
  withWebSearchModel,
  getWebSearchProviderTools,
  getTextGenerationModelInstance,
  getChatModelInstance,
  isAIFunctionConfigured,
} from '../lib/ai-provider.js'
import { getCrwConfig, isCrwEnabled } from '../lib/crw.js'
import { searchCrwForWebPicks } from '../lib/crwChatSearch.js'
import { generateShortText, getShortTextWriter } from '../lib/shortText.js'
import { CHANNEL_WEB_QUERIES, fallbackSearchQueries, parseSearchQueries } from './webQueries.js'
import { groundingSearchCount } from '../lib/groundingSearches.js'
import type { ChannelContext } from './recommendations.js'
import type { ChannelMediaType, ChannelRecommendation } from './types.js'

const logger = createChildLogger('channels-web-expand')

/** A web-named title, cleaned (`toCandidates`), on its way to being matched to the library. */
interface WebCandidate {
  title: string
  year?: number
  /** The model's own guess at what this is; only used to decide which table to try first. */
  type?: 'movie' | 'show'
  imdbId?: string
  tmdbId?: string
}

/**
 * What a structuring model is asked to return. Lenient on purpose: Gemini writes `null` for a
 * field it has no value for and may give a year as a fraction, and a strict schema then refuses
 * the WHOLE answer, handing the job to a slower model. No length cap here either (a long page
 * list can name more than any cap); `toCandidates` cleans and cuts it.
 */
const StructuredCandidateSchema = z.object({
  title: z.string(),
  year: z.number().nullish(),
  type: z.enum(['movie', 'show']).nullish(),
  imdbId: z.string().nullish(),
  tmdbId: z.string().nullish(),
})
const CandidatesSchema = z.object({ candidates: z.array(StructuredCandidateSchema) })

/** Most candidates kept from one structuring answer; more only costs resolution time. */
const MAX_CANDIDATES = 100

function toCandidates(raw: Array<z.infer<typeof StructuredCandidateSchema>>): WebCandidate[] {
  const out: WebCandidate[] = []
  for (const item of raw) {
    const title = item.title.trim()
    if (!title) continue
    const year = typeof item.year === 'number' && Number.isFinite(item.year) ? Math.round(item.year) : undefined
    out.push({
      title,
      ...(year ? { year } : {}),
      ...(item.type ? { type: item.type } : {}),
      ...(item.imdbId?.trim() ? { imdbId: item.imdbId.trim() } : {}),
      ...(item.tmdbId?.trim() ? { tmdbId: item.tmdbId.trim() } : {}),
    })
    if (out.length >= MAX_CANDIDATES) break
  }
  return out
}

interface Seed {
  id: string
  title: string
  year: number | null
  mediaType: ChannelMediaType
}

interface LibraryRow {
  id: string
  title: string
  year: number | null
  provider_item_id: string | null
  imdb_id: string | null
  tmdb_id: string | null
  content_rating: string | null
  provider_library_id: string | null
}

const RESOLVE_COLUMNS = 'id, title, year, provider_item_id, imdb_id, tmdb_id, content_rating, provider_library_id'

const MEDIA_TABLES: Record<ChannelMediaType, string> = {
  movie: 'movies',
  series: 'series',
}

function normalizeTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** A matched row's title must plausibly agree with the candidate before we trust an ID hit. */
function titlesAgree(a: string, b: string): boolean {
  const x = normalizeTitle(a)
  const y = normalizeTitle(b)
  if (!x || !y) return true
  return x === y || x.includes(y) || y.includes(x)
}

/** Human wording for the media the channel wants, used in the prompts. */
function describeWanted(mediaTypes: ChannelMediaType[]): string {
  const wantsMovies = mediaTypes.includes('movie')
  const wantsSeries = mediaTypes.includes('series')
  if (wantsMovies && wantsSeries) return 'movies and TV series'
  return wantsSeries ? 'TV series' : 'movies'
}

function seedLabel(seed: Seed): string {
  const label = seed.year ? `${seed.title} (${seed.year})` : seed.title
  return seed.mediaType === 'series' ? `${label} [TV series]` : label
}

/**
 * No new fastCRW search starts once this much time has gone by, so a slow or queued CRW costs a
 * build at most this plus one search, not every search at its full cap.
 */
export const CHANNEL_CRW_BUDGET_MS = 30_000

/** Which web sources a generate can use right now. Decided here; the dialog only shows it. */
export interface ChannelWebSearchSources {
  google: boolean
  fastcrw: boolean
}

export async function getChannelWebSearchSources(): Promise<ChannelWebSearchSources> {
  const [google, fastcrw] = await Promise.all([
    isAIFunctionConfigured('webSearch').catch(() => false),
    getCrwConfig()
      .then((config) => isCrwEnabled(config))
      .catch(() => false),
  ])
  return { google, fastcrw }
}

/** What the list is for, as every web step sees it. */
interface ListBrief {
  name: string
  description: string | null
  textPreferences: string | null
  genres: string[]
  seeds: Seed[]
  /** "movies", "TV series" or "movies and TV series". */
  wanted: string
}

function briefText(brief: ListBrief): string {
  return [
    `List name: ${brief.name}`,
    brief.description?.trim() ? `Description: ${brief.description.trim()}` : '',
    brief.textPreferences?.trim() ? `What it is for: ${brief.textPreferences.trim()}` : '',
    brief.genres.length ? `Genres: ${brief.genres.join(', ')}` : '',
    brief.seeds.length ? `Reference titles: ${brief.seeds.map(seedLabel).join('; ')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * The searches fastCRW runs, written by a model from the list's brief (`webQueries.ts` says why
 * seed-based searches miss). Chat first: the build is waiting. Falls back to the seed-based
 * searches when no model answers.
 */
async function writeSearchQueries(brief: ListBrief): Promise<string[]> {
  try {
    const text = await generateShortText({
      purpose: 'playlist web search queries',
      writer: await getShortTextWriter({ preferChat: true, fallbackToChat: true }),
      prompt:
        `${briefText(brief)}\n\n` +
        `Write ${CHANNEL_WEB_QUERIES} web search queries that would find articles and lists recommending ${brief.wanted} ` +
        'that belong on this list. Each query takes a different angle of the brief (its theme, its moods, the kinds ' +
        'of titles it asks for), is written the way people search for recommendations ("best … movies", "… films ' +
        'list"), is in English, and is 3 to 9 words. Do not search for the reference titles themselves.\n' +
        'Reply with one query per line and nothing else.',
    })
    const queries = parseSearchQueries(text)
    if (queries.length > 0) return queries
  } catch (err) {
    logger.info(
      { err: err instanceof Error ? err.message : String(err) },
      'Channel web expansion: no model wrote search queries; using the seed-based ones'
    )
  }
  return fallbackSearchQueries(brief.name, brief.seeds)
}

/**
 * Google grounding: one grounded call finding titles that belong on the list, from its brief.
 * Returns its prose and the searches Google ran, or null when the Web Search role is
 * unconfigured, refused or answered nothing.
 */
async function groundedSuggestions(
  brief: ListBrief,
  count: number
): Promise<{ text: string; queries: string[] } | null> {
  try {
    const tools = await getWebSearchProviderTools()
    return await withWebSearchModel<{ text: string; queries: string[] } | null>(
      async (model, _attempt, noteSearches) => {
        const pass = await generateText({
          model,
          tools,
          prompt:
            `${briefText(brief)}\n\n` +
            `Using current web information, find ${brief.wanted} that belong on this list. Run several searches ` +
            "from different angles of the list's description and purpose, not only titles like the reference ones. " +
            `Recommend ONLY ${brief.wanted}, about ${count} of them, each one fitting the list as described. ` +
            'Leave out the reference titles themselves. For each, state the exact title, release year, and whether ' +
            'it is a movie or a TV series. Include an IMDb id (tt…) or TMDb id ONLY if it appears in a source you ' +
            'actually used; otherwise omit it.',
        })
        noteSearches(groundingSearchCount(pass.providerMetadata))
        const grounding = (
          pass.providerMetadata?.google as
            | { groundingMetadata?: { webSearchQueries?: string[] } }
            | undefined
        )?.groundingMetadata
        const queries = grounding?.webSearchQueries ?? []
        logger.info(
          { webSearchQueries: queries, sources: pass.sources?.length ?? 0 },
          'Channel web expansion: grounding completed'
        )
        return { value: pass.text?.trim() ? { text: pass.text, queries } : null, usage: pass.usage }
      }
    )
  } catch (err) {
    // Includes "Web Search role not configured": this source is simply off then.
    logger.info({ err: err instanceof Error ? err.message : String(err) }, 'Channel web expansion: no grounding')
    return null
  }
}

/**
 * fastCRW: the written searches, one at a time (CRW runs one at a time anyway), pages cleaned and
 * trimmed by core `searchCrwForWebPicks`.
 */
async function crwSuggestions(queries: string[]): Promise<{ text: string | null; queries: string[] }> {
  const blocks: string[] = []
  const ran: string[] = []
  const startedAt = Date.now()
  for (const query of queries) {
    if (Date.now() - startedAt >= CHANNEL_CRW_BUDGET_MS) break
    ran.push(query)
    const pages = await searchCrwForWebPicks(query)
    if (!pages?.length) continue
    blocks.push(
      `## Search: ${query}\n` +
        pages.map((p) => `### ${p.title || p.domain} (${p.domain})\n${p.text}`).join('\n\n')
    )
  }
  logger.info({ queries: ran, answered: blocks.length }, 'Channel web expansion: fastCRW completed')
  return { text: blocks.length > 0 ? blocks.join('\n\n') : null, queries: ran }
}

/**
 * Turn the gathered web material into typed candidates. Google structures when grounding
 * contributed (it is evidently working, and its structured output is quick and reliable);
 * otherwise Chat, then Text Generation, so fastCRW's pages survive a Google outage or a setup
 * without Google. Chat goes first of the two because someone is waiting on this: Text
 * Generation is tuned for batch prose and may run on a slow service tier or high reasoning
 * effort (one preview spent 75 s structuring there).
 */
async function structureCandidates(
  material: string,
  brief: ListBrief,
  preferGoogle: boolean
): Promise<WebCandidate[]> {
  const prompt =
    `${briefText(brief)}\n\n` +
    `Below is web material found for this list. Extract the ${brief.wanted} it recommends that belong on the ` +
    'list into structured candidates.\n' +
    '- Only titles the material presents as recommendations. Skip site menus, "trending" or "popular now" ' +
    'lists, adverts, and the reference titles themselves.\n' +
    '- Keep only titles that fit the list as described above; drop ones that clearly do not.\n' +
    '- Set type to "movie" or "show" based on what the material says it is.\n' +
    '- Give the release year when the material states it.\n' +
    '- Set imdbId/tmdbId ONLY if explicitly present in the material — never guess or invent an id.\n' +
    `\n---\n${material}`

  const viaGoogle = async () =>
    withWebSearchModel<WebCandidate[]>(async (model) => {
      const { object, usage } = await generateObject({ model, schema: CandidatesSchema, prompt })
      return { value: toCandidates(object.candidates), usage }
    })
  const viaModel = (get: () => Promise<LanguageModel>) => async () => {
    const { object } = await generateObject({ model: await get(), schema: CandidatesSchema, prompt })
    return toCandidates(object.candidates)
  }
  const order: Array<[string, () => Promise<WebCandidate[]>]> = preferGoogle
    ? [
        ['webSearch', viaGoogle],
        ['chat', viaModel(getChatModelInstance)],
        ['textGeneration', viaModel(getTextGenerationModelInstance)],
      ]
    : [
        ['chat', viaModel(getChatModelInstance)],
        ['textGeneration', viaModel(getTextGenerationModelInstance)],
        ['webSearch', viaGoogle],
      ]

  for (const [role, attempt] of order) {
    const startedAt = Date.now()
    try {
      const candidates = await attempt()
      logger.info(
        { role, candidates: candidates.length, ms: Date.now() - startedAt },
        'Channel web expansion: structured'
      )
      return candidates
    } catch (err) {
      logger.warn(
        { role, ms: Date.now() - startedAt, err: err instanceof Error ? err.message : String(err) },
        'Channel web expansion: structuring attempt failed; trying the next model'
      )
    }
  }
  return []
}

/**
 * Search the web for titles that belong on the list, from its brief: Google grounding and
 * fastCRW (running searches a model wrote from the brief) concurrently, then one structuring
 * pass. Also returns the searches that ran, for the preview to show.
 */
async function gatherListCandidates(
  brief: ListBrief,
  sources: ChannelWebSearchSources,
  count: number
): Promise<{ candidates: WebCandidate[]; queries: string[] }> {
  const [grounded, crawled] = await Promise.all([
    sources.google ? groundedSuggestions(brief, count) : Promise.resolve(null),
    sources.fastcrw
      ? writeSearchQueries(brief).then((queries) => crwSuggestions(queries))
      : Promise.resolve({ text: null, queries: [] as string[] }),
  ])
  const queries = [...new Set([...crawled.queries, ...(grounded?.queries ?? [])])]
  const material = [
    grounded ? `# Web search answer\n${grounded.text}` : '',
    crawled.text ? `# Web pages\n${crawled.text}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  if (!material) return { candidates: [], queries }

  return { candidates: await structureCandidates(material, brief, !!grounded), queries }
}

/**
 * Which library tables to try for a candidate, and in what order: the model's own movie/show guess
 * goes first, but a wrong guess still resolves as long as the channel allows the other type.
 */
function resolutionOrder(
  candidate: WebCandidate,
  mediaTypes: ChannelMediaType[]
): ChannelMediaType[] {
  const guess: ChannelMediaType | null =
    candidate.type === 'show' ? 'series' : candidate.type === 'movie' ? 'movie' : null
  if (!guess || !mediaTypes.includes(guess)) return mediaTypes
  return [guess, ...mediaTypes.filter((t) => t !== guess)]
}

/**
 * Match web candidates to in-library items. Only titles we actually own (provider_item_id
 * present), not watched, not already chosen, and within the owner's parental limit are returned.
 * Tiered: imdb_id → tmdb_id → title+year (±1), each tier tried across the channel's media types.
 */
async function resolveToLibraryItems(
  candidates: WebCandidate[],
  mediaTypes: ChannelMediaType[],
  excludeIds: Set<string>,
  watchedIdsByType: Record<ChannelMediaType, Set<string>>,
  /** The channel owner's scope; a title outside it is never matched. */
  scope: LibraryScope,
  limit: number
): Promise<ChannelRecommendation[]> {
  if (candidates.length === 0) return []

  const maxParentalRating = scope.maxParentalRating
  const allowedLibraries = scope.libraryIds ? new Set(scope.libraryIds) : null

  // Rating-name → numeric value lookup for the parental cap
  const ratingMap = new Map<string, number>()
  if (maxParentalRating !== null) {
    const rv = await query<{ rating_name: string; rating_value: number }>(
      'SELECT rating_name, rating_value FROM parental_rating_values'
    )
    for (const r of rv.rows) ratingMap.set(r.rating_name, r.rating_value)
  }

  const matched: ChannelRecommendation[] = []
  const seen = new Set<string>(excludeIds)
  const pending = [...candidates]

  // Which web name became which library title, and how: written to the log, so a wrong pick can
  // be traced to its match.
  const matchLog: Array<{ web: string; library: string; via: string }> = []

  const accept = (
    row: LibraryRow,
    cand: WebCandidate,
    mediaType: ChannelMediaType,
    via: string
  ): boolean => {
    if (!row.provider_item_id) return false
    // Held in a library the owner may not open (lib/libraryScope.ts).
    if (allowedLibraries && (!row.provider_library_id || !allowedLibraries.has(row.provider_library_id))) return false
    if (seen.has(row.id) || watchedIdsByType[mediaType].has(row.id)) return false
    if (cand.year && row.year && Math.abs(row.year - cand.year) > 1) return false
    if (maxParentalRating !== null && row.content_rating) {
      const value = ratingMap.get(row.content_rating) ?? 0
      if (value > maxParentalRating) return false
    }
    seen.add(row.id)
    matched.push({
      mediaType,
      itemId: row.id,
      providerItemId: row.provider_item_id,
      title: row.title,
      year: row.year,
      score: 0.5,
      fromWeb: true,
    })
    matchLog.push({
      web: cand.year ? `${cand.title} (${cand.year})` : cand.title,
      library: row.year ? `${row.title} (${row.year})` : row.title,
      via,
    })
    return true
  }

  // Tier 1 — imdb_id (exact), Tier 2 — tmdb_id (exact) for the still-unmatched
  for (const tier of ['imdbId', 'tmdbId'] as const) {
    const column = tier === 'imdbId' ? 'imdb_id' : 'tmdb_id'
    const ids = pending.map((c) => c[tier]).filter((x): x is string => !!x)
    if (ids.length === 0) continue

    // One query per allowed table, then match candidates against whichever table hit.
    const rowsByType = new Map<ChannelMediaType, LibraryRow[]>()
    for (const mediaType of mediaTypes) {
      const res = await query<LibraryRow>(
        `SELECT ${RESOLVE_COLUMNS} FROM ${MEDIA_TABLES[mediaType]} WHERE ${column} = ANY($1::text[])`,
        [ids]
      )
      rowsByType.set(mediaType, res.rows)
    }

    for (let i = pending.length - 1; i >= 0; i--) {
      const cand = pending[i]
      const candId = cand[tier]
      if (!candId) continue
      for (const mediaType of resolutionOrder(cand, mediaTypes)) {
        const row = (rowsByType.get(mediaType) ?? []).find(
          (r) => !!r[column] && r[column] === candId
        )
        if (row && titlesAgree(row.title, cand.title) && accept(row, cand, mediaType, column)) {
          pending.splice(i, 1)
          break
        }
      }
    }
  }

  // Tier 3 — residual: the WHOLE title, never a title merely containing the name ("Elf" must not
  // become "The Man Who Cheated Himself"). Both sides folded by aperture_search_key. A library
  // title matches when it equals the name once edition notes in brackets are dropped ("Lethal
  // Weapon (Remastered)"), or when its part before a colon equals the name and the years agree
  // ("Rare Exports: A Christmas Tale"). The trigram-indexed containment test only narrows the
  // rows; it decides nothing. One query per media type for every remaining candidate.
  const residualRows = new Map<ChannelMediaType, Map<number, LibraryRow[]>>()
  if (pending.length > 0) {
    const titles = pending.map((c) => c.title)
    const years = pending.map((c) => c.year ?? null)
    for (const mediaType of mediaTypes) {
      const res = await query<LibraryRow & { idx: number }>(
        `SELECT q.idx::int AS idx, m.*
         FROM unnest($1::text[]) WITH ORDINALITY AS q(title, idx)
         CROSS JOIN LATERAL (
           SELECT aperture_search_key(q.title) AS key, ($2::int[])[q.idx] AS year
         ) k
         CROSS JOIN LATERAL (
           SELECT ${RESOLVE_COLUMNS.split(', ').map((c) => `t.${c}`).join(', ')}
           FROM ${MEDIA_TABLES[mediaType]} t
           WHERE k.key <> ''
             AND t.title_search_key LIKE '%' || k.key || '%'
             AND (
               aperture_search_key(regexp_replace(t.title, '[[:space:]]*[(][^)]*[)]', '', 'g')) = k.key
               OR (
                 position(':' in t.title) > 0
                 AND aperture_search_key(split_part(t.title, ':', 1)) = k.key
                 AND k.year IS NOT NULL AND t.year IS NOT NULL AND ABS(t.year - k.year) <= 1
               )
             )
           ORDER BY ABS(COALESCE(t.year, 0) - COALESCE(k.year, 0))
           LIMIT 5
         ) m`,
        [titles, years]
      )
      const byIndex = new Map<number, LibraryRow[]>()
      for (const row of res.rows) {
        const list = byIndex.get(row.idx) ?? []
        list.push(row)
        byIndex.set(row.idx, list)
      }
      residualRows.set(mediaType, byIndex)
    }
  }

  for (const [index, cand] of pending.entries()) {
    if (matched.length >= limit) break
    for (const mediaType of resolutionOrder(cand, mediaTypes)) {
      // WITH ORDINALITY counts from 1.
      const rows = residualRows.get(mediaType)?.get(index + 1) ?? []
      // A name without a year that the library holds as two different works ("A Christmas
      // Carol", 1938 and 2009) says neither: no pick is better than the wrong one. Copies of one
      // work (same TMDb id) are not a choice.
      if (!cand.year && distinctWorks(rows) > 1) continue
      const row = rows.find(
        (r) =>
          !seen.has(r.id) &&
          !watchedIdsByType[mediaType].has(r.id) &&
          !!r.provider_item_id &&
          (!cand.year || !r.year || Math.abs(r.year - cand.year) <= 1)
      )
      if (row && accept(row, cand, mediaType, 'title')) break
    }
  }

  logger.info({ matches: matchLog.slice(0, limit) }, 'Channel web expansion: matched to the library')
  return matched.slice(0, limit)
}

/** How many different works some library rows are: copies sharing a TMDb id count once. */
function distinctWorks(rows: LibraryRow[]): number {
  return new Set(rows.map((r) => (r.tmdb_id ? `tmdb:${r.tmdb_id}` : `row:${r.id}`))).size
}

/** What a web expansion did, and the searches it ran. */
export interface WebExpansion {
  items: ChannelRecommendation[]
  /** Searched (whatever it found), or had nothing to search from: no description, preferences or seeds. */
  outcome: 'searched' | 'noBrief'
  /** The searches that ran (fastCRW's written ones, then Google's own), for the preview to show. */
  queries: string[]
}

/** Titles asked of the web per build: enough to fill the list after library matching loses some. */
function webAskCount(limit: number): number {
  return Math.min(80, Math.max(20, Math.ceil(limit * 1.5)))
}

/**
 * Search the web for titles that belong on the channel, from its name, description,
 * preferences and seeds, and keep the ones the owner's library holds. `existing` is excluded so
 * only net-new items come back.
 */
export async function gatherWebExpansion(
  context: ChannelContext,
  existing: ChannelRecommendation[],
  limit = 20,
  sources?: ChannelWebSearchSources
): Promise<WebExpansion> {
  const { channel, mediaTypes } = context
  const channelId = channel.id
  // Seeds of the media the channel holds (`loadChannelContext`).
  const seeds: Seed[] = context.seeds.map(({ id, title, year, mediaType }) => ({ id, title, year, mediaType }))

  // Something to search from: the list's own words or its reference titles. A name alone says
  // too little to search on.
  const hasWords = !!channel.description?.trim() || !!channel.text_preferences?.trim()
  if (seeds.length === 0 && !hasWords) return { items: [], outcome: 'noBrief', queries: [] }

  const brief: ListBrief = {
    name: channel.name,
    description: channel.description,
    textPreferences: channel.text_preferences,
    genres: channel.genre_filters ?? [],
    seeds,
    wanted: describeWanted(mediaTypes),
  }
  const { candidates, queries } = await gatherListCandidates(
    brief,
    sources ?? (await getChannelWebSearchSources()),
    webAskCount(limit)
  )
  if (candidates.length === 0) return { items: [], outcome: 'searched', queries }

  // A seed is never a web pick: included seeds are already in the list, and an excluded one
  // was left out on purpose.
  const excludeIds = new Set([...existing.map((r) => r.itemId), ...seeds.map((s) => s.id)])

  const extras = await resolveToLibraryItems(
    candidates,
    mediaTypes,
    excludeIds,
    // Played, not "has a row" — a favorited-but-unwatched title has one, and excluding it here
    // is the opposite of what a channel is for.
    context.watchedIds,
    context.scope,
    limit
  )

  logger.info(
    {
      channelId,
      mediaTypes,
      candidates: candidates.length,
      added: extras.length,
      addedSeries: extras.filter((e) => e.mediaType === 'series').length,
    },
    'Channel web expansion resolved'
  )

  return { items: extras, outcome: 'searched', queries }
}
