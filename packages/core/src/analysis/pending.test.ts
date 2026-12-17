import test from 'node:test'
import assert from 'node:assert/strict'

import {
  analysisJoinSql,
  analysisPriorityOrderSql,
  isAnalysisStale,
  needsAnalysisSql,
  offsiteReservationJoinSql,
  pendingAnalysisFromSql,
} from './pending.js'
import { ANALYSIS_PROMPT_VERSION, ANALYSIS_STALE_BELOW } from './prompt.js'

/** Collapse whitespace so assertions are about SQL, not indentation. */
const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim()

/**
 * The OUTER filter. Split on the LAST `WHERE`, not the first: the picks
 * subquery carries its own, so a naive split compares a subquery predicate
 * against the real one.
 */
const outerWhere = (sql: string) => {
  const s = flat(sql)
  return s.slice(s.lastIndexOf(' WHERE ') + ' WHERE '.length)
}

test('the count and the selection share one FROM/JOIN/WHERE core', () => {
  // This is the whole reason the module exists. The enrichment predicate once
  // lived in four places and they agreed only by being wrong identically — the
  // progress counter said nothing was pending and the selection returned
  // nothing, in agreement, so nothing looked broken.
  const count = pendingAnalysisFromSql('movie', '$1')
  const selection = pendingAnalysisFromSql('movie', '$1', { withPicks: true })

  assert.equal(
    outerWhere(count),
    outerWhere(selection),
    'the two must filter on identical conditions'
  )
  // The selection is the count plus the ordering join, never a different query.
  const countPrefix = flat(count).slice(0, flat(count).lastIndexOf(' WHERE '))
  assert.ok(flat(selection).startsWith(countPrefix))
})

test('media_type is fixed in the JOIN, never in the WHERE', () => {
  // In the WHERE it would turn the outer join into an inner one and silently
  // drop every never-analysed title — the exact set the query exists to find.
  const sql = flat(pendingAnalysisFromSql('series', '$1'))
  assert.match(sql.slice(0, sql.lastIndexOf(' WHERE ')), /media_type = 'series'/)
  assert.doesNotMatch(outerWhere(sql), /media_type/)
})

test('a declined row is not pending, but a never-attempted one is', () => {
  // `analysis IS NULL` is a stored decline: re-asking spends a grounded request
  // to get the same answer forever. Only a missing row or an older prompt
  // version qualifies.
  const predicate = needsAnalysisSql('$1')
  assert.match(predicate, /ta\.media_id IS NULL/)
  assert.match(predicate, /ta\.prompt_version < \$1/)
  assert.doesNotMatch(predicate, /analysis IS NULL/)
})

test('both media types resolve to their own table and id column', () => {
  assert.match(flat(pendingAnalysisFromSql('movie', '$1')), /FROM movies m/)
  assert.match(flat(pendingAnalysisFromSql('series', '$1')), /FROM series m/)

  assert.match(
    flat(pendingAnalysisFromSql('movie', '$1', { withPicks: true })),
    /rc\.movie_id AS id/
  )
  assert.match(
    flat(pendingAnalysisFromSql('series', '$1', { withPicks: true })),
    /rc\.series_id AS id/
  )
})

test('the picks join is a single scan, not a per-row correlated lookup', () => {
  // A correlated EXISTS in the ORDER BY ran one indexed lookup per library row
  // — ~12,500 per execution, and the job re-runs the selection every batch.
  const sql = flat(pendingAnalysisFromSql('movie', '$1', { withPicks: true }))
  assert.match(sql, /LEFT JOIN \( SELECT DISTINCT/)
  assert.doesNotMatch(sql, /EXISTS/)
  assert.doesNotMatch(sql, /rc\.movie_id = m\.id/)
})

test('the count omits the picks join it would not use', () => {
  assert.doesNotMatch(flat(pendingAnalysisFromSql('movie', '$1')), /picks/)
})

test('priority puts current picks first, then newest', () => {
  const order = flat(analysisPriorityOrderSql())
  assert.equal(order, 'ORDER BY (picks.id IS NOT NULL) DESC, m.created_at DESC NULLS LAST')
})

test('the order clause depends on the join, so they must be used together', () => {
  // Pinned because using the order without `withPicks` is a runtime error, not
  // a type error — `picks` would be an unknown relation.
  assert.match(analysisPriorityOrderSql(), /picks\.id/)
  assert.match(
    flat(pendingAnalysisFromSql('movie', '$1', { withPicks: true })),
    /\) picks ON picks\.id = m\.id/
  )
})

