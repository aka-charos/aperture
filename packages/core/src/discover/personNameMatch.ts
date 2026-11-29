/**
 * Whether a title credits a person by name, in any role: the one way to ask.
 *
 * `credited_name_keys` (`0232`) is every name a row credits — the cast's names
 * and every crew array the person page reads a credit from — lowercased, in a
 * stored array with a GIN index. Matching against it is an index lookup;
 * matching the cast JSON and each crew array row by row read the cast of every
 * title in the library on each person page visit.
 *
 * The comparison is `lower()` to `lower()`, as the page always compared: a
 * person is one person whatever case a credit was stored in (the credits index
 * folds case too), accents still count, and a `_` or `%` in a name is a
 * character, never a wildcard. Pure; pinned by `personNameMatch.test.ts`, which
 * also reads the migration against the columns listed here.
 */

/** The columns `credited_name_keys` folds, per table. A new credit kind joins both. */
export const CREDITED_NAME_COLUMNS = {
  movies: ['actors', 'directors', 'writers', 'cinematographers', 'composers', 'editors'],
  series: ['actors', 'directors', 'writers', 'tmdb_creators'],
} as const

/**
 * SQL true when the row under `alias` credits the name bound at `param`
 * (a placeholder such as `$1`), in any role.
 */
export function creditedNameSql(alias: string, param: string): string {
  return `${alias}.credited_name_keys @> ARRAY[lower(${param})]`
}
