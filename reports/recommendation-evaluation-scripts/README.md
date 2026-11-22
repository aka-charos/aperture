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
| `authorRerank.mjs <movie\|series> [title] [user]` | each viewer's newest stored run with the built author lift added to its stored scores (selection not re-run): tied titles in the top N, and where a named title moves; also reads `dist-next` |
| `summarise.js <file> [baseline] [rows]` | prints a holdout3/4/5 result as tables (run with local `node`; copy it to a `.cjs` name first, since the repo root is an ES module package) |
| `twins.mjs` | twin pairs, donors' watch counts, and how many of a viewer's own top 100 a twin has watched |
| `discovery.mjs` | stored Discovery lists: term spread in the top 20, cross-viewer overlap |
| `claims.mjs` | "you loved / rewatched X" statements in explanations against watch history |
| `named.mjs <movie\|series>` | which history titles an explanation names, and whether they are the pick's evidence |
