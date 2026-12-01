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
import { query, queryOne } from '../lib/db.js'
import { getLibraryScopeForUser, type LibraryScope } from '../lib/libraryScope.js'
import {
  withWebSearchModel,
  getWebSearchProviderTools,
  getTextGenerationModelInstance,
  getChatModelInstance,
  isAIFunctionConfigured,
} from '../lib/ai-provider.js'
import { getCrwConfig, isCrwEnabled } from '../lib/crw.js'
import { searchCrwForWebPicks } from '../lib/crwChatSearch.js'
import { groundingSearchCount } from '../lib/groundingSearches.js'
import { WATCH_HISTORY_PLAYED_SQL } from '../recommender/watchedExclusion.js'
import { parseChannelMediaTypes } from './recommendations.js'
import type { ChannelMediaType, ChannelRecommendation } from './types.js'

const logger = createChildLogger('channels-web-expand')

const CandidateSchema = z.object({
  title: z.string(),
  year: z.number().int().optional(),
  /** The model's own guess at what this is; only used to decide which table to try first. */
  type: z.enum(['movie', 'show']).optional(),
  imdbId: z.string().optional(),
  tmdbId: z.string().optional(),
})
type WebCandidate = z.infer<typeof CandidateSchema>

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
 * Seeds asked about on fastCRW per run. CRW serializes searches on one browser tab and each
 * search may take up to `CHAT_CRW_REQUEST_TIMEOUT_MS`, so this bounds what a preview can wait on
 * it. A different few seeds are asked each run, so regenerating explores the rest.
 */
export const CHANNEL_CRW_QUERIES = 3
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

/** Fisher–Yates on a copy. */
function shuffled<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * Google grounding: one grounded call naming similar titles per seed. Returns its prose, or null
 * when the Web Search role is unconfigured, refused or answered nothing.
 */
async function groundedSuggestions(
  seeds: Seed[],
  wanted: string,
  textPreferences: string | null,
  genres: string[]
): Promise<string | null> {
  const prefLine = textPreferences?.trim()
    ? `\nViewer preferences to honour: ${textPreferences.trim()}`
    : ''
  const genreLine = genres.length ? `\nLean toward these genres: ${genres.join(', ')}` : ''

  try {
    const tools = await getWebSearchProviderTools()
    return await withWebSearchModel<string | null>(async (model, _attempt, noteSearches) => {
      const pass = await generateText({
        model,
        tools,
        prompt:
          `Using current web information, recommend ${wanted} that are SIMILAR to each of the seed titles below — ` +
          'same franchise or creator/director, or strongly comparable in theme, tone and style. ' +
          `Recommend ONLY ${wanted}. ` +
          `Give about 4-6 similar titles for EACH seed. For each, state the exact title, release year, ` +
          'and whether it is a movie or a TV series. ' +
          'Include an IMDb id (tt…) or TMDb id ONLY if it appears in a source you actually used; otherwise omit it.' +
          prefLine +
          genreLine +
          `\n\nSeed titles: ${seeds.map(seedLabel).join('; ')}`,
      })
      noteSearches(groundingSearchCount(pass.providerMetadata))
      const grounding = (
        pass.providerMetadata?.google as
          | { groundingMetadata?: { webSearchQueries?: string[] } }
          | undefined
      )?.groundingMetadata
      logger.info(
        {
          seeds: seeds.length,
          webSearchQueries: grounding?.webSearchQueries ?? [],
          sources: pass.sources?.length ?? 0,
        },
        'Channel web expansion: grounding completed'
      )
      return { value: pass.text?.trim() ? pass.text : null, usage: pass.usage }
    })
  } catch (err) {
    // Includes "Web Search role not configured": this source is simply off then.
    logger.info({ err: err instanceof Error ? err.message : String(err) }, 'Channel web expansion: no grounding')
    return null
  }
}

/**
 * fastCRW: a "films like X" search for a few seeds, pages cleaned and trimmed by core
 * `searchCrwForWebPicks`. Sequential, because CRW runs one search at a time anyway.
 */
async function crwSuggestions(seeds: Seed[]): Promise<string | null> {
  const asked = shuffled(seeds).slice(0, CHANNEL_CRW_QUERIES)
  const blocks: string[] = []
  const startedAt = Date.now()
  for (const seed of asked) {
    if (Date.now() - startedAt >= CHANNEL_CRW_BUDGET_MS) break
    const noun = seed.mediaType === 'series' ? 'tv shows' : 'movies'
    const query = `${noun} like ${seed.title}${seed.year ? ` ${seed.year}` : ''}`
    const pages = await searchCrwForWebPicks(query)
    if (!pages?.length) continue
    blocks.push(
      `## Search: ${query}\n` +
        pages.map((p) => `### ${p.title || p.domain} (${p.domain})\n${p.text}`).join('\n\n')
    )
  }
  logger.info(
    { asked: asked.map((s) => s.title), answered: blocks.length },
    'Channel web expansion: fastCRW completed'
  )
  return blocks.length > 0 ? blocks.join('\n\n') : null
}

