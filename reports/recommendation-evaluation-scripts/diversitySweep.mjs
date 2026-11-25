// Read-only holdout: does MMR diversity help or cost picks, now that movie
// vectors reach it (F-207)? Per viewer, the 20 most recent engaged titles are
// hidden, the shipped blend ranks the rest of the library (one centroid, F-201
// weights, movie novelty 0), and the shipped selector (selectWithMmr) picks the
// list at a sweep of diversity weights, redundancy measured on the RAW item
// vectors as production does (getMovieEmbeddings / getSeriesEmbeddings read the
// raw column). Reports hidden titles in the selected list and its mean pairwise
// similarity, per weight.
//   node diversitySweep.mjs <movie|series> [out.json]
import { selectWithMmr } from '/app/packages/core/dist/recommender/shared/mmr.js'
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

const raw = await loadLibraryMatrix(mediaType)
const matrix = meanCenter(raw)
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

const base = Number(cfg[`${mediaType}_diversity_weight`])
const WEIGHTS = [...new Set([0, +(base * 0.7).toFixed(4), base, +(base * 1.2).toFixed(4), 0.2, 0.3, 0.5])].sort((a, b) => a - b)
// Raw rows for redundancy; `matrix` (centred) for the taste term, as in holdout6.
const rawData = raw.data
function rawSim(a, b) { const ra = matrix.index.get(a) * D, rb = matrix.index.get(b) * D; let s = 0; for (let d = 0; d < D; d++) s += rawData[ra + d] * rawData[rb + d]; return s }

const rows = []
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
  const cs = new Float64Array(L); scoreAll(matrix, weightedCentroid(matrix, weighted), cs)
  const scale = buildSimilarityScale(pool.map((i) => cs[i]))
  const candidates = pool.map((i) => ({
    // A unique title: the selector skips a candidate whose title|year matches a pick.
    id: matrix.ids[i], title: matrix.ids[i], year: null,
    finalScore: calculateBaseScore(normalizeSimilarity(cs[i], scale), nov[i], rat[i], ew),
  }))
  const testSet = new Set(split.test.map((t) => t.itemId))
  const result = { user: u.username, train: split.train.length }
  let zeroIds = null
  for (const w of WEIGHTS) {
    const ids = selectWithMmr(candidates, TOPN, w, rawSim).selected.map((c) => c.id)
    if (w === 0) zeroIds = new Set(ids)
    let s = 0, n = 0
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { s += rawSim(ids[i], ids[j]); n++ }
    result[`w${w}`] = { hits: ids.filter((id) => testSet.has(id)).length, redundancy: +(s / n).toFixed(4), changed: ids.filter((id) => !zeroIds.has(id)).length }
  }
  rows.push(result)
  console.error(u.username, WEIGHTS.map((w) => result[`w${w}`].hits).join(' '), new Date().toISOString())
}

const summary = WEIGHTS.map((w) => {
  const k = `w${w}`
  const better = rows.filter((r) => r[k].hits > r.w0.hits).length, worse = rows.filter((r) => r[k].hits < r.w0.hits).length
  return { weight: w, hits: rows.reduce((a, r) => a + r[k].hits, 0), redundancy: +(rows.reduce((a, r) => a + r[k].redundancy, 0) / rows.length).toFixed(4),
    changedPerList: +(rows.reduce((a, r) => a + r[k].changed, 0) / rows.length).toFixed(2), better, worse }
})
console.error(JSON.stringify({ mediaType, viewers: rows.length, topN: TOPN, base, summary }, null, 1))
const { writeFileSync } = await import('node:fs')
writeFileSync(process.argv[3] || `/tmp/ds-${mediaType}.json`, JSON.stringify({ mediaType, base, topN: TOPN, weights: WEIGHTS, summary, rows }))
process.exit(0)
