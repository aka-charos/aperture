// Read-only: how much the dispersion nudge (the removed getSmartDiversityWeight's
// x0.7 / x1.2) changes each enabled viewer's ranked picks. Re-runs the app's MMR
// selector (dist selectWithMmr) over the newest completed run's stored pool,
// once at the admin's diversity weight and once at the weight the nudge gives
// that viewer's stored dispersion, and compares the two lists, plus a run at
// weight 0 (pure score order). Also checks the replica reproduces the stored
// ranked picks at the nudged weight.
//
// Movie vectors are read by this script's own parse by default. Until F-207
// the app's getMovieEmbeddings stripped brackets with /[[]]/g (matches only
// "[]"), so its first and last numbers parsed as NaN and every movie vector
// was dropped; an image built after F-207 parses them correctly. Pass
// "shipped" as the third argument to use the loader of the image it runs in
// instead: on an image from before F-207 that reproduces the broken movie
// diversity, on a newer one it should match the default.
//   node diversityNudge.mjs <movie|series> [out.json] [shipped]
import { query } from '/app/packages/core/dist/lib/db.js'
import { selectWithMmr, similarityFromEmbeddings, shortlistIds } from '/app/packages/core/dist/recommender/shared/mmr.js'
import { getMovieEmbeddings } from '/app/packages/core/dist/recommender/movies/embeddings.js'
import { getSeriesEmbeddings } from '/app/packages/core/dist/recommender/series/embeddings.js'
import { getFunctionConfig, getActiveEmbeddingTableName } from '/app/packages/core/dist/lib/ai-provider.js'
import { embeddingSetId } from '/app/packages/core/dist/lib/embeddingIdentity.js'

// The nudge as it shipped until 2026-11-25 (lib/userAlgorithmSettings.ts),
// copied here when it was removed (F-208) so this measurement can still be re-run.
function adjustDiversityWeightForDispersion(baseWeight, dispersion) {
  const clamp = (w) => Math.max(0, Math.min(1, w))
  if (!Number.isFinite(dispersion) || dispersion <= 0 || dispersion >= 1) return clamp(baseWeight)
  if (dispersion < 0.3) return clamp(baseWeight * 0.7)
  if (dispersion > 0.6) return clamp(baseWeight * 1.2)
  return clamp(baseWeight)
}

const mediaType = process.argv[2] || 'movie'
const idCol = mediaType === 'movie' ? 'movie_id' : 'series_id'
const table = mediaType === 'movie' ? 'movies' : 'series'
async function movieEmbeddingsParsed(ids) {
  const model = embeddingSetId(await getFunctionConfig('embeddings'))
  const table = await getActiveEmbeddingTableName('embeddings')
  const rows = (await query(`SELECT movie_id, embedding::text AS e FROM ${table} WHERE movie_id = ANY($1) AND model = $2`, [ids, model])).rows
  return new Map(rows.map((r) => [r.movie_id, r.e.replace(/[[\]]/g, '').split(',').map(Number)]))
}
const shipped = process.argv[4] === 'shipped'
const embeddingsOf = mediaType === 'movie' ? (shipped ? getMovieEmbeddings : movieEmbeddingsParsed) : getSeriesEmbeddings

const base = Number((await query(`SELECT ${mediaType}_diversity_weight AS w FROM recommendation_config`)).rows[0].w)

const runs = (await query(`
  SELECT DISTINCT ON (r.user_id) r.id, r.user_id, u.username, up.settings->'algorithmSettings' AS algo,
         (SELECT c.dispersion FROM user_taste_clusters c WHERE c.user_id = r.user_id AND c.media_type = $1 ORDER BY c.cluster_index LIMIT 1) AS dispersion
  FROM recommendation_runs r
  JOIN users u ON u.id = r.user_id AND u.is_enabled AND NOT u.provider_disabled
  LEFT JOIN user_preferences up ON up.user_id = r.user_id
  WHERE r.status = 'completed' AND r.channel_id IS NULL AND r.media_type = $1
  ORDER BY r.user_id, r.created_at DESC`, [mediaType])).rows

const rows = []
for (const run of runs) {
  const custom = run.algo?.enabled ? run.algo?.[mediaType]?.diversityWeight : undefined
  const dispersion = run.dispersion == null ? null : Number(run.dispersion)
  const nudged = custom !== undefined ? Number(custom) : dispersion == null ? base : adjustDiversityWeightForDispersion(base, dispersion)
  const cands = (await query(`
    SELECT rc.${idCol} AS id, rc.final_score, rc.is_selected, rc.score_breakdown, t.title, t.year
    FROM recommendation_candidates rc JOIN ${table} t ON t.id = rc.${idCol}
    WHERE rc.run_id = $1 AND rc.final_score IS NOT NULL`, [run.id])).rows.map((r) => ({
      id: r.id, title: r.title, year: r.year, finalScore: Number(r.final_score), sel: r.is_selected, bd: r.score_breakdown || {},
    }))
  const slot = (c) => c.bd.twinMatch || c.bd.interestMatch || c.bd.acclaimedMatch
  const storedRanked = cands.filter((c) => c.sel && !slot(c))
  // Slot picks were chosen outside the selector; leave them out of its pool.
  const pool = cands.filter((c) => !(c.sel && slot(c)))
  const count = storedRanked.length
  if (count === 0) continue
  const emb = await embeddingsOf(shortlistIds(pool, count))
  const sim = similarityFromEmbeddings(emb)
  const pick = (w) => selectWithMmr(pool, count, w, sim).selected.map((c) => c.id)
  const atZero = pick(0), atBase = pick(base), atNudged = pick(nudged)
  const stored = new Set(storedRanked.map((c) => c.id))
  const setBase = new Set(atBase), setZero = new Set(atZero)
  const redundancy = (ids) => { let s = 0, n = 0; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { s += sim(ids[i], ids[j]); n++ } return n ? s / n : 0 }
  rows.push({
    user: run.username, dispersion, custom: custom ?? null, base, nudged: +nudged.toFixed(4), count,
    reproduced: atNudged.filter((id) => stored.has(id)).length,
    differ: atNudged.filter((id) => !setBase.has(id)).length,
    baseVsZero: atBase.filter((id) => !setZero.has(id)).length,
    vectors: emb.size,
    redundancyZero: +redundancy(atZero).toFixed(4),
    redundancyBase: +redundancy(atBase).toFixed(4), redundancyNudged: +redundancy(atNudged).toFixed(4),
  })
  console.error(run.username, rows.at(-1).differ, '/', count)
}
const { writeFileSync } = await import('node:fs')
writeFileSync(process.argv[3] || `/tmp/dn-${mediaType}.json`, JSON.stringify({ mediaType, base, rows }, null, 1))
console.error('done')
process.exit(0)
