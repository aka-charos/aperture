// Read-only: analyse each viewer's newest completed run, as stored.
import { query, closePool } from '/app/packages/core/dist/lib/db.js'

const mediaType = process.argv[2] || 'movie'
const idCol = mediaType === 'movie' ? 'movie_id' : 'series_id'
const table = mediaType === 'movie' ? 'movies' : 'series'

const runs = (await query(`
  SELECT DISTINCT ON (r.user_id) r.id, r.user_id, u.username, r.created_at, r.similarity_weight, r.novelty_weight, r.rating_weight
  FROM recommendation_runs r JOIN users u ON u.id = r.user_id
  WHERE r.status='completed' AND r.channel_id IS NULL AND r.media_type=$1
  ORDER BY r.user_id, r.created_at DESC`, [mediaType])).rows

const n = (v) => (v == null ? null : Number(v))
const pct = (a, f) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.round(f * (s.length - 1)))] }
const std = (a) => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length) }
const out = []
const picksByUser = new Map()
for (const run of runs) {
  const rows = (await query(`
    SELECT rc.${idCol} AS item, rc.is_selected, rc.selected_rank, rc.final_score, rc.similarity_score, rc.normalized_similarity,
           rc.novelty_score, rc.rating_score, rc.base_score, rc.score_breakdown, t.title, t.year
    FROM recommendation_candidates rc JOIN ${table} t ON t.id = rc.${idCol}
    WHERE rc.run_id = $1`, [run.id])).rows.map((r) => ({
      item: r.item, sel: r.is_selected, srank: r.selected_rank, final: n(r.final_score), sim: n(r.similarity_score),
      nsim: n(r.normalized_similarity), nov: n(r.novelty_score), rat: n(r.rating_score), base: n(r.base_score),
      bd: r.score_breakdown || {}, title: r.title, year: r.year,
    }))
  if (rows.length === 0) continue
  const bySim = [...rows].sort((a, b) => b.sim - a.sim)
  const simRank = new Map(bySim.map((r, i) => [r.item, i + 1]))
  const byFinal = [...rows].sort((a, b) => b.final - a.final)
  const finalRank = new Map(byFinal.map((r, i) => [r.item, i + 1]))
  const picks = rows.filter((r) => r.sel).sort((a, b) => a.srank - b.srank)
  picksByUser.set(run.username, picks.map((p) => p.item))
  const slot = (p) => p.bd.twinMatch ? 'twin' : p.bd.interestMatch ? 'interest' : p.bd.acclaimedMatch ? 'acclaimed' : 'ranked'
  const ranked = picks.filter((p) => slot(p) === 'ranked')
  const sw = n(run.similarity_weight), nw = n(run.novelty_weight), rw = n(run.rating_weight)
  const tot = sw + nw + rw
  // Contribution spread in the top-200 band by final score: which term separates the contenders?
  const band = byFinal.slice(0, 200)
  const contrib = sw ? {
    sim: std(band.map((r) => (sw / tot) * r.nsim)),
    nov: std(band.map((r) => (nw / tot) * r.nov)),
    rat: std(band.map((r) => (rw / tot) * r.rat)),
    nudge: std(band.filter((r) => r.base != null).map((r) => r.final - r.base)),
  } : null
  const top25sim = new Set(bySim.slice(0, 25).map((r) => r.item))
  out.push({
    user: run.username, date: run.created_at.toISOString().slice(0, 10), pool: rows.length,
    picks: picks.length, slots: picks.map(slot).filter((s) => s !== 'ranked').join(',') || '-',
    rankedSimRankMedian: ranked.length ? pct(ranked.map((p) => simRank.get(p.item)), 0.5) : null,
    rankedSimRankMax: ranked.length ? Math.max(...ranked.map((p) => simRank.get(p.item))) : null,
    picksInTop25Sim: picks.filter((p) => top25sim.has(p.item)).length,
    rankedFinalRankMax: ranked.length ? Math.max(...ranked.map((p) => finalRank.get(p.item))) : null,
    picksMeanRating: (picks.reduce((s, p) => s + p.rat, 0) / picks.length).toFixed(3),
    poolMeanRating: (rows.reduce((s, p) => s + p.rat, 0) / rows.length).toFixed(3),
    top25SimMeanRating: (bySim.slice(0, 25).reduce((s, p) => s + p.rat, 0) / 25).toFixed(3),
    band200: contrib && Object.fromEntries(Object.entries(contrib).map(([k, v]) => [k, v.toFixed(4)])),
    topSimTitles: bySim.slice(0, 3).map((r) => `${r.title} (${r.year}) sim=${r.sim} rat=${r.rat}`),
    topPicks: picks.slice(0, 5).map((p) => `${p.title} (${p.year}) simRank=${simRank.get(p.item)} rat=${p.rat} nov=${p.nov}`),
  })
}
console.log(JSON.stringify(out, null, 1))

// Cross-viewer overlap of the picks: rating-driven lists converge.
const count = new Map()
for (const items of picksByUser.values()) for (const i of items) count.set(i, (count.get(i) || 0) + 1)
const titles = new Map((await query(`SELECT id, title, year FROM ${table} WHERE id = ANY($1)`, [[...count.keys()]])).rows.map((r) => [r.id, `${r.title} (${r.year})`]))
const shared = [...count.entries()].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1])
console.log('viewers', picksByUser.size, 'distinct picks', count.size, 'total picks', [...picksByUser.values()].reduce((s, l) => s + l.length, 0))
console.log('titles picked for 3+ viewers:', shared.slice(0, 25).map(([i, c]) => `${titles.get(i)} x${c}`).join('; '))
await closePool?.()
process.exit(0)
