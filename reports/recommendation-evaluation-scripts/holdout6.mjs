// Read-only holdout: does one averaged taste point cost broad viewers anything?
// maxCandidates is about the size of each table, so retrieval already returns
// the whole library and clustering could only ever change the RANKING (the
// pipeline merges clusters by max similarity). This compares, per viewer, the
// similarity term built from:
//   centroid   - one weighted centroid (today, since the gate never splits)
//   k2 / k3    - forced spherical k-means over the 150 heaviest titles
//                (MAX_CLUSTERING_INPUT_ITEMS), max over cluster centroids,
//                i.e. what the multi-cluster path would do with the gate off
//   knn150/500 - item-based: max cosine to any of the heaviest 150 / 500 titles
//   knnTop3    - mean of the three highest cosines among the heaviest 150
//   hybrid     - 0.5 centroid + 0.5 knn150, each z-scored over the pool
// each alone and through the shipped blend (movies with novelty 0, F-205).
// Each viewer's 20 most recent engaged titles are the answer key; weights are
// the F-201 rules (bookmark 0.85 dated by first sight, x1.5 only once settled).
import { query } from '/app/packages/core/dist/lib/db.js'
import { loadLibraryMatrix, meanCenter, weightedCentroid, scoreAll } from '/app/packages/core/dist/evaluation/embeddingMatrix.js'
import { splitHoldout, qualifies } from '/app/packages/core/dist/evaluation/holdout.js'
import { scoreUser } from '/app/packages/core/dist/evaluation/metrics.js'
import {
  calculateRatingScore, calculateGenreNoveltyScore, buildGenreFamiliarity, buildSimilarityScale,
  normalizeSimilarity, calculateBaseScore, effectiveBlendWeights, spreadOf,
} from '/app/packages/core/dist/recommender/shared/scoring.js'
import { scoringRating } from '/app/packages/core/dist/ratings/unifiedRating.js'

const mediaType = process.argv[2] || 'movie'
const HOLDOUT = 20
const CLUSTER_INPUT = 150
const table = mediaType === 'movie' ? 'movies' : 'series'
const cfg = (await query(`SELECT * FROM recommendation_config WHERE id = 1`)).rows[0]
const W = {
  similarityWeight: Number(cfg[`${mediaType}_similarity_weight`]),
  noveltyWeight: mediaType === 'movie' ? 0 : Number(cfg[`${mediaType}_novelty_weight`]),
  ratingWeight: Number(cfg[`${mediaType}_rating_weight`]),
}
const TOPN = mediaType === 'movie' ? 25 : 12

const matrix = meanCenter(await loadLibraryMatrix(mediaType))
const D = matrix.dims
console.error('matrix loaded', matrix.ids.length, D, new Date().toISOString())
const facts = new Map((await query(
  `SELECT id, genres, community_rating::float8 cr, quality_rating::float8 qr, quality_rating_sources qs FROM ${table} WHERE id = ANY($1)`,
  [matrix.ids])).rows.map((r) => [r.id, r]))
const L = matrix.ids.length
const rat = new Float64Array(L)
for (let i = 0; i < L; i++) {
  const f = facts.get(matrix.ids[i])
  rat[i] = calculateRatingScore(scoringRating(f?.qr ?? null, f?.qs ?? null, f?.cr ?? null))
}
const users = (await query(`SELECT id, username, is_enabled FROM users`)).rows
const histSql = mediaType === 'movie'
  ? `SELECT wh.movie_id item, CASE WHEN wh.approximate_played_at IS NULL THEN wh.last_played_at END last_played_at,
            wh.play_count, wh.is_favorite, wh.played, wh.created_at first_seen,
            CASE WHEN wh.runtime_ticks > 0 THEN wh.playback_position_ticks::numeric / wh.runtime_ticks END progress, ur.rating
       FROM watch_history wh LEFT JOIN user_ratings ur ON ur.user_id = wh.user_id AND ur.movie_id = wh.movie_id
      WHERE wh.user_id = $1 AND wh.movie_id IS NOT NULL`
  : `SELECT e.series_id item, MAX(wh.last_played_at) last_played_at, 1 play_count,
            BOOL_OR(wh.is_favorite) OR EXISTS (SELECT 1 FROM user_watching_series uws WHERE uws.user_id = $1 AND uws.series_id = e.series_id) is_favorite,
            BOOL_OR(wh.played) any_played, false played, MIN(wh.created_at) first_seen,
            COUNT(DISTINCT wh.episode_id) FILTER (WHERE wh.played AND e.season_number > 0)::numeric
              / NULLIF((SELECT COUNT(*) FROM episodes e2 WHERE e2.series_id = e.series_id AND e2.season_number > 0), 0) progress,
            MAX(ur.rating) rating
       FROM watch_history wh JOIN episodes e ON e.id = wh.episode_id
       LEFT JOIN user_ratings ur ON ur.user_id = wh.user_id AND ur.series_id = e.series_id
      WHERE wh.user_id = $1 GROUP BY e.series_id`

