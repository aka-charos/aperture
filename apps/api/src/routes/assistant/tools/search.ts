/**
 * Search and similarity tools with Tool UI output schemas
 */
import { tool } from 'ai'
import { nullSafe } from './utils.js'
import { z } from 'zod'
import {
  getActiveEmbeddingTableName,
  binderFor,
  displayRatingSql,
  libraryScopeSql,
  listOrderFor,
  ORDERED_SEARCH_LIMIT,
  scopedAnnQuery,
} from '@aperture/core'
import { query, queryOne } from '../../../lib/db.js'
import { buildPlayLink } from '../helpers/mediaServer.js'
import { annotateWatchedItems } from '../helpers/unwatched.js'
import {
  betterNamed,
  closeTitleSql,
  containsPattern,
  foundByTitle,
  holdsNameSql,
  literalTitleSql,
  LITERAL_MATCH_RELEVANCE,
  ownNameSql,
  phraseSql,
  properNameSql,
  queryKeySql,
  titleRelevanceSql,
  type NameHit,
} from '../helpers/titleSearch.js'
import { normalizeCountryQuery } from '../helpers/countryMatch.js'
import { briefResult, FORMAT_PARAM_DESCRIPTION } from './utils.js'
import { keepNewTitles, mergeNearestByRank } from './semanticOrder.js'
import {
  describeTitleLimits,
  hasTitleLimits,
  joinNotes,
  noFitNote,
  NO_LIMITS,
  readTitleLimits,
  TITLE_LIMIT_PARAMS,
  titleLimitsSql,
  watchStatusCondition,
  type ResolvedLimits,
} from './titleLimits.js'
import { resolveTitleLimits } from './titleLimitsQuery.js'
import type { ContentCarouselI18nKey } from '../schemas/contentCarousel.js'
import type { ContentItem } from '../schemas/index.js'
import type { ToolContext, MovieResult, SeriesResult } from '../types.js'

function searchContentTitleKey(
  searchQuery: string | undefined,
  genre: string | undefined,
  type: 'movies' | 'series' | 'both'
): { titleKey: ContentCarouselI18nKey; titleParams?: Record<string, string | number> } {
  if (searchQuery) {
    return { titleKey: 'carouselSearchTitleQuery', titleParams: { query: searchQuery } }
  }
  if (genre) {
    if (type === 'movies') return { titleKey: 'carouselSearchTitleGenreMovies', titleParams: { genre } }
    if (type === 'series') return { titleKey: 'carouselSearchTitleGenreSeries', titleParams: { genre } }
    return { titleKey: 'carouselSearchTitleGenreBoth', titleParams: { genre } }
  }
  return { titleKey: 'carouselSearchTitleDefault' }
}

function semanticSearchTitleKey(type: 'movies' | 'series' | 'both'): ContentCarouselI18nKey {
  if (type === 'movies') return 'carouselSemanticTitleMovies'
  if (type === 'series') return 'carouselSemanticTitleSeries'
  return 'carouselSemanticTitleBoth'
}

function similarSuccessDescriptionKey(
  foundType: 'movie' | 'series',
  excludeWatched: boolean
): ContentCarouselI18nKey {
  if (foundType === 'movie') {
    return excludeWatched ? 'carouselSimilarDescMovieUnwatched' : 'carouselSimilarDescMovie'
  }
  return excludeWatched ? 'carouselSimilarDescSeriesUnwatched' : 'carouselSimilarDescSeries'
}

// Helper to format content item for Tool UI
function formatContentItem(
  item: MovieResult | SeriesResult,
  type: 'movie' | 'series',
  playLink: string | null,
  rank?: number
): ContentItem {
  const genres = item.genres?.slice(0, 2).join(', ') || ''
  const subtitle = [item.year, genres].filter(Boolean).join(' · ')

  return {
    id: item.id,
    type,
    name: item.title,
    subtitle,
    image: item.poster_url,
    // For a series this column holds the creators — the card labels it accordingly.
    director: (item.directors ?? []).slice(0, 2).join(', ') || null,
    // Every card shows a synopsis. Without it the embeddings-sourced sections
    // ("Also worth checking") rendered as bare title+year next to fully
    // described web picks — the same card component looking half-built.
    overview: item.overview ?? null,
    rating: item.community_rating,
    rank,
    actions: [
      {
        id: 'details',
        label: 'Details',
        href: `/${type === 'movie' ? 'movies' : 'series'}/${item.id}`,
        variant: 'secondary',
      },
      ...(playLink
        ? [{ id: 'play', label: 'Play', href: playLink, variant: 'primary' as const }]
        : []),
    ],
  }
}

export interface SimilarItemsResult {
  items: ContentItem[]
  foundTitle: string
  foundType: 'movie' | 'series' | ''
  /** Seed resolved to a library item but has no stored embedding for the active model. */
  noEmbedding: boolean
  /** For the model, when the title was found by a name it only holds ("Totoro"). */
  nameNote?: string
}

