# Person Pages

Person pages cover anyone in your library's credits — actors, directors, writers, creators, cinematographers, composers, editors — with their work from your library, plus everything else they've done that you can request.

## Accessing Person Pages

1. **Click a name** — anywhere on a movie or series detail page: cast lists, director, writers, creator, cinematography, music, editing
2. **A name in a film analysis** — the people an analysis names are links (see [Title Analysis](title-analysis.md#people-and-titles-in-the-analysis))
3. **Watch Stats** — the Most Watched Actors / Directors breakdowns have a **Full filmography** link per person
4. **Direct URL** — `/person/Person%20Name`

---

## Page Layout

### Header

- **Profile photo** over a **rotating fanart backdrop**
- Name, plus **Born** (with current age) and, where applicable, **Died** (with age at death)
- A **Biography**, clamped with **More / Less** when it runs long

The biography, dates and birthplace come from your media server's record of the person. Emby and Jellyfin often leave that record empty, so any part it lacks is filled in from TMDb (in English).

When your administrator has turned on biography translation, the biography of someone a title analysis mentions is shown in the language you read Aperture in, marked **Machine-translated**, with **Show original** to switch back. When the original biography has been updated since it was translated, you keep reading the earlier translation with a note saying so and **Show updated original** beside it, until the translation is redone.

Header chips summarize the person's footprint in your library: **"12 as Actor"**, **"3 as Director"**, **"20 Movies"**, **"4 Series"**.

The page opens at once with the name. The photo, dates and biography fill in as they arrive, then the titles, then the TMDb section below. A placeholder holds each part's place until then.

### Filmography From Your Library

Everything of theirs your library holds, in poster carousels **grouped by media type and role** — the same grouping as the TMDb section below: *Movies · Acting*, *Movies · Director*, *TV Series · Creator*, and so on. A title they both acted in and directed appears in both rows. A film's camera, music and editing credits have rows of their own: *Movies · Cinematography*, *Movies · Music*, *Movies · Editing*.

Roles come from your media server's credits (cast, directors, writers), a show's creators, and a film's cinematographer, composer and editor (filled in from TMDb when your library is enriched), and TMDb adds the rest — producing and other crew — for titles it can match. A title in your library that TMDb credits the person on also appears when your media server's cast list leaves them out, as it can for someone billed far down. Cards carry the standard overlays:

- Watched tick, or an **episode-progress badge** (8/24) for series
- Your **star rating**, hover-rateable
- The **Shows You Watch** toggle on series entries
- Rating where known

Click any poster for its detail page.

---

## Not in Your Library

The second half answers the question the library can't: **the person's other credits, pulled from TMDb** — up to 80 titles you don't have.

- Titles are **grouped by media type and role** — acting, directing, producing, writing, creating, other crew
- **Media** (All / Movies / TV) and **Role** filter dropdowns narrow the grid
- Each missing title can be **requested via Seerr** right there — the same request pipeline as [Discover](discovery.md)
- For series, a **season selector** picks specific seasons rather than the whole show
- Titles already requested show their **request status** chip

This is how a person page becomes a watchlist: find the film you've never heard of, ask for it, and track it under [My Requests](my-requests.md).

---

## Tips

- **Follow a director** — their page doubles as a completeness checklist for your library, with the gaps flagged for requesting
- **The role filters matter for hyphenates** — an actor who also directs keeps both bodies of work separate
- **Rate from the carousels** — ratings here feed the same taste profile as everywhere else

---

**Next:** [Studio Pages](studio-pages.md)
