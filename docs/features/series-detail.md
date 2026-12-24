# Series Details

The Series Detail page shows everything about a TV series — its episodes and your progress through them, what's missing from your server, and how it fits your taste. It shares its layout with [Movie Details](movie-detail.md).

## Page Sections

### Hero

Full-width fanart backdrop, poster, title, year, and the key facts in one line.

- **Status chip** — **Continuing** (green) while new episodes are still coming; otherwise **Ended**
- **Ratings** — the headline rating ("8.4 / 10"), the one your recommendations use; for series that is the IMDb rating, because critic scores for shows are rare. Then the critic score where available, and the external badges (Rotten Tomatoes, Metacritic, IMDb, TMDB, Letterboxd) with the critic consensus quote
- **Created By** — the show's creator, linked to their person page
- **Synopsis** — translated into your language, with **Show original**, when your admin has synopsis translation on
- **Seasons / Episodes / avg per episode** chips
- **Genre chips** — annotated by the recommender ("a genre you already watch a lot of" vs "new to you")

### Actions

| Action | What it does |
|--------|--------------|
| **Open in Jellyfin / Open in Emby** | Opens the series in your media server |
| **Favorite / Favorited** | Sets the favorite flag on your media server — for a series, this is also how it lands on [Shows You Watch](shows-you-watch.md) |
| **Add to Watching / Watching** | Toggles the series on your Shows You Watch list directly |
| **Trailer** | Opens the YouTube trailer in a modal |
| **Recommend to…** | Sends the series to people you're connected to; they find it under [Watch This](watch-this.md) |
| **Report a problem** | Report video/audio/subtitle issues, scoped to a season or episode if you like |

The 1–10 star rating sits on the poster and in the hero. Unlike movies, rating a series never asks when you watched it.

---

## Episodes

The **Episodes** section is where series live:

### Season pills

Each season is a pill with a **segmented progress bar** and a legend:

| Segment | Meaning |
|---------|---------|
| Watched | Episodes you've played |
| In progress | Started but unfinished |
| Not watched | Available to you |
| Missing | Aired but not on your server |

Pills read "12 / 24 watched", "N in progress", "Complete", or "N missing".

### Episode list

Expand a season to see its episodes: thumbnail with a resume bar, episode number and title, community rating chip, air date, and always-visible overview. **"Next up"** marks the episode you're on, with **Resume S2·E5**, **Play next**, or **Continue · 62%** actions.

### Missing seasons

A **"Not on your server"** card appears when aired episodes aren't available to you — with a **Request via Seerr** button that files the request through [Discover](discovery.md)'s pipeline. See [My Requests](my-requests.md) to track it.

### Season recaps

Picking a season can show a **Recap of season N**: a YouTube video that sums the season up, for catching up before the next one. **Watch recap** plays it here, in YouTube's player; press **CC** in the player for English captions when the row says it has them.

- **Only checked videos are offered.** A recap is shown only when its title names the show and that exact season, it was uploaded after the season finished, and it is a real recap: not a trailer, a review, a single episode or a whole-series summary. Many seasons have none.
- **Spoiler cover.** If you haven't played that season here, the recap is covered: no channel, no picture. You may have watched it elsewhere, so **I've seen it, show** lifts the cover for that season and every earlier one, and remembers it.
- **Wrong video?** If a recap is the wrong show or season, press it and say what's wrong. Your administrator checks the report; until then the recap stays for everyone on this server, covered, with a note that it was reported (**Watch anyway** still plays it). Pressed it by mistake? **Undo report** takes it back while it is waiting. If the administrator agrees, that video is never offered for that season again, to anyone, and another is looked for.

Recaps are found by a background job your administrator runs, so a new season's recap can take a few days to appear. A show whose seasons your server numbers differently from TMDb (some anime, split seasons) gets none, so that a recap never lands on the wrong season.

---

## Community Activity

A strip under the actions shows how the household engages with the series — watched/favorited counts, **Completed**, **episode plays**, and **Average Viewer Progress** across all episodes. Admins, and anyone connected to others, can expand the counts to the names of the watchers they're allowed to see (see [Movie Details](movie-detail.md#community-activity)).

---

## Recommended For You

If the recommender scored this series for you, the insights panel explains the pick — **Recommended For You** or **How This Fits Your Taste**, the **Taste Match / Discovery / Quality** breakdown with weight shares, the closest titles from your history (headed as the reason only when they really are one), the **taste-twin** note (naming them only if they are one of your connections), and the AI explanation if enabled. See [Movie Details](movie-detail.md) for the full tour.

A **Series Analysis** may also be available — see [Title Analysis](title-analysis.md).

---

## Next from here

The right column shows what to watch after this series: the titles closest to it in feel that you haven't seen, shows and films together, each with its reason, as a **List** or a **Map**. **See more** opens the full [Next from here](next-from-here.md) page; see [Similar Titles](similarity-graphs.md).

---

## Managing Watched State

The series detail page doesn't offer un-watch controls — episode, season, and whole-series **un-watch** actions live on your [Watch History](watch-history.md) page, alongside the mark-watched controls for movies.

---

**Next:** [Title Analysis](title-analysis.md)
