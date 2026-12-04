# Channel & Collection Web Expansion

Let [playlists and collections](../features/playlists.md) draw on **web picks**: titles the web recommends for what a list is for (its name, description, preferences and seeds), kept only when your library holds them.

## Where It Lives

The switch that matters is **per list**: the **Web search** section of each playlist's or collection's edit dialog, on by default. Its owner turns it on or off.

Admin console → **Recommendations** → **Channel web expansion** (`/admin/recommendations/channels`) holds one more switch, **"Include web search in scheduled auto-refresh"**. Nothing refreshes playlists or collections on a schedule today, so this switch has no effect yet.

## What Expansion Does

Two sources are asked at the same time, whichever are set up:

| Source | What it does | Set up in |
|--------|--------------|-----------|
| **Google search** | One grounded call that runs its own searches from the list's description and preferences and names titles that belong on it | The **Web Search** AI role ([AI providers](ai-providers.md)) |
| **fastCRW** | Up to four searches a model writes from the list's description and preferences (Chat first, as someone is waiting), such as "best christmas horror comedy movies"; no new search starts after 30 seconds | [fastCRW](crw.md) (its "Use in the assistant's web search" switch is about the chat only) |

Their answers go through one structuring pass (Google's model when grounding answered, otherwise Chat, then Text Generation: someone is waiting, and Text Generation may be set to a slow service tier or high reasoning effort), which keeps only titles that fit the list's preferences and genres. Each title is then matched against the owner's library by ID, or by its whole title (edition notes like "(Remastered)" ignored; a subtitle only when the year agrees), never by a title that merely contains the name. A title named without a year that your library holds as two different films (say *A Christmas Carol*, 1938 and 2009) is left out rather than guessed. Watched titles and titles outside the owner's libraries or parental rating are dropped. A list with no description, preferences or seeds is not searched (the preview says so), and the preview lists the searches that ran. With no source set up, the list's dialog says so and generation simply uses the library.

## List Size

Each list also sets a **minimum and maximum** (default 20–40, at most 200). With web search on, web picks go in first and may fill the whole list; picks from the library (nearest to the seeds) fill what is left; included seeds come on top. When most of the seeds share a TMDb keyword (at least half of them, for example *christmas*), library picks are kept to titles carrying one of those keywords, since nearness to the average of very different seeds drifts off the theme; the preview names the tags. A preview that finds fewer titles than the minimum says so. Playlists shared with other people and STRM channel output follow the same size, without the web search.

The preview is built in the background and the page asks for it every two seconds, so a slow build is never cut off by a proxy or tunnel timeout. The list shows as soon as it exists; the one-line reasons (one model call per eight titles, on the Text Generation role) fill in after. Each list's **Explain each pick** switch (on by default) turns those calls off. Closing the preview while the list is still being built doesn't stop it: the card keeps its spinner, then says the preview is ready, and the finished list waits (also across leaving the page, for 30 minutes) until its owner opens it. An API restart forgets a preview in progress; the page then says it failed, and generating again starts a new one.

## Cost

A web search spends **Google grounding quota** (metered against the Web Search role's daily limit) and occupies fastCRW, which runs one search at a time, so a running title-analysis job can slow a preview. Owners who don't want either for a list can switch it off there.

---

**Related:** [Playlists (user doc)](../features/playlists.md) · [Collections (user doc)](../features/collections.md) · [AI providers](ai-providers.md) · [fastCRW](crw.md)
