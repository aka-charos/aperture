# Title Analysis

*Film Analysis* on a movie page, *Series Analysis* on a series page — a section near the bottom of the details column.

Every title's detail page can carry a **grounded critical analysis**: a short essay about the work itself — how it was made, what its makers were attempting, where it sits, and what critics argue about.

It is deliberately different from the **Recommended For You / How This Fits Your Taste** panel above it:

| | Insights panel | Title analysis |
|---|---|---|
| About | You — why this was picked *for you* | The work — how it was made and received |
| Written from | Your recommender's measured output | Published writing on the web |
| Same for every user | No | Yes |

The feature must be configured by an administrator (a dedicated AI model role and a web-search source); if it isn't, the section simply doesn't appear. See [AI Providers](../admin/ai-providers.md).

---

## Reading an analysis

When a title has an analysis, the section **opens by default** on its first section, usually *Context*; a title without one shows just the header. Click the header to close it; closed, it shows a short summary — how many sections it has and roughly how long it takes to read — with a pill for each section name, and clicking the header (or a pill) opens it again. Inside:

- **One section per tab**, so you read one part at a time and move on with the button at the bottom, or choose **Read all** for the whole piece in one scroll. An analysis without section labels shows as a single page. The sections, in reading order: *Context* (where the work comes from and the tradition it belongs to), *Form and Style*, *Narrative Structure* (series only), *Making* (how it was made and what its makers said they intended), and *Critical Reception* (what critics valued and faulted, and what it went on to influence). Analyses written before prompt version 9 may still show the older *Lineage and Influence*, *Stated Intent*, *Production Context* and *Critical Debate* labels until they are rewritten. The essay's paragraphs are indexed as they are written, so a heading only appears when there is substance under it.
- If your admin has synopsis translation on with film analyses included, the analysis appears in the language you're reading Aperture in, marked **Machine-translated**, with **Show original** one click away.
- A status chip in the header showing how well the analysis is grounded: **Available**, **Partial** (reviews only) or **Sparse sources**.
- A **Based on N sources** line at the bottom; **View** lists the sites the analysis was written from, and each one with a link opens in a new tab.

### People in the analysis

The people an analysis names are **links to their [person pages](person-pages.md)**, the first time each is named in a section, the way an encyclopedia links. Two kinds of name link:

- **The title's own cast and crew**, by full name or by surname alone ("Tovoli lit the night scenes"), since an analysis names makers by their choices.
- **Anyone else in your library's credits**, by full name only: the director of an earlier film it draws on, a composer it is compared to. A name links only when you can open at least one of their titles.

A name that could mean two people stays plain text rather than link to the wrong one: a surname two of the title's credits share, a surname that is also a character's name, or a name that runs into someone else's ("Herbert Zimmermann" when only a Verena Zimmermann is credited). Films and series the analysis mentions are not linked yet.

In a **machine-translated** analysis most names are written in the translation's own alphabet, so they can't be linked where they stand. Under each section a **People in this section** row lists the people the original names there, each a link; **Show original** shows the links in the text.

### Spoiler stance

The analysis is written to answer **pre-viewing questions** — how it was made, what it tries to do, where it sits — rather than what happens in it, and only one section shows at a time. No disclaimer is perfect, so treat any critical essay as one that may brush against the ending.

---

## The three states

The section is always in exactly one of three states:

1. **An analysis exists** — it is rendered.
2. **Someone asked, and there was nothing to write** — a plain reason is shown instead, e.g. *"There is too little published writing about this title to say anything grounded."* or *"Nothing substantive to report about how this one was made."* An empty result is an answer, not an error.
3. **Nobody has asked yet** — a **"Write an analysis"** button is offered. While it works you'll see *"Reading what critics wrote…"*. It takes a few minutes; you can leave the page, and the analysis is there when you come back.

---

## Rewriting

- **Rewrite this analysis** — offered when the analysis was written with an older version of the instructions that is no longer good enough; the section says so. It reads the sources again and writes the text fresh with the currently configured model.
- **Administrators** additionally get a re-run control showing the source count, how much text was read, the prompt version, which search mode produced it (self-hosted search or Google grounding), and how long it took, with the writing time beside the total. Analyses written before this was recorded show no time.