test('custom aliases flow through the join and the predicate together', () => {
  const aliases = { media: 'mv', analysis: 'an' }
  assert.match(flat(analysisJoinSql('movie', aliases)), /an\.media_id = mv\.id/)
  assert.match(needsAnalysisSql('$2', aliases), /an\.media_id IS NULL/)
})

test('the JS staleness check agrees with the SQL predicate above it', () => {
  // The batch job asks this in SQL, the detail page and the on-demand POST ask
  // it in TypeScript. Drift means a title is obsolete to one and current to the
  // other: the job rewrites rows the page thinks are fine, or the page offers a
  // rewrite for something the job has already redone.
  assert.ok(needsAnalysisSql('$1').includes('prompt_version < $1'))

  // Strictly below, on both sides. The other off-by-one would rewrite the whole
  // library on every run, forever.
  assert.equal(isAnalysisStale(ANALYSIS_STALE_BELOW - 1), true)
  assert.equal(isAnalysisStale(ANALYSIS_STALE_BELOW), false)
  assert.equal(isAnalysisStale(ANALYSIS_STALE_BELOW + 1), false)
})

/**
 * THE FLOOR IS WHAT STALENESS MEANS, AND IT MAY NOT EXCEED THE CURRENT VERSION.
 *
 * Above it, a row written by the current prompt would be stale the moment it
 * was written: the job would queue it again on the next pass, write it again,
 * and queue it again - a library rewriting itself forever at full inference
 * cost, with every row looking correct in isolation.
 *
 * At or below it, a bump is free unless somebody decides otherwise, which is
 * the whole point. The floor is 17 against a current 19, because 18 changed
 * naming and length and 19 how the prose reads, and both leave every stored
 * article perfectly readable.
 */
test('the staleness floor never rises above the prompt that writes', () => {
  assert.ok(
    ANALYSIS_STALE_BELOW <= ANALYSIS_PROMPT_VERSION,
    'floor ' + ANALYSIS_STALE_BELOW + ' is above the current version ' + ANALYSIS_PROMPT_VERSION
  )

  // A row written by the current prompt is never stale. This is the assertion
  // that fails if somebody moves the floor and the version together out of
  // habit, which is the mistake the two constants exist to make visible.
  assert.equal(isAnalysisStale(ANALYSIS_PROMPT_VERSION), false)
})

/**
 * VERSIONS 18 AND 19 WENT LIVE AND THE STORED LIBRARY STAYED, by decision.
 *
 * Pinned on the literal numbers, not relative to the constants, because the
 * relative tests above pass for ANY pair - including a floor moved to 18, which
 * is what retires 42 stored articles, re-queues the whole library ahead of
 * titles never analysed, and clears every stored DECLINE. That is a decision
 * somebody has to take deliberately, and taking it should break this test and
 * make them say why.
 *
 * Version 18 stops naming critics and loosens length. A version-17 article that
 * names Janet Maslin is still a perfectly good article, and so is a version-18
 * one with em dashes in it.
 */
test('promoting 18 and 19 did not retire the stored library', () => {
  assert.equal(ANALYSIS_PROMPT_VERSION, 19, 'version 19 is what writes now')
  assert.equal(ANALYSIS_STALE_BELOW, 17, 'and 17 is still worth keeping')
  assert.equal(isAnalysisStale(17), false, 'so the batch job leaves a v17 row alone')
  assert.equal(isAnalysisStale(18), false, 'and a v18 one')
  assert.equal(isAnalysisStale(16), true, 'while 16 and below stay stale')
})

test('a title held by an open offsite batch is not pending, in the count and the selection alike', () => {
  // Its prompt is already out on another machine. Picking it up here would pay
  // for the same analysis twice. Both queries carry the join and the clause,
  // which the shared-core test above also guarantees.
  for (const sql of [
    pendingAnalysisFromSql('movie', '$1'),
    pendingAnalysisFromSql('movie', '$1', { withPicks: true }),
  ]) {
    assert.match(flat(sql), /LEFT JOIN analysis_offsite_reservations offsite_res ON offsite_res\.media_id = m\.id AND offsite_res\.media_type = 'movie'/)
    assert.match(outerWhere(sql), /offsite_res\.media_id IS NULL/)
  }
  assert.match(flat(offsiteReservationJoinSql('series', 'm')), /media_type = 'series'/)
})
