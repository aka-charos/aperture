import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXTRACTION_PROMPT_VERSION, OLDEST_SHOWN_PROMPT_VERSION } from './mentionExtraction.js'
import {
  MENTION_RETRY_HOURS,
  pendingMentionsSql,
  shownMentionsSql,
  storeFailureSql,
  titleMakersSql,
  unshownReadsSql,
} from './mentionsPending.js'

const sql = pendingMentionsSql().replace(/\s+/g, ' ')

test('an analysis is due when never read, rewritten, read under another prompt, or failed long enough ago', () => {
  assert.match(sql, /m\.media_id IS NULL OR m\.source_hash <> md5\(NULLIF\(btrim\(ta\.analysis\), ''\)\)/)
  // Another version is due at once, unless its re-read has already failed and kept the links: that waits.
  assert.match(sql, /OR \(m\.prompt_version <> \$1 AND \(m\.mentions IS NULL OR m\.failed_at IS NULL\)\)/)
  assert.match(
    sql,
    new RegExp(
      `\\(m\\.prompt_version <> \\$1 OR m\\.mentions IS NULL\\) AND m\\.failed_at < NOW\\(\\) - INTERVAL '${MENTION_RETRY_HOURS} hours'`
    )
  )
  // A declined analysis (no text) is never due.
  assert.match(sql, /AND NULLIF\(btrim\(ta\.analysis\), ''\) IS NOT NULL/)
})

test('both media types, never-read first, then re-reads, then retries, newest first', () => {
  assert.match(sql, /JOIN movies t ON t\.id = ta\.media_id .* UNION ALL .* JOIN series t ON t\.id = ta\.media_id/)
  assert.match(sql, /ORDER BY never_read DESC, failed_read ASC, analyzed_at DESC LIMIT \$2$/)
})

test('links read under an older version stay up until read again, and only for the text they were read from', () => {
  const shown = shownMentionsSql('$3', '$4').replace(/\s+/g, ' ')
  assert.match(shown, /m\.prompt_version BETWEEN \$3 AND \$4/)
  assert.match(shown, /m\.source_hash = md5\(NULLIF\(btrim\(ta\.analysis\), ''\)\)/)
  assert.match(shown, /m\.mentions IS NOT NULL/)
  assert.ok(OLDEST_SHOWN_PROMPT_VERSION <= EXTRACTION_PROMPT_VERSION)
  // What a listing must not delete by: a read that can no longer be shown.
  assert.ok(unshownReadsSql().includes(`AND NOT ${shownMentionsSql('$1', '$2')}`))
})

test('a failed re-read keeps the links it could not replace, with the version they were read under', () => {
  const failure = storeFailureSql().replace(/\s+/g, ' ')
  const keep =
    'title_analysis_mentions.mentions IS NOT NULL AND title_analysis_mentions.source_hash = EXCLUDED.source_hash'
  for (const column of ['prompt_version', 'model', 'mentions']) {
    assert.ok(failure.includes(`${column} = CASE WHEN ${keep} THEN title_analysis_mentions.${column}`), column)
  }
})

test("a show's makers are its creators as every reader reads them", () => {
  assert.equal(titleMakersSql('movie', 't'), "COALESCE(t.directors, '{}')")
  assert.equal(titleMakersSql('series', 's'), "COALESCE(NULLIF(s.directors, '{}'), s.tmdb_creators, '{}')")
})