const CandidatesSchema = z.object({ candidates: z.array(CandidateSchema).max(100) })

/**
 * Turn the gathered web material into typed candidates. Google structures when grounding
 * contributed (it is evidently working and its structured output is reliable); otherwise the
 * Text Generation model, then Chat, so fastCRW's pages survive a Google outage or a setup
 * without Google.
 */
async function structureCandidates(
  material: string,
  context: {
    preferGoogle: boolean
    seeds: Seed[]
    wanted: string
    textPreferences: string | null
    genres: string[]
  }
): Promise<WebCandidate[]> {
  const brief = [
    context.textPreferences?.trim() ? `What this list is for: ${context.textPreferences.trim()}` : '',
    context.genres.length ? `Genres it leans toward: ${context.genres.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  const prompt =
    `Below is web material about ${context.wanted} similar to these seed titles: ` +
    `${context.seeds.map(seedLabel).join('; ')}.\n\n` +
    `Extract the ${context.wanted} it recommends as similar to the seeds into structured candidates.\n` +
    '- Only titles the material presents as recommendations or as similar. Skip site menus, ' +
    '"trending" or "popular now" lists, adverts, and the seed titles themselves.\n' +
    (brief
      ? '- Keep only titles that plausibly fit the brief below; drop ones that clearly do not.\n'
      : '') +
    '- Set type to "movie" or "show" based on what the material says it is.\n' +
    '- Set imdbId/tmdbId ONLY if explicitly present in the material — never guess or invent an id.\n' +
    (brief ? `\n${brief}\n` : '') +
    `\n---\n${material}`

  const viaGoogle = async () =>
    withWebSearchModel<WebCandidate[]>(async (model) => {
      const { object, usage } = await generateObject({ model, schema: CandidatesSchema, prompt })
      return { value: object.candidates, usage }
    })
  const viaModel = (get: () => Promise<LanguageModel>) => async () => {
    const { object } = await generateObject({ model: await get(), schema: CandidatesSchema, prompt })
    return object.candidates
  }
  const order = context.preferGoogle
    ? [viaGoogle, viaModel(getTextGenerationModelInstance), viaModel(getChatModelInstance)]
    : [viaModel(getTextGenerationModelInstance), viaModel(getChatModelInstance), viaGoogle]

  for (const attempt of order) {
    try {
      return await attempt()
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Channel web expansion: structuring attempt failed; trying the next model'
      )
    }
  }
  return []
}

/**
 * Ask every configured web source for titles like the seeds, concurrently, and structure what
 * came back in one pass. Empty when no source is configured or none found anything.
 */
async function gatherSimilarCandidates(
  seeds: Seed[],
  mediaTypes: ChannelMediaType[],
  textPreferences: string | null,
  genres: string[]
): Promise<WebCandidate[]> {
  const wanted = describeWanted(mediaTypes)
  const [grounded, crawled] = await Promise.all([
    groundedSuggestions(seeds, wanted, textPreferences, genres),
    crwSuggestions(seeds),
  ])
  const material = [
    grounded ? `# Web search answer\n${grounded}` : '',
    crawled ? `# Web pages\n${crawled}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  if (!material) return []

  return structureCandidates(material, {
    preferGoogle: !!grounded,
    seeds,
    wanted,
    textPreferences,
    genres,
  })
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

  const accept = (row: LibraryRow, cand: WebCandidate, mediaType: ChannelMediaType): boolean => {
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
        if (row && titlesAgree(row.title, cand.title) && accept(row, cand, mediaType)) {
          pending.splice(i, 1)
          break
        }
      }
    }
  }

  // Tier 3 — residual: title contained in a library title (both folded by aperture_search_key,
  // the stored, trigram-indexed key) + year (±1), exact title first. One query per media type
  // for every remaining candidate, rather than one per candidate.
  const residualRows = new Map<ChannelMediaType, Map<number, LibraryRow[]>>()
  if (pending.length > 0) {
    const titles = pending.map((c) => c.title)
    const years = pending.map((c) => c.year ?? null)
    for (const mediaType of mediaTypes) {
      const res = await query<LibraryRow & { idx: number }>(
        `SELECT q.idx::int AS idx, m.*
         FROM unnest($1::text[]) WITH ORDINALITY AS q(title, idx)
         CROSS JOIN LATERAL (
           SELECT ${RESOLVE_COLUMNS.split(', ').map((c) => `t.${c}`).join(', ')}
           FROM ${MEDIA_TABLES[mediaType]} t
           WHERE aperture_search_key(q.title) <> ''
             AND t.title_search_key LIKE '%' || aperture_search_key(q.title) || '%'
           ORDER BY (t.title_search_key = aperture_search_key(q.title)) DESC,
                    ABS(COALESCE(t.year, 0) - COALESCE(($2::int[])[q.idx], 0))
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
      const row = rows.find(
        (r) =>
          !seen.has(r.id) &&
          !watchedIdsByType[mediaType].has(r.id) &&
          !!r.provider_item_id &&
          (!cand.year || !r.year || Math.abs(r.year - cand.year) <= 1)
      )
      if (row && accept(row, cand, mediaType)) break
    }
  }

  return matched.slice(0, limit)
}

