// Read-only: verify viewer-record claims in explanations ("you loved X",
// "you keep returning to X", "rewatched") against watch_history and ratings.
import { query } from '/app/packages/core/dist/lib/db.js'
const rows = (await query(`
  WITH latest AS (SELECT DISTINCT ON (r.user_id, r.media_type) r.* FROM recommendation_runs r JOIN users u ON u.id=r.user_id
     WHERE u.is_enabled AND r.status='completed' AND r.channel_id IS NULL ORDER BY r.user_id, r.media_type, r.created_at DESC)
  SELECT u.username, l.user_id, l.media_type, rc.id cid, rc.ai_explanation e,
    COALESCE(m.title, s.title) title
  FROM latest l JOIN users u ON u.id=l.user_id JOIN recommendation_candidates rc ON rc.run_id=l.id AND rc.is_selected
  LEFT JOIN movies m ON m.id=rc.movie_id LEFT JOIN series s ON s.id=rc.series_id WHERE rc.ai_explanation IS NOT NULL AND l.media_type = 'movie'`)).rows
const LOVE = /(you (loved|love|adored|adore)|your (favourite|favorite)|one of your favou?rites|a favou?rite of yours)/i
const REWATCH = /(rewatch|went back to|go(ne)? back to|keep (returning|coming back|going back) to|returned to|more than once|on repeat)/i
const results = { love: { claims: 0, supported: 0, ex: [] }, rewatch: { claims: 0, supported: 0, ex: [] } }
const hist = new Map()
async function record(userId, mediaType) {
  const key = userId + mediaType
  if (hist.has(key)) return hist.get(key)
  const sql = mediaType === 'movie'
    ? `SELECT m.title, bool_or(wh.is_favorite) fav, max(wh.play_count) pc, max(ur.rating) rating FROM watch_history wh JOIN movies m ON m.id=wh.movie_id
        LEFT JOIN user_ratings ur ON ur.user_id=wh.user_id AND ur.movie_id=wh.movie_id WHERE wh.user_id=$1 GROUP BY m.title`
    : `SELECT s.title, bool_or(wh.is_favorite) fav, max(wh.play_count) pc, max(ur.rating) rating FROM watch_history wh JOIN episodes e ON e.id=wh.episode_id JOIN series s ON s.id=e.series_id
        LEFT JOIN user_ratings ur ON ur.user_id=wh.user_id AND ur.series_id=s.id WHERE wh.user_id=$1 GROUP BY s.title`
  const m = new Map((await query(sql, [userId])).rows.map((r) => [r.title.toLowerCase(), r]))
  hist.set(key, m); return m
}
const norm = (t) => t.toLowerCase().replace(/[’']/g, "'")
for (const r of rows) {
  const h = await record(r.user_id, r.media_type)
  const sentences = r.e.split(/(?<=[.!?])\s+/)
  for (const sent of sentences) {
    for (const [kind, re] of [['love', LOVE], ['rewatch', REWATCH]]) {
      if (!re.test(sent)) continue
      // titles from the viewer's history named in this sentence (longest first)
      const named = [...h.keys()].filter((t) => t.length >= 4 && norm(sent).includes(norm(t)) && t !== r.title.toLowerCase())
      const best = named.sort((a, b) => b.length - a.length)[0]
      if (!best) continue
      const rec = h.get(best)
      const ok = kind === 'love' ? (rec.fav || (rec.rating != null && rec.rating >= 7)) : (rec.pc > 1 || (r.media_type === 'series'))
      results[kind].claims++
      if (ok) results[kind].supported++
      else if (results[kind].ex.length < 8) results[kind].ex.push(`${r.username} / ${r.title}: "${best}" fav=${rec.fav} plays=${rec.pc} rating=${rec.rating} :: ${sent.slice(0, 220)}`)
    }
  }
}
console.log(JSON.stringify(results, null, 1))
process.exit(0)
