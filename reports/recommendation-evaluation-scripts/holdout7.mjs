// Read-only holdout, second pass on clustering. holdout6.mjs showed forced
// clusters merged by MAX similarity (what the multi-cluster path does) lose to
// one centroid. This tests whether the merge rule or the answer key was at fault:
//   max        - the pipeline's merge, cluster weight ignored (holdout6's k2/k3)
//   w05 / w10  - max over clusters of z(similarity) + beta * ln(weight / maxWeight)
//   lse        - ln sum_c weight_c * exp(z_c), a smooth weighted merge
//   quota      - the final ranking interleaved from each cluster's own blended
//                ranking, D'Hondt by cluster weight (shares of the list)
// each through the shipped blend (movies novelty 0), against two answer keys:
//   recent     - the 20 most recent engaged titles (the module's split)
//   spread     - 20 engaged titles drawn evenly across the whole history; every
//                title played within 3 days of one of them leaves training (and
//                stays in the pool, unscored), so a binge cannot be found by
//                near-duplicate lookup. Side tastes, which clusters exist for,
//                are no longer penalised for being older.
// Weights are the F-201 rules; clusters are k-means over the 150 heaviest titles.
import { query } from '/app/packages/core/dist/lib/db.js'
import { loadLibraryMatrix, meanCenter, weightedCentroid, scoreAll } from '/app/packages/core/dist/evaluation/embeddingMatrix.js'
import { splitHoldout, qualifies, gradeRelevance } from '/app/packages/core/dist/evaluation/holdout.js'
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

function spreadSplit(hist) {
  const ordered = [...hist].sort((a, b) => (b.lastPlayedAt?.getTime() ?? 0) - (a.lastPlayedAt?.getTime() ?? 0) || (a.itemId < b.itemId ? -1 : 1))
  const engaged = ordered.map((r) => ({ r, rel: gradeRelevance(r) })).filter((x) => x.rel > 0 && x.r.lastPlayedAt)
  if (engaged.length < HOLDOUT * 3) return null
  const picked = []
  for (let j = 0; j < HOLDOUT; j++) picked.push(engaged[Math.floor(((j + 0.5) * engaged.length) / HOLDOUT)])
  const testIds = new Set(picked.map((x) => x.r.itemId))
  const times = picked.map((x) => x.r.lastPlayedAt.getTime())
  const near = (r) => !!r.lastPlayedAt && times.some((t) => Math.abs(t - r.lastPlayedAt.getTime()) <= 3 * 864e5)
  const train = ordered.filter((r) => !testIds.has(r.itemId) && !near(r))
  return { train, test: picked.map((x) => ({ itemId: x.r.itemId, relevance: x.rel })), ignored: [] }
}

