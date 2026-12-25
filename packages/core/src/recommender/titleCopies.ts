/**
 * Which library rows are copies of one title: another cut, another quality,
 * another library. Pure, pinned by watchedExclusion.test.ts.
 *
 * Two rows that both carry a TMDb id are one title only when those agree. IMDb
 * and TVDb decide only where a row has no TMDb id: TVDb files some anthologies
 * under one id, so The Haunting of Hill House and The Haunting of Bly Manor
 * share it and are two shows (F-229). trails/graph.ts applies the same rule in
 * memory.
 */

const WEAKER_IDS = { movies: ['imdb_id'], series: ['imdb_id', 'tvdb_id'] } as const

/** Every row of `table` that is one of `idsSql`'s rows, or a copy of one. */
export function withCopiesSql(table: 'movies' | 'series', idsSql: string): string {
  const weaker = WEAKER_IDS[table]
  const known = weaker.map(
    (column) => `OR t.${column} IN (SELECT ${column} FROM asked WHERE ${column} IS NOT NULL AND tmdb_id IS NULL)
        OR (t.tmdb_id IS NULL AND t.${column} IN (SELECT ${column} FROM asked WHERE ${column} IS NOT NULL))`
  )
  return `WITH asked AS (
       SELECT a.id, a.tmdb_id, ${weaker.map((column) => `a.${column}`).join(', ')}
       FROM ${table} a WHERE a.id IN (${idsSql})
     )
     SELECT t.id
     FROM ${table} t
     WHERE t.id IN (SELECT id FROM asked)
        OR t.tmdb_id IN (SELECT tmdb_id FROM asked WHERE tmdb_id IS NOT NULL)
        ${known.join('\n        ')}`
}
