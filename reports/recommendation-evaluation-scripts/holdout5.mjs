// Read-only holdout, second pass on the author term (F-202): the rule exactly as
// built (recommender/shared/authorAffinity.ts, read from the new build copied to
// dist-next) against the additive rule measured first, on the centroid the
// favourite rules now build (F-201). Each viewer's 20 most recent engaged titles
// are the answer key; the author record is the training half only.
import { query } from '/app/packages/core/dist/lib/db.js'
import { loadLibraryMatrix, meanCenter, weightedCentroid, scoreAll } from '/app/packages/core/dist/evaluation/embeddingMatrix.js'
import { splitHoldout, qualifies } from '/app/packages/core/dist/evaluation/holdout.js'
import { scoreUser } from '/app/packages/core/dist/evaluation/metrics.js'
import {
  calculateRatingScore, calculateGenreNoveltyScore, buildGenreFamiliarity, buildSimilarityScale,
  normalizeSimilarity, calculateBaseScore, effectiveBlendWeights, spreadOf,
} from '/app/packages/core/dist/recommender/shared/scoring.js'
import { scoringRating } from '/app/packages/core/dist/ratings/unifiedRating.js'
import { buildAuthorIndex, authorMatchFor, authorLift, SERIES_FINISHED_SHARE } from '/app/packages/core/dist-next/recommender/shared/authorAffinity.js'

const mediaType = process.argv[2] || 'movie'
const HOLDOUT = 20
const table = mediaType === 'movie' ? 'movies' : 'series'
const cfg = (await query(`SELECT * FROM recommendation_config WHERE id = 1`)).rows[0]
const W = { similarityWeight: Number(cfg[`${mediaType}_similarity_weight`]), noveltyWeight: Number(cfg[`${mediaType}_novelty_weight`]), ratingWeight: Number(cfg[`${mediaType}_rating_weight`]) }
const TOPN = mediaType === 'movie' ? 25 : 12

const matrix = meanCenter(await loadLibraryMatrix(mediaType))
console.error('matrix loaded', new Date().toISOString())
const facts = new Map((await query(
  `SELECT id, genres, ${mediaType === 'movie' ? 'directors' : "COALESCE(NULLIF(directors, '{}'), tmdb_creators, '{}') AS directors"},
          community_rating::float8 cr, quality_rating::float8 qr, quality_rating_sources qs, imdb_vote_count::float8 votes FROM ${table} WHERE id = ANY($1)`,
  [matrix.ids])).rows.map((r) => [r.id, r]))
const L = matrix.ids.length
const rat = new Float64Array(L), votes = new Float64Array(L)
for (let i = 0; i < L; i++) {
  const f = facts.get(matrix.ids[i])
  rat[i] = calculateRatingScore(scoringRating(f?.qr ?? null, f?.qs ?? null, f?.cr ?? null))
  votes[i] = f?.votes ?? 0
}
const users = (await query(`SELECT id, username, is_enabled FROM users`)).rows
const histSql = mediaType === 'movie'
  ? `SELECT wh.movie_id item, CASE WHEN wh.approximate_played_at IS NULL THEN wh.last_played_at END last_played_at,
            wh.play_count, wh.is_favorite, wh.played, wh.created_at first_seen,
            CASE WHEN wh.runtime_ticks > 0 THEN wh.playback_position_ticks::numeric / wh.runtime_ticks END progress, ur.rating
       FROM watch_history wh LEFT JOIN user_ratings ur ON ur.user_id = wh.user_id AND ur.movie_id = wh.movie_id
      WHERE wh.user_id = $1 AND wh.movie_id IS NOT NULL`
  : `SELECT e.series_id item, MAX(wh.last_played_at) last_played_at, 1 play_count, ${process.argv[3] === 'showfav' ? 'BOOL_OR(wh.is_favorite) OR EXISTS (SELECT 1 FROM user_watching_series uws WHERE uws.user_id = $1 AND uws.series_id = e.series_id)' : 'BOOL_OR(wh.is_favorite)'} is_favorite,
            BOOL_OR(wh.played) any_played, false played, MIN(wh.created_at) first_seen,
            COUNT(DISTINCT wh.episode_id) FILTER (WHERE wh.played AND e.season_number > 0)::numeric
              / NULLIF((SELECT COUNT(*) FROM episodes e2 WHERE e2.series_id = e.series_id AND e2.season_number > 0), 0) progress,
            MAX(ur.rating) rating
       FROM watch_history wh JOIN episodes e ON e.id = wh.episode_id
       LEFT JOIN user_ratings ur ON ur.user_id = wh.user_id AND ur.series_id = e.series_id
      WHERE wh.user_id = $1 GROUP BY e.series_id`

