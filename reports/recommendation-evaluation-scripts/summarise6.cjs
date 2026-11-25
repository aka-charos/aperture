// Prints a holdout6.mjs result: per variant, mean metrics, per-viewer better/worse
// against the centroid, and the same split for viewers with 300+ training titles.
const fs = require('node:fs')
const { rows, mediaType, weights } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const BROAD = Number(process.argv[3] || 300)
console.log(mediaType, JSON.stringify(weights), 'viewers', rows.length, 'broad (train >=', BROAD + ')', rows.filter((r) => r.train >= BROAD).length)
const variants = Object.keys(rows[0]).filter((k) => k.includes(':'))
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)
for (const mode of ['alone', 'blend']) {
  console.log(`\n${mode}  variant      mp     rTop   r100   r500   hits  | mp better/worse/tie (all)  | broad: mp b/w/t, hits sum | sameTop`)
  const base = `${mode}:centroid`
  for (const v of variants.filter((k) => k.startsWith(mode + ':'))) {
    const have = rows.filter((r) => r[v])
    const m = (f) => mean(have.map((r) => r[v][f])).toFixed(3)
    const cmp = (set) => { let b = 0, w = 0, t = 0; for (const r of set) { const d = r[v].mp - r[base].mp; if (d > 0.002) b++; else if (d < -0.002) w++; else t++ } return `${b}/${w}/${t}` }
    const broad = have.filter((r) => r.train >= BROAD)
    const hits = (set, key) => set.reduce((s, r) => s + r[key].hits, 0)
    const same = v === base ? '' : mean(have.map((r) => r[v].sameAsCentroid ?? NaN)).toFixed(1)
    console.log(`  ${v.padEnd(16)} ${m('mp')}  ${m('rTop')}  ${m('r100')}  ${m('r500')}  ${String(hits(have, v)).padStart(4)}  | ${cmp(have).padEnd(26)} | ${cmp(broad)} hits ${hits(broad, v)} vs ${hits(broad, base)} | ${mode === 'blend' ? same : ''}`)
  }
}
if (process.argv[4]) {
  const v = process.argv[4]
  console.log(`\nper viewer, ${v} vs centroid (blend), sorted by train size`)
  for (const r of [...rows].sort((a, b) => b.train - a.train)) {
    const a = r['blend:centroid'], b = r[v]; if (!b) continue
    console.log(`  train ${String(r.train).padStart(5)}  mp ${a.mp} -> ${b.mp}  hits ${a.hits} -> ${b.hits}  r500 ${a.r500} -> ${b.r500}  ${r.clusters?.k2 ? 'k2 ' + r.clusters.k2 : ''}`)
  }
}
