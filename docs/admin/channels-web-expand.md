# Channel & Collection Web Expansion

Let [playlists and collections](../features/playlists.md) draw on **web picks**: titles the web names as similar to a list's seeds, kept only when your library holds them.

## Where It Lives

The switch that matters is **per list**: the **Web search** section of each playlist's or collection's edit dialog, on by default. Its owner turns it on or off.

Admin console → **Recommendations** → **Channel web expansion** (`/admin/recommendations/channels`) holds one more switch, **"Include web search in scheduled auto-refresh"**. Nothing refreshes playlists or collections on a schedule today, so this switch has no effect yet.

## What Expansion Does

Two sources are asked at the same time, whichever are set up:

| Source | What it does | Set up in |
|--------|--------------|-----------|
| **Google search** | One grounded call naming 4–6 similar titles per seed | The **Web Search** AI role ([AI providers](ai-providers.md)) |
| **fastCRW** | A "movies like …" search for three seeds, a different three each run; no new search starts after 30 seconds | [fastCRW](crw.md) (its "Use in the assistant's web search" switch is about the chat only) |

Their answers go through one structuring pass (Google's model when grounding answered, otherwise Text Generation, then Chat), which keeps only titles that fit the list's preferences and genres. Each title is then matched against the owner's library; watched titles and titles outside the owner's libraries or parental rating are dropped. Only seeds of the media the list holds are searched for, and a list with no seeds is not searched at all (the preview says so). With no source set up, the list's dialog says so and generation simply uses the library.

## List Size

Each list also sets a **minimum and maximum** (default 20–40, at most 200). Web picks fill up to half the list first, picks from the library fill up to the maximum, and further web picks fill in only if the library runs short; included seeds come on top. A preview that finds fewer titles than the minimum says so. Playlists shared with other people and STRM channel output follow the same size, without the web search.

The preview is built in the background and the page asks for it every two seconds, so a slow build is never cut off by a proxy or tunnel timeout. An API restart forgets a preview in progress; the page then says it failed, and generating again starts a new one.

## Cost

A web search spends **Google grounding quota** (metered against the Web Search role's daily limit) and occupies fastCRW, which runs one search at a time, so a running title-analysis job can slow a preview. Owners who don't want either for a list can switch it off there.

---

**Related:** [Playlists (user doc)](../features/playlists.md) · [Collections (user doc)](../features/collections.md) · [AI providers](ai-providers.md) · [fastCRW](crw.md)
