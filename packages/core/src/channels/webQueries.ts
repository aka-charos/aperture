/**
 * The web searches a playlist or collection runs, written from what the list is FOR. Pure.
 *
 * A search for "movies like <seed>" finds titles like one seed (Bad Santa → dark comedies), not
 * titles that belong on the list (a Christmas collection). So a model writes a few searches from
 * the list's name, description and preferences (`webExpand.ts`), and this module turns its answer
 * into clean queries, or builds the seed-based ones when there is no answer.
 */

/** Searches run per build. fastCRW runs them one at a time within `CHANNEL_CRW_BUDGET_MS`. */
export const CHANNEL_WEB_QUERIES = 4
/** A query longer than this is a sentence, not a search. */
const MAX_QUERY_CHARS = 90

/**
 * The model's answer as search queries: one per line, list markers, numbering, quotes and
 * trailing punctuation removed, blanks and duplicates (case-insensitive) dropped, too-long lines
 * dropped, at most `CHANNEL_WEB_QUERIES`.
 */
export function parseSearchQueries(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of text.split('\n')) {
    const query = raw
      .replace(/^\s*(?:[-*•]|\d+[.)]|query\s*\d*\s*:)\s*/i, '')
      .replace(/^["'`“”]+|["'`“”]+$/g, '')
      .replace(/[.;,]+$/, '')
      .trim()
    if (!query || query.length > MAX_QUERY_CHARS) continue
    const key = query.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(query)
    if (out.length >= CHANNEL_WEB_QUERIES) break
  }
  return out
}

/**
 * Searches when no model wrote any: the list's own name as a "best … " search, then "movies like
 * <seed>" for the first seeds. Never empty when there is a name or a seed.
 */
export function fallbackSearchQueries(
  name: string,
  seeds: ReadonlyArray<{ title: string; year: number | null; mediaType: 'movie' | 'series' }>
): string[] {
  const out: string[] = []
  const trimmed = name.trim()
  if (trimmed) out.push(`best ${trimmed} movies`)
  for (const seed of seeds) {
    if (out.length >= CHANNEL_WEB_QUERIES) break
    const noun = seed.mediaType === 'series' ? 'tv shows' : 'movies'
    out.push(`${noun} like ${seed.title}${seed.year ? ` ${seed.year}` : ''}`)
  }
  return out
}
