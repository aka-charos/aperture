// Read-only: apply the author term as built (F-202) to each viewer's newest
// completed run, using the stored final scores, and report how the order moves.
// Approximate on purpose: selection (MMR, reserved slots) is not re-run, so
// "top N" is the scored order, not the picked list. Reads only (SELECTs);
// imports the new build from dist-next.
import { query } from '/app/packages/core/dist/lib/db.js'
import { loadAuthorIndex, loadCandidatePeople } from '/app/packages/core/dist-next/recommender/authorRecord.js'
import { authorMatchFor, authorLift, DEFAULT_AUTHOR_WEIGHT } from '/app/packages/core/dist-next/recommender/shared/authorAffinity.js'

const mediaType = process.argv[2] || 'movie'
const watchTitle = process.argv[3] || ''
const watchUser = process.argv[4] || ''
const TOP = mediaType === 'movie' ? 25 : 12
const idCol = mediaType === 'movie' ? 'movie_id' : 'series_id'
const table = mediaType === 'movie' ? 'movies' : 'series'

const runs = (await query(
  `SELECT DISTINCT ON (r.user_id) r.id, r.user_id, u.username
     FROM recommendation_runs r JOIN users u ON u.id = r.user_id
    WHERE r.media_type = $1 AND r.status = 'completed' AND r.channel_id IS NULL
    ORDER BY r.user_id, r.created_at DESC`, [mediaType])).rows

const out = []
for (const run of runs) {
  const cands = (await query(
    `SELECT rc.${idCol} AS id, rc.final_score::float8 AS score, t.title, t.year
       FROM recommendation_candidates rc JOIN ${table} t ON t.id = rc.${idCol}
      WHERE rc.run_id = $1`, [run.id])).rows
  if (cands.length < 100) continue
  const [index, people] = await Promise.all([
    loadAuthorIndex(run.user_id, mediaType),
    loadCandidatePeople(cands.map((c) => c.id), mediaType),
  ])
  const before = [...cands].sort((a, b) => b.score - a.score)
  const rankBefore = new Map(before.map((c, i) => [c.id, i + 1]))
  for (const c of cands) {
    const m = authorMatchFor(people.get(c.id), index)
    c.tie = m ? m.people[0].name : null
    c.after = c.score + (m ? authorLift(c.score, m.affinity, DEFAULT_AUTHOR_WEIGHT) : 0)
  }
  const after = [...cands].sort((a, b) => b.after - a.after)
  const topBefore = new Set(before.slice(0, TOP).map((c) => c.id))
  const topAfter = after.slice(0, TOP)
  const entered = topAfter.filter((c) => !topBefore.has(c.id))
  const tiedPool = cands.filter((c) => c.tie)
  const pct = (list) => {
    if (list.length === 0) return null
    const ranks = list.map((c) => rankBefore.get(c.id) / cands.length).sort((a, b) => a - b)
    return +ranks[Math.floor(ranks.length / 2)].toFixed(3)
  }
  const rankAfter = new Map(after.map((c, i) => [c.id, i + 1]))
  const row = {
    user: run.username, pool: cands.length, people: index.size, tied: tiedPool.length,
    tiedMedianPctBefore: pct(tiedPool),
    tiedMedianPctAfter: tiedPool.length ? +([...tiedPool].map((c) => rankAfter.get(c.id) / cands.length).sort((a, b) => a - b)[Math.floor(tiedPool.length / 2)]).toFixed(3) : null,
    topTiedBefore: before.slice(0, TOP).filter((c) => c.tie).length,
    topTiedAfter: topAfter.filter((c) => c.tie).length,
    enteredTop: entered.map((c) => `${c.title} (${c.year}) #${rankBefore.get(c.id)} via ${c.tie}`),
  }
  if (watchTitle && (!watchUser || run.username === watchUser)) {
    for (const c of cands.filter((x) => x.title.toLowerCase().includes(watchTitle.toLowerCase()))) {
      row.watch = (row.watch || []).concat(`${c.title} (${c.year}): #${rankBefore.get(c.id)} -> #${rankAfter.get(c.id)}${c.tie ? ` via ${c.tie}` : ''}`)
    }
  }
  out.push(row)
}
console.log(JSON.stringify(out, null, 1))
process.exit(0)
