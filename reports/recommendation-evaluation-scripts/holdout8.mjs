// Read-only holdout: does lifting titles that sit high on a language model's lists for what someone liked
// predict what they go on to watch better than the shipped score? holdout8-prepare.mjs wrote the inputs to /tmp/h8.
//   node holdout8.mjs <movie|series> [recent|spread] [windows] [default|skeptical] [full]
//   node holdout8.mjs movie lists [variant]   today's top 25 per numbered person: what a lift brings in, and the liked films behind it
// Signals: model = a title's stored picks (next_title_orders), nearest = its 30 nearest by embedding, both = the two added,
// withOtherType = model plus the lists of the other media type, stranger = someone else's liked titles (a control).
// recent = the last 20 engaged titles, then the 20 before those, and so on, each scored from what came before it.
import { readFileSync, writeFileSync } from 'node:fs'
const P = '/app/packages/core/dist'
const { meanCenter, weightedCentroid, scoreAll } = await import(`${P}/evaluation/embeddingMatrix.js`)
const { splitHoldout, qualifies, gradeRelevance, SKEPTICAL_RELEVANCE_WEIGHTS, DEFAULT_RELEVANCE_WEIGHTS } = await import(`${P}/evaluation/holdout.js`)
const { scoreUser } = await import(`${P}/evaluation/metrics.js`)
const { calculateGenreNoveltyScore, buildGenreFamiliarity, buildSimilarityScale, normalizeSimilarity, calculateBaseScore, effectiveBlendWeights, spreadOf } = await import(`${P}/recommender/shared/scoring.js`)
const { buildAuthorIndex, authorMatchFor, authorLift, SERIES_FINISHED_SHARE } = await import(`${P}/recommender/shared/authorAffinity.js`)
// The rule as built, from a newer build beside the image's (BUILT=/tmp/next/packages/core/dist): only that is scored.
const built = process.env.BUILT ? await import(`${process.env.BUILT}/recommender/shared/likedLists.js`) : null
// NUDGE=1 adds the preference nudge to the shipped score (holdout8-nudge.mjs first). The stored weights were learned from
// the hidden films too, which helps the shipped score, so a gain over it reads low; a franchise not begun in training is neutral.
const { applyPreferenceAdjustment, DEFAULT_PREFERENCE_DIMENSION_WEIGHTS } = await import(`${P}/recommender/shared/scoring.js`), { genreAffinityFromWeights } = await import(`${P}/taste-profile/index.js`)
const nudge = process.env.NUDGE ? JSON.parse(readFileSync('/tmp/h8/nudge.json', 'utf8')) : null
const type = process.argv[2] ?? 'movie', key = process.argv[3] ?? 'recent', WINDOWS = Number(process.argv[4] ?? 5), RW = process.argv[5] === 'skeptical' ? SKEPTICAL_RELEVANCE_WEIGHTS : DEFAULT_RELEVANCE_WEIGHTS
const read = (f) => JSON.parse(readFileSync(`/tmp/h8/${f}`, 'utf8')), HOLD = 20, TOPN = type === 'movie' ? 25 : 12
const { D, items } = read(`${type}.json`), L = items.length, cfg = read(`${type}.cfg.json`), buf = readFileSync(`/tmp/h8/${type}.f32`)
const matrix = meanCenter({ modelId: 'x', ids: items.map((x) => x.id), index: new Map(items.map((x, i) => [x.id, i])), dims: D, data: new Float32Array(buf.buffer, buf.byteOffset, L * D), centered: false })
const at = matrix.index, refAt = new Map(items.map((x, i) => [`${type}:${x.id}`, i]))
const MIN = type === 'movie' ? 30 : 10, dated = (h) => h.map((r) => ({ ...r, lastPlayedAt: r.lastPlayedAt ? new Date(r.lastPlayedAt) : null, firstSeen: r.firstSeen ? new Date(r.firstSeen) : null }))
const files = read(`${type}.hist.json`), names = files.map(([n]) => n), people = files.map(([, h]) => dated(h))
const otherType = type === 'movie' ? 'series' : 'movie', otherHist = new Map(read(`${otherType}.hist.json`).map(([n, h]) => [n, dated(h)]))
// Lists: a title's picks of this type, best first, as row numbers.
const model = new Map(), other = new Map()
for (const { ref, picks } of read('orders.json')) { const list = picks.map((p) => refAt.get(p)).filter((i) => i !== undefined); if (refAt.has(ref)) model.set(refAt.get(ref), list); else other.set(ref, list) }
const knn = new Map(Object.entries(read(`${type}.knn.json`)).map(([k, v]) => [Number(k), v]))
// Both lists of a title as one: entries weigh by place in each, so a title on both counts twice.
const both2 = new Map(); for (const [i, near] of knn) both2.set(i, { near, model: model.get(i) ?? [] })
const place = (k) => 1 / (10 + k) // modelOrder.ts PLACE_SMOOTHING
const hubOf = (lists) => { const h = new Float64Array(L); for (const l of lists.values()) l.forEach((i, k) => { h[i] += place(k) }); for (let i = 0; i < L; i++) h[i] /= lists.size; return h }
const hub = { model: hubOf(model), knn: hubOf(knn) }
// F-201 weights, as holdout7.mjs.
const recency = (d) => Math.max(0.25, 0.5 ** (d / 180))
function engagement(r, now, after) {
  const mv = type === 'movie'
  if (!((mv ? r.played : r.anyPlayed) || r.isFavorite)) return 0
  if (r.isFavorite && !(mv ? r.played : r.anyPlayed)) { let w = 0.85; if (r.rating != null) { if (r.rating <= 3) return 0; w *= 0.5 + (r.rating / 10) * 0.75 } if (r.firstSeen) w *= recency(Math.max(0, (now - r.firstSeen) / 864e5)); return w }
  let w = 1
  if (mv) w *= 1 + Math.log10(Math.max(r.playCount, 1)) * 0.5
  else { const c = r.progress; w *= c == null ? 1 : c > 0.9 ? 1.5 : c > 0.5 ? 1.2 : c >= 0.25 ? 1 : c >= 0.1 ? 0.4 : 0.25 }
  if (r.isFavorite) { const days = r.lastPlayedAt ? (now - r.lastPlayedAt) / 864e5 : Infinity; if ((after.get(r.itemId) ?? 0) >= 20 || days >= 90 || r.playCount > 1) w *= 1.5 }
  if (r.rating != null) { if (r.rating <= 3) return 0; w *= 0.5 + (r.rating / 10) * 0.75 }
  if (r.lastPlayedAt) w *= recency((now - r.lastPlayedAt) / 864e5)
  return w
}
const byTime = (h) => [...h].sort((a, b) => (b.lastPlayedAt?.getTime() ?? 0) - (a.lastPlayedAt?.getTime() ?? 0) || (a.itemId < b.itemId ? -1 : 1))
function splits(h) {
  const o = byTime(h), out = []
  if (key === 'recent') {
    let rest = o
    for (let w = 0; w < WINDOWS; w++) { const s = splitHoldout(rest, HOLD, RW); if (!qualifies(s) || s.train.length < MIN) break; const tr = new Set(s.train.map((r) => r.itemId)); out.push({ ...s, later: new Set(o.filter((r) => !tr.has(r.itemId) && !rest.some((x) => x.itemId === r.itemId)).map((r) => r.itemId)) }); rest = s.train }
    return out
  }
  const engaged = o.map((r) => ({ r, rel: gradeRelevance(r, RW) })).filter((x) => x.rel > 0 && x.r.lastPlayedAt)
  if (engaged.length < HOLD * 3) return []
  for (let w = 0; w < WINDOWS; w++) {
    const picked = Array.from({ length: HOLD }, (_, j) => engaged[Math.floor(((j + (w + 0.5) / WINDOWS) * engaged.length) / HOLD)]), ids = new Set(picked.map((x) => x.r.itemId)), t = picked.map((x) => +x.r.lastPlayedAt)
    out.push({ train: o.filter((r) => !ids.has(r.itemId) && !(r.lastPlayedAt && t.some((x) => Math.abs(x - r.lastPlayedAt) <= 3 * 864e5))), test: picked.map((x) => ({ itemId: x.r.itemId, relevance: x.rel })), later: new Set() })
  }
  return out.filter((s) => s.train.length >= MIN)
}
const seedsOf = (train) => { const now = Math.max(...train.map((r) => +(r.lastPlayedAt ?? 0))) || Date.now(), played = train.filter((r) => (type === 'movie' ? r.played : r.anyPlayed) && r.lastPlayedAt).map((r) => +r.lastPlayedAt).sort((a, b) => a - b), after = new Map()
  for (const r of train) if (r.lastPlayedAt) { let lo = 0, hi = played.length; while (lo < hi) { const m = (lo + hi) >> 1; if (played[m] <= +r.lastPlayedAt) lo = m + 1; else hi = m } after.set(r.itemId, played.length - lo) }
  return train.map((r) => ({ itemId: r.itemId, i: at.get(r.itemId), weight: engagement(r, now, after), liked: (type === 'movie' ? r.played : r.anyPlayed) && (r.rating == null || r.rating >= 6) })).filter((x) => x.weight > 0 && x.i !== undefined) }