interface SeedRow extends NameHit {
  id: string
  title: string
}

type SimilarRow = (MovieResult | SeriesResult) & { provider_item_id?: string; similarity: number }

/** What "similar to" reads per media type. Constants only: they are written into the SQL. */
const SIMILAR_SOURCES = {
  movie: { embeddings: 'embeddings', idColumn: 'movie_id', from: 'movies m', alias: 'm', network: '' },
  series: { embeddings: 'series_embeddings', idColumn: 'series_id', from: 'series s', alias: 's', network: 's.network,' },
} as const

/**
 * The titles of the seed's own type to list beside it, closest first: those a
 * language model chose for it, then the nearest by embedding (core
 * `listOrderFor`, the order Next from here lists in). The picks are read by id
 * under the same conditions, since most lie deeper than this search goes.
 * Null when the seed has no embedding in the active set.
 */
async function titlesBeside(
  ctx: ToolContext,
  seed: { type: 'movie' | 'series'; id: string },
  opts: { excludeWatched: boolean; limit: number; limits: ResolvedLimits }
): Promise<SimilarRow[] | null> {
  const { alias, idColumn, from, network, embeddings } = SIMILAR_SOURCES[seed.type]
  const table = await getActiveEmbeddingTableName(embeddings)
  const modelId = ctx.embedding.setId
  const own = await queryOne<{ embedding: string }>(
    `SELECT embedding::text FROM ${table} WHERE ${idColumn} = $1 AND model = $2`,
    [seed.id, modelId]
  )
  if (!own) return null

  /** The listable titles, and the parameters they bind; `only` narrows them to these ids. */
  const listable = (only?: string[]) => {
    const params: unknown[] = [seed.id, modelId, own.embedding]
    const bind = binderFor(params)
    const conditions = [`e.${idColumn} != $1`, 'e.model = $2']
    if (only) conditions.push(`e.${idColumn} = ANY(${bind(only)}::uuid[])`)
    if (opts.excludeWatched) {
      bind(ctx.userId)
      conditions.push(watchStatusCondition('unwatched', seed.type === 'movie', `${alias}.id`, params.length))
    }
    conditions.push(libraryScopeSql(ctx.scope, alias, bind))
    const sql = `SELECT ${alias}.id, ${alias}.title, ${alias}.year, ${alias}.genres, ${network} ${alias}.overview,
              ${displayRatingSql(alias)} AS community_rating, ${alias}.poster_url, ${alias}.provider_item_id, ${alias}.directors,
              1 - (e.embedding <=> $3::halfvec) AS similarity
       FROM ${table} e JOIN ${from} ON ${alias}.id = e.${idColumn}
       WHERE ${conditions.join(' AND ')} ${titleLimitsSql(opts.limits, seed.type, alias, bind)}`
    return { sql, params, bind }
  }

  const order = await listOrderFor(ctx.scope, seed)
  const picks = order?.picked.filter((pick) => pick.type === seed.type).map((pick) => pick.id) ?? []
  const nearest = listable()
  const depth = picks.length > 0 ? Math.max(opts.limit, ORDERED_SEARCH_LIMIT) : opts.limit
  // The watched exclusion, the limits and the scope all filter after the index
  // scan, so this goes through scopedAnnQuery, which keeps walking the index
  // until the list is full. It stops at hnsw.max_scan_tuples, so a very narrow
  // scope can still come back short.
  const [near, picked] = await Promise.all([
    scopedAnnQuery<SimilarRow>(
      `${nearest.sql} ORDER BY e.embedding <=> $3::halfvec LIMIT ${nearest.bind(depth)}`,
      nearest.params
    ),
    picks.length > 0 ? pickedRows(listable(picks)) : [],
  ])
  if (!order || picks.length === 0) return near.rows
  const rows = new Map([...near.rows, ...picked].map((row) => [row.id, row]))
  const closestFirst = [...rows.values()].sort((a, b) => b.similarity - a.similarity)
  const listed = await order.arrange(closestFirst, (row) => ({ type: seed.type, id: row.id }))
  return listed.slice(0, opts.limit)
}

async function pickedRows({ sql, params }: { sql: string; params: unknown[] }): Promise<SimilarRow[]> {
  return (await query<SimilarRow>(sql, params)).rows
}

/**
 * Core of findSimilarContent: resolve a title to a library movie/series and
 * return the titles closest to it. Extracted so the discovery tool
 * can reuse it for the secondary "Also worth checking" carousel. Throws on DB
 * errors — callers decide how to surface them.
 */
