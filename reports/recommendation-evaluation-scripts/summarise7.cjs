// Prints a holdout7.mjs result: for each answer key (recent, spread) and each
// variant, mean metrics, hits, viewers better/worse than the centroid, and the
// same for broad viewers (training size >= the second argument, default 300).
const fs = require('node:fs')
const { rows, mediaType, weights } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const BROAD = Number(process.argv[3] || 300)
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)
console.log(mediaType, JSON.stringify(weights))
for (const key of ['recent', 'spread']) {
  const set = rows.map((r) => r[key]).filter(Boolean)
  if (!set.length) continue
  const broad = set.filter((r) => r.train >= BROAD)
  console.log(`\n${key}: ${set.length} viewers, ${broad.length} with ${BROAD}+ training titles`)
  console.log('  variant      mp     r100   r500   hits | better/worse/tie | broad b/w/t, hits | sameTop')
  const variants = [...new Set(set.flatMap((r) => Object.keys(r).filter((k) => r[k]?.mp !== undefined)))]
  for (const v of variants) {
    const have = set.filter((r) => r[v])
    const cmp = (s) => { let b = 0, w = 0, t = 0; for (const r of s) { if (!r[v]) continue; const d = r[v].mp - r.centroid.mp; if (d > 0.002) b++; else if (d < -0.002) w++; else t++ } return `${b}/${w}/${t}` }
    const hits = (s) => s.reduce((a, r) => a + (r[v]?.hits ?? 0), 0)
    const m = (f) => mean(have.map((r) => r[v][f])).toFixed(3)
    console.log(`  ${v.padEnd(11)} ${m('mp')}  ${m('r100')}  ${m('r500')}  ${String(hits(have)).padStart(4)} | ${cmp(have).padEnd(16)} | ${cmp(broad).padEnd(8)} ${String(hits(broad)).padStart(3)} | ${v === 'centroid' ? '' : mean(have.map((r) => r[v].sameAsCentroid)).toFixed(1)}`)
  }
}
