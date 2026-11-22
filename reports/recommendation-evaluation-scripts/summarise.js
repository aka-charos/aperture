// Summarise a holdout3/4/5 result file: per-viewer table and macro averages.
const fs = require('fs')
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const rows = j.rows
const keys = Object.keys(rows[0]).filter((k) => typeof rows[0][k] === 'object')
console.log(j.mediaType, 'weights', JSON.stringify(j.weights), 'pool', j.pool, 'viewers', rows.length, 'enabled', rows.filter((r) => r.enabled).length)
const agg = {}
for (const k of keys) {
  const a = rows.map((r) => r[k]).filter(Boolean)
  const med = (xs) => { const s = [...xs].sort((x, y) => x - y); return s[s.length >> 1] }
  agg[k] = {
    medMp: med(a.map((x) => x.mp)), meanMp: +(a.reduce((s, x) => s + x.mp, 0) / a.length).toFixed(3),
    hitsTop: a.reduce((s, x) => s + x.hits, 0), rTop: +(a.reduce((s, x) => s + x.rTop, 0) / a.length).toFixed(3),
    r100: +(a.reduce((s, x) => s + x.r100, 0) / a.length).toFixed(3), r500: +(a.reduce((s, x) => s + x.r500, 0) / a.length).toFixed(3),
    nTop: +(a.reduce((s, x) => s + x.nTop, 0) / a.length).toFixed(3), topRating: +(a.reduce((s, x) => s + x.topRating, 0) / a.length).toFixed(3),
    topDir: +(a.reduce((s, x) => s + x.topDir, 0) / a.length).toFixed(1),
    // holdout5 only: titles the rule as built ties to a proven director/creator
    ...(a[0].topBuilt != null ? { topBuilt: +(a.reduce((s, x) => s + x.topBuilt, 0) / a.length).toFixed(1) } : {}),
    converge: j.convergence[k],
  }
}
console.table(agg)
const base = process.argv[3] || 'shipped'
for (const k of keys) {
  if (k === base) continue
  let better = 0, worse = 0, tie = 0, hb = 0, hw = 0
  for (const r of rows) {
    if (!r[k] || !r[base]) continue
    const d = r[k].mp - r[base].mp
    if (d > 0.005) better++; else if (d < -0.005) worse++; else tie++
    if (r[k].hits > r[base].hits) hb++; else if (r[k].hits < r[base].hits) hw++
  }
  console.log(`${k} vs ${base}: median-percentile better ${better} / worse ${worse} / tie ${tie}; hits better ${hb} / worse ${hw}`)
}
if (process.argv[4] === 'rows') for (const r of rows) console.log(r.user, r.enabled ? '' : '(disabled)', 'train', r.train, 'bookmarks', r.bookmarkShare, keys.map((k) => `${k}:${r[k]?.mp}/${r[k]?.hits}`).join(' '))