export async function findSimilarItems(
  ctx: ToolContext,
  title: string,
  opts?: {
    type?: 'movies' | 'series'
    excludeWatched?: boolean
    limit?: number
    /** Filtered in the scan rather than after it, so a narrow limit still fills. */
    limits?: ResolvedLimits
  }
): Promise<SimilarItemsResult> {
  const type = opts?.type
  const excludeWatched = opts?.excludeWatched ?? false
  const limit = opts?.limit ?? 15
  const limits = opts?.limits ?? NO_LIMITS

  /**
   * The best-named title of one type, found the way the other lookups find a
   * title someone names (helpers/titleSearch.ts). Only a title this viewer may
   * open: naming one they may not, even as "similar to X", tells them it is on
   * the server. This answers with ONE title, so a name merely found inside
   * another title is a title the library does not hold ("Her" in "Hereditary"),
   * unless `holding` asks for that: a word that is a name of its own ("Totoro").
   * Of several with the name, the best known: "Bad Boys" is the 1995 film, though
   * its title here ends in "(Remastered)" and the 1983 one's does not.
   */
  const bestNamed = async (kind: 'movie' | 'series', holding: boolean): Promise<SeedRow | null> => {
    const { alias, idColumn, from, embeddings } = SIMILAR_SOURCES[kind]
    const params: unknown[] = [containsPattern(title), ctx.embedding.setId, title]
    const key = queryKeySql('$3')
    return queryOne<SeedRow>(
      `SELECT id, title, votes, relevance, own_name AS "ownName" FROM (
         SELECT ${alias}.id, ${alias}.title, ${alias}.imdb_vote_count AS votes,
                ${titleRelevanceSql('$1', key, alias)} AS relevance,
                ${ownNameSql(key, alias)} AS own_name,
                ${holding ? holdsNameSql(key, alias) : phraseSql(key, alias)} AS holds,
                e.id IS NOT NULL AS embedded
         FROM ${from}
         LEFT JOIN ${await getActiveEmbeddingTableName(embeddings)} e ON e.${idColumn} = ${alias}.id AND e.model = $2
         WHERE ${literalTitleSql('$1', key, alias)} AND ${libraryScopeSql(ctx.scope, alias, binderFor(params))}
       ) named
       WHERE relevance > ${LITERAL_MATCH_RELEVANCE} OR own_name OR holds
       ORDER BY relevance DESC, own_name DESC, embedded DESC, votes DESC NULLS LAST, id
       LIMIT 1`,
      params
    )
  }
  const named = (holding: boolean) =>
    Promise.all([
      type === 'series' ? null : bestNamed('movie', holding),
      type === 'movies' ? null : bestNamed('series', holding),
    ])
  let [movie, series] = await named(false)
  const byPart = !movie && !series
  if (byPart) {
    ;[movie, series] = await named(true)
    // Asked last: it reads every synopsis, and mostly no title holds the word.
    const isName = (movie || series) && (await queryOne<{ name: boolean }>(properNameSql('$1'), [title]))?.name
    if (!isName) movie = series = null
  }
  const foundAs = betterNamed(movie, series)
  const seed = foundAs === 'movie' ? movie : series
  if (!foundAs || !seed) return { items: [], foundTitle: '', foundType: '', noEmbedding: false }

  const listed = await titlesBeside(ctx, { type: foundAs, id: seed.id }, { excludeWatched, limit, limits })
  return {
    items: (listed ?? []).map((row) =>
      formatContentItem(row, foundAs, buildPlayLink(ctx.mediaServer, row.provider_item_id, foundAs))
    ),
    foundTitle: seed.title,
    foundType: foundAs,
    noEmbedding: listed === null,
    ...(byPart
      ? {
          nameNote:
            `The library has no title called "${title}". These are beside "${seed.title}", which holds that name. ` +
            'If the user meant another title, say the library does not have it.',
        }
      : {}),
  }
}

