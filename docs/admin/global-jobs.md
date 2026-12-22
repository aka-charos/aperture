# Global Jobs

The Global tab (`/admin/ops/jobs`) holds every job that spans media types or serves the whole instance. Default schedules below are seeds — edit any of them per job (see [Job scheduling](job-scheduling.md)).

## Metadata Enrichment

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `enrich-metadata` | every 6 hours | TMDb (keywords, collections, crew) + OMDb (RT/Metacritic, awards) for un-enriched titles |
| `enrich-mdblist` | daily 07:00 | Letterboxd/MDBList scores, streaming providers, keywords ([MDBList](mdblist.md)) |
| `enrich-studio-logos` | daily 05:30 | Studio/network logos for Watch Stats, studio pages and title detail pages. Reads the images your media server already holds first (Emby ships its own for about 3,300 names) and asks TMDb only about the rest; never uploads anything to the media server. Also downloads again any TMDb logo whose file went missing (after a container recreate, for instance) |
| `refresh-ratings` | daily 02:30 | IMDb-dataset rating freshness — **opt-in** sources ([Ratings refresh](ratings-refresh.md)) |

The ratings job runs deliberately ahead of the recommendation run, so a regenerate scores against ratings refreshed the same night — and deliberately outside enrichment, which stamps a title once and never revisits it.

## Top Picks, Home Rows & Legacy Libraries

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `sync-home-sections` | daily 05:45 | Write the [Emby home rows](home-rows.md): Top Picks, each viewer's recommendations, what connections recommended them, and chosen playlists. Saving the home rows page runs it straight away |
| `auto-request-top-picks` | weekly, Sunday 00:00 | Optionally auto-request missing popular titles via Seerr (per-media switches + a per-run cap) |
| `refresh-top-picks` | daily 05:00 | Rewrite the legacy [Top Picks](top-picks.md) libraries, collections and playlists. Does nothing while legacy library output is off; the Top Picks list itself is computed when asked for |
| `sync-movie-libraries` / `sync-series-libraries` | every 3 h (staggered :20/:35) | Rebuild the legacy AI Picks libraries (cards live on the media-type tabs). While legacy output is off they write nothing, and only remove a frozen library its owner may no longer fully open |
| `remove-legacy-libraries` | manual | Delete every library legacy output made, with its folders and the Top Picks collection and playlist. Only runs while legacy output is switched off ([Output format](output-format.md)) |

## Discovery & Suggestions

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `reconcile-discovery-requests` | daily 04:30 | Pull live request statuses from Seerr — **ahead of suggestions on purpose**: reconciling first is what lets a title declined in Seerr come back in the same night's run rather than a day later |
| `generate-discovery-suggestions` | daily 06:00 | Re-score the discovery pool for every user with the **Discover** permission; requires **Seerr configured** (the job reports its unmet prerequisites instead of running) |

## Taste Profiles & Explanations

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `rebuild-taste-profiles` | manual | Rebuild every user's profile and detected preferences — deliberately manual: each profile carries its own refresh interval, this exists for the one-off sweep after an algorithm or embedding-model change |
| `refresh-embedding-centering` | manual | Recompute the library mean and re-centre every vector — normally automatic at the end of each embedding job; reach for it to repair a populated-but-wrong column, and run `rebuild-taste-profiles` after |
| `refresh-recommendation-explanations` | manual | Rewrite explanations for the newest completed run **without re-scoring** — use after changing the Text Generation model, to apply [decision model](decision-model.md) verdicts, or to repair generic fallbacks; cancellable |
| `check-recommendation-explanations` | manual | Ask the decision model four questions about each current explanation (context title claimed as the reason, unsupported link, invented fact, spoiler). Stores the answers for the Decision model card and changes nothing viewers see |