// The F-201 weights, as holdout4.mjs's 'both' (movies) / 'favrule' (series).
const FAV_TITLES_AFTER = 20, FAV_DAYS_AFTER = 90, BOOKMARK_WEIGHT = 0.85
const recency = (days) => Math.max(0.25, Math.pow(0.5, days / 180))
function engagement(rec, now, playedAfter) {
  const tasteRow = mediaType === 'movie' ? (rec.played || rec.isFavorite) : (rec.anyPlayed || rec.isFavorite)
  if (!tasteRow) return 0
  const isBookmark = mediaType === 'movie' ? rec.isFavorite && !rec.played : rec.isFavorite && !rec.anyPlayed
  if (isBookmark) {
    let w = BOOKMARK_WEIGHT
    if (rec.rating != null) { if (rec.rating <= 3) return 0; w *= 0.5 + (rec.rating / 10) * 0.75 }
    if (rec.firstSeen) w *= recency(Math.max(0, (now - rec.firstSeen.getTime()) / 864e5))
    return w
  }
  let w = 1
  if (mediaType === 'movie') w *= 1 + Math.log10(Math.max(rec.playCount, 1)) * 0.5
  else { const c = rec.progress; w *= c == null ? 1 : c > 0.9 ? 1.5 : c > 0.5 ? 1.2 : c >= 0.25 ? 1 : c >= 0.1 ? 0.4 : 0.25 }
  if (rec.isFavorite) {
    const days = rec.lastPlayedAt ? (now - rec.lastPlayedAt.getTime()) / 864e5 : Infinity
    if ((playedAfter.get(rec.itemId) ?? 0) >= FAV_TITLES_AFTER || days >= FAV_DAYS_AFTER || rec.playCount > 1) w *= 1.5
  }
  if (rec.rating != null) { if (rec.rating <= 3) return 0; w *= 0.5 + (rec.rating / 10) * 0.75 }
  if (rec.lastPlayedAt) w *= recency((now - rec.lastPlayedAt.getTime()) / 864e5)
  return w
}

const rowOf = (id) => matrix.index.get(id)
function dotRows(a, b) { const da = a * D, db = b * D; let s = 0; for (let d = 0; d < D; d++) s += matrix.data[da + d] * matrix.data[db + d]; return s }
function normalise(v) { let n = 0; for (let d = 0; d < D; d++) n += v[d] * v[d]; n = Math.sqrt(n); if (!(n > 0)) return null; for (let d = 0; d < D; d++) v[d] /= n; return v }

