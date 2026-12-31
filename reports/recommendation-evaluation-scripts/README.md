# Scripts behind `reports/recommendation-evaluation.md`

All read-only: SELECT queries and pure scoring functions from the deployed `packages/core/dist`. Run inside the app container (Git Bash on the Docker host shown):

```bash
export MSYS_NO_PATHCONV=1
docker cp runs.mjs aperture:/tmp/runs.mjs
docker exec -e LOG_LEVEL=fatal -w /app/packages/core aperture node /tmp/runs.mjs movie
```

| script | what it measures |
|---|---|
| `runs.mjs <movie\|series>` | each viewer's newest stored run: picks' similarity rank, term spread in the top 200, cross-viewer overlap |
| `ablate.mjs <movie\|series>` | stored runs re-ranked with quality, novelty or the preference nudge removed |
| `holdout3.mjs <movie\|series>` | 20-title holdout per viewer: shipped blend vs its terms removed, a director/creator term, bookmark-weight variants (about 15 min for movies: the embedding matrix load dominates) |
| `holdout4.mjs <movie\|series> [prod\|showfav] [out.json]` | holdout3 plus the agreed favourite rules (bookmark 0.85 dated by first sight; ×1.5 only after 20 titles, 90 days or a rewatch); writes its result to a file inside the container (large output through a pipe gets cut off by `process.exit`) |
| `holdout5.mjs <movie\|series> [x\|showfav] [out.json]` | the author term as built (F-202) against the additive rule measured first, on the F-201 centroid; imports `recommender/shared/authorAffinity.js` from a new build copied to `packages/core/dist-next` (remove it afterwards) |
| `holdout6.mjs <movie\|series> [out.json]` | one centroid against forced 2/3-cluster splits (max-merged, as the multi-cluster path would), nearest-watched-title scoring and a centroid + nearest-title hybrid, each alone and through the shipped blend, on the F-201 weights; summarise with `summarise6.cjs <file> [broad-train-size] [variant]` |
| `holdout7.mjs <movie\|series> [out.json]` | holdout6's second pass: weight-aware cluster merges (z-scored similarity + β·ln weight; smooth ln Σ weight·exp z) and weight quotas, scored against the recent answer key and a key spread over the whole history (titles played within 3 days of a held-out one leave training); summarise with `summarise7.cjs <file> [broad-train-size]` |
| `holdout8-prepare.mjs <movie\|series>`, then `holdout8.mjs <movie\|series> [recent\|spread] [windows] [default\|skeptical]` | a lift for titles high on the stored model orders, or among the nearest titles, of what someone liked, on the live blend (F-236), against a stranger's lists and a lower quality weight; several windows per person, bootstrap intervals over people, sequels set apart; `holdout8.mjs movie lists` prints what enters and leaves each list and why. `BUILT=<core dist>` scores the rule as built (`likedLists.ts` from that build) instead; `NUDGE=1`, after `holdout8-nudge.mjs`, puts the genre and franchise nudge in the shipped score |
| `diversityNudge.mjs <movie\|series> [out.json] [shipped]` | each enabled viewer's newest run re-selected by the shipped MMR at weight 0, the admin's weight and the dispersion-nudged weight: picks that change, mean pairwise similarity of each list; movie vectors parsed by the script unless `shipped` (the image's own loader, which dropped every movie vector before F-207); carries its own copy of the nudge, removed from the app (F-208) |
| `diversitySweep.mjs <movie\|series> [out.json]` | holdout (20 most recent engaged titles hidden, every viewer, shipped blend, F-201 weights): the list picked by the shipped MMR at diversity weights 0, the admin's ×0.7 / ×1 / ×1.2, 0.2, 0.3 and 0.5, redundancy on raw vectors as production reads them; hidden titles in each list, its mean pairwise similarity, picks changed against weight 0 |
| `authorRerank.mjs <movie\|series> [title] [user]` | each viewer's newest stored run with the built author lift added to its stored scores (selection not re-run): tied titles in the top N, and where a named title moves; also reads `dist-next` |
| `summarise.js <file> [baseline] [rows]` | prints a holdout3/4/5 result as tables (run with local `node`; copy it to a `.cjs` name first, since the repo root is an ES module package) |
| `twins.mjs` | twin pairs, donors' watch counts, and how many of a viewer's own top 100 a twin has watched |
| `discovery.mjs` | stored Discovery lists: term spread in the top 20, cross-viewer overlap |
| `claims.mjs` | "you loved / rewatched X" statements in explanations against watch history |
| `named.mjs <movie\|series>` | which history titles an explanation names, and whether they are the pick's evidence |