/**
 * What a web expansion did: searched (whatever it found), or had no seeds to search for. A
 * search needs seeds; a channel defined by genres and preferences alone has nothing to ask.
 */
export interface WebExpansion {
  items: ChannelRecommendation[]
  outcome: 'searched' | 'noSeeds'
}

/**
 * Expand a channel's recommendation pool with in-library titles the web considers similar to
 * the channel's seeds. `existing` is excluded so we only add net-new items.
 */
export async function gatherWebExpansion(
  channelId: string,
  existing: ChannelRecommendation[],
  limit = 20
): Promise<WebExpansion> {
  const channel = await queryOne<{
    owner_id: string
    genre_filters: string[] | null
    text_preferences: string | null
    example_movie_ids: string[] | null
    example_series_ids: string[] | null
    media_types: string[] | null
    max_parental_rating: number | null
  }>(
    `SELECT c.owner_id, c.genre_filters, c.text_preferences, c.example_movie_ids,
            c.example_series_ids, c.media_types, u.max_parental_rating
     FROM channels c JOIN users u ON u.id = c.owner_id
     WHERE c.id = $1`,
    [channelId]
  )

  if (!channel) return { items: [], outcome: 'noSeeds' }

  const mediaTypes = parseChannelMediaTypes(channel.media_types)
  const seeds: Seed[] = []

  // Only seeds of the media the channel holds now: a series seed left from when it was mixed
  // would spend a search on titles it can never keep.
  if (mediaTypes.includes('movie') && channel.example_movie_ids?.length) {
    const rows = await query<{ id: string; title: string; year: number | null }>(
      'SELECT id, title, year FROM movies WHERE id = ANY($1)',
      [channel.example_movie_ids]
    )
    seeds.push(...rows.rows.map((r) => ({ ...r, mediaType: 'movie' as const })))
  }

  if (mediaTypes.includes('series') && channel.example_series_ids?.length) {
    const rows = await query<{ id: string; title: string; year: number | null }>(
      'SELECT id, title, year FROM series WHERE id = ANY($1)',
      [channel.example_series_ids]
    )
    seeds.push(...rows.rows.map((r) => ({ ...r, mediaType: 'series' as const })))
  }

  if (seeds.length === 0) return { items: [], outcome: 'noSeeds' }

  const candidates = await gatherSimilarCandidates(
    seeds,
    mediaTypes,
    channel.text_preferences,
    channel.genre_filters ?? []
  )
  if (candidates.length === 0) return { items: [], outcome: 'searched' }

  const watchedIdsByType: Record<ChannelMediaType, Set<string>> = {
    movie: new Set<string>(),
    series: new Set<string>(),
  }

  // Played, not "has a row" — a favorited-but-unwatched title has one, and
  // excluding it here is the opposite of what a channel is for.
  if (mediaTypes.includes('movie')) {
    const watched = await query<{ movie_id: string }>(
      `SELECT wh.movie_id FROM watch_history wh
       WHERE wh.user_id = $1 AND ${WATCH_HISTORY_PLAYED_SQL}`,
      [channel.owner_id]
    )
    watchedIdsByType.movie = new Set(watched.rows.map((r) => r.movie_id))
  }

  if (mediaTypes.includes('series')) {
    const watched = await query<{ series_id: string }>(
      `SELECT DISTINCT e.series_id
       FROM watch_history wh
       JOIN episodes e ON e.id = wh.episode_id
       WHERE wh.user_id = $1 AND wh.media_type = 'episode' AND e.series_id IS NOT NULL
         AND ${WATCH_HISTORY_PLAYED_SQL}`,
      [channel.owner_id]
    )
    watchedIdsByType.series = new Set(watched.rows.map((r) => r.series_id))
  }

  // A seed is never a web pick: included seeds are already in the list, and an excluded one
  // was left out on purpose.
  const excludeIds = new Set([...existing.map((r) => r.itemId), ...seeds.map((s) => s.id)])

  const extras = await resolveToLibraryItems(
    candidates,
    mediaTypes,
    excludeIds,
    watchedIdsByType,
    await getLibraryScopeForUser(channel.owner_id),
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

  return { items: extras, outcome: 'searched' }
}
