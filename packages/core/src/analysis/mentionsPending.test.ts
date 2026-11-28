import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MENTION_RETRY_HOURS, pendingMentionsSql, titleMakersSql } from './mentionsPending.js'

const sql = pendingMentionsSql().replace(/\s+/g, ' ')

test('an analysis is due when never read, rewritten, read under another prompt, or failed long enough ago', () => {
  assert.match(sql, /m\.media_id IS NULL OR m\.source_hash <> md5\(NULLIF\(btrim\(ta\.analysis\), ''\)\)/)
  assert.match(sql, /OR m\.prompt_version <> \$1/)
  assert.match(sql, new RegExp(`m\\.mentions IS NULL AND m\\.failed_at < NOW\\(\\) - INTERVAL '${MENTION_RETRY_HOURS} hours'`))
  // A declined analysis (no text) is never due.
  assert.match(sql, /AND NULLIF\(btrim\(ta\.analysis\), ''\) IS NOT NULL/)
})

test('both media types, never-read first, then re-reads, then retries, newest first', () => {
  assert.match(sql, /JOIN movies t ON t\.id = ta\.media_id .* UNION ALL .* JOIN series t ON t\.id = ta\.media_id/)
  assert.match(sql, /ORDER BY never_read DESC, failed_read ASC, analyzed_at DESC LIMIT \$2$/)
})

test("a show's makers are its creators as every reader reads them", () => {
  assert.equal(titleMakersSql('movie', 't'), "COALESCE(t.directors, '{}')")
  assert.equal(titleMakersSql('series', 's'), "COALESCE(NULLIF(s.directors, '{}'), s.tmdb_creators, '{}')")
})
