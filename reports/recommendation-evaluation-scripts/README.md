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
| `summarise.js <file> [baseline] [rows]` | prints a holdout3 result as tables (run with local `node`) |
| `twins.mjs` | twin pairs, donors' watch counts, and how many of a viewer's own top 100 a twin has watched |
| `discovery.mjs` | stored Discovery lists: term spread in the top 20, cross-viewer overlap |
| `claims.mjs` | "you loved / rewatched X" statements in explanations against watch history |
| `named.mjs <movie\|series>` | which history titles an explanation names, and whether they are the pick's evidence |
