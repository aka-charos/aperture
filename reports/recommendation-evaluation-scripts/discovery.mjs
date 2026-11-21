// Read-only: how each enabled viewer's stored discovery list is decided.
import { query } from '/app/packages/core/dist/lib/db.js'
const std = (a) => { if (!a.length) return 0; const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length) }
const W = { sim: 0.6, pop: 0.4, rec: 0.2, src: 0.1 }; const T = W.sim + W.pop + W.rec + W.src
const groups = (await query(`SELECT dc.user_id, u.username, dc.media_type, count(*) n, max(dc.created_at)::date d
  FROM discovery_candidates dc JOIN users u ON u.id=dc.user_id WHERE u.is_enabled GROUP BY 1,2,3 ORDER BY 3,2`)).rows
const out = []
const titleCount = new Map()
for (const g of groups) {
  const rows = (await query(`SELECT title, release_year, final_score::float8 f, similarity_score::float8 s, popularity_score::float8 p, recency_score::float8 r, source_score::float8 src, source, vote_average::float8 va, vote_count, score_breakdown bd, is_personalized
    FROM discovery_candidates WHERE user_id=$1 AND media_type=$2 ORDER BY final_score DESC`, [g.user_id, g.media_type])).rows
  const top = rows.slice(0, 20)
  for (const r of top) titleCount.set(`${g.media_type}:${r.title} (${r.release_year})`, (titleCount.get(`${g.media_type}:${r.title} (${r.release_year})`) || 0) + 1)
  const noVec = rows.filter((r) => r.bd?.similarityRaw == null).length
  const topSim = [...rows].sort((a, b) => b.s - a.s).slice(0, 20)
  const simOverlap = top.filter((r) => topSim.includes(r)).length
  const byNoPop = [...rows].sort((a, b) => (W.sim * b.s + W.rec * b.r + W.src * b.src) - (W.sim * a.s + W.rec * a.r + W.src * a.src)).slice(0, 20)
  out.push({ user: g.username, type: g.media_type, date: g.d, n: rows.length, noVector: noVec,
    top20contribStd: `sim ${std(top.map((r) => W.sim / T * r.s)).toFixed(3)} pop ${std(top.map((r) => W.pop / T * r.p)).toFixed(3)} rec ${std(top.map((r) => W.rec / T * r.r)).toFixed(3)} src ${std(top.map((r) => W.src / T * r.src)).toFixed(3)}`,
    top20MeanSim: (top.reduce((s, r) => s + r.s, 0) / 20).toFixed(2), top20MeanPop: (top.reduce((s, r) => s + r.p, 0) / 20).toFixed(2),
    top20inTopSim20: simOverlap, keepIfNoPopularity: top.filter((r) => byNoPop.includes(r)).length,
    sources: Object.entries(top.reduce((m, r) => (m[r.source] = (m[r.source] || 0) + 1, m), {})).map(([k, v]) => `${k}:${v}`).join(' '),
    top5: top.slice(0, 5).map((r) => `${r.title} (${r.release_year}) s${r.s?.toFixed(2)} p${r.p?.toFixed(2)}`).join('; ') })
}
for (const o of out) console.log(JSON.stringify(o))
console.log('shared across viewers (top-20):', [...titleCount.entries()].filter(([, c]) => c >= 4).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([t, c]) => `${t} x${c}`).join('; '))
process.exit(0)
