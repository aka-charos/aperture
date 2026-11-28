import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BLEND_SPREADS_SQL,
  BLEND_TOP_COUNT,
  blendDiagnosticsFromRow,
  configuredBlendShares,
  realisedBlendShares,
} from './blendDiagnostics.js'
import type { BlendSpreadsRow } from './blendDiagnostics.js'
import { DEFAULT_DISCOVERY_CONFIG } from './types.js'
import type { DiscoveryConfig } from './types.js'

function config(partial: Partial<DiscoveryConfig> = {}): DiscoveryConfig {
  return { ...DEFAULT_DISCOVERY_CONFIG, ...partial }
}

/**
 * The weights shipped before F-211. The measurements pinned below were taken
 * under them, so those tests name them rather than following the defaults.
 */
const PRE_F211 = { similarityWeight: 0.5, popularityWeight: 0.3, recencyWeight: 0.2 }

const sum = (s: { similarity: number; popularity: number; recency: number; source: number }) =>
  s.similarity + s.popularity + s.recency + s.source

test('the configured shares include the source term the card used to hide', () => {
  // The panel divided by the three slider weights alone and reported 50/30/20.
  // scoreCandidates divides by 1.1, because the fixed source term is a real
  // claimant on the same budget.
  const shares = configuredBlendShares(config(PRE_F211))

  assert.ok(Math.abs(shares.similarity - 45.4545) < 0.001)
  assert.ok(Math.abs(shares.popularity - 27.2727) < 0.001)
  assert.ok(Math.abs(shares.recency - 18.1818) < 0.001)
  assert.ok(Math.abs(shares.source - 9.0909) < 0.001)
})

test('configured shares always total 100', () => {
  for (const c of [
    config(),
    config({ similarityWeight: 1, popularityWeight: 0, recencyWeight: 0 }),
    config({ similarityWeight: 0.2, popularityWeight: 0.2, recencyWeight: 0.6 }),
  ]) {
    assert.ok(Math.abs(sum(configuredBlendShares(c)) - 100) < 1e-9)
  }
})

test('all three sliders at zero hands the whole score to the source term', () => {
  // Not an even split, which is what this test first asserted and what the
  // config sanitiser's comment implies. The discovery scorer's guard is
  // `totalWeight <= 0`, and totalWeight INCLUDES the fixed source term -- so
  // with the three sliders at zero the total is 0.1, the guard never fires, and
  // baseScore reduces to the source score alone.
  //
  // Unreachable through the UI (sanitizeDiscoveryConfig restores the defaults
  // when all three are zero), and worth pinning anyway: this function's whole
  // job is to report what the scorer does rather than what it ought to.
  const shares = configuredBlendShares(
    config({ similarityWeight: 0, popularityWeight: 0, recencyWeight: 0 })
  )
  assert.deepEqual(shares, { similarity: 0, popularity: 0, recency: 0, source: 100 })
})

test('the realised shares reproduce the live measurement', () => {
  // Measured on one instance, movie side: similarity 0.210, popularity 0.151,
  // recency 0.348, source 0.194. Recency over-delivers against a configured
  // 18.2 and popularity under-delivers against 27.3, which is the whole reason
  // this module exists.
  const shares = realisedBlendShares(
    { similarity: 0.21, popularity: 0.151, recency: 0.348, source: 0.194 },
    config(PRE_F211)
  )

  assert.ok(shares !== null)
  assert.ok(Math.abs(shares!.similarity - 43.9) < 0.2, `similarity ${shares!.similarity}`)
  assert.ok(Math.abs(shares!.popularity - 18.9) < 0.2, `popularity ${shares!.popularity}`)
  assert.ok(Math.abs(shares!.recency - 29.1) < 0.2, `recency ${shares!.recency}`)

  // The direction is the claim: recency does MORE than it says, popularity
  // less. A sign flip here means the argument has been inverted.
  const configured = configuredBlendShares(config(PRE_F211))
  assert.ok(shares!.recency > configured.recency)
  assert.ok(shares!.popularity < configured.popularity)
})

test('the shipped weights let taste decide and popularity break ties', () => {
  // F-211: at the old weights popularity varied more than taste among every
  // viewer's top 20, so every viewer got the same films.
  const shares = configuredBlendShares(config())
  assert.ok(shares.similarity >= 60, `similarity ${shares.similarity}`)
  assert.ok(shares.popularity <= 15, `popularity ${shares.popularity}`)
  assert.ok(shares.recency <= 15, `recency ${shares.recency}`)
})

test('at the top of the list the old weights handed the ranking to popularity', () => {
  // Spreads among each viewer's top 20, averaged over 13 viewers' movie lists
  // (2026-11-23 runs, F-211), under the weights the instance ran with
  // (0.6/0.4/0.2): configured 46/31/15/8, realised at the top 31/50/12/7.
  const live = config({ similarityWeight: 0.6, popularityWeight: 0.4, recencyWeight: 0.2 })
  const atTop = realisedBlendShares(
    { similarity: 0.129, popularity: 0.317, recency: 0.155, source: 0.171 },
    live
  )
  assert.ok(atTop !== null)
  assert.ok(atTop!.popularity > atTop!.similarity, 'popularity decided the top')
  assert.ok(Math.abs(atTop!.popularity - 50.2) < 0.3, `popularity ${atTop!.popularity}`)

  // The same lists re-ranked under the new defaults (spreads re-measured on
  // the re-ranked top 20): taste is the largest term again.
  const after = realisedBlendShares(
    { similarity: 0.075, popularity: 0.262, recency: 0.188, source: 0.169 },
    config()
  )
  assert.ok(after !== null)
  for (const term of ['popularity', 'recency', 'source'] as const) {
    assert.ok(after!.similarity > after![term], `taste ahead of ${term}`)
  }
})

