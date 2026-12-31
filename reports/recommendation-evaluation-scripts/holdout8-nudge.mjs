// Read-only: the preference nudge's inputs for holdout8.mjs NUDGE=1, from the app's own functions: each person's stored
// genre weights and franchise affinities (as they are today) and each film's franchise. Same hashed numbering as holdout8-prepare.mjs.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const P = '/app/packages/core/dist', { query } = await import(`${P}/lib/db.js`)
const { getUserGenreWeights, getFranchiseAffinityMap, buildGenreWeightMap } = await import(`${P}/taste-profile/index.js`), { getItemFranchises } = await import(`${P}/taste-profile/franchise.js`)
const { items } = JSON.parse(readFileSync('/tmp/h8/movie.json', 'utf8')), fr = await getItemFranchises(items.map((x) => x.id), 'movie')
const no = (u) => createHash('md5').update('h8' + u).digest('hex').slice(0, 8), people = {}
for (const { u } of (await query(`SELECT DISTINCT user_id::text u FROM watch_history WHERE movie_id IS NOT NULL`)).rows) people[no(u)] = { genres: [...buildGenreWeightMap(await getUserGenreWeights(u))], franchises: [...(await getFranchiseAffinityMap(u, 'movie'))] }
const strength = Number((await query(`SELECT movie_preference_strength s FROM recommendation_config WHERE id = 1`)).rows[0].s)
writeFileSync('/tmp/h8/nudge.json', JSON.stringify({ strength, franchise: items.map((x) => fr.get(x.id) ?? null), people }))
console.log('people', Object.keys(people).length, 'with genre weights', Object.values(people).filter((p) => p.genres.length).length, 'with franchises', Object.values(people).filter((p) => p.franchises.length).length); process.exit(0)