// Deterministic weighted spherical k-means, farthest-point seeding (the
// production algorithm's shape; production's own function is not exported).
function kmeans(items, k) {
  if (items.length < k * 5) return null
  const seeds = [items.reduce((b, it, i) => (it.weight > items[b].weight ? i : b), 0)]
  while (seeds.length < k) {
    let best = -1, bestD = -Infinity
    for (let i = 0; i < items.length; i++) {
      if (seeds.includes(i)) continue
      const near = Math.max(...seeds.map((s) => dotRows(items[i].row, items[s].row)))
      const dist = 1 - near
      if (dist > bestD) { bestD = dist; best = i }
    }
    seeds.push(best)
  }
  let cents = seeds.map((s) => Float32Array.from(matrix.data.subarray(items[s].row * D, items[s].row * D + D)))
  let assign = new Int32Array(items.length).fill(-1)
  for (let iter = 0; iter < 25; iter++) {
    let moved = 0
    for (let i = 0; i < items.length; i++) {
      const base = items[i].row * D
      let best = 0, bestS = -Infinity
      for (let c = 0; c < k; c++) { let s = 0; const v = cents[c]; for (let d = 0; d < D; d++) s += matrix.data[base + d] * v[d]; if (s > bestS) { bestS = s; best = c } }
      if (assign[i] !== best) { assign[i] = best; moved++ }
    }
    const next = []
    for (let c = 0; c < k; c++) {
      const v = new Float32Array(D); let n = 0
      for (let i = 0; i < items.length; i++) if (assign[i] === c) { const base = items[i].row * D; for (let d = 0; d < D; d++) v[d] += matrix.data[base + d] * items[i].weight; n++ }
      if (n < 5 || !normalise(v)) return null
      next.push(v)
    }
    cents = next
    if (moved === 0) break
  }
  const weights = cents.map((_, c) => items.reduce((s, it, i) => s + (assign[i] === c ? it.weight : 0), 0))
  return { cents, weights, sizes: cents.map((_, c) => assign.filter((a) => a === c).length) }
}

function zscore(arr, pool) {
  let m = 0; for (const i of pool) m += arr[i]; m /= pool.length
  let v = 0; for (const i of pool) v += (arr[i] - m) ** 2; const s = Math.sqrt(v / pool.length) || 1
  const out = new Float64Array(L); for (const i of pool) out[i] = (arr[i] - m) / s; return out
}

