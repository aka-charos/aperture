/**
 * Finding a title the way a person names it: exactly, without its leading
 * article ("Housemaid" for "The Housemaid"), as part of a longer title, or
 * spelled a little wrong ("Housemaids", "Godfathr"). Used by the assistant's
 * searchContent and getContentDetails.
 *
 * Built on what library search already stores (migration 0178): every title
 * and original title has a search key (`aperture_search_key`: lowercase,
 * unaccented, punctuation folded) with a trigram index. The query is folded by
 * the SAME SQL function, never a JS copy, or the two sides would disagree.
 *
 * Two passes, never one. The LITERAL pass (`literalTitleSql`) finds a title
 * that is, contains, or (articles aside) equals the query. Only when it finds
 * no title does the CLOSE pass (`closeTitleSql`) look for spellings that
 * resemble it, so a near-miss never crowds out a title, or a synopsis, that
 * says the word; and the close pass alone in its WHERE is what lets the
 * trigram indexes serve it, which an OR beside unaccent() ILIKE cannot.
 *
 * Pure: every builder returns SQL text from `$n` placeholders and column names,
 * never a value, so nothing a user typed is interpolated (pinned by the tests).
 */
import { anyTitleMatchesSql } from './titleMatch.js'

/**
 * Below this many characters a query is matched only literally: trigram
 * closeness on two or three letters finds half the library.
 */
export const FUZZY_MIN_KEY_CHARS = 4

/**
 * How close a spelling must be: strict word similarity (whole words of the
 * title against the query), as upstream uses. 0.5 keeps "Housemaids" → "The
 * Housemaid" (~0.75) and "Godfathr" → "The Godfather" (~0.58) and turns away
 * "Dune" → "Dunkirk" (~0.3). Also pg_trgm's default for the `<<%` operator,
 * but stated here so a changed setting cannot loosen it.
 */
export const CLOSE_MATCH_MIN = 0.5

/** A title that ranks at or above this matched literally (exact, articled or contained). */
export const LITERAL_MATCH_RELEVANCE = 3

/** English leading articles, as they appear in a search key (lowercase, single spaces). */
const LEADING_ARTICLE = `'^(the|an|a) '`

/** `%text%` for ILIKE, with the wildcards a title may contain (`%`, `_`, `\`) taken literally. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`
}

/** The query's search key, folded in SQL. `param` is a `$n` placeholder holding the raw query. */
export function queryKeySql(param: string): string {
  return `aperture_search_key(${param}::text)`
}

function columns(alias: string) {
  const p = alias ? `${alias}.` : ''
  return { titleKey: `${p}title_search_key`, originalKey: `${p}original_title_search_key` }
}

const bare = (expr: string) => `regexp_replace(${expr}, ${LEADING_ARTICLE}, '')`

/** The title or original title equals the query once a leading article is set aside on either side. */
export function articleFreeMatchSql(key: string, alias = ''): string {
  const { titleKey, originalKey } = columns(alias)
  return `(${bare(key)} = ${bare(titleKey)} OR ${bare(key)} = ${bare(originalKey)})`
}

/**
 * The literal pass: a title, original title or sort title contains the query
 * (`pattern`, accents aside), or a title equals it articles aside.
 */
export function literalTitleSql(pattern: string, key: string, alias = ''): string {
  return `(${anyTitleMatchesSql(pattern, alias)} OR ${articleFreeMatchSql(key, alias)})`
}

/**
 * The close pass: whole words of the title or original title spell nearly
 * what was asked. `<<%` is served by the 0178 trigram indexes; the explicit
 * floor keeps the bar at CLOSE_MATCH_MIN whatever pg_trgm's setting.
 */
export function closeTitleSql(key: string, alias = ''): string {
  const { titleKey, originalKey } = columns(alias)
  const close = (col: string) => `(${key} <<% ${col} AND strict_word_similarity(${key}, ${col}) >= ${CLOSE_MATCH_MIN})`
  return `(length(${key}) >= ${FUZZY_MIN_KEY_CHARS} AND (${close(titleKey)} OR ${close(originalKey)}))`
}

/**
 * How well a row's names match the query, highest first:
 *
 * - 5: a title IS the query, case, accents and punctuation aside;
 * - 4: the same once a leading "the", "a" or "an" is set aside on either side;
 * - 3: a title, original title or sort title CONTAINS the query (`pattern`);
 * - 1 to 2: a title is a close spelling (1 + strict word similarity);
 * - 0: none of these, so the row matched on something else (its synopsis).
 *
 * `pattern` is a `$n` placeholder holding `containsPattern(query)`, `key` the
 * expression from `queryKeySql`.
 */
export function titleRelevanceSql(pattern: string, key: string, alias = ''): string {
  const { titleKey, originalKey } = columns(alias)
  return `(CASE
            WHEN ${key} = ${titleKey} OR ${key} = ${originalKey} THEN 5
            WHEN ${articleFreeMatchSql(key, alias)} THEN 4
            WHEN ${anyTitleMatchesSql(pattern, alias)} THEN 3
            WHEN ${closeTitleSql(key, alias)} THEN 1 + GREATEST(
              COALESCE(strict_word_similarity(${key}, ${titleKey}), 0),
              COALESCE(strict_word_similarity(${key}, ${originalKey}), 0))
            ELSE 0
          END)::float8`
}

