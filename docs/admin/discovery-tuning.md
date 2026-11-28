# Discovery Tuning

How much Discover fetches, how hard it filters, and what it ranks by — the knobs behind the user-facing [Discover](../features/discovery.md) pool.

## Where It Lives

Admin console → **Recommendations** → **Discovery tuning** (`/admin/recommendations/discovery`). The page is **gated on TMDb** — without a configured TMDb key it can't do anything.

## How Much to Fetch

| Setting | Default | Bounds | Notes |
|---------|---------|--------|-------|
| **Candidates per source** | 200 | 20–200 | TMDb returns 20/page and Discover walks at most 10 pages — 200 is the ceiling |
| **Candidates kept per person** | 1,000 | 50–5,000 | The per-user pool after merging |
| **Titles enriched with cast and crew** | 150 | 10–500 | The detail slice (cast, backdrop) fetched for the top of the pool |
| **Titles shown per page** | 50 | 10–200 | What a user's Discover page loads |

## Quality Floors

| Setting | Default | Notes |
|---------|---------|-------|
| **Minimum votes** | 50 | 0–10,000 |
| **Minimum rating** | 5.0 | 0–10 |
| **Trakt trending window** | This week | Today / week / month / year / all time |

## Shared Candidate Pool

- **Pool ceiling** (default 3,000, 100–20,000) and **drop titles unseen for N days** (default 30, 1–365) — the shared pool is pruned per run before personalized fetching merges in. The ceiling is a memory bound on one person's run, not a quality judgement: past it, the titles a source returned most recently are kept

## Ranking Weights — and the Honesty Table

Three sliders (**Taste match** 0.6, **Popularity** 0.1, **Recency** 0.1) with live % shares. A fixed **source-quality term** (0.1) has no slider, so the defaults blend to ≈67 / 11 / 11 / 11. Taste is meant to decide; popularity and recency break ties, and **Minimum votes** is what keeps obscure titles out.

Beneath them, **"What the weights actually do"** shows the *measured* share per term from real runs, for each media type over the whole pool and over the first 20 titles of each person's ranking (as the run stored it, before their own filters and before titles they have since requested or added drop out). Read the top columns: the order of the list is decided there. Across the whole pool popularity looks weak, but at the old weights it varied more than taste among every person's top 20, so everyone was offered the same handful of new releases. Whole-pool cells are drift-flagged at ≥5 points from your setting; the top columns never are, because titles picked for a high score always show the heaviest weight below its setting, so compare them with each other. The figures are reported, not corrected.

> **Saved weights stay as they are.** Saving the page keeps only the settings you changed, so a setting left at its default follows the shipped default when it changes. Settings saved before this version hold every value, including the old 0.5 / 0.3 / 0.2, until you move the sliders. Measured on one instance, popularity 0.4 made up about half of what ordered the top 20, and the same new films led almost every list.

Changes apply on the next run (`generate-discovery-suggestions`, daily at 06:00); **Refresh** on the Discover page shows them sooner. Discover runs only for users with the **Discover** permission whose media-server account is active, and its taste match uses each user's taste profile, which `rebuild-taste-profiles` keeps current for them too.

## What's Not Configurable

Sources are fixed (TMDb Recommended / Similar / Discover; Trakt Trending / Popular / Pick; MDBList) — the only source knob is the Trakt window. Values are clamped server-side; the UI receives the bounds rather than hardcoding them.

---

**Related:** [Discover (user doc)](../features/discovery.md) · [Genre strips](genre-strips.md) · [TMDb](tmdb.md)
