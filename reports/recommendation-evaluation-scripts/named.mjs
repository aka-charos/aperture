// Read-only: which history titles does each explanation name, and are they the
// pick's evidence (its nearest watched titles), twin shared titles, or other
// titles pulled from the taste context?
import { query } from '/app/packages/core/dist/lib/db.js'
const mediaType = process.argv[2] || 'movie'
const idCol = mediaType === 'movie' ? 'movie_id' : 'series_id'
const evCol = mediaType === 'movie' ? 'similar_movie_id' : 'similar_series_id'
const table = mediaType === 'movie' ? 'movies' : 'series'
const picks = (await query(`
  WITH latest AS (SELECT DISTINCT ON (r.user_id) r.* FROM recommendation_runs r JOIN users u ON u.id=r.user_id
     WHERE u.is_enabled AND r.status='completed' AND r.channel_id IS NULL AND r.media_type=$1 ORDER BY r.user_id, r.created_at DESC)
  SELECT u.username, l.user_id, rc.id cid, rc.${idCol} item, rc.ai_explanation e, rc.score_breakdown bd, t.title, t.directors,
    (SELECT array_agg(t2.title ORDER BY e.similarity DESC) FROM recommendation_evidence e JOIN ${table} t2 ON t2.id=e.${evCol} WHERE e.candidate_id=rc.id) ev,
    (SELECT array_agg(e.judged_connection) FROM recommendation_evidence e WHERE e.candidate_id=rc.id) judged
  FROM latest l JOIN users u ON u.id=l.user_id JOIN recommendation_candidates rc ON rc.run_id=l.id AND rc.is_selected JOIN ${table} t ON t.id=rc.${idCol}
  WHERE rc.ai_explanation IS NOT NULL`, [mediaType])).rows
const histCache = new Map()
async function history(userId) {
  if (histCache.has(userId)) return histCache.get(userId)
  const sql = mediaType === 'movie'
    ? `SELECT DISTINCT m.title FROM watch_history wh JOIN movies m ON m.id=wh.movie_id WHERE wh.user_id=$1 AND (wh.played OR wh.is_favorite)`
    : `SELECT DISTINCT s.title FROM watch_history wh JOIN episodes e ON e.id=wh.episode_id JOIN series s ON s.id=e.series_id WHERE wh.user_id=$1`
  const titles = (await query(sql, [userId])).rows.map((r) => r.title).filter((t) => t.length >= 5)
  histCache.set(userId, titles); return titles
}
const norm = (t) => t.toLowerCase().replace(/[’']/g, "'")
const per = new Map()
let ex = []
for (const p of picks) {
  const slot = p.bd.twinMatch ? 'twin' : p.bd.interestMatch ? 'interest' : 'ranked'
  const hist = await history(p.user_id)
  const text = norm(p.e)
  const named = hist.filter((t) => t !== p.title && new RegExp(`(^|[^a-z])${norm(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(text))
  const ev = new Set((p.ev || []).map((t) => t))
  const nonEv = named.filter((t) => !ev.has(t))
  const s = per.get(p.username) || { picks: 0, ranked: 0, namesEvidence: 0, namesNonEvidence: 0, onlyNonEvidence: 0, judgedNo: 0, judgedNoNamesEv: 0 }
  s.picks++
  if (slot === 'ranked') {
    s.ranked++
    if (named.some((t) => ev.has(t))) s.namesEvidence++
    if (nonEv.length) s.namesNonEvidence++
    if (named.length && !named.some((t) => ev.has(t))) s.onlyNonEvidence++
    const verdicts = (p.judged || []).filter((v) => v != null)
    if (verdicts.length === (p.judged || []).length && verdicts.length && verdicts.every((v) => v < 0.5)) {
      s.judgedNo++
      if (named.some((t) => ev.has(t))) s.judgedNoNamesEv++
    }
    if (nonEv.length && ex.length < 12) ex.push(`${p.username} / ${p.title} — evidence: ${[...ev].join('; ')} — also names: ${nonEv.join('; ')}`)
  }
  per.set(p.username, s)
}
console.table([...per.entries()].map(([u, s]) => ({ user: u, ...s })))
const tot = [...per.values()].reduce((a, s) => { for (const k in s) a[k] = (a[k] || 0) + s[k]; return a }, {})
console.log('totals', tot)
console.log(ex.join('\n'))
process.exit(0)