## Title Analysis & Translation

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `generate-title-analysis` | manual (schedulable) | Write critic-informed analyses for titles that have none, current recommendations first (each title costs a web search, a few page fetches, one model call, plus one [decision model](decision-model.md#weeding-title-analysis-sources) call for a title with pages to spare when source weeding is on; the run's log says so at the start). **Titles per run**: default 200, 1–5,000 |
| `link-analysis-mentions` | manual (schedulable) | Read each stored analysis once with the [Analysis links](ai-providers.md#the-seven-roles) model (Text Generation while that is unset) for the films, series and people it names, so the analysis can link them: to the title or person page when the library holds them, to TMDb's details for a film or series it lacks (only when the title and its director or creator agree). One short call per analysis, with reasoning at the lowest level the model offers unless the role sets one (about $0.0004 an analysis on DeepSeek V4.1 Flash with reasoning off, five times that at Low); an analysis is read again only after it is rewritten. Each run also asks TMDb again about mentions it could not answer last time. A title added to the library later needs no run: the analysis links it as soon as it is there. **Analyses per run**: default 200, 1–5,000 |
| `refresh-analysis-people` | daily 06:40 | Look up on TMDb every person the analyses link who has never been looked up, and anyone whose stored TMDb data (biography, dates, credits) is older than 90 days, so the card shown on hovering a name in an analysis opens at once. A run where nobody is due asks TMDb nothing. Viewing a person (the card or the person page) also checks them again in the background at most once a week: the stored answer shows at once and is replaced if TMDb has something newer |
| `translate-title-synopses` | manual (schedulable) | Translate plots and full synopses into the enabled interface languages ([Synopsis translation](synopsis-translation.md)). **Translations per run**: default 300 |
| `translate-title-analyses` | manual (schedulable) | Translate stored film analyses the same way. **Translations per run**: default 100 |
| `translate-person-biographies` | manual (schedulable) | Translate the biographies of the people the analyses link, after `refresh-analysis-people` has fetched them. **Translations per run**: default 300 |

A title analysis takes roughly one to three minutes, so size the per-run limit to the schedule: if a run is still going when the next one is due, that next run is skipped. Nothing is lost either way — untouched titles stay pending for the next run.

## Season Recaps

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `find-season-recaps` | daily 04:50 | Find one YouTube recap for each season, of the shows people have played or follow, that has a next season. Candidates come from TMDb's own recap listings and from fastCRW's YouTube search; each video's page is read through fastCRW for its length, views, upload date, channel and whether it may be embedded. A video is kept only when its title names the show and exactly that season (or seasons ending at it), it was uploaded after the season finished, it runs 2.5 to 45 minutes, has 5,000 views or more (TMDb's listings excepted), plays and may be embedded; anything unconfirmed is left out. A found recap is checked again every 30 days; a season with none is asked again weekly within 60 days of a new season, otherwise every 60 days. No model calls. Needs [fastCRW](crw.md). **Seasons per run**: default 25, 1–1,000 |

Each season costs one fastCRW search (about ten seconds) and up to six page reads (a few seconds each), and fastCRW serves one request at a time, so a run beside a title analysis run makes both slower. A run's log lists every season with the video chosen, or what was refused and why. If fastCRW fails three seasons in a row (a search that answers no videos at all counts as a failure, since YouTube always answers something) the run stops as failed and the stored recaps stay as they were. The show's page offers a recap only where your server numbers the seasons as TMDb does: a show with a season past TMDb's last, or fuller than TMDb's, gets none. YouTube's search and watch pages are read as pages, not through its API: if YouTube changes them, runs find nothing new until fastCRW catches up, and nothing wrong is shown meanwhile.

Viewers can report a recap as the wrong video on the show's page. That video is never picked for that season again, and the season is looked up on the next run.

## Evaluation & Gap Analysis

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `evaluate-recommender` | manual | Offline holdout evaluation — reads only, changes nothing ([Evaluation](evaluation.md)) |
| `refresh-library-gaps` | manual | Re-scan TMDb collections vs the library ([Gap analysis](gap-analysis.md)); never requests via Seerr |
| `refresh-series-gaps` | manual | Re-scan aired TV seasons vs the episodes in the library ([Gap analysis](gap-analysis.md#tv-shows)); never requests via Seerr |

## Integrations & Housekeeping

| Job | Default schedule | What it does |
|-----|------------------|--------------|
| `sync-trakt-ratings` | every 6 h at :30 | One-way Trakt → Aperture rating import for connected users (push on rate is immediate) |
| `sync-watching-favorites` | hourly at :50 | Two-way reconcile of [Shows You Watch](shows-you-watch.md) with media-server favorites |
| `sync-lldap-emails` | daily 03:15 | Import emails from [LLDAP](lldap.md) by username match |
| `send-notification-emails` | every 15 min | Email each user who switched email notifications on one message listing what is new for them ([Outgoing email](smtp.md#who-receives-email)) |
| `sync-users` | every 30 min | User import from the media server (new users, email/admin status) |
| `backup-database` | daily 02:00 | Scheduled backup ([Backup & restore](backup-restore.md)) |
| `cleanup-auth-state` | daily 03:30 | Delete expired/idle sessions and stale failed-login counters |
| `refresh-assistant-suggestions` | weekly, Sunday 00:00 | Refresh the chat welcome-screen suggestion chips from the newest completed run |
| `refresh-ai-pricing` | weekly, Sunday 00:00 | Refresh the LLM pricing catalog (Helicone) used by the [cost estimator](cost-estimate.md) |

Six jobs have **no job card** — `sync-users`, `refresh-assistant-suggestions`, `backup-database`, `cleanup-auth-state`, `refresh-library-gaps`, `refresh-series-gaps` appear only on the Schedule tab (gap analysis is run from its own page).

---

**Related:** [Jobs overview](jobs-overview.md) · [Job scheduling](job-scheduling.md) · [Recommended workflow](recommended-workflow.md)
