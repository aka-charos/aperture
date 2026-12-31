// Read-only: everything holdout8.mjs needs, once per media type, into /tmp/h8 inside the container (vectors as
// binary, so the load takes seconds; neighbour lists on workers, about a minute for films). People are numbered by a
// hash. Run it for both types first; the folder holds viewing histories, so remove it afterwards.
import { writeFileSync, mkdirSync } from 'node:fs'
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'
if (!isMainThread) {
  const { sab, L, D, rows, K } = workerData, M = new Float32Array(sab), out = {}
  const s = new Float32Array(L)
  for (const r of rows) {
    const b = r * D
    for (let i = 0; i < L; i++) { const a = i * D; let t = 0; for (let d = 0; d < D; d += 4) t += M[a + d] * M[b + d] + M[a + d + 1] * M[b + d + 1] + M[a + d + 2] * M[b + d + 2] + M[a + d + 3] * M[b + d + 3]; s[i] = t }
    s[r] = -2
    const top = []
    for (let i = 0; i < L; i++) { if (top.length < K || s[i] > s[top[top.length - 1]]) { let p = top.length; while (p > 0 && s[top[p - 1]] < s[i]) p--; top.splice(p, 0, i); if (top.length > K) top.pop() } }
    out[r] = top
  }
  parentPort.postMessage(out)
} else {
  const type = process.argv[2], P = '/app/packages/core/dist', t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a)
  const { query } = await import(`${P}/lib/db.js`), { getActiveEmbeddingModelId, getActiveEmbeddingTableName } = await import(`${P}/lib/ai-provider.js`)
  const { scoringRating } = await import(`${P}/ratings/unifiedRating.js`), { calculateRatingScore } = await import(`${P}/recommender/shared/scoring.js`)
  mkdirSync('/tmp/h8', { recursive: true })
  const table = type === 'movie' ? 'movies' : 'series', emb = await getActiveEmbeddingTableName(type === 'movie' ? 'embeddings' : 'series_embeddings'), model = await getActiveEmbeddingModelId()
  const facts = (await query(`SELECT t.id::text id, t.title, t.year, t.genres, t.directors ${type === 'series' ? ", t.tmdb_creators AS creators" : ''}, t.imdb_vote_count v, t.origin_countries c, t.quality_rating::float8 qr, t.quality_rating_sources qs, t.community_rating::float8 cr, t.tmdb_id tm FROM ${table} t JOIN ${emb} e ON e.${type}_id = t.id AND e.model = $1 ORDER BY t.id`, [model])).rows
  const L = facts.length, at = new Map(facts.map((f, i) => [f.id, i]))
  // float16 -> float32
  const half = new Float32Array(65536); for (let h = 0; h < 65536; h++) { const s = h >> 15 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; half[h] = e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15) }
  let D = 0, sab, M; const parts = 8, step = Math.ceil(L / parts)
  await Promise.all(Array.from({ length: parts }, async (_, p) => {
    const ids = facts.slice(p * step, (p + 1) * step).map((f) => f.id)
    for (let k = 0; k < ids.length; k += 400) { const rows = (await query(`SELECT ${type}_id::text id, halfvec_send(embedding) b FROM ${emb} WHERE model = $1 AND ${type}_id = ANY($2::uuid[])`, [model, ids.slice(k, k + 400)])).rows
      for (const r of rows) { const dim = r.b.readUInt16BE(0); if (!D) { D = dim; sab = new SharedArrayBuffer(L * D * 4); M = new Float32Array(sab) } const o = at.get(r.id) * D; let n = 0; for (let d = 0; d < D; d++) { const x = half[r.b.readUInt16BE(4 + 2 * d)]; M[o + d] = x; n += x * x } n = Math.sqrt(n); for (let d = 0; d < D; d++) M[o + d] /= n } } }))
  log(type, L, 'titles', D, 'wide'); const probe = (await query(`SELECT ${type}_id::text id, embedding::text t FROM ${emb} WHERE model = $1 LIMIT 1`, [model])).rows[0], v = JSON.parse(probe.t), n = Math.hypot(...v), o = at.get(probe.id) * D
  log('binary read agrees with text:', v.slice(0, 200).every((x, d) => Math.abs(x / n - M[o + d]) < 1e-4))
  writeFileSync(`/tmp/h8/${type}.f32`, Buffer.from(sab))
  writeFileSync(`/tmp/h8/${type}.json`, JSON.stringify({ D, items: facts.map((f) => ({ id: f.id, t: f.title, y: f.year, g: f.genres ?? [], p: (f.directors?.length ? f.directors : f.creators) ?? [], v: f.v ?? 0, us: /US|United States/.test((f.c ?? []).join()) ? 1 : 0, r: calculateRatingScore(scoringRating(f.qr ?? null, f.qs ?? null, f.cr ?? null)), tm: f.tm })) }))
  const orders = (await query(`SELECT media_type || ':' || media_id AS ref, picks FROM next_title_orders WHERE picks IS NOT NULL`)).rows
  writeFileSync('/tmp/h8/orders.json', JSON.stringify(orders))
  const watched = (await query(type === 'movie' ? `SELECT DISTINCT movie_id::text id FROM watch_history WHERE movie_id IS NOT NULL` : `SELECT DISTINCT e.series_id::text id FROM watch_history w JOIN episodes e ON e.id = w.episode_id`)).rows.map((r) => r.id)
  const starts = [...new Set([...orders.filter((r) => r.ref.startsWith(type + ':')).map((r) => r.ref.split(':')[1]), ...watched].map((id) => at.get(id)))].filter((i) => i !== undefined), W = type === 'movie' ? 20 : 2
  const knn = Object.assign({}, ...(await Promise.all(Array.from({ length: W }, (_, w) => new Promise((ok, no) => { const k = new Worker(new URL(import.meta.url), { workerData: { sab, L, D, rows: starts.filter((_, i) => i % W === w), K: 30 } }); k.on('message', ok); k.on('error', no) })))))
  writeFileSync(`/tmp/h8/${type}.knn.json`, JSON.stringify(knn)); log('neighbour lists', Object.keys(knn).length)
  const hist = type === 'movie'
    ? `SELECT wh.user_id::text u, wh.movie_id::text item, CASE WHEN wh.approximate_played_at IS NULL THEN wh.last_played_at END at, wh.play_count n, wh.is_favorite fav, wh.played, wh.played AS any, wh.created_at seen, CASE WHEN wh.runtime_ticks > 0 THEN (wh.playback_position_ticks::numeric / wh.runtime_ticks)::float8 END prog, ur.rating::float8 rating FROM watch_history wh LEFT JOIN user_ratings ur ON ur.user_id = wh.user_id AND ur.movie_id = wh.movie_id WHERE wh.movie_id IS NOT NULL`
    : `WITH eps AS (SELECT series_id, count(*) n FROM episodes WHERE season_number > 0 GROUP BY 1) SELECT wh.user_id::text u, e.series_id::text item, MAX(wh.last_played_at) at, 1 n, BOOL_OR(wh.is_favorite) OR EXISTS (SELECT 1 FROM user_watching_series w WHERE w.user_id = wh.user_id AND w.series_id = e.series_id) fav, BOOL_OR(wh.played) AS any, false played, MIN(wh.created_at) seen, (COUNT(DISTINCT wh.episode_id) FILTER (WHERE wh.played AND e.season_number > 0)::numeric / NULLIF(MAX(eps.n), 0))::float8 prog, MAX(ur.rating)::float8 rating FROM watch_history wh JOIN episodes e ON e.id = wh.episode_id LEFT JOIN eps ON eps.series_id = e.series_id LEFT JOIN user_ratings ur ON ur.user_id = wh.user_id AND ur.series_id = e.series_id GROUP BY wh.user_id, e.series_id`
  // People are numbered here; no name or account id leaves this query.
  const { createHash } = await import('node:crypto'), no = (u) => createHash('md5').update('h8' + u).digest('hex').slice(0, 8)
  const by = new Map(); for (const r of (await query(hist)).rows) { if (!by.has(r.u)) by.set(r.u, []); by.get(r.u).push({ itemId: r.item, lastPlayedAt: r.at, playCount: Number(r.n) || 0, isFavorite: !!r.fav, played: !!r.played, anyPlayed: !!r.any, progress: r.prog == null ? null : Math.min(r.prog, 1), rating: r.rating, firstSeen: r.seen }) }
  writeFileSync(`/tmp/h8/${type}.hist.json`, JSON.stringify([...by].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([u, h]) => [no(u), h])))
  writeFileSync('/tmp/h8/coll.json', JSON.stringify((await query(`SELECT id::text id, collection_id::text c FROM movies WHERE collection_id IS NOT NULL`)).rows.map((r) => [r.id, r.c])))
  const cfg = (await query(`SELECT * FROM recommendation_config WHERE id = 1`)).rows[0]
  writeFileSync(`/tmp/h8/${type}.cfg.json`, JSON.stringify({ similarityWeight: +cfg[`${type}_similarity_weight`], noveltyWeight: +cfg[`${type}_novelty_weight`], ratingWeight: +cfg[`${type}_rating_weight`], author: +cfg[`${type}_author_weight`] }))
  log('done'); process.exit(0)
}
