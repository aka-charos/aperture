/**
 * Which stored analyses the mentions job reads next. Pure SQL text, pinned by
 * `mentionsPending.test.ts`.
 *
 * Due: an analysis with no row yet, a row read from other text (the analysis
 * was rewritten), a row read under another prompt version, or a failed row
 * whose wait has passed. Never-read analyses come first, then re-reads, then
 * retries, newest analysis first within each.
 */

import { analysisSourceSql } from '../translation/pending.js'

/** A failed read is tried again after this long (a provider outage, a refused answer). */
export const MENTION_RETRY_HOURS = 24

/** A film's makers are its directors; a show's are read as every reader reads its creators (root CLAUDE.md). */
export function titleMakersSql(mediaType: 'movie' | 'series', alias: string): string {
  return mediaType === 'movie'
    ? `COALESCE(${alias}.directors, '{}')`
    : `COALESCE(NULLIF(${alias}.directors, '{}'), ${alias}.tmdb_creators, '{}')`
}

function dueSelectSql(mediaType: 'movie' | 'series'): string {
  const src = analysisSourceSql('ta')
  const table = mediaType === 'movie' ? 'movies' : 'series'
  return `SELECT ta.media_type, ta.media_id::text AS media_id, ${src} AS text, md5(${src}) AS hash,
           t.title, t.original_title, t.year, ${titleMakersSql(mediaType, 't')} AS makers,
           (m.media_id IS NULL) AS never_read, (m.media_id IS NOT NULL AND m.mentions IS NULL) AS failed_read,
           ta.analyzed_at
      FROM title_analysis ta
      JOIN ${table} t ON t.id = ta.media_id
      LEFT JOIN title_analysis_mentions m ON m.media_type = ta.media_type AND m.media_id = ta.media_id
     WHERE ta.media_type = '${mediaType}'
       AND ${src} IS NOT NULL
       AND (m.media_id IS NULL
            OR m.source_hash <> md5(${src})
            OR m.prompt_version <> $1
            OR (m.mentions IS NULL AND m.failed_at < NOW() - INTERVAL '${MENTION_RETRY_HOURS} hours'))`
}

/**
 * Due analyses of both media types, best first. `$1` is the extraction prompt
 * version, `$2` the most to return.
 */
export function pendingMentionsSql(): string {
  return `SELECT * FROM (${dueSelectSql('movie')} UNION ALL ${dueSelectSql('series')}) due
    ORDER BY never_read DESC, failed_read ASC, analyzed_at DESC
    LIMIT $2`
}