const rows = []
const tmp = new Float64Array(L)
for (const u of users) {
  const hist = (await query(histSql, [u.id])).rows.map((r) => ({
    itemId: r.item, lastPlayedAt: r.last_played_at, playCount: Number(r.play_count) || 0, isFavorite: !!r.is_favorite,
    played: !!r.played, anyPlayed: !!r.any_played, progress: r.progress == null ? null : Math.min(Number(r.progress), 1),
    rating: r.rating == null ? null : Number(r.rating), firstSeen: r.first_seen,
  }))
  const split = splitHoldout(hist, HOLDOUT)
  if (!qualifies(split) || split.train.length < 10) continue
  const now = Math.max(...split.train.map((r) => r.lastPlayedAt?.getTime() ?? 0)) || Date.now()
  const playedTimes = split.train.filter((r) => (mediaType === 'movie' ? r.played : r.anyPlayed) && r.lastPlayedAt).map((r) => r.lastPlayedAt.getTime()).sort((a, b) => a - b)
  const playedAfter = new Map()
  for (const r of split.train) {
    if (!r.lastPlayedAt) continue
    const t = r.lastPlayedAt.getTime(); let lo = 0, hi = playedTimes.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (playedTimes[mid] <= t) lo = mid + 1; else hi = mid }
    playedAfter.set(r.itemId, playedTimes.length - lo)
  }
  const weighted = split.train.map((r) => ({ itemId: r.itemId, weight: engagement(r, now, playedAfter), row: rowOf(r.itemId) }))
    .filter((x) => x.weight > 0 && x.row !== undefined).sort((a, b) => b.weight - a.weight)
  if (weighted.length < 10) continue
  const trainIds = new Set(split.train.map((r) => r.itemId))
  const pool = []
  for (let i = 0; i < L; i++) if (!trainIds.has(matrix.ids[i])) pool.push(i)

  const gc = new Map()
  for (const r of split.train) { const f = facts.get(r.itemId); if (!f || !(r.played || (r.progress ?? 0) > 0.5)) continue; for (const g of f.genres || []) gc.set(g, (gc.get(g) || 0) + 1) }
  const fam = buildGenreFamiliarity(gc)
  const nov = new Float64Array(L)
  for (const i of pool) nov[i] = calculateGenreNoveltyScore(facts.get(matrix.ids[i])?.genres || [], fam)
  const ew = effectiveBlendWeights(W, spreadOf(pool.map((i) => nov[i])))

  // Similarity variants.
  const sim = {}
  const centroid = weightedCentroid(matrix, weighted)
  sim.centroid = new Float64Array(L); scoreAll(matrix, centroid, sim.centroid)
  const input = weighted.slice(0, CLUSTER_INPUT)
  const clusterInfo = {}
  for (const k of [2, 3]) {
    const res = kmeans(input, k)
    if (!res) continue
    const out = new Float64Array(L).fill(-Infinity)
    for (const c of res.cents) { scoreAll(matrix, c, tmp); for (let i = 0; i < L; i++) if (tmp[i] > out[i]) out[i] = tmp[i] }
    sim[`k${k}`] = out
    const tw = res.weights.reduce((a, b) => a + b, 0)
    clusterInfo[`k${k}`] = res.sizes.map((s, c) => `${s}/${(res.weights[c] / tw).toFixed(2)}`).join(' ')
  }
  // Item-based: the heaviest 500 rows, max cosine and top-3 mean among the 150.
  const knnRows = weighted.slice(0, 500)
  const best150 = new Float64Array(L).fill(-Infinity), best500 = new Float64Array(L).fill(-Infinity)
  const t1 = new Float64Array(L).fill(-Infinity), t2 = new Float64Array(L).fill(-Infinity), t3 = new Float64Array(L).fill(-Infinity)
  knnRows.forEach((it, j) => {
    const q = matrix.data.subarray(it.row * D, it.row * D + D)
    scoreAll(matrix, q, tmp)
    for (const i of pool) {
      const s = tmp[i]
      if (s > best500[i]) best500[i] = s
      if (j < CLUSTER_INPUT) {
        if (s > best150[i]) best150[i] = s
        if (s > t1[i]) { t3[i] = t2[i]; t2[i] = t1[i]; t1[i] = s } else if (s > t2[i]) { t3[i] = t2[i]; t2[i] = s } else if (s > t3[i]) t3[i] = s
      }
    }
  })
  sim.knn150 = best150
  sim.knn500 = best500
  sim.knnTop3 = new Float64Array(L); for (const i of pool) sim.knnTop3[i] = (t1[i] + t2[i] + (t3[i] > -Infinity ? t3[i] : t2[i])) / 3
  const zc = zscore(sim.centroid, pool), zk = zscore(best150, pool)
  sim.hybrid = new Float64Array(L); for (const i of pool) sim.hybrid[i] = 0.5 * zc[i] + 0.5 * zk[i]

  const testSet = new Set(split.test.map((t) => t.itemId))
  const result = { user: u.username, enabled: u.is_enabled, train: split.train.length, used: weighted.length, clusters: clusterInfo }
  for (const [name, s] of Object.entries(sim)) {
    const scale = buildSimilarityScale(pool.map((i) => s[i]))
    for (const mode of ['alone', 'blend']) {
      const sc = new Float64Array(L)
      for (const i of pool) sc[i] = mode === 'alone' ? s[i] : calculateBaseScore(normalizeSimilarity(s[i], scale), nov[i], rat[i], ew)
      const order = [...pool].sort((a, b) => sc[b] - sc[a])
      const ranks = new Map(order.map((i, p) => [matrix.ids[i], p + 1]))
      const m = scoreUser(u.id, split.test, ranks, order.length, [TOPN, 100, 500])
      const top = order.slice(0, TOPN)
      result[`${mode}:${name}`] = {
        mp: +m.medianPercentile.toFixed(3), rTop: +m.recall[TOPN].toFixed(3), r100: +m.recall[100].toFixed(3), r500: +m.recall[500].toFixed(3),
        nTop: +m.ndcg[TOPN].toFixed(3), hits: top.filter((i) => testSet.has(matrix.ids[i])).length,
        top: top.map((i) => matrix.ids[i]),
      }
    }
  }
  rows.push(result)
  console.error(u.username, split.train.length, new Date().toISOString())
}
// Overlap of each variant's blended top list with the centroid's, per viewer.
for (const r of rows) for (const k of Object.keys(r)) {
  if (!k.startsWith('blend:') || k === 'blend:centroid') continue
  const base = new Set(r['blend:centroid'].top)
  r[k].sameAsCentroid = r[k].top.filter((id) => base.has(id)).length
}
for (const r of rows) for (const k of Object.keys(r)) if (r[k]?.top) delete r[k].top
const { writeFileSync } = await import('node:fs')
writeFileSync(process.argv[3] || `/tmp/h6-${mediaType}.json`, JSON.stringify({ mediaType, weights: W, pool: L, rows }))
console.error('done', new Date().toISOString())
process.exit(0)
