// Read-only: re-rank each enabled viewer's newest stored run with one term
// removed, using the stored components and the run's own effective weights.
import { query } from '/app/packages/core/dist/lib/db.js'
const mediaType = process.argv[2] || 'movie'
const idCol = mediaType === 'movie' ? 'movie_id' : 'series_id'
const table = mediaType === 'movie' ? 'movies' : 'series'
const N = mediaType === 'movie' ? 25 : 12
const runs = (await query(`
  SELECT DISTINCT ON (r.user_id) r.id, u.username, r.similarity_weight sw, r.novelty_weight nw, r.rating_weight rw
  FROM recommendation_runs r JOIN users u ON u.id=r.user_id
  WHERE u.is_enabled AND r.status='completed' AND r.channel_id IS NULL AND r.media_type=$1 AND r.similarity_weight IS NOT NULL
  ORDER BY r.user_id, r.created_at DESC`, [mediaType])).rows
const summary = []
const examples = { rating: new Map(), novelty: new Map() }
for (const run of runs) {
  const rows = (await query(`SELECT rc.${idCol} id, t.title, t.year, rc.normalized_similarity ns, rc.novelty_score nv, rc.rating_score rt, rc.base_score b, rc.final_score f, rc.similarity_score s
    FROM recommendation_candidates rc JOIN ${table} t ON t.id=rc.${idCol} WHERE rc.run_id=$1`, [run.id])).rows
    .map((r) => ({ ...r, ns: +r.ns, nv: +r.nv, rt: +r.rt, b: r.b == null ? null : +r.b, f: +r.f, s: +r.s }))
  const sw = +run.sw, nw = +run.nw, rw = +run.rw
  const blend = (r, a, c, d) => (a * r.ns + c * r.nv + d * r.rt) / (a + c + d)
  // keep the preference nudge as the stored delta, applied to the new base
  const nudged = (r, base) => (r.b == null ? base : base + (r.f - r.b))
  const top = (fn) => new Set([...rows].sort((x, y) => fn(y) - fn(x)).slice(0, N).map((r) => r.id))
  const shipped = top((r) => r.f)
  const noRating = top((r) => nudged(r, blend(r, sw, nw, 0)))
  const noNovelty = top((r) => nudged(r, blend(r, sw, 0, rw)))
  const simOnly = top((r) => r.s)
  const noNudge = top((r) => (r.b ?? r.f))
  const ov = (a) => [...shipped].filter((x) => a.has(x)).length
  summary.push({ user: run.username, keepIfNoRating: ov(noRating), keepIfNoNovelty: ov(noNovelty), keepIfNoNudge: ov(noNudge), overlapSimOnly: ov(simOnly) })
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const id of shipped) if (!noRating.has(id)) examples.rating.set(byId.get(id).title, (examples.rating.get(byId.get(id).title) || 0) + 1)
  for (const id of shipped) if (!noNovelty.has(id)) examples.novelty.set(byId.get(id).title, (examples.novelty.get(byId.get(id).title) || 0) + 1)
}
console.table(summary)
const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([t, c]) => `${t} x${c}`).join('; ')
console.log('brought in by rating:', top(examples.rating))
console.log('brought in by novelty:', top(examples.novelty))
process.exit(0)