// Production's calculateEngagementWeight, with `now` at the train cutoff, and
// production's population (played OR favourite). `bookmark` changes only the
// weight of a favourited title never played.
// Proposed rules (2026-11-20 discussion):
// - a bookmark (favourite never played) weighs 0.85, no favourite bonus, decayed
//   from when the row first appeared (watch_history.created_at);
// - a watched favourite gets x1.5 only when it is still a favourite after the
//   viewer moved on: 20+ other titles played since it, or 90+ days since, or
//   played more than once. Otherwise it counts as an ordinary watch.
const FAV_TITLES_AFTER = 20, FAV_DAYS_AFTER = 90, BOOKMARK_WEIGHT = 0.85
const recency = (days) => Math.max(0.25, Math.pow(0.5, days / 180))
function engagement(rec, now, kind, playedAfter) {
  const tasteRow = mediaType === 'movie' ? (rec.played || rec.isFavorite) : (rec.anyPlayed || rec.isFavorite)
  if (!tasteRow) return 0
  const isBookmark = mediaType === 'movie' && rec.isFavorite && !rec.played
  if (isBookmark && kind === 'exclude') return 0
  const newBookmark = kind === 'bm085' || kind === 'both'
  const newFavRule = kind === 'favrule' || kind === 'both'
  if (isBookmark && newBookmark) {
    let w = BOOKMARK_WEIGHT
    if (rec.rating != null) { if (rec.rating <= 3) return 0; w *= 0.5 + (rec.rating / 10) * 0.75 }
    const seen = rec.firstSeen ? rec.firstSeen.getTime() : null
    if (seen != null) w *= recency(Math.max(0, (now - seen) / 864e5))
    return w
  }
  let w = 1
  if (mediaType === 'movie') w *= 1 + Math.log10(Math.max(rec.playCount, 1)) * 0.5
  else { const c = rec.progress; w *= c == null ? 1 : c > 0.9 ? 1.5 : c > 0.5 ? 1.2 : c >= 0.25 ? 1 : c >= 0.1 ? 0.4 : 0.25 }
  if (rec.isFavorite) {
    if (!newFavRule || isBookmark) w *= 1.5
    else {
      const days = rec.lastPlayedAt ? (now - rec.lastPlayedAt.getTime()) / 864e5 : Infinity
      const qualifies = (playedAfter.get(rec.itemId) ?? 0) >= FAV_TITLES_AFTER || days >= FAV_DAYS_AFTER || rec.playCount > 1
      if (qualifies) w *= 1.5
    }
  }
  if (rec.rating != null) { if (rec.rating <= 3) return 0; w *= 0.5 + (rec.rating / 10) * 0.75 }
  if (rec.lastPlayedAt) w *= recency((now - rec.lastPlayedAt.getTime()) / 864e5)
  else if (isBookmark && kind === 'low') w = 0.3 * 0.25 * 1.5 // relevance of a bookmark (0.3) at the recency floor
  return w
}