// How strongly someone's liked titles point at each title through `lists`, 0 to 1 (the tenth strongest and up is 1).
const scaled = (s, pool) => { const top = pool.map((i) => s[i]).sort((a, b) => b - a)[9]; const o = new Float64Array(L); if (top > 0) for (const i of pool) o[i] = Math.max(0, Math.min(1, s[i] / top)); return o }
function support(seeds, lists, h, pool) { const s = new Float64Array(L); let W = 0; for (const x of seeds) { const l = x.liked && lists.get(x.i); if (!l) continue; W += x.weight; const add = (i, k) => { s[i] += x.weight * place(k) }; if (Array.isArray(l)) l.forEach(add); else { l.model.forEach(add); l.near.forEach(add) } }
  const z = new Float64Array(L); for (const i of pool) z[i] = (s[i] - W * h[i]) / Math.sqrt(W * h[i] + 0.05 * Math.max(W, 1e-9) * 0.01 + 0.02); return { raw: scaled(s, pool), own: scaled(z, pool), covered: W } }
const LISTS = key === 'lists'
const all = people.flatMap((h, u) => (LISTS ? (h.length >= 60 ? [{ train: byTime(h), test: [{ itemId: 'none', relevance: 1 }], later: new Set() }] : []) : splits(h)).map((s, w) => ({ u, w, ...s, seeds: seedsOf(s.train) }))).filter((s) => s.seeds.length >= 10)
const FULL = process.argv[6] === 'full', LIFTS = FULL ? [0.03, 0.06, 0.1, 0.15, 0.25] : [0.04, 0.06, 0.08, 0.12]
const BUCKET = (n) => (n < 150 ? 'under 150 seen' : n < 600 ? '150 to 600' : 'over 600')
const coll = new Map(read('coll.json')), tmOf = items.map((x) => x.tm), rows = [], stored = {}, lists = {}, sims = new Float64Array(L)
for (const s of all) {
  const train = new Set(s.train.map((r) => r.itemId)), pool = []; for (let i = 0; i < L; i++) if (!train.has(items[i].id) && !s.later.has(items[i].id)) pool.push(i)
  scoreAll(matrix, weightedCentroid(matrix, s.seeds), sims)
  const gc = new Map(); for (const r of s.train) { const f = items[at.get(r.itemId)]; if (f && (r.played || (r.progress ?? 0) > 0.5)) for (const g of f.g) gc.set(g, (gc.get(g) || 0) + 1) }
  const fam = buildGenreFamiliarity(gc), nov = new Float64Array(L); if (cfg.noveltyWeight > 0) for (const i of pool) nov[i] = calculateGenreNoveltyScore(items[i].g, fam)
  const ew = effectiveBlendWeights(cfg, spreadOf(pool.map((i) => nov[i]))), scale = buildSimilarityScale(pool.map((i) => sims[i]))
  const idx = buildAuthorIndex(s.train.filter((r) => (type === 'movie' ? r.played : r.anyPlayed)).map((r) => ({ id: r.itemId, people: items[at.get(r.itemId)]?.p ?? [], rating: r.rating, finished: type === 'movie' ? true : (r.progress ?? 0) >= SERIES_FINISHED_SHARE })))
  const mine = nudge?.people[names[s.u]], genreMap = new Map(mine?.genres), liking = new Map(mine?.franchises), begunFr = nudge && new Set(s.train.map((r) => nudge.franchise[at.get(r.itemId)]).filter(Boolean))
  const nudged = (b, i) => { if (!mine) return b; const f = nudge.franchise[i]; return applyPreferenceAdjustment(b, { franchise: f && begunFr.has(f) ? liking.get(f) ?? 0.5 : 0.5, genre: genreAffinityFromWeights(genreMap, items[i].g), interest: 0.5, era: 0.5 }, nudge.strength, { ...DEFAULT_PREFERENCE_DIMENSION_WEIGHTS, era: 0 }) }
  const base = new Float64Array(L); for (const i of pool) { const b = nudged(calculateBaseScore(normalizeSimilarity(sims[i], scale), nov[i], items[i].r, ew), i); base[i] = b + authorLift(b, authorMatchFor(items[i].p, idx)?.affinity ?? 0, cfg.author) }
  // Someone else's liked titles, as many: what a list gains without being about this person.
  const strangers = all.filter((x) => x.u !== s.u && x.w === 0), them = strangers[(s.u * 7 + s.w * 3) % strangers.length]?.seeds ?? []
  const m = support(s.seeds, model, hub.model, pool), both = support(s.seeds, both2, hub.model, pool)
  // Liked titles of the other type played before this window, through their lists: films pointing at shows, and the other way round.
  const until = Math.max(...s.train.map((r) => +(r.lastPlayedAt ?? 0))), cross = new Float64Array(L)
  for (const r of otherHist.get(names[s.u]) ?? []) { if (!r.anyPlayed || (r.rating != null && r.rating < 6) || !r.lastPlayedAt || +r.lastPlayedAt > until) continue; const w = recency((until - r.lastPlayedAt) / 864e5); (other.get(`${otherType}:${r.itemId}`) ?? []).forEach((i, k) => { cross[i] += w * place(k) }) }
  const own = new Float64Array(L); for (const x of s.seeds) if (x.liked) (model.get(x.i) ?? []).forEach((i, k) => { own[i] += x.weight * place(k) })
  const across = scaled(Float64Array.from(own, (x, i) => x + cross[i]), pool)
  const flat = support(s.seeds.map((x) => ({ ...x, weight: 1 })), both2, hub.model, pool), n = support(s.seeds, knn, hub.knn, pool), o = support(them.filter((x) => !train.has(items[x.i].id)), model, hub.model, pool), votes = scaled(Float64Array.from(items, (x) => Math.log1p(x.v)), pool)
  const less = (k) => { const e = effectiveBlendWeights({ ...cfg, ratingWeight: cfg.ratingWeight * k }, spreadOf(pool.map((i) => nov[i]))), o = new Float64Array(L); for (const i of pool) { const b = calculateBaseScore(normalizeSimilarity(sims[i], scale), nov[i], items[i].r, e); o[i] = b + authorLift(b, authorMatchFor(items[i].p, idx)?.affinity ?? 0, cfg.author) } return [...pool].sort((a, b) => o[b] - o[a]) }
  const signals = { model: m.raw, nearest: n.raw, both: both.raw, bothFlat: flat.raw, withOtherType: across, stranger: o.raw }
  const orders = { shipped: [...pool].sort((a, b) => base[b] - base[a]), 'quality x0.75': less(0.75), 'quality x0.5': less(0.5) }
  if (built) {
    const liked = s.train.filter((r) => r.played && built.isLikedFilm(r.rating)).flatMap((r) => { const x = s.seeds.find((e) => e.itemId === r.itemId); return x ? [{ id: r.itemId, weight: x.weight }] : [] }).sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1))
    const ids = (l) => (l ?? []).map((i) => items[i].id), listsOf = (m, n) => new Map(liked.map((f) => [f.id, { model: m ? ids(model.get(at.get(f.id))) : [], nearest: n ? ids(knn.get(at.get(f.id))) : [] }]))
    const go = (name, films, lists, weight) => { const c = pool.map((i) => ({ i, id: items[i].id, finalScore: base[i] })), st = built.applyLikedLifts(c, built.likedSupport(films, lists), weight, liked.length); orders[name] = c.sort((a, b) => b.finalScore - a.finalScore || base[b.i] - base[a.i]).map((x) => x.i); stored[name] ??= []; stored[name].push([st.size, liked.length]) }
    const full = listsOf(true, true)
    for (const cap of [200, 1e6]) go(`top ${cap} +0.06`, liked.slice(0, cap), full, 0.06)
    for (const w of [0.02, 0.04, 0.08, 0.1]) go(`top 200 +${w}`, liked.slice(0, 200), full, w)
    go('top 200 model +0.06', liked.slice(0, 200), listsOf(true, false), 0.06); go('top 200 near +0.06', liked.slice(0, 200), listsOf(false, true), 0.06)
  } else for (const [name, sig] of Object.entries(signals)) {
    for (const lift of LIFTS) { const sc = new Float64Array(L); for (const i of pool) sc[i] = Math.min(1, base[i] + lift * sig[i]) + 1e-6 * base[i]; orders[`${name}+${lift}`] = [...pool].sort((a, b) => sc[b] - sc[a]) }
    if (!FULL) continue
    orders[`${name} alone`] = [...pool].sort((a, b) => sig[b] - sig[a] || base[b] - base[a])
    for (const k of [3, 5]) { const head = orders.shipped.slice(0, TOPN - k), has = new Set(head), add = orders[`${name} alone`].filter((i) => !has.has(i)).slice(0, k), used = new Set([...head, ...add]); orders[`${name} ${k} places`] = [...head, ...add, ...orders.shipped.filter((i) => !used.has(i))] }
  }
  // The key without what a sequel or a second copy gives away: nothing from a series of films already begun.
  const begun = new Set(s.train.map((r) => coll.get(r.itemId)).filter(Boolean)), have = new Set(s.train.map((r) => tmOf[at.get(r.itemId)]).filter(Boolean)), fresh = s.test.filter((t) => !begun.has(coll.get(t.itemId)) && !have.has(tmOf[at.get(t.itemId)]))
  if (LISTS) {
    const v = process.argv[4] ?? 'both+0.08', a = orders.shipped.slice(0, TOPN), b = orders[v].slice(0, TOPN), A = new Set(a), Bs = new Set(b), nm = (i) => `${items[i].t.replace(/ \((Remastered|Extended Cut)\)/, '')} ${String(items[i].y).slice(2)}`
    const why = (i) => s.seeds.filter((x) => x.liked).map((x) => { const l = both2.get(x.i); if (!l) return [0, '']; const m = l.model.indexOf(i), n = l.near.indexOf(i); return [x.weight * ((m < 0 ? 0 : place(m)) + (n < 0 ? 0 : place(n))), `${nm(x.i)}${m >= 0 ? ' s' + (m + 1) : ''}${n >= 0 ? ' n' + (n + 1) : ''}`] }).filter((x) => x[0] > 0).sort((p, q) => q[0] - p[0])
    if ((process.argv[7] ?? '').split(',').includes(String(s.u)) || !process.argv[7]) {
      console.log(`\nPERSON ${s.u}, ${s.train.length} films seen; ${b.filter((i) => !A.has(i)).length} of ${TOPN} change`)
      console.log('  stay: ' + a.filter((i) => Bs.has(i)).map(nm).join('; ')); console.log('  leave: ' + a.filter((i) => !Bs.has(i)).map((i) => `${nm(i)} (r${items[i].r.toFixed(2)})`).join('; '))
      for (const i of b.filter((i) => !A.has(i))) { const w = why(i); console.log(`  + ${nm(i)} (was #${orders.shipped.indexOf(i) + 1}, r${items[i].r.toFixed(2)}) <- ${w.length} liked: ${w.slice(0, 4).map((x) => x[1]).join(', ')}`) }
    }
    continue
  }
  const test = new Set(s.test.map((t) => t.itemId)), first = new Set(orders.shipped.slice(0, TOPN)), out = {}
  for (const [name, order] of Object.entries(orders)) { const r = scoreUser('x', s.test, new Map(order.map((i, p) => [items[i].id, p + 1])), order.length, [TOPN, 100, 500]), top = order.slice(0, TOPN), f = fresh.length ? scoreUser('x', fresh, new Map(order.map((i, p) => [items[i].id, p + 1])), order.length, [TOPN, 100, 500]) : null
    out[name] = { f100: f ? f.recall[100] : NaN, f500: f ? f.recall[500] : NaN, mp: r.medianPercentile, hits: top.filter((i) => test.has(items[i].id)).length, r100: r.recall[100], n100: r.ndcg[100], r500: r.recall[500], us: top.reduce((a, i) => a + items[i].us, 0) / TOPN, votes: top.reduce((a, i) => a + Math.log10(1 + items[i].v), 0) / TOPN, q: top.reduce((a, i) => a + items[i].r, 0) / TOPN, same: top.filter((i) => first.has(i)).length }
    if (s.w === 0) (lists[name] ??= []).push(top) }
  rows.push({ seq: 1 - fresh.length / s.test.length, u: s.u, w: s.w, train: s.train.length, covered: s.seeds.filter((x) => model.has(x.i)).length / s.seeds.length, out })
}
if (LISTS) process.exit(0)
const users = [...new Set(rows.map((r) => r.u))], mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
const per = (name, f) => users.map((u) => mean(rows.filter((r) => r.u === u).map((r) => r.out[name][f]).filter((x) => !Number.isNaN(x))))
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const ci = (d) => { const b = Array.from({ length: 2000 }, () => mean(d.map(() => d[Math.floor(rnd() * d.length)]))).sort((a, b) => a - b); return [b[50], b[1949]] }
const sq = rows.map((r) => r.seq); console.log(`hidden titles that continue a series already begun: ${(100 * mean(sq)).toFixed(0)}%`)
console.log(`${type} ${key} ${process.argv[5] ?? ''}: ${users.length} people, ${rows.length} windows of ${HOLD}, seeds with a list ${(100 * mean(rows.map((r) => r.covered))).toFixed(0)}%`)
console.log('variant'.padEnd(24), 'hits/win', ' r100 ', ' n100 ', ' r500 ', '  mp  ', '| r100 vs shipped [95%]  better/worse', '| same, no sequels', '| US votes qual same shared')
const share = (name) => { const c = new Map(); for (const l of lists[name]) for (const i of l) c.set(i, (c.get(i) || 0) + 1); let s = 0, n = 0; for (const l of lists[name]) for (const i of l) { s += c.get(i) - 1; n++ } return s / n }
const B = per('shipped', 'r100'), F = per('shipped', 'f100'), report = {}
for (const name of Object.keys(rows[0].out)) { const v = per(name, 'r100'), d = v.map((x, i) => x - B[i]), [lo, hi] = ci(d), g = (f) => mean(per(name, f))
  report[name] = { hits: g('hits'), r100: g('r100'), n100: g('n100'), r500: g('r500'), mp: g('mp'), diff: mean(d), lo, hi }
  console.log(name.padEnd(24), g('hits').toFixed(2).padStart(6), g('r100').toFixed(3).padStart(7), g('n100').toFixed(3).padStart(6), g('r500').toFixed(3).padStart(6), g('mp').toFixed(3).padStart(6), `| ${(mean(d) >= 0 ? '+' : '') + mean(d).toFixed(3)} [${lo.toFixed(3)}, ${hi.toFixed(3)}] ${d.filter((x) => x > 1e-9).length}/${d.filter((x) => x < -1e-9).length}`                 .padEnd(40), (() => { const e = per(name, 'f100').map((x, i) => x - F[i]).filter((x) => !Number.isNaN(x)), [a, b] = ci(e); return `| ${(mean(e) >= 0 ? '+' : '') + mean(e).toFixed(3)} [${a.toFixed(3)}, ${b.toFixed(3)}] ${e.filter((x) => x > 1e-9).length}/${e.filter((x) => x < -1e-9).length}`.padEnd(34) })(), `| ${(100 * g('us')).toFixed(0)}% ${g('votes').toFixed(2)} ${g('q').toFixed(3)} ${g('same').toFixed(1)} ${share(name).toFixed(2)}`) }
for (const b of ['under 150 seen', '150 to 600', 'over 600']) { const us = users.filter((u) => BUCKET(rows.find((r) => r.u === u).train) === b); if (us.length) console.log(b.padEnd(16), us.length, 'people', (built ? ['top 200 +0.04', 'top 200 +0.06', 'top 200 +0.08'] : ['model+0.08', 'nearest+0.08', 'both+0.08', 'bothFlat+0.08']).map((v) => { const d = us.map((u) => mean(rows.filter((r) => r.u === u).map((r) => r.out[v].r100 - r.out.shipped.r100))); return `${v} ${mean(d) >= 0 ? '+' : ''}${mean(d).toFixed(3)} (${d.filter((x) => x > 1e-9).length}/${d.filter((x) => x < -1e-9).length})` }).join('  ')) }
if (built) console.log('films lifted per run, mean:', Object.entries(stored).map(([k, v]) => `${k}: ${mean(v.map((x) => x[0])).toFixed(0)}`).join(' | '))
writeFileSync(`/tmp/h8/out-${type}-${key}-${process.argv[5] ?? 'default'}.json`, JSON.stringify({ rows, report }))
process.exit(0)