function evaluate(u, split) {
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
  if (weighted.length < 10) return null
  const trainIds = new Set(split.train.map((r) => r.itemId))
  const pool = []
  for (let i = 0; i < L; i++) if (!trainIds.has(matrix.ids[i])) pool.push(i)
  const gc = new Map()
  for (const r of split.train) { const f = facts.get(r.itemId); if (!f || !(r.played || (r.progress ?? 0) > 0.5)) continue; for (const g of f.genres || []) gc.set(g, (gc.get(g) || 0) + 1) }
  const fam = buildGenreFamiliarity(gc)
  const nov = new Float64Array(L)
  for (const i of pool) nov[i] = calculateGenreNoveltyScore(facts.get(matrix.ids[i])?.genres || [], fam)
  const ew = effectiveBlendWeights(W, spreadOf(pool.map((i) => nov[i])))
  const blendOf = (s) => {
    const scale = buildSimilarityScale(pool.map((i) => s[i]))
    const out = new Float64Array(L)
    for (const i of pool) out[i] = calculateBaseScore(normalizeSimilarity(s[i], scale), nov[i], rat[i], ew)
    return out
  }
  const sortPool = (sc) => [...pool].sort((a, b) => sc[b] - sc[a])
  const orders = {}
  const cs = new Float64Array(L); scoreAll(matrix, weightedCentroid(matrix, weighted), cs)
  orders.centroid = sortPool(blendOf(cs))
  const clusterInfo = {}
  for (const k of [2, 3]) {
    const res = kmeans(weighted.slice(0, CLUSTER_INPUT), k)
    if (!res) continue
    const tw = res.weights.reduce((a, b) => a + b, 0)
    const w = res.weights.map((x) => x / tw), wmax = Math.max(...w)
    clusterInfo[`k${k}`] = res.sizes.map((s, c) => `${s}/${w[c].toFixed(2)}`).join(' ')
    const per = res.cents.map((c) => { const s = new Float64Array(L); scoreAll(matrix, c, s); return s })
    const z = per.map((s) => zscore(s, pool))
    const max = new Float64Array(L).fill(-Infinity), w05 = new Float64Array(L).fill(-Infinity)
    const w10 = new Float64Array(L).fill(-Infinity), lse = new Float64Array(L)
    for (const i of pool) {
      let e = 0
      for (let c = 0; c < k; c++) {
        if (per[c][i] > max[i]) max[i] = per[c][i]
        const lw = Math.log(w[c] / wmax)
        if (z[c][i] + 0.5 * lw > w05[i]) w05[i] = z[c][i] + 0.5 * lw
        if (z[c][i] + lw > w10[i]) w10[i] = z[c][i] + lw
        e += w[c] * Math.exp(z[c][i])
      }
      lse[i] = Math.log(e)
    }
    orders[`k${k}max`] = sortPool(blendOf(max))
    orders[`k${k}w05`] = sortPool(blendOf(w05))
    orders[`k${k}w10`] = sortPool(blendOf(w10))
    orders[`k${k}lse`] = sortPool(blendOf(lse))
    // Quota: each cluster's own blended ranking, interleaved D'Hondt by weight.
    const lists = per.map((s) => sortPool(blendOf(s)))
    const taken = new Array(k).fill(0), pos = new Array(k).fill(0), seen = new Set(), out = []
    while (out.length < pool.length) {
      let c = -1, best = -Infinity
      for (let j = 0; j < k; j++) {
        while (pos[j] < lists[j].length && seen.has(lists[j][pos[j]])) pos[j]++
        if (pos[j] >= lists[j].length) continue
        const q = w[j] / (taken[j] + 1)
        if (q > best) { best = q; c = j }
      }
      if (c < 0) break
      const i = lists[c][pos[c]++]; seen.add(i); out.push(i); taken[c]++
    }
    orders[`k${k}quota`] = out
  }
  const testSet = new Set(split.test.map((t) => t.itemId))
  const result = { train: split.train.length, clusters: clusterInfo }
  const base = new Set(orders.centroid.slice(0, TOPN))
  for (const [name, order] of Object.entries(orders)) {
    const ranks = new Map(order.map((i, p) => [matrix.ids[i], p + 1]))
    const m = scoreUser(u.id, split.test, ranks, order.length, [TOPN, 100, 500])
    const top = order.slice(0, TOPN)
    result[name] = {
      mp: +m.medianPercentile.toFixed(3), rTop: +m.recall[TOPN].toFixed(3), r100: +m.recall[100].toFixed(3), r500: +m.recall[500].toFixed(3),
      hits: top.filter((i) => testSet.has(matrix.ids[i])).length, sameAsCentroid: top.filter((i) => base.has(i)).length,
    }
  }
  return result
}

const rows = []
for (const u of users) {
  const hist = (await query(histSql, [u.id])).rows.map((r) => ({
    itemId: r.item, lastPlayedAt: r.last_played_at, playCount: Number(r.play_count) || 0, isFavorite: !!r.is_favorite,
    played: !!r.played, anyPlayed: !!r.any_played, progress: r.progress == null ? null : Math.min(Number(r.progress), 1),
    rating: r.rating == null ? null : Number(r.rating), firstSeen: r.first_seen,
  }))
  const row = { user: u.username }
  const recent = splitHoldout(hist, HOLDOUT)
  if (qualifies(recent) && recent.train.length >= 10) row.recent = evaluate(u, recent)
  const spread = spreadSplit(hist)
  if (spread && qualifies(spread) && spread.train.length >= 10) row.spread = evaluate(u, spread)
  if (row.recent || row.spread) rows.push(row)
  console.error(u.username, row.recent?.train, row.spread?.train, new Date().toISOString())
}
const { writeFileSync } = await import('node:fs')
writeFileSync(process.argv[3] || `/tmp/h7-${mediaType}.json`, JSON.stringify({ mediaType, weights: W, pool: L, rows }))
console.error('done', new Date().toISOString())
process.exit(0)
