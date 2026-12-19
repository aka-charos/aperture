/**
 * Which stored analyses the mentions job reads next. Pure SQL text, pinned by
 * `mentionsPending.test.ts`.
 *
 * Due: an analysis with no row yet, a row read from other text (the analysis
 * was rewritten), a row read under another prompt version, or a failed row
 * whose wait has passed. Never-read analyses come first, then re-reads, then
 * retries, newest analysis first within each.
 *
 * A row read under an older version keeps its links up until it is read again
 * ({@link shownMentionsSql}), and a failed re-read keeps them too
 * ({@link storeFailureSql}): it waits like any failure, under its old version.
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

/**
 * A stored read whose links are shown: of the analysis as it stands, under a
 * version still good enough to show. `oldest` and `current` are placeholders
 * for OLDEST_SHOWN_PROMPT_VERSION and EXTRACTION_PROMPT_VERSION.
 */
export function shownMentionsSql(oldest: string, current: string, alias = 'm', analysis = 'ta'): string {
  return `(${alias}.mentions IS NOT NULL
           AND ${alias}.prompt_version BETWEEN ${oldest} AND ${current}
           AND ${alias}.source_hash = md5(${analysisSourceSql(analysis)}))`
}

/**
 * How many analyses were read once and have nothing to show for it now (the
 * text was rewritten, the version retired, the read failed). The people only
 * they name are missing from a listing until they are read again, so nothing
 * may be deleted by that listing (`analysisLinkedPeople`). `$1` is the oldest
 * shown version, `$2` the current one.
 */
export function unshownReadsSql(): string {
  return `SELECT count(*)::int AS n
    FROM title_analysis_mentions m
    JOIN title_analysis ta ON ta.media_type = m.media_type AND ta.media_id = m.media_id
   WHERE ${analysisSourceSql('ta')} IS NOT NULL
     AND NOT ${shownMentionsSql('$1', '$2')}`
}

/**
 * Record a failed read. Links already stored for this very text stay, with the
 * version and model they were read under; a read of other text leaves none.
 */
export function storeFailureSql(): string {
  const keep = `title_analysis_mentions.mentions IS NOT NULL
                  AND title_analysis_mentions.source_hash = EXCLUDED.source_hash`
  return `INSERT INTO title_analysis_mentions (media_type, media_id, source_hash, prompt_version, mentions, model, failed_at, failure, attempts)
     VALUES ($1, $2, $3, $4, NULL, $5, NOW(), $6, 1)
     ON CONFLICT (media_type, media_id) DO UPDATE SET
       prompt_version = CASE WHEN ${keep} THEN title_analysis_mentions.prompt_version ELSE EXCLUDED.prompt_version END,
       model = CASE WHEN ${keep} THEN title_analysis_mentions.model ELSE EXCLUDED.model END,
       mentions = CASE WHEN ${keep} THEN title_analysis_mentions.mentions END,
       source_hash = EXCLUDED.source_hash, failed_at = NOW(), failure = EXCLUDED.failure,
       attempts = title_analysis_mentions.attempts + 1`
}

function dueSelectSql(mediaType: 'movie' | 'series'): string {
  const src = analysisSourceSql('ta')
  const table = mediaType === 'movie' ? 'movies' : 'series'
  return `SELECT ta.media_type, ta.media_id::text AS media_id, ${src} AS text, md5(${src}) AS hash,
           t.title, t.original_title, t.year, ${titleMakersSql(mediaType, 't')} AS makers,
           (m.media_id IS NULL) AS never_read, (m.failed_at IS NOT NULL) AS failed_read,
           ta.analyzed_at
      FROM title_analysis ta
      JOIN ${table} t ON t.id = ta.media_id
      LEFT JOIN title_analysis_mentions m ON m.media_type = ta.media_type AND m.media_id = ta.media_id
     WHERE ta.media_type = '${mediaType}'
       AND ${src} IS NOT NULL
       AND (m.media_id IS NULL
            OR m.source_hash <> md5(${src})
            OR (m.prompt_version <> $1 AND (m.mentions IS NULL OR m.failed_at IS NULL))
            OR ((m.prompt_version <> $1 OR m.mentions IS NULL)
                AND m.failed_at < NOW() - INTERVAL '${MENTION_RETRY_HOURS} hours'))`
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
