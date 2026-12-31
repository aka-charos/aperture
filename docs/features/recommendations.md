# My Recommendations

The My Recommendations page shows AI-generated picks personalized to your taste, based on your watch history, ratings, and profile.

## Accessing Recommendations

Navigate to **Recommendations** in the sidebar (sparkle icon).

---

## Page Layout

### Tabs

Switch between content types:

- **Movies** — your movie picks
- **TV Series** — your series picks

Each tab shows a count chip, and a run line underneath: **"Last updated: … • 24 picks from 1,180 candidates."**

### View Modes

Toggle between display modes:

| Mode | Description |
|------|-------------|
| **Grid View** | Poster grid with rank badges |
| **List View** | Detailed rows with score bars |

### Regenerate

The **Regenerate** button re-runs recommendations for you, right now — no need to wait for the scheduled job or ask an admin. It syncs your latest watch history first, then scores and ranks; it usually takes a few minutes. Your current list stays on screen until the new one is ready, and you can leave the page meanwhile: the run carries on, and the page picks it up again when you come back. If a run fails, you keep the list you had.

---

## Reading a Pick

- **Rank badge** — a numbered badge (#1, #2, …), your list's order
- **Match score** — "Match Score: 87%" against your taste
- **Score bars** (list view) — **Similarity**, **Novelty**, and **Rating** shown separately
- **Reason line** — a short "why this made your list" note
- **Watch trailer / View on TMDb** — quick actions on each pick
- **Watched badge** — anything you've already seen, so it can't surprise you (picked titles exclude it; anything showing here was watched after the run)

A few picks aren't driven by the scores at all: some come from **someone here with taste like yours** (a taste twin — named only if they're one of your [connections](watch-this.md)), some from **interests you've stated** in your profile, and some are **critically acclaimed** titles the run reserves a slot for, when your admin has switched that on. The reason line says which. A borrowed pick is always one your own scores would not have reached: when the other viewer's titles are ones your own list would show you anyway, that slot goes back to your own picks.

---

## Understanding a Pick in Depth

Click any pick to open its detail page, where the insights panel breaks the match down:

- **How We Calculated Your Match** — **Taste Match** (similarity to your history), **Discovery** (novelty against what you usually watch), and **Quality** (community and critic ratings), with each factor's weight share, blended, then adjusted by your franchise and genre preferences. Discovery is left out when it had no weight in that run, as for movies by default
- **Evidence** — "Based on your history with similar movies:" the specific titles that pulled it in
- **Variety In Your List** — how much this pick differs from the others chosen with it; it shapes the order of your list, not the match
- **AI explanation** — "Why *Aperture* picked this for you", if your admin enabled it

See [Movie Details](movie-detail.md) for the full panel.

---

## How Recommendations Are Generated

### Input

The pipeline considers your watch history, your ratings, your taste settings — genre weights, franchise affinities, stated interests, the libraries that count (see [Recommendations settings](user-settings/recommendations.md)) — and community/critic ratings. Your watch history is synced immediately before every run, so recently watched titles are excluded properly.

Your favorites count too. A favorite you haven't watched yet tells Aperture you want it, so it counts a little less than something you watched. A title you watched and kept as a favorite for a while counts extra. An explanation never says you watched a title that is only on your list. When the titles you watched that sit nearest a pick are judged not to be its reason, the explanation says so: the pick fits what you watch overall (and is well liked, when it is), rather than leaning on a film it merely sits near. How often that is judged depends on your admin's setup. Anything it says about your taste points at something in the pick itself.

Directors and creators count as well. When you have watched and liked three or more films by the same director (or shows by the same creator), meaning you rated them 7 or more or left them unrated, their other titles get a small lift in your list. The insights panel names that person and the titles of theirs you watched, and the explanation can say so.

So do single films you liked. Your taste as a whole is an average, and an average can miss a film that is very close to one of your favorites. So a film that is among the closest to films you liked also moves up a little, and the insights panel names them: *Among the closest films to Rififi, Ghost Dog and 6 more, which you watched.* This starts once you have liked more than 50 films and is at full strength from 150. It works for movies only.

### Scoring Weights

Each candidate is scored with configurable weights:

| Factor | Default | Description |
|--------|---------|-------------|
| **Similarity** | 40% | Match to your taste profile |
| **Novelty** | Off for movies, 20% for series | How much it expands your horizons |
| **Rating** | 20% | Community and critic scores |
| **Diversity** | 20% | Variety across your final list |

The rating is one number. For movies it combines the IMDb rating (60%) with the Metacritic and Rotten Tomatoes critic scores (40%), each put on IMDb's scale first; a movie critics never reviewed uses its IMDb rating alone. Series use their IMDb rating, because critic scores for shows are rare.

You can customize these (or switch to your own weights entirely) under **Advanced** in [Recommendations settings](user-settings/recommendations.md). Only the ratio between them matters — they're normalized automatically.

### Exclusions

Content is excluded if:

- You've already watched it — played, or progressed at least 5% into it (unless you switched on **Suggest titles I have already watched**)
- It's in a library your admin excluded, or one the media server doesn't let your account open (whether you get movie picks, series picks or both follows from the libraries you can open)
- You've favorited it — it's still scored for transparency, but never picked (you've already found it)

How **disliked** titles are treated — excluded entirely, or allowed like any other title — is your choice under **Titles you rated low** in [Recommendations settings](user-settings/recommendations.md).

---

## Recommendations in Your Media Server

On Emby, your picks can also appear as **rows on your Emby home screen** — one for movies, one for series — when your admin has switched home rows on. You can switch them off or move them on the **Emby home screen** tab of your settings; see [Emby Home Screen](user-settings/home-screen.md).

Some servers still use the older **AI Picks libraries** ("*YourName*'s AI Picks - Movies" / "- TV Series"), sorted by rank with the rank burned into the posters. That output is being phased out and is off on new installs; see [Virtual Libraries](virtual-libraries.md).

---

## Improving Recommendations

- **Rate more content** — ratings are the strongest taste signal; use the full 1–10 scale
- **Be honest about dislikes** — low ratings teach the model what to avoid
- **State your interests** — the **Your interests** card in [Recommendations settings](user-settings/recommendations.md) feeds picks directly
- **Tune the weights** — more similarity for comfort, more novelty for discovery
- **Check your taste settings** — the genres and franchises listed should read like you

---

**Next:** [Most Watched Lately](top-picks.md)
