# Movie Details

The Movie Detail page shows everything about a specific movie — its ratings, its people, how it fits your taste, and what you can do with it. Series share the same page layout; the series-specific parts are described in [Series Details](series-detail.md).

## Page Sections

### Hero

The top of the page: full-width fanart backdrop, poster, title, year, and the key facts in one line. The poster carries a **watched tick** once you've finished it, and the director and writers (for series, the creators) are listed under the title, linked to their pages, with the language and country on the line below them.

- **Ratings** — the headline rating ("7.1 / 10"), the one your recommendations use: IMDb (60%) combined with the Metacritic and Rotten Tomatoes critic scores (40%), or IMDb alone when critics never reviewed the film. The small label beside it says which, and hovering it explains the mix. Then the external score badges where available: Rotten Tomatoes (Tomatometer and Audience), Metacritic, IMDb, TMDB, and Letterboxd. For movies with a critic consensus, the quote appears under the badges, and an awards line where one exists.
- **Genre chips** — clickable, and annotated by the recommender where it has something to say: "a genre you already watch a lot of" versus "new to you".
- **Synopsis** — with a **Read full synopsis** expander for the longer plot text. If your admin has [synopsis translation](../admin/synopsis-translation.md) on, the plot appears in the language you're reading Aperture in, marked **Machine-translated**, with **Show original** one click away.

### Actions

The hero's action row:

| Action | What it does |
|--------|--------------|
| **Open in Jellyfin / Open in Emby** | Opens the movie in your media server's app or web client |
| **Favorite / Favorited** | Sets or clears the favorite flag **on your media server**. Favorites matter: they feed your taste profile and what the recommender excludes |
| **Mark Watched / Mark Unwatched** | Marks the movie watched (or clears it) in your media server and Aperture's history. Unwatching asks for confirmation — it cannot be undone. Availability depends on a per-user permission |
| **Recommend to…** | Sends the title to people you're connected to; they find it under [Watch This](watch-this.md). Only shown if an admin has connected you with someone |
| **Trailer** | Opens the YouTube trailer in a modal |
| **Report a problem** | Report video, audio, subtitle, or other playback issues — see below |

### Rating

The star rating control (1–10) sits on the poster and in the hero. Rating affects your recommendations and syncs to Trakt if connected.

If your server has no record of you playing the movie, rating it also asks **"When did you watch *title*?"** with time bands — *This month*, *Last month*, *Earlier this year*, *Last year*, *Longer ago than that* — plus **Not now** and **I haven't seen it**. Choosing a band records the watch (dated to the band) on your media server, so your history reflects reality without a real play event. See [The Rating System](ratings.md).

---

## Community Activity

Directly under the actions, a **Community Activity** strip shows how the household has engaged with this title:

- **Watched / Plays / Favorited** counts, and for series, **Completed** and episode plays
- **Average Viewer Progress** — how far into it viewers typically get
- **Household Reach** — how this title's audience compares with the other titles you can open, from fewest to most viewers: **Niche**, **Familiar**, **Popular**, **Most watched**. Films are compared with films, and series with series. It compares titles, not people, and it doesn't appear when every title has the same audience.

The counts expand into a list of **who** watched and favorited it only for people you're allowed to see: admins see everyone, and anyone connected to others (see [Watch This](watch-this.md)) sees themselves and their connections. Everyone else sees the counts alone.

---

## Recommended For You

If the recommender scored this title for you, the page shows a personal insights panel — headed **Recommended For You** (it made your list) or **How This Fits Your Taste** (it was scored but not picked):

- **How We Calculated Your Match** — the three factors with their weight shares: **Taste Match** (similarity to your history), **Discovery** (how different it is from what you usually watch), and **Quality** (community and critic ratings), blended, then adjusted by your franchise and genre preferences. Discovery is left out when it had no weight in that run, as for movies by default.
- **Why We Think You'll Like This** — "Based on your history with similar movies:" the titles from your history closest to this one, linked. When they're only a loose match, or the pick wasn't chosen by the scores at all, the heading becomes **Closest Titles in Your Library** and says they're shown for context, not as the reason.
- **Variety In Your List** — how much this pick differs from the others chosen with it; this shapes the *order* of your list, not the match.
- **Taste twin** — sometimes the reason is a person here whose taste closely overlaps yours and who watched this. The panel says so, and in the closest-titles row it marks the ones they watched too. It names them only if they are one of your connections (see [Watch This](watch-this.md)); otherwise they stay anonymous.
- **Interests and acclaim** — a pick can also come from an interest you stated in your [Recommendations settings](user-settings/recommendations.md#your-interests), or from a slot your admin keeps for critically acclaimed titles. The AI explanation says which, and the titles below it are headed **Closest Titles in Your Library**.
- **AI explanation** — "Why *Aperture* picked this for you", a natural-language paragraph, if your admin enabled it.

---

## Film Analysis

Many titles also carry a **Film Analysis** — a grounded critical essay about the work itself, written from published sources rather than from your data. See [Title Analysis](title-analysis.md).

---

## Next from here

The right column shows what to watch after this one: the titles closest to it in feel that you haven't seen, films and shows together, each with the reason it was chosen. Your admin decides how many.

- **List** — poster cards, each with its reason underneath
- **Map** — the same suggestions drawn around this title, every line a reason they share

**See more** opens the full [Next from here](next-from-here.md) page from this title. See [Similar Titles](similarity-graphs.md) for how this relates to the Media Graph.

---

## The Info Card

The lower-left card collects the rest, most of it clickable:

| Field | Notes |
|-------|-------|
| **Cast** | Names link to their [person pages](person-pages.md) (director, writers and series creators are in the hero) |
| **Studios** | Links to the [studio page](studio-pages.md) |
| **Available On** | Streaming providers, where known |
| **Keywords** | Production metadata |
| **Cinematography / Music / Editing** | Key crew |
| **External Links** | IMDb, TMDb, TVDb |
| **Added** | When your media server added the title to its library (shown after the next library sync) |
| **Updated** | Series only: when the server last added episodes (a new season, say), shown when that is later than **Added** |
| **Part of Collection** | The franchise this belongs to; opens its [franchise page](franchises.md#a-franchise-page) |

---

## File Details

The small **ⓘ** between the title and your star rating opens the title's files, read from your media server as they are right now:

| Field | Notes |
|-------|-------|
| **Folder** | Admins only: the folder the file sits in (for a series, the show's folder), with a button that copies it; a film's file name is shown under it but isn't copied. Shown even when the media server can't be reached, from the last library sync |
| **Size** | The file's size; for a series, all its episode files added up, with how many there are |
| **Container** | MKV, MP4 and so on; for a series, how many episode files use each |
| **Versions** | A film with more than one file lists each one, each with its own folder when they're kept in different folders |
| **Subtitles** | Every subtitle language, marked when it is forced or a separate file (or in how many files it is a separate one); for a series, how many episodes carry it when not all do |

---

## Report a Problem

If something's wrong with the file — video, audio, subtitles, or something else — use **Report a problem**:

1. Pick what's wrong (Video / Audio / Subtitles / Something else)
2. For series, optionally scope it to a season and episode
3. Describe what happens and send

The report goes to your server's Seerr, where your admin triages it; your reports are listed under [My Requests](my-requests.md) → **Issues**. The button only appears when Seerr has a record of the title.

---

## Navigation

- Click any person's name for their filmography
- Click the studio for its catalog
- Every poster on the page navigates the same way

---

**Next:** [Series Details](series-detail.md)