export function createSearchTools(ctx: ToolContext) {
  return {
    searchContent: tool({
      description:
        'Comprehensive search for movies and TV series with ALL available filters, and the way to find a title the user NAMES: it matches the title or original title exactly, without a leading article, as part of a longer title, or spelled slightly wrong, and lists title matches first. Close spellings are candidates: when several are plausible, say which you mean or ask. Use for specific queries with known criteria. For conceptual/vague queries like "mind-bending movies", use semanticSearch instead. Set watchStatus to search WITHIN what the user has (or has not) watched — this is the only way to answer "which X have I seen", since getWatchHistory returns recent plays in order and cannot filter.',
      inputSchema: nullSafe(z.object({
        // Text search
        query: z
          .string()
          .optional()
          .describe(
            'A title as the user wrote it (typos and a missing "The" are fine; leave out the ' +
              'rest of their sentence), or literal text to find in the plot summary. NOT a concept search: ' +
              '"noir", "slow-burn", "feel-good" will match almost nothing, because those ' +
              'words rarely appear in a title or synopsis. Use semanticSearch for a mood, ' +
              'style or theme, and this only for words you expect to be written down.'
          ),

        // Basic filters
        genre: z
          .string()
          .optional()
          .describe('Genre (e.g. "Action", "Comedy", "Drama", "Science Fiction", "Horror")'),
        year: z.number().optional().describe('Exact release year'),
        yearMin: z.number().optional().describe('Minimum release year (for ranges)'),
        yearMax: z.number().optional().describe('Maximum release year (for ranges)'),

        // Ratings
        minRating: z.number().optional().describe('Minimum community rating (0-10)'),
        maxRating: z.number().optional().describe('Maximum community rating (0-10)'),
        minCriticRating: z.number().optional().describe('Minimum critic rating (0-100)'),

        // Content rating (MPAA/TV ratings)
        contentRating: z
          .string()
          .optional()
          .describe(
            'Content rating: G, PG, PG-13, R, NC-17, TV-Y, TV-Y7, TV-G, TV-PG, TV-14, TV-MA'
          ),

        // Runtime (movies)
        minRuntime: z.number().optional().describe('Minimum runtime in minutes'),
        maxRuntime: z.number().optional().describe('Maximum runtime in minutes'),

        // People
        director: z.string().optional().describe('Director name'),
        actor: z.string().optional().describe('Actor name'),

        // Production
        studio: z.string().optional().describe('Studio or production company name'),
        network: z.string().optional().describe('TV network (for series): HBO, Netflix, AMC, etc.'),

        // Origin
        country: z
          .string()
          .optional()
          .describe(
            'Production country — the filter for national cinema ("French films", ' +
              '"Korean thrillers", "a Japanese horror"). Either the country ("France") ' +
              'or the nationality ("French") works.'
          ),

        // Watch status
        watchStatus: z
          .enum(['all', 'watched', 'unwatched'])
          .optional()
          .default('all')
          .describe(
            'Restrict to titles the user HAS watched ("watched"), has NOT watched ' +
              '("unwatched"), or both ("all", the default). Use "watched" for any question ' +
              'about what they have already seen — "which French noir have I watched", "have ' +
              'I seen any Kurosawa" — because getWatchHistory can only return their most ' +
              'recent plays in order and cannot filter by genre, country, era or theme.'
          ),

        // Series-specific
        status: z.enum(['Continuing', 'Ended']).optional().describe('Series status'),
        minSeasons: z.number().optional().describe('Minimum number of seasons'),

        // Tags
        tag: z.string().optional().describe('Content tag (e.g. "superhero", "based on novel")'),

        // Type and limit
        type: z.enum(['movies', 'series', 'both']).optional().default('both'),
        limit: z.number().optional().default(15).describe('Number of results (default 15, max 50)'),

        // Sorting
        sortBy: z
          .enum(['rating', 'year', 'title', 'runtime', 'critic_rating'])
          .optional()
          .default('rating'),
        sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),

        format: z.enum(['cards', 'brief']).optional().default('cards')
          .describe(FORMAT_PARAM_DESCRIPTION),
      })),
      execute: async (params) => {
        const {
          query: rawQuery,
          genre,
          year,
          yearMin,
          yearMax,
          minRating,
          maxRating,
          minCriticRating,
          contentRating,
          minRuntime,
          maxRuntime,
          director,
          actor,
          studio,
          network,
          country,
          watchStatus = 'all',
          status,
          minSeasons,
          tag,
          type = 'both',
          limit = 15,
          sortBy = 'rating',
          sortOrder = 'desc',
          format = 'cards',
        } = params

        // Padding is not part of a title: " Heat " must still find Heat.
        const searchQuery = rawQuery?.trim() || undefined
        const items: ContentItem[] = []
        // ContentItem folds the year into `subtitle`; a brief line wants it back.
        const yearById = new Map<string, number | null>()
        const seenTitles = new Set<string>()
        const safeLimit = Math.min(limit ?? 15, 50)

        // Helper to build WHERE clause
        // 'literal' finds titles and synopses that say the query; 'close' only
        // titles spelled nearly like it, asked when the literal pass found no
        // title (helpers/titleSearch.ts says why never both at once).
        const buildWhere = (isMovie: boolean, pass: 'literal' | 'close') => {
          const conditions: string[] = []
          const values: unknown[] = []
          let idx = 1
          // How well the title matches the query (helpers/titleSearch.ts); 0 without one.
          let relevance = '0::float8'

          if (searchQuery) {
            // Original/sort titles too: a third of a real library carries a
            // different original title, so "Ascenseur pour l'échafaud" found
            // nothing while the film sat there as "Elevator to the Gallows".
            // A title spelled a little wrong ("Housemaids" for "The
            // Housemaid") is the close pass's (helpers/titleSearch.ts).
            const pattern = `$${idx}`
            const key = queryKeySql(`$${idx + 1}`)
            conditions.push(
              pass === 'literal'
                ? `(${literalTitleSql(pattern, key)} OR unaccent(overview) ILIKE unaccent(${pattern}))`
                : closeTitleSql(key)
            )
            values.push(containsPattern(searchQuery), searchQuery)
            idx += 2
            relevance = titleRelevanceSql(pattern, key)
          }
          if (genre) {
            conditions.push(`$${idx} = ANY(genres)`)
            values.push(genre)
            idx++
          }
          if (year) {
            conditions.push(`year = $${idx}`)
            values.push(year)
            idx++
          }
          if (yearMin) {
            conditions.push(`year >= $${idx}`)
            values.push(yearMin)
            idx++
          }
          if (yearMax) {
            conditions.push(`year <= $${idx}`)
            values.push(yearMax)
            idx++
          }
          if (minRating) {
            conditions.push(`${displayRatingSql()} >= $${idx}`)
            values.push(minRating)
            idx++
          }
          if (maxRating) {
            conditions.push(`${displayRatingSql()} <= $${idx}`)
            values.push(maxRating)
            idx++
          }
          if (minCriticRating) {
            conditions.push(`critic_rating >= $${idx}`)
            values.push(minCriticRating)
            idx++
          }
          if (contentRating) {
            conditions.push(`content_rating ILIKE $${idx}`)
            values.push(contentRating)
            idx++
          }
          if (minRuntime && isMovie) {
            conditions.push(`runtime_minutes >= $${idx}`)
            values.push(minRuntime)
            idx++
          }
          if (maxRuntime && isMovie) {
            conditions.push(`runtime_minutes <= $${idx}`)
            values.push(maxRuntime)
            idx++
          }
          if (director) {
            // `directors::text ILIKE $n`, matching the actor/studio filters below.
            // This was `$n ILIKE ANY(directors)`, which is backwards: in
            // `a ILIKE b` the RIGHT side is the pattern, so that asked whether the
            // literal string "%Nolan%" matches the pattern "Christopher Nolan" —
            // false for every real name, making the filter silently return nothing.
            conditions.push(`directors::text ILIKE $${idx}`)
            values.push(`%${director}%`)
            idx++
          }
          if (actor) {
            conditions.push(`actors::text ILIKE $${idx}`)
            values.push(`%${actor}%`)
            idx++
          }
          if (studio) {
            conditions.push(`studios::text ILIKE $${idx}`)
            values.push(`%${studio}%`)
            idx++
          }
          if (network && !isMovie) {
            conditions.push(`network ILIKE $${idx}`)
            values.push(`%${network}%`)
            idx++
          }
          if (status && !isMovie) {
            conditions.push(`status = $${idx}`)
            values.push(status)
            idx++
          }
          if (minSeasons && !isMovie) {
            conditions.push(`total_seasons >= $${idx}`)
            values.push(minSeasons)
            idx++
          }
          if (tag) {
            // Same inversion as the director filter above — see the note there.
            conditions.push(`tags::text ILIKE $${idx}`)
            values.push(`%${tag}%`)
            idx++
          }
          if (country) {
            // "French" has to find {France,Italy}; see countryMatch.ts.
            conditions.push(`production_countries::text ILIKE $${idx}`)
            values.push(`%${normalizeCountryQuery(country)}%`)
            idx++
          }
          if (watchStatus !== 'all') {
            conditions.push(watchStatusCondition(watchStatus, isMovie, isMovie ? 'movies.id' : 'series.id', idx))
            values.push(ctx.userId)
            idx++
          }
          // Only what this viewer may open (ctx.scope) — in the SQL and not only
          // in the card wrapper, since a `brief` result is text it cannot see.
          conditions.push(
            libraryScopeSql(ctx.scope, isMovie ? 'movies' : 'series', (value) => {
              values.push(value)
              return `$${idx++}`
            })
          )

          values.push(safeLimit)
          const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
          return { whereClause, values, limitIdx: idx, relevance }
        }

        // Sort column mapping
        const sortColumn =
          {
            rating: displayRatingSql(),
            year: 'year',
            title: 'title',
            runtime: 'runtime_minutes',
            critic_rating: 'critic_rating',
          }[sortBy] || displayRatingSql()
        const order = sortOrder === 'asc' ? 'ASC' : 'DESC'
        const nullsOrder = sortOrder === 'asc' ? 'NULLS FIRST' : 'NULLS LAST'

        // Title matches first (exact, then without its article, then contained,
        // then close), the requested sort within each; without a query the
        // relevance is 0 everywhere and the sort alone decides, as before.
        type Found = { row: (MovieResult | SeriesResult) & { provider_item_id?: string; relevance: number }; mediaType: 'movie' | 'series' }
        const runPass = async (pass: 'literal' | 'close'): Promise<Found[]> => {
          const found: Found[] = []

          if (type === 'movies' || type === 'both') {
            const { whereClause, values, limitIdx, relevance } = buildWhere(true, pass)
            const movieResult = await query<MovieResult & { provider_item_id?: string; relevance: number }>(
              `SELECT id, title, year, genres, overview, ${displayRatingSql()} AS community_rating, poster_url, provider_item_id, directors,
                      ${relevance} AS relevance
               FROM movies ${whereClause}
               ORDER BY relevance DESC, ${sortColumn} ${order} ${nullsOrder} LIMIT $${limitIdx}`,
              values
            )
            for (const row of movieResult.rows) found.push({ row, mediaType: 'movie' })
          }

          if (type === 'series' || type === 'both') {
            const { whereClause, values, limitIdx, relevance } = buildWhere(false, pass)
            const seriesResult = await query<SeriesResult & { provider_item_id?: string; relevance: number }>(
              `SELECT id, title, year, genres, network, overview, ${displayRatingSql()} AS community_rating, poster_url, provider_item_id, directors,
                      ${relevance} AS relevance
               FROM series ${whereClause}
               ORDER BY relevance DESC, ${sortColumn !== 'runtime_minutes' ? sortColumn : displayRatingSql()} ${order} ${nullsOrder} LIMIT $${limitIdx}`,
              values
            )
            for (const row of seriesResult.rows) found.push({ row, mediaType: 'series' })
          }
          return found
        }

        const found = await runPass('literal')
        // Nothing found BY TITLE (perhaps only synopses that use the word): the
        // name may be misspelled, so look for close spellings too. They rank
        // above synopsis matches and below any literal title, of which there
        // is none here.
        if (searchQuery && !foundByTitle(found.map((f) => f.row.relevance))) {
          found.push(...(await runPass('close')))
        }

        // A named title must not sit below the other media type's synopsis
        // matches, so with a query the two lists merge by relevance (stable:
        // movies first on a tie, as before) and the answer keeps the best
        // `limit` of them. Without one, both lists stand as they were.
        if (searchQuery) found.sort((a, b) => Number(b.row.relevance) - Number(a.row.relevance))
        for (const { row, mediaType } of found) {
          const titleKey = row.title.toLowerCase()
          if (seenTitles.has(titleKey)) continue
          seenTitles.add(titleKey)
          yearById.set(row.id, row.year)
          items.push(formatContentItem(row, mediaType, buildPlayLink(ctx.mediaServer, row.provider_item_id, mediaType)))
          if (searchQuery && items.length >= safeLimit) break
        }

        if (items.length === 0) {
          return {
            id: `search-empty-${Date.now()}`,
            items: [],
            descriptionKey: 'carouselSearchNoResults',
          }
        }

        // Tell the model (and the card) which of these the user has already
        // seen, so "have I watched any of these" is read off the data instead
        // of guessed. One round trip for the whole page.
        await annotateWatchedItems(ctx.userId, items)

        if (format === 'brief') {
          // After annotation, so a private lookup can answer "have they seen
          // these?" — which is the main reason to make one.
          return briefResult(
            `search-${Date.now()}`,
            items.map((i) => ({
              name: i.name,
              year: yearById.get(i.id) ?? null,
              note: i.watched === true ? 'watched' : null,
            }))
          )
        }

        const { titleKey, titleParams } = searchContentTitleKey(searchQuery, genre, type)
        return {
          id: `search-${Date.now()}`,
          titleKey,
          ...(titleParams ? { titleParams } : {}),
          items,
        }
      },
    }),

    semanticSearch: tool({
      description:
        'Search for movies and TV series by concept, theme, mood, or description using AI embeddings. BEST for vague or conceptual queries like "mind-bending sci-fi", "feel-good comedies", "dark thrillers with plot twists", "movies like Inception but darker". Use this instead of searchContent for non-literal searches.',
      inputSchema: nullSafe(z.object({
        concept: z
          .string()
          .describe(
            'The concept, theme, mood, or description to search for. Be descriptive - e.g. "psychological thrillers with unreliable narrators" or "uplifting sports underdog stories"'
          ),
        type: z.enum(['movies', 'series', 'both']).optional().default('both'),
        excludeTitle: z
          .string()
          .optional()
          .describe('Title to EXCLUDE from results (use when user says "I liked X, what else...")'),
        watchStatus: z
          .enum(['all', 'watched', 'unwatched'])
          .optional()
          .default('all')
          .describe(
            'Restrict to titles the user HAS watched ("watched"), has NOT watched ' +
              '("unwatched"), or both ("all", the default). Use "watched" to search their ' +
              'history by theme or mood — "the bleak thrillers I have seen" — which ' +
              'getWatchHistory cannot do, as it only returns recent plays in order.'
          ),
        country: z
          .string()
          .optional()
          .describe(
            'Restrict to a production country. This is what makes national cinema ' +
              'answerable: "French film noir" is concept "film noir" + country "France", ' +
              'because the noir part is a style (not searchable as text) and the French ' +
              'part is a fact about the row. Country or nationality both work.'
          ),
        ...TITLE_LIMIT_PARAMS,
        limit: z
          .number()
          .optional()
          .default(15)
          .describe('Number of results to return (default 15, max 50)'),
        format: z
          .enum(['cards', 'brief'])
          .optional()
          .default('cards')
          .describe(FORMAT_PARAM_DESCRIPTION),
      })),
      execute: async ({
        concept,
        type = 'both',
        excludeTitle,
        watchStatus = 'all',
        country,
        limit = 15,
        format = 'cards',
        ...limitParams
      }) => {
        try {
          const safeLimit = Math.min(limit ?? 15, 50)
          const resolved = await resolveTitleLimits(ctx.scope, readTitleLimits(limitParams), type)

          // Generate embedding for the search concept using AI SDK
          const queryEmbedding = await ctx.embedding.embedOne(concept)
          const embeddingStr = `[${queryEmbedding.join(',')}]`

          const movieItems: ContentItem[] = []
          const seriesItems: ContentItem[] = []
          // ContentItem folds the year into `subtitle`; a brief line wants it back.
          const yearById = new Map<string, number | null>()
          const seenTitles = new Set<string>() // Deduplicate by title

          // If user mentioned a title they already watched, exclude it
          const excludeLower = excludeTitle?.toLowerCase()

          // Get model ID for database query (stored in db as string identifier)
          const modelId = ctx.embedding.setId

          // Watch status, country, the stated limits and the viewer's library
          // scope are all post-filters on the ANN scan, so the scan has to keep walking past
          // the default 40 rows to have anything left after them (the ef_search
          // invariant). scopedAnnQuery does that with an iterative scan on
          // pgvector 0.8+: measured live, 12 ms through the index, against a
          // seq scan of every embedding set (1.5 s) at ef_search 500. It still
          // stops at hnsw.max_scan_tuples (20,000 by default), so a rare country
          // or a narrow scope can come back short.
          const filterWatch = watchStatus !== 'all'
          const countryFilter = country?.trim() ? normalizeCountryQuery(country) : null

          // $1 embedding, $2 model and $3 limit are fixed; the optional filters
          // take the next indices in a fixed order, so the movie and series
          // halves stay in agreement about which parameter is which.
          const buildFilters = (isMovie: boolean, alias: string) => {
            const clauses: string[] = []
            const extra: unknown[] = []
            let idx = 4
            const bind = (value: unknown) => {
              extra.push(value)
              return `$${idx++}`
            }
            if (filterWatch) {
              clauses.push(`AND ${watchStatusCondition(watchStatus, isMovie, `${alias}.id`, idx)}`)
              extra.push(ctx.userId)
              idx++
            }
            if (countryFilter) {
              clauses.push(`AND ${alias}.production_countries::text ILIKE $${idx}`)
              extra.push(`%${countryFilter}%`)
              idx++
            }
            clauses.push(titleLimitsSql(resolved, isMovie ? 'movie' : 'series', alias, bind))
            clauses.push(`AND ${libraryScopeSql(ctx.scope, alias, bind)}`)
            return { clause: clauses.join(' '), extra }
          }

          if (type === 'movies' || type === 'both') {
            const movieTableName = await getActiveEmbeddingTableName('embeddings')
            const { clause, extra } = buildFilters(true, 'm')
            const movieResults = await scopedAnnQuery<
              MovieResult & { provider_item_id?: string; similarity: number }
            >(
              `SELECT m.id, m.title, m.year, m.genres, m.overview, ${displayRatingSql('m')} AS community_rating, m.poster_url, m.provider_item_id, m.directors,
                      1 - (e.embedding <=> $1::halfvec) as similarity
               FROM ${movieTableName} e
               JOIN movies m ON m.id = e.movie_id
               WHERE e.model = $2 ${clause}
               ORDER BY e.embedding <=> $1::halfvec
               LIMIT $3`,
              // Extra rows to absorb the excluded title and any duplicates.
              [embeddingStr, modelId, safeLimit + 5, ...extra]
            )

            for (const m of keepNewTitles(movieResults.rows, seenTitles, excludeLower)) {
              const playLink = buildPlayLink(ctx.mediaServer, m.provider_item_id, 'movie')
              yearById.set(m.id, m.year)
              movieItems.push(formatContentItem(m, 'movie', playLink))
            }
          }

          if (type === 'series' || type === 'both') {
            const seriesTableName = await getActiveEmbeddingTableName('series_embeddings')
            const { clause, extra } = buildFilters(false, 's')
            const seriesResults = await scopedAnnQuery<
              SeriesResult & { provider_item_id?: string; similarity: number }
            >(
              `SELECT s.id, s.title, s.year, s.genres, s.network, s.overview, ${displayRatingSql('s')} AS community_rating, s.poster_url, s.provider_item_id, s.directors,
                      1 - (se.embedding <=> $1::halfvec) as similarity
               FROM ${seriesTableName} se
               JOIN series s ON s.id = se.series_id
               WHERE se.model = $2 ${clause}
               ORDER BY se.embedding <=> $1::halfvec
               LIMIT $3`,
              // Extra rows to absorb the excluded title and any duplicates.
              [embeddingStr, modelId, safeLimit + 5, ...extra]
            )

            for (const s of keepNewTitles(seriesResults.rows, seenTitles, excludeLower)) {
              const playLink = buildPlayLink(ctx.mediaServer, s.provider_item_id, 'series')
              yearById.set(s.id, s.year)
              seriesItems.push(formatContentItem(s, 'series', playLink))
            }
          }

          // Each half is nearest first already. The two tables share a vector
          // space, but their distance distributions are two populations, so a
          // shared sort would give whichever sits higher every slot; they merge
          // by rank within their media type instead.
          const finalItems = mergeNearestByRank(movieItems, seriesItems, safeLimit)
          await annotateWatchedItems(ctx.userId, finalItems)

          // Empty under a limit is a different answer from empty, and "try a
          // different description" would send the reader the wrong way.
          const emptiedByLimits = finalItems.length === 0 && hasTitleLimits(resolved.limits)
          const limitsNote = joinNotes(
            emptiedByLimits ? noFitNote(describeTitleLimits(resolved.limits)) : null,
            resolved.ignoredGenreNote
          )

          if (format === 'brief') {
            return {
              ...briefResult(
                `semantic-${Date.now()}`,
                finalItems.map((i) => ({
                  name: i.name,
                  year: yearById.get(i.id) ?? null,
                  note: i.watched === true ? 'watched' : null,
                }))
              ),
              ...(limitsNote ? { limitsNote } : {}),
            }
          }

          if (emptiedByLimits) {
            return {
              id: `semantic-empty-${Date.now()}`,
              items: [],
              descriptionKey: 'carouselLimitsNoneFit',
              limitsNote,
            }
          }

          if (finalItems.length === 0) {
            return {
              id: `semantic-empty-${Date.now()}`,
              items: [],
              descriptionKey: 'carouselSemanticEmpty',
              descriptionParams: { concept },
              ...(limitsNote ? { limitsNote } : {}),
            }
          }

          return {
            id: `semantic-${Date.now()}`,
            titleKey: semanticSearchTitleKey(type),
            titleParams: { concept },
            descriptionKey: 'carouselSemanticDesc',
            descriptionParams: { count: finalItems.length },
            items: finalItems,
            ...(limitsNote ? { limitsNote } : {}),
          }
        } catch (err) {
          console.error('[semanticSearch] Error:', err)
          return {
            id: `semantic-error-${Date.now()}`,
            items: [],
            descriptionKey: 'carouselSemanticError',
            descriptionParams: {
              message: err instanceof Error ? err.message : 'Unknown error',
            },
          }
        }
      },
    }),

    findSimilarContent: tool({
      description:
        'Find movies or TV series similar to a given title, closest first. Returns ONLY the same type (movies for movies, series for series). Can optionally exclude content the user has already watched.',
      inputSchema: nullSafe(z.object({
        title: z
          .string()
          .describe(
            'The title to find similar content for, by its full released name ("My Neighbor Totoro", not "Totoro")'
          ),
        type: z
          .enum(['movies', 'series'])
          .optional()
          .describe('Force search type. If omitted, auto-detects from title.'),
        excludeWatched: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true, only return unwatched content'),
        limit: z
          .number()
          .optional()
          .default(15)
          .describe('Number of results to return (default 15, max 50)'),
      })),
      execute: async ({ title, type, excludeWatched: asked = false, limit = 15 }) => {
        // The composer's switch counts even when the model leaves the parameter
        // out: seen titles are stripped from the finished list anyway, and a list
        // cut to its length first would come back nearly empty.
        const excludeWatched = asked || (ctx.excludeWatched ?? false)
        try {
          const sim = await findSimilarItems(ctx, title, { type, excludeWatched, limit })
          const { items, foundTitle, foundType } = sim

          if (!foundTitle) {
            return {
              id: `similar-error-${Date.now()}`,
              items: [],
              descriptionKey: 'carouselSimilarLookupNotFound',
              descriptionParams: { title },
            }
          }
          if (sim.noEmbedding) {
            return {
              id: `similar-error-${Date.now()}`,
              items: [],
              descriptionKey: 'carouselSimilarNoEmbedding',
              descriptionParams: { title: foundTitle },
            }
          }
          if (items.length === 0) {
            return {
              id: `similar-empty-${Date.now()}`,
              items: [],
              descriptionKey:
                foundType === 'movie' ? 'carouselSimilarEmptyMovie' : 'carouselSimilarEmptySeries',
              descriptionParams: { title: foundTitle },
            }
          }

          return {
            id: `similar-${Date.now()}`,
            titleKey: 'carouselSimilarTitle',
            titleParams: { title: foundTitle },
            descriptionKey: similarSuccessDescriptionKey(
              foundType === 'series' ? 'series' : 'movie',
              excludeWatched
            ),
            descriptionParams: { count: items.length },
            items,
            ...(sim.nameNote ? { nameNote: sim.nameNote } : {}),
          }
        } catch (err) {
          console.error('[findSimilarContent] Error:', err)
          return {
            id: `similar-error-${Date.now()}`,
            items: [],
            descriptionKey: 'carouselSimilarError',
            descriptionParams: {
              message: err instanceof Error ? err.message : 'Unknown error',
            },
          }
        }
      },
    }),
  }
}