test('equal spreads make realised match configured exactly', () => {
  // The control. If every term used the same range there would be nothing to
  // report, and any difference here would be an arithmetic error rather than a
  // finding.
  const c = config()
  const shares = realisedBlendShares(
    { similarity: 0.3, popularity: 0.3, recency: 0.3, source: 0.3 },
    c
  )
  const configured = configuredBlendShares(c)

  assert.ok(shares !== null)
  for (const term of ['similarity', 'popularity', 'recency', 'source'] as const) {
    assert.ok(
      Math.abs(shares![term] - configured[term]) < 1e-9,
      `${term}: ${shares![term]} vs ${configured[term]}`
    )
  }
})

test('realised shares always total 100', () => {
  const shares = realisedBlendShares(
    { similarity: 0.21, popularity: 0.151, recency: 0.348, source: 0.194 },
    config()
  )
  assert.ok(shares !== null)
  assert.ok(Math.abs(sum(shares!) - 100) < 1e-9)
})

test('a term with no spread realises nothing, however it is weighted', () => {
  // A flat term contributes no ranking variation whatever its slider says --
  // which is the constant-0.5 state the taste term was in for the whole life of
  // the feature, and the thing this panel exists to make visible.
  const shares = realisedBlendShares(
    { similarity: 0, popularity: 0.2, recency: 0.2, source: 0.2 },
    config()
  )
  assert.ok(shares !== null)
  assert.equal(shares!.similarity, 0)
})

test('nothing measurable returns null rather than a confident even split', () => {
  assert.equal(
    realisedBlendShares({ similarity: 0, popularity: 0, recency: 0, source: 0 }, config()),
    null
  )
})

test('a non-finite spread returns null rather than propagating NaN into a percentage', () => {
  assert.equal(
    realisedBlendShares(
      { similarity: NaN, popularity: 0.2, recency: 0.2, source: 0.2 },
      config()
    ),
    null
  )
})

const TERMS = ['similarity', 'popularity', 'recency', 'source'] as const

test('every top-of-list spread is filtered to the first ranks, bound once as $1', () => {
  for (const term of TERMS) {
    const filtered = new RegExp(
      `stddev_pop\\(\\(dc\\.score_breakdown->>'${term}'\\)::numeric\\)\\s+FILTER \\(WHERE dc\\.rank <= \\$1\\) AS top_sd_${term}`
    )
    assert.match(BLEND_SPREADS_SQL, filtered, term)
    assert.match(BLEND_SPREADS_SQL, new RegExp(`avg\\(top_sd_${term}\\)::text\\s+AS top_sd_${term}`), term)
  }
  // One placeholder, so the one bound value is the only thing it can mean.
  assert.deepEqual([...new Set(BLEND_SPREADS_SQL.match(/\$\d+/g))], ['$1'])
  assert.equal(BLEND_TOP_COUNT, 20)
})

function row(partial: Partial<BlendSpreadsRow> = {}): BlendSpreadsRow {
  return {
    media_type: 'movie',
    runs: '13',
    candidates: '5090',
    sd_similarity: '0.189',
    sd_popularity: '0.125',
    sd_recency: '0.342',
    sd_source: '0.187',
    top_sd_similarity: '0.129',
    top_sd_popularity: '0.317',
    top_sd_recency: '0.155',
    top_sd_source: '0.171',
    ...partial,
  }
}

test('a row reads its pool and top spreads by name, each into its own figure', () => {
  const live = config({ similarityWeight: 0.6, popularityWeight: 0.4, recencyWeight: 0.2 })
  const d = blendDiagnosticsFromRow('movie', row(), live)
  assert.equal(d.runs, 13)
  assert.equal(d.candidates, 5090)
  assert.equal(d.topCount, BLEND_TOP_COUNT)
  assert.deepEqual(
    d.realised,
    realisedBlendShares({ similarity: 0.189, popularity: 0.125, recency: 0.342, source: 0.187 }, live)
  )
  assert.deepEqual(
    d.realisedAtTop,
    realisedBlendShares({ similarity: 0.129, popularity: 0.317, recency: 0.155, source: 0.171 }, live)
  )
})

test('a run with no ranked rows has no top-of-list figure, never a zero or an even split', () => {
  // stddev_pop over an empty FILTER is NULL, and Number(null) would be 0.
  const d = blendDiagnosticsFromRow('series', row({ top_sd_popularity: null }), config())
  assert.equal(d.realisedAtTop, null)
  assert.ok(d.realised !== null, 'the whole-pool figure stands on its own')
})

test('no row is the empty entry, with both figures absent', () => {
  const d = blendDiagnosticsFromRow('movie', undefined, config())
  assert.equal(d.runs, 0)
  assert.equal(d.realised, null)
  assert.equal(d.realisedAtTop, null)
  assert.deepEqual(d.configured, configuredBlendShares(config()))
})

