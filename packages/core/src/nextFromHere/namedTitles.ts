/**
 * The titles a model names itself, beside the candidates it was offered
 * (F-230): which title of the library each one is. The search over
 * descriptions misses titles that feel alike and are told differently; a model
 * that knows both can name them, and this decides whether the library holds
 * them. A wrong match is worse than none, so a name two works share is left
 * out unless the year settles it.
 */

import { query } from '../lib/db.js'
import { formatTitleRef } from '../trails/rules.js'
import type { TrailView } from '../trails/graph.js'
import type { NamedTitle, OrderEntry } from './orderPrompt.js'

/** A library title that goes by a name the model gave, by its position in the index. */
export interface NamedRow {
  title: number
  year: number | null
  /** It carries both the English and the original name, and those differ. */
  bothNames: boolean
  /** Only the English name matched, and its original title is not the one the model gave. */
  otherOriginal: boolean
}

/**
 * How far apart the two years may be, tried in turn. A library often keeps the
 * year a foreign film opened elsewhere (La Strada, 1954, stands as 1956).
 */
const YEARS_APART = [0, 1, 3]
/**
 * How much EARLIER than the named year the library's may be. A library keeps a
 * later opening, never one from before the film was made: a film of that name
 * three years older is another one (Frozen, 2013, and the 2010 horror film).
 */
const YEARS_EARLIER = 1
/** With both names the same, the year hardly matters: Il Bidone, 1955, stands as 1962. */
const YEARS_APART_BOTH_NAMES = 10

/** The one library title a named title is, or null when there is none or no telling which. */
export function chooseNamed(named: NamedTitle, rows: readonly NamedRow[], workOf: ArrayLike<number>): number | null {
  const apart = (row: NamedRow) => (row.year == null ? Infinity : Math.abs(row.year - named.year))
  // Another film of the same English name (Together, 2002 and 2001) stands a year or
  // three away as often as the same one does, so the original title has to agree.
  const closest = rows
    .filter((row) => !row.otherOriginal || apart(row) === 0)
    .sort((a, b) => apart(a) - apart(b) || a.title - b.title)
  /** The nearest in years. Copies of one work are no choice; two works are. */
  const nearest = (near: readonly NamedRow[], steps: readonly number[]) => {
    const years = steps.find((most) => near.some((row) => apart(row) <= most))
    if (years === undefined) return null
    const at = near.filter((row) => apart(row) <= years)
    return new Set(at.map(({ title }) => workOf[title])).size === 1 ? at[0].title : null
  }
  // Two films often share one name and hardly ever both, so a year the model got
  // wrong must not hand the place to a film that only shares one (F-230).
  const both = closest.filter((row) => row.bothNames && apart(row) <= YEARS_APART_BOTH_NAMES)
  if (both.length > 0) return nearest(both, [...YEARS_APART, YEARS_APART_BOTH_NAMES])
  return nearest(closest.filter((row) => row.year != null && row.year >= named.year - YEARS_EARLIER), YEARS_APART)
}

/** A library title without the edition its name ends with: "Lethal Weapon (Remastered)". */
const PLAIN_TITLE = `aperture_search_key(regexp_replace(t.title, '[[:space:]]*[(][^)]*[)]', '', 'g'))`

/**
 * Each named title's place in the index, null for one the view does not hold.
 * Whole names only, folded by the database's own `aperture_search_key`; the
 * containment test is there for the trigram index and decides nothing.
 */
export async function findNamedTitles(
  view: TrailView,
  named: readonly NamedTitle[]
): Promise<Map<NamedTitle, number | null>> {
  const found = new Map<NamedTitle, number | null>(named.map((title) => [title, null]))
  await Promise.all(
    (['movie', 'series'] as const).map(async (type) => {
      const asked = named.filter((title) => title.type === type)
      if (asked.length === 0) return
      const { rows } = await query<{ idx: number; id: string; year: number | null; both_names: boolean; other_original: boolean }>(
        `SELECT k.idx, t.id::text AS id, t.year, (k.name <> k.original AND t.by_name AND t.by_original) AS both_names,
                COALESCE(t.original_key <> '' AND k.original NOT IN ('', t.original_key)
                         AND NOT (k.name <> k.original AND t.by_original), false) AS other_original
           FROM (SELECT idx::int AS idx, aperture_search_key(name) AS name, aperture_search_key(original) AS original
                   FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS q(name, original, idx)) k
          CROSS JOIN LATERAL (
            SELECT t.id, t.year, t.original_title_search_key AS original_key,
                   k.name <> '' AND k.name IN (${PLAIN_TITLE}, t.title_search_key, t.original_title_search_key) AS by_name,
                   k.original <> '' AND k.original IN (${PLAIN_TITLE}, t.title_search_key, t.original_title_search_key) AS by_original
              FROM ${type === 'movie' ? 'movies' : 'series'} t
             WHERE t.title_search_key LIKE '%' || k.name || '%'
                OR t.title_search_key LIKE '%' || k.original || '%'
                OR t.original_title_search_key LIKE '%' || k.name || '%'
                OR t.original_title_search_key LIKE '%' || k.original || '%'
          ) t
          WHERE t.by_name OR t.by_original`,
        [asked.map(({ title }) => title), asked.map(({ original }) => original)]
      )
      const byName = new Map<number, NamedRow[]>()
      for (const row of rows) {
        const title = view.index.byRef.get(formatTitleRef({ type, id: row.id }))
        if (title === undefined || view.allowed[title] !== 1) continue
        byName.set(row.idx, [...(byName.get(row.idx) ?? []), { title, year: row.year, bothNames: row.both_names, otherOriginal: row.other_original }])
      }
      // WITH ORDINALITY counts from 1.
      asked.forEach((title, i) => found.set(title, chooseNamed(title, byName.get(i + 1) ?? [], view.index.workOf)))
    })
  )
  return found
}

/**
 * An answer as the refs to store: every work once, at its first mention, and
 * never the start itself, whichever copy was named.
 */
export function refsOf(
  view: TrailView,
  start: number | undefined,
  entries: readonly OrderEntry[],
  found: ReadonlyMap<NamedTitle, number | null>
): string[] {
  const { byRef, titles, workOf } = view.index
  const works = new Set<number>(start === undefined ? [] : [workOf[start]])
  const refs = new Set<string>()
  for (const entry of entries) {
    const title = typeof entry === 'string' ? byRef.get(entry) : found.get(entry)
    if (title == null) {
      // A candidate that left since it was read: kept as it was, the page skips it.
      if (typeof entry === 'string') refs.add(entry)
      continue
    }
    if (works.has(workOf[title])) continue
    works.add(workOf[title])
    refs.add(formatTitleRef(titles[title]))
  }
  return [...refs]
}
