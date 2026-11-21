// Read-only: who are each viewer's twins, how much have they watched, and how
// selective is "the twin watched it" among the viewer's own top candidates?
import { query } from '/app/packages/core/dist/lib/db.js'
import { getTwinPairs, getDonorWatchedIds } from '/app/packages/core/dist/recommender/twinAffinity.js'
import { buildTwinIndex, deriveTwinThreshold } from '/app/packages/core/dist/recommender/shared/twinSlots.js'

for (const mediaType of ['movie', 'series']) {
  const cfg = (await query('SELECT * FROM recommendation_config WHERE id=1')).rows[0]
  const k = Number(cfg[`${mediaType}_twin_threshold_k`])
  const pairs = await getTwinPairs(mediaType)
  const threshold = deriveTwinThreshold(pairs.map((p) => p.affinity), k)
  const index = buildTwinIndex(pairs, k)
  const names = new Map((await query('SELECT id, username, is_enabled FROM users')).rows.map((r) => [r.id, r]))
  console.log(`\n== ${mediaType}: ${pairs.length} pairs, bar ${threshold?.toFixed(4)}, recipients with twins ${index.size}`)
  // donor counts
  const donorCount = new Map()
  for (const twins of index.values()) for (const t of twins) donorCount.set(t.donorId, (donorCount.get(t.donorId) || 0) + 1)
  const allDonors = [...donorCount.keys()]
  const watched = await getDonorWatchedIds(allDonors, mediaType)
  const libSize = Number((await query(`SELECT count(*) c FROM ${mediaType === 'movie' ? 'movies' : 'series'}`)).rows[0].c)
  for (const [d, c] of [...donorCount.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`donor ${names.get(d)?.username}: twin of ${c} viewers, watched ${watched.get(d)?.size} (${((watched.get(d)?.size || 0) / libSize * 100).toFixed(1)}% of library)`)
  }
  // Selectivity: for enabled recipients, share of their top-100 own-score candidates (newest run) a donor watched
  for (const [userId, twins] of index) {
    const u = names.get(userId)
    if (!u?.is_enabled) continue
    const idCol = mediaType === 'movie' ? 'movie_id' : 'series_id'
    const run = (await query(`SELECT id FROM recommendation_runs WHERE user_id=$1 AND media_type=$2 AND status='completed' AND channel_id IS NULL ORDER BY created_at DESC LIMIT 1`, [userId, mediaType])).rows[0]
    if (!run) continue
    const top = (await query(`SELECT ${idCol} id FROM recommendation_candidates WHERE run_id=$1 ORDER BY final_score DESC LIMIT 100`, [run.id])).rows.map((r) => r.id)
    const any = top.filter((id) => twins.some((t) => watched.get(t.donorId)?.has(id))).length
    console.log(`  ${u.username}: twins ${twins.map((t) => `${names.get(t.donorId)?.username}(aff ${t.affinity.toFixed(3)}, shared ${t.sharedCount})`).join(', ')}; donor watched ${any}/100 of viewer's top-100`)
  }
}
process.exit(0)
