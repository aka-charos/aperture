# Series Jobs

The TV Series tab (`/admin/ops/jobs`) — the series-side pipeline, including episodes.

## The Pipeline

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `sync-series` | every 3 h at :10 | Pull the series library and episodes from the media server |
| `sync-series-watch-history` | **every hour** | Episode-level play states and progress for all users — hourly because episode data changes faster than movies |
| `generate-series-embeddings` | every 6 h at :20 | Embeds **series and episodes** — episode vectors power the assistant's episode search |
| `generate-series-recommendations` | **weekly, Sunday 04:00** | Score and select per-user series picks (activity gate applies to scheduled runs) |
| `sync-series-libraries` | every 3 h at :35 | Rebuild the legacy "AI Picks - TV Series" libraries from the newest completed run. Writes nothing while legacy library output is off ([Output format](output-format.md)) |
| `enrich-metadata` | every 6 h | TMDb+OMDb enrichment (Global tab — shared with movies) |

On their own schedules, jobs are **not chained** — the staggering is for load-spreading, not sequencing. To run them in order, build a [job chain](job-chains.md). The one ordering rule that matters: **watch history before recommendations** (runs exclude watched episodes; the job syncs history itself as a safety net, but after a big import, run history manually first).

## Scheduled vs Manual Runs

- **Scheduled runs** skip users with no new activity since their last run
- **Manual runs** (the Run button, or per-user from [user management](user-management.md)) always execute
- Every schedule is editable per job (see [Job scheduling](job-scheduling.md))

## Full Reset

`full-reset-series-recommendations` deletes **all** series recommendations and rebuilds from scratch — **manual-only**, with a warning dialog before it runs. It re-scores everything (minutes of model calls); reserve it for embedding-model or algorithm changes, and prefer per-user regeneration otherwise. Explanations are the exception: one whose inputs are unchanged (the same pick, evidence, taste profile, language and Text Generation model) is kept rather than written again — see [AI explanations](ai-explanations.md#when-an-explanation-is-written-again).

## Episode Embeddings

The largest embedding tables in a real library are the **episode** tables — a long-running show contributes thousands of vectors:

- Episode vectors are gated by the **episode embeddings** toggle on the [Embeddings](embedding-models.md) page — with it off, this job embeds series only
- The assistant's episode search exists **only** when episode embeddings are enabled and populated
- Watch storage: the [Embeddings](embedding-models.md) page shows per-set sizes, and episodes dominate them

## Season 00 (Specials) Handling

In the legacy libraries, the writer keeps specials from jumping the queue on Emby shelves:

- Season 00 is written as a **hidden placeholder** entry with a future `dateadded`, so it sorts last rather than first
- Its NFO plot carries an explanatory note, so it's identifiable if it's ever seen
- Nothing is skipped — specials remain playable and progress-tracked

## Season Recaps

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `find-season-recaps` | daily 04:50 | Find one YouTube recap for each season, of the shows people have played or follow, that has a next season. Candidates come from TMDb's own recap listings and from fastCRW's YouTube search; each video's page is read through fastCRW for its length, views, upload date, channel and whether it may be embedded. A video is kept only when its title names the show and exactly that season (or seasons ending at it), it was uploaded after the season finished, it runs 2.5 to 45 minutes, has 5,000 views or more (TMDb's listings excepted), plays and may be embedded; anything unconfirmed is left out. A found recap is checked again every 30 days; a season with none is asked again weekly within 60 days of a new season, otherwise every 60 days. No model calls. Needs [fastCRW](crw.md). **Seasons per run**: default 25, 1–1,000 |

Each season costs one fastCRW search (about ten seconds) and up to six page reads (a few seconds each), and fastCRW serves one request at a time, so a run beside a title analysis run makes both slower. A run's log lists every season with the video chosen, or what was refused and why. If fastCRW fails three seasons in a row (a search that answers no videos at all counts as a failure, since YouTube always answers something) the run stops as failed and the stored recaps stay as they were. The show's page offers a recap only where your server numbers the seasons as TMDb does: a show with a season past TMDb's last, or fuller than TMDb's, gets none. YouTube's search and watch pages are read as pages, not through its API: if YouTube changes them, runs find nothing new until fastCRW catches up, and nothing wrong is shown meanwhile.

Some shows have no season recaps on YouTube at all (a case-of-the-week mystery gets episode uploads and compilations, never "Season 3 Recap"). When two seasons of one show in a row turn up no video titled as a recap of that show, the run stops searching it: its other due seasons are stored as having none, without a search and without using up the run's season cap, and are asked again on the usual 60-day cadence. A season that already has a recap keeps it. The run's log says which show was skipped and why.

Viewers can report a recap as the wrong video on the show's page. A report removes nothing by itself: the recap stays for everyone under a cover saying it was reported, the job leaves that season alone, and you confirm or dismiss it under [Recap reports](recap-reports.md). Confirming means that video is never picked for that season again, by anyone, and the season is looked up on the next run.

## Reading the Results

- `selected_rank` from the newest completed run is the order on My Recommendations, and in the legacy AI Picks libraries and their poster badges; [Emby home rows](home-rows.md) read the same run
- A viewer with no series library they can open gets no series run
- A failed run leaves the previous picks in place — check the run history and logs before assuming "no recommendations"
- Series watched-state exclusions treat **5%+ episode progress** as "watched" for recommendation purposes

---

**Related:** [Jobs overview](jobs-overview.md) · [Movie jobs](movie-jobs.md) · [Embedding models](embedding-models.md)