const scoreVariants = {
  shipped: W, noNovelty: { ...W, noveltyWeight: 0 },
  measured06: { ...W, dir: 0.06 }, built03: { ...W, author: 0.03 }, built06: { ...W, author: 0.06 }, built10: { ...W, author: 0.1 },
  noNoveltyBuilt06: { ...W, noveltyWeight: 0, author: 0.06 },
}
const altCentroidVariants = { similarity: null, shipped: W, noNoveltyDir06: { ...W, noveltyWeight: 0, dir: 0.06 } }
const rows = []
const topLists = {}
const sims = new Float64Array(L)
for (const u of users) {
  const hist = (await query(histSql, [u.id])).rows.map((r) => ({
    itemId: r.item, lastPlayedAt: r.last_played_at, playCount: Number(r.play_count) || 0, isFavorite: !!r.is_favorite,
    played: !!r.played, anyPlayed: !!r.any_played, progress: r.progress == null ? null : Math.min(Number(r.progress), 1), rating: r.rating == null ? null : Number(r.rating), firstSeen: r.first_seen,
  }))
  const split = splitHoldout(hist, HOLDOUT)
  if (!qualifies(split) || split.train.length < 10) continue
  const now = Math.max(...split.train.map((r) => r.lastPlayedAt?.getTime() ?? 0)) || Date.now()
  // Titles played (within the training half) after each title's own last play.
  const playedTimes = split.train.filter((r) => (mediaType === 'movie' ? r.played : r.anyPlayed) && r.lastPlayedAt).map((r) => r.lastPlayedAt.getTime()).sort((a, b) => a - b)
  const playedAfter = new Map()
  for (const r of split.train) {
    if (!r.lastPlayedAt) continue
    const t = r.lastPlayedAt.getTime(); let lo = 0, hi = playedTimes.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (playedTimes[mid] <= t) lo = mid + 1; else hi = mid }
    playedAfter.set(r.itemId, playedTimes.length - lo)
  }
  const trainIds = new Set(split.train.map((r) => r.itemId))
  const pool = []
  for (let i = 0; i < L; i++) if (!trainIds.has(matrix.ids[i])) pool.push(i)
  const testSet = new Set(split.test.map((t) => t.itemId))
  const gc = new Map(), dirCount = new Map()
  for (const r of split.train) {
    const f = facts.get(r.itemId)
    if (!f || !(r.played || (r.progress ?? 0) > 0.5)) continue
    for (const g of f.genres || []) gc.set(g, (gc.get(g) || 0) + 1)
    if (r.rating != null && r.rating <= 3) continue
    for (const d of f.directors || []) dirCount.set(d, (dirCount.get(d) || 0) + 1)
  }
  const fam = buildGenreFamiliarity(gc)
  const dirAff = new Float64Array(L)
  for (let i = 0; i < L; i++) { let best = 0; for (const d of facts.get(matrix.ids[i])?.directors || []) best = Math.max(best, dirCount.get(d) || 0); dirAff[i] = Math.min(1, best / 3) }
  // The rule as built: played training titles only, ratings deciding.
  const authorIndex = buildAuthorIndex(split.train
    .filter((r) => (mediaType === 'movie' ? r.played : r.anyPlayed))
    .map((r) => ({ id: r.itemId, people: facts.get(r.itemId)?.directors || [], rating: r.rating,
      finished: mediaType === 'movie' ? true : (r.progress ?? 0) >= SERIES_FINISHED_SHARE })))
  const builtAff = new Float64Array(L)
  for (const i of pool) builtAff[i] = authorMatchFor(facts.get(matrix.ids[i])?.directors, authorIndex)?.affinity ?? 0
  const nov = new Float64Array(L)
  for (const i of pool) nov[i] = calculateGenreNoveltyScore(facts.get(matrix.ids[i])?.genres || [], fam)
  const novSpread = spreadOf(pool.map((i) => nov[i]))
  const bookmarkShare = (() => { let b = 0, t = 0; for (const r of split.train) { const w = engagement(r, now, 'prod', playedAfter); t += w; if (mediaType === 'movie' && r.isFavorite && !r.played) b += w } return t ? b / t : 0 })()
  const result = { user: u.username, enabled: u.is_enabled, train: split.train.length, test: split.test.length, bookmarkShare: +bookmarkShare.toFixed(2) }

  for (const centroidKind of mediaType === 'movie' ? ['both'] : ['favrule']) {
    const centroid = weightedCentroid(matrix, split.train.map((r) => ({ itemId: r.itemId, weight: engagement(r, now, centroidKind, playedAfter) })))
    if (!centroid) continue
    scoreAll(matrix, centroid, sims)
    const scale = buildSimilarityScale(pool.map((i) => sims[i]))
    const nsim = new Float64Array(L)
    for (const i of pool) nsim[i] = normalizeSimilarity(sims[i], scale)
    const variants = scoreVariants
    for (const [name, v] of Object.entries(variants)) {
      let score
      if (v === null) score = (i) => sims[i]
      else if (v === 'rating') score = (i) => rat[i]
      else if (v === 'votes') score = (i) => votes[i]
      else {
        const ew = effectiveBlendWeights(v, novSpread); const dw = v.dir || 0; const aw = v.author || 0
        score = (i) => { const b = calculateBaseScore(nsim[i], nov[i], rat[i], ew) + dw * dirAff[i]; return aw ? b + authorLift(b, builtAff[i], aw) : b }
      }
      const sc = new Float64Array(L)
      for (const i of pool) sc[i] = score(i)
      const order = [...pool].sort((a, b) => sc[b] - sc[a])
      const ranks = new Map(order.map((i, p) => [matrix.ids[i], p + 1]))
      const m = scoreUser(u.id, split.test, ranks, order.length, [TOPN, 100, 500])
      const key = name
      const top = order.slice(0, TOPN)
      ;(topLists[key] ||= []).push(top.map((i) => matrix.ids[i]))
      result[key] = { mp: +m.medianPercentile.toFixed(3), rTop: +m.recall[TOPN].toFixed(3), r100: +m.recall[100].toFixed(3), r500: +m.recall[500].toFixed(3),
        nTop: +m.ndcg[TOPN].toFixed(3), hits: top.filter((i) => testSet.has(matrix.ids[i])).length,
        topRating: +(top.reduce((s, i) => s + rat[i], 0) / TOPN).toFixed(3), topDir: top.filter((i) => dirAff[i] > 0).length, topBuilt: top.filter((i) => builtAff[i] > 0).length }
    }
  }
  rows.push(result)
}
// How many other viewers' top lists each title also appears in (convergence).
const convergence = {}
for (const [key, lists] of Object.entries(topLists)) {
  const c = new Map(); for (const l of lists) for (const id of l) c.set(id, (c.get(id) || 0) + 1)
  let s = 0, n = 0; for (const l of lists) for (const id of l) { s += c.get(id) - 1; n++ }
  convergence[key] = +(s / n).toFixed(2)
}
console.error('done', new Date().toISOString())
const { writeFileSync } = await import('node:fs')
writeFileSync(process.argv[4] || `/tmp/h5-${mediaType}.json`, JSON.stringify({ mediaType, weights: W, pool: L, convergence, rows }))
process.exit(0)
