/**
 * The database half of the liked-titles term (shared/likedLists.ts holds the
 * rule, F-236): the viewer's liked films, and the two lists of each.
 *
 * Nothing here calls a model. The orders were stored once per film
 * (next_title_orders); the nearest films come from the embedding index, about
 * a tenth of a second a film cold, so at most LIKED_FILMS_USED films are read
 * per viewer and an answer is kept for every other viewer who liked the film.
 */

import { getActiveEmbeddingModelId, getActiveEmbeddingTableName } from '../lib/ai-provider.js'
import { query } from '../lib/db.js'
import { scopedAnnQuery } from '../lib/libraryScope.js'
import { createChildLogger } from '../lib/logger.js'
import { getUseModelOrder } from '../nextFromHere/settings.js'
import { loadLikedFilms } from '../taste-profile/builder.js'
import { loadTitleRows, titleRowName, type TitleRow } from './authorRecord.js'
import {
  NEAREST_LISTED,
  filmsUsed,
  likedSupport,
  type FilmLists,
  type StoredLikedMatch,
} from './shared/likedLists.js'

const logger = createChildLogger('liked-lists')

/** Films added since then are missing from a kept list, so not for longer than a day. */
const NEAREST_KEPT_MS = 24 * 60 * 60 * 1000
/** Films whose lists are kept at most: about 30 ids each. */
const NEAREST_KEPT_FILMS = 20_000
/** Lookups at once, each holding a pooled connection for its transaction. */
const LOOKUPS_AT_ONCE = 4
const FILMS_PER_LOOKUP = 25

const nearestKept = new Map<string, { at: number; ids: string[] }>()
let keptFor = ''

/** Each film's nearest others, closest first, over the whole library: the caller's candidates are already in scope. */
async function nearestFilms(ids: readonly string[]): Promise<Map<string, string[]>> {
  const model = await getActiveEmbeddingModelId()
  if (!model) return new Map()
  const table = await getActiveEmbeddingTableName('embeddings')
  const now = Date.now()
  if (keptFor !== `${table}|${model}` || nearestKept.size > NEAREST_KEPT_FILMS) {
    nearestKept.clear()
    keptFor = `${table}|${model}`
  }
  const missing = ids.filter((id) => now - (nearestKept.get(id)?.at ?? 0) > NEAREST_KEPT_MS)
  const parts: string[][] = []
  for (let i = 0; i < missing.length; i += FILMS_PER_LOOKUP) parts.push(missing.slice(i, i + FILMS_PER_LOOKUP))
  const found = new Map<string, string[]>()
  const worker = async () => {
    for (let part = parts.shift(); part; part = parts.shift()) {
      // The table holds several embedding sets, so the model is a filter after
      // the index scan: scopedAnnQuery keeps the scan going until 30 are left.
      const rows = await scopedAnnQuery<{ film: string; id: string }>(
        `SELECT s.movie_id::text AS film, n.id::text AS id
           FROM ${table} s
          CROSS JOIN LATERAL (
            SELECT e.movie_id AS id, e.embedding <=> s.embedding AS distance
              FROM ${table} e
             WHERE e.model = $2 AND e.movie_id <> s.movie_id
             ORDER BY e.embedding <=> s.embedding
             LIMIT ${NEAREST_LISTED}
          ) n
          WHERE s.model = $2 AND s.movie_id = ANY($1::uuid[])
          ORDER BY s.movie_id, n.distance`,
        [part, model]
      )
      for (const id of part) found.set(id, [])
      for (const row of rows.rows) found.get(row.film)?.push(row.id)
    }
  }
  await Promise.all(Array.from({ length: Math.min(LOOKUPS_AT_ONCE, parts.length) }, worker))
  // Another run may have switched the embedding set meanwhile; then these are not kept.
  if (keptFor === `${table}|${model}`) for (const [id, list] of found) nearestKept.set(id, { at: now, ids: list })
  return new Map(ids.map((id) => [id, found.get(id) ?? nearestKept.get(id)?.ids ?? []]))
}

/** The films a language model put closest to each, best first; none with the stored orders switched off. */
async function modelLists(ids: readonly string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0 || !(await getUseModelOrder())) return new Map()
  const rows = await query<{ id: string; picks: string[] }>(
    `SELECT media_id::text AS id, picks FROM next_title_orders
      WHERE media_type = 'movie' AND media_id = ANY($1::uuid[]) AND picks IS NOT NULL`,
    [ids]
  )
  const FILM = 'movie:'
  return new Map(
    rows.rows.map(({ id, picks }) => [id, picks.filter((ref) => ref.startsWith(FILM)).map((ref) => ref.slice(FILM.length))])
  )
}

export interface LikedSupport {
  support: ReturnType<typeof likedSupport>
  /** Every film the viewer liked, not only those whose lists were read. */
  likedFilms: number
}

const NOTHING: LikedSupport = { support: new Map(), likedFilms: 0 }

/**
 * What the viewer's liked films point at. Never throws: without it a run is
 * scored as it was before the term, which beats no run.
 */
export async function loadLikedSupport(userId: string): Promise<LikedSupport> {
  try {
    const liked = await loadLikedFilms(userId)
    const films = filmsUsed(liked)
    const ids = films.map((film) => film.id)
    const [model, nearest] = await Promise.all([modelLists(ids), nearestFilms(ids)])
    const lists = new Map<string, FilmLists>(
      ids.map((id) => [id, { model: model.get(id) ?? [], nearest: nearest.get(id) ?? [] }])
    )
    return { support: likedSupport(films, lists), likedFilms: liked.length }
  } catch (err) {
    logger.warn({ err, userId }, 'The lists of liked films could not be read, scoring without them')
    return NOTHING
  }
}

/** The films stored matches name, as the library holds them now. One lookup for the writer, its checker and the panel. */
export async function loadLikedTitleRows(
  matches: ReadonlyArray<StoredLikedMatch | null | undefined>
): Promise<Map<string, TitleRow>> {
  return loadTitleRows(new Set(matches.flatMap((match) => match?.titleIds ?? [])), 'movie')
}

/** loadLikedTitleRows as `Title (Year)`, the form the writer and the checker read. */
export async function resolveLikedTitles(
  matches: ReadonlyArray<StoredLikedMatch | null | undefined>
): Promise<Map<string, string>> {
  return new Map([...(await loadLikedTitleRows(matches))].map(([id, row]) => [id, titleRowName(row)]))
}

/**
 * Stored matches without the films the viewer has rated low, or no longer has
 * as watched, since the run: a refresh must not name one as liked. The lift
 * is the run's and stays, with nobody left to name if it comes to that.
 */
export async function stillLiked(
  userId: string,
  matches: ReadonlyMap<string, StoredLikedMatch>
): Promise<Map<string, StoredLikedMatch>> {
  const liked = new Set((await loadLikedFilms(userId)).map((film) => film.id))
  return new Map(
    [...matches].map(([pick, match]) => {
      const titleIds = match.titleIds.filter((id) => liked.has(id) && id !== pick)
      return [pick, { ...match, titleIds, count: Math.max(titleIds.length, match.count - (match.titleIds.length - titleIds.length)) }]
    })
  )
}