/** Whether a pass found a title by name (as opposed to only synopsis matches). */
export function foundByTitle(relevances: readonly (number | string)[]): boolean {
  return relevances.some((r) => Number(r) >= LITERAL_MATCH_RELEVANCE)
}

/**
 * Which media type a detail lookup answers with: the better match, a tie to
 * the film (as before films and shows were compared), none when neither found
 * one. "The Office" the show (exact) beats a film merely containing the words.
 */
export function pickTitleMatch(
  movieRelevance: number | string | null,
  seriesRelevance: number | string | null
): 'movie' | 'series' | null {
  if (movieRelevance == null) return seriesRelevance == null ? null : 'series'
  if (seriesRelevance == null) return 'movie'
  return Number(movieRelevance) >= Number(seriesRelevance) ? 'movie' : 'series'
}

/** What follows a title's own name: a subtitle, an edition label, then a sequel's number. */
const SUBTITLE = String.raw`'\s*(:|\(|\[|,|\s[-–—]\s).*$'`
const SEQUEL_NUMBER = String.raw`'\s+([0-9]+|[IVX]+)$'`

/**
 * The query is a title's name with nothing but a subtitle, an edition label or
 * a number after it: "Solo" for "Solo: A Star Wars Story", "Heat" for "Heat
 * (Remastered)", never "Her" for "Her Smell". Articles aside.
 */
export function ownNameSql(key: string, alias = ''): string {
  const p = alias ? `${alias}.` : ''
  const isName = (col: string) => {
    const name = `regexp_replace(regexp_replace(${p}${col}, ${SUBTITLE}, ''), ${SEQUEL_NUMBER}, '')`
    return `COALESCE(${bare(key)} = ${bare(`aperture_search_key(${name})`)}, FALSE)`
  }
  return `(${key} <> '' AND (${isName('title')} OR ${isName('original_title')}))`
}

/**
 * A title holds the query as whole words, its last one possessive or not: a
 * key drops the apostrophe, so "Ferris Bueller's Day Off" is stored as "ferris
 * buellers day off".
 */
function holdsSql(key: string, alias: string): string {
  const { titleKey, originalKey } = columns(alias)
  // A key holds only letters, digits and single spaces, so it brings no wildcard of its own.
  const holds = (name: string) => {
    const words = `(' ' || ${name} || ' ')`
    return `COALESCE(${words} LIKE ('% ' || ${key} || ' %') OR ${words} LIKE ('% ' || ${key} || 's %'), FALSE)`
  }
  return `(${holds(titleKey)} OR ${holds(originalKey)})`
}

/**
 * The query is two words or more, articles aside, and a title holds them:
 * "Harry Potter" in "Harry Potter and the Goblet of Fire". One word is not
 * enough, or "Drive" would be "Drive My Car"; see `properNameSql`.
 */
export function phraseSql(key: string, alias = ''): string {
  return `(${bare(key)} LIKE '% %' AND ${holdsSql(key, alias)})`
}

/** A title holds the query's one word, articles aside. Only for a word `properNameSql` passed. */
export function holdsNameSql(key: string, alias = ''): string {
  return `(${key} <> '' AND ${holdsSql(bare(key), alias)})`
}

/**
 * How many other titles' synopses may use a word that still counts as a name.
 * Measured on a library of 13,700 titles (F-235): at 2, "Totoro", "Shawshank"
 * and "Lebowski" are names and "Her", "Heat" and "Drive" are words.
 */
export const NAME_MENTIONS_MAX = 2

/**
 * One row, `name`: whether the query is a single word that is a name of its
 * own, so that a title merely holding it is the one meant ("Totoro" is My
 * Neighbor Totoro). Told by how rare the word is in the synopses of titles that
 * do not hold it. Counted over the whole library, since the answer is about the
 * word and names no title.
 */
export function properNameSql(param: string): string {
  const mentions = (table: string, t: string) =>
    `SELECT 1 FROM ${table} ${t} WHERE ${t}.overview ~* ('\\m' || q.word || '\\M') AND NOT ${holdsSql('q.word', t)}`
  return `WITH q AS MATERIALIZED (SELECT ${bare(queryKeySql(param))} AS word)
          SELECT q.word <> '' AND q.word NOT LIKE '% %' AND (
            SELECT count(*) FROM (
              ${mentions('movies', 'm')} UNION ALL ${mentions('series', 's')} LIMIT ${NAME_MENTIONS_MAX + 1}
            ) mentioned
          ) <= ${NAME_MENTIONS_MAX} AS name
          FROM q`
}

/** How well a title answers to a name someone typed. */
export interface NameHit {
  /** `titleRelevanceSql`: 5 for a title or original title that IS the name, so an edition label costs nothing. */
  relevance: number
  /** `ownNameSql`: only a subtitle, a label or a number follows the name. */
  ownName: boolean
  votes: number | null
}

/**
 * Of a film and a show that both answer to a name, the one meant: the closer
 * name first ("Heat" is not "In the Heat of the Night"), then the better known
 * ("Fargo" is both).
 */
export function betterNamed(film: NameHit | null, show: NameHit | null): 'movie' | 'series' | null {
  if (!film || !show) return film ? 'movie' : show ? 'series' : null
  const difference =
    show.relevance - film.relevance ||
    Number(show.ownName) - Number(film.ownName) ||
    (show.votes ?? 0) - (film.votes ?? 0)
  return difference <= 0 ? 'movie' : 'series'
}
