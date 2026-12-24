# Admin Guide

This guide covers initial setup, ongoing operations, and administrative configuration for Aperture.

---

## Getting Started

Start here if you're new to Aperture:

1. [Setup Wizard](admin/setup-wizard.md) — 8-step initial configuration
2. [Post-Setup Checklist](admin/post-setup-checklist.md) — Get recommendations running

### Platform-Specific Guides

| Platform | Guide |
|----------|-------|
| **Windows Docker Desktop** | [Windows Setup Guide](admin/windows-docker-desktop.md) — Docker Desktop + native Emby/Jellyfin |

### Advanced Deployment

| Topic | Guide |
|-------|-------|
| **External Database** | [External PostgreSQL](admin/external-database.md) — Use your own PostgreSQL server |

---

## Setup Configuration

### Media Server

| Topic | Description |
|-------|-------------|
| [Media Server Connection](admin/media-server.md) | Connect to Emby or Jellyfin |
| [Library Configuration](admin/libraries.md) | Select source libraries |
| [File Locations](admin/file-locations.md) | Path mappings for symlinks |

### External Integrations

| Integration | Description |
|-------------|-------------|
| [Integrations Overview](admin/integrations-overview.md) | Summary of all integrations |
| [Trakt](admin/trakt.md) | Rating sync, Discovery source |
| [TMDb](admin/tmdb.md) | Metadata enrichment |
| [OMDb](admin/omdb.md) | Rotten Tomatoes, Metacritic |
| [MDBList](admin/mdblist.md) | Curated lists, Top Picks source |
| [Seerr](admin/seerr.md) | Discovery requests and problem reports |
| [LLDAP](admin/lldap.md) | Email import and the account drift report |
| [Outgoing email](admin/smtp.md) | SMTP connection for notifications and newsletters |
| [n8n](admin/n8n.md) | Webhook tools for the assistant |
| [Tavily](admin/tavily.md) | Second web-search source |
| [fastCRW](admin/crw.md) | Self-hosted search and scraping for title analysis |
| [Streaming providers](admin/streaming.md) | JustWatch availability |
| [Ratings refresh](admin/ratings-refresh.md) | Nightly IMDb ratings, feeding the unified rating |

---

## AI Configuration

### Provider & Models

| Topic | Description |
|-------|-------------|
| [AI Providers](admin/ai-providers.md) | OpenAI, OpenRouter, Z.AI, Ollama, LM Studio, Unsloth Studio, etc. |
| [Embedding Models](admin/embedding-models.md) | Model selection for vectors |
| [Text Generation Models](admin/text-models.md) | Model for explanations |
| [Chat Models](admin/chat-models.md) | Model for the assistant |
| [AI Spend](admin/ai-spend.md) / [Cost Estimate](admin/cost-estimate.md) | What calls cost, measured and projected |
| [Decision Model](admin/decision-model.md) | Optional yes/no judge for evidence and analysis sources |
| [Synopsis Translation](admin/synopsis-translation.md) | Plots and film analyses in every enabled language |
| [Analysis Bench](admin/analysis-bench.md) | Compare models and prompt versions on the same sources |
| [Offsite Analysis](admin/offsite-analysis.md) | Run title analysis on another machine |

---

## AI Recommendations

### Output Configuration

| Topic | Description |
|-------|-------------|
| [Emby Home Rows](admin/home-rows.md) | Recommendations as rows on each viewer's Emby home screen |
| [Output Format](admin/output-format.md) | Legacy STRM/symlink libraries (off on a new install) |
| [Library Title Templates](admin/library-titles.md) | Name patterns for legacy libraries |

### AI Features

| Topic | Description |
|-------|-------------|
| [AI Explanations](admin/ai-explanations.md) | Generated "Why *Aperture* picked this for you" text |
| [Algorithm Tuning](admin/algorithm-tuning.md) | Weights and parameters |

---

## Feature Configuration

| Feature | Description |
|---------|-------------|
| [Top Picks](admin/top-picks.md) | Global trending lists ("Most Watched Lately" to viewers) |
| [Shows You Watch](admin/shows-you-watch.md) | Track ongoing series |
| [Newsletters](admin/newsletters.md) | Email with library title cards, sent to groups who opted in |

### Language defaults (admin)

The admin console itself is always in English; everything below is about the app people use.

Under **Admin console → Appearance → Language defaults**, the instance-wide default **app language** and default **recommendations language** (recommendation explanations, Watcher Identity, playlist text, assistant replies) are set, along with which languages people may choose for each. People choose their own from the **flag in the top bar**, beside their avatar: a list of app languages (applies at once), and under it a two-way toggle for the recommendations language — the app's own language, or one other (the server default, or the first other enabled language when the default is the app's). A Greek app with English recommendations is one click. Recommendations follow the app language unless someone picks the other option, and switching the app language from the flag keeps recommendations that matched it matching. Stored as `uiLanguage` / `aiLanguage` in the user's preferences: an empty `uiLanguage` means the server default; an empty `aiLanguage` (or `'app'`) means the same language as the app, falling back to the default recommendations language when the app language is not enabled for recommendations; a language the admin has not enabled is refused. A changed AI language applies to text written from then on; existing explanations and identities are not rewritten. Supported locale codes match `APP_LOCALE_OPTIONS` in core: `en`, `es`, `de`, `fr`, `it`, `pt`, `nl`, `ru`, `ja`, `zh`, `ko`, `hi`, `ar`, `el`.

### Gap Analysis (admin)

**Gap Analysis** (**Admin console → Library → Gap analysis**, `/admin/library/gaps`) compares TMDB movie collection membership to your synced `movies` table so you can see which franchise entries are missing, and on its **TV shows** tab compares the seasons TMDB says have aired to the episodes you hold, filterable by network ([details](admin/gap-analysis.md#tv-shows)). It is **not** the same as user [Discovery](features/discovery.md) (per-user suggestions).

**Prerequisites**

- **TMDb API key** — Admin console → Integrations → TMDB.
- **Collection metadata** — Run the **Enrich metadata** job so movies get `collection_id` from TMDb.
- **Seerr** (optional) — Only needed if you want to request missing titles; requests are always explicit (bulk or single).

**Operations**

- Use **Run analysis** on the page (or run the **`refresh-library-gaps`** or **`refresh-series-gaps`** job under Operations → Jobs). The jobs only read from TMDb, Seerr and your database — they **never** request content from Seerr automatically.
- Gap-initiated requests are stored with `source: gap_analysis` and appear on **My Requests** with a **Gap Analysis** badge; they can be filtered with the Source dropdown.
- Re-run analysis after large library syncs so counts stay accurate.

**API** — The `/api/admin/gap-analysis/*` routes are in the [API reference](api-reference.md); search the page for `gap-analysis`.

---

## Background Jobs

### Job System

| Topic | Description |
|-------|-------------|
| [Jobs Overview](admin/jobs-overview.md) | How jobs work |
| [Job Scheduling](admin/job-scheduling.md) | Configure schedules |

### Job Reference

| Category | Description |
|----------|-------------|
| [Movie Jobs](admin/movie-jobs.md) | Sync, embeddings, recommendations |
| [Series Jobs](admin/series-jobs.md) | Sync, embeddings, recommendations |
| [Global Jobs](admin/global-jobs.md) | Enrichment, Top Picks, backups |

---

## User Management

| Topic | Description |
|-------|-------------|
| [User Management](admin/user-management.md) | Manage users and recommendations |
| [User Permissions](admin/user-permissions.md) | Per-user settings and overrides |

---

## System Administration

### Maintenance

| Topic | Description |
|-------|-------------|
| [Maintenance](admin/maintenance.md) | Poster repair, legacy cleanup |
| [Backup & Restore](admin/backup-restore.md) | Protect your data |
| [Database Management](admin/database-management.md) | Stats and purge |

### Troubleshooting

| Topic | Description |
|-------|-------------|
| [API Errors](admin/api-errors.md) | Error alerts and resolution |
| [Recommended Workflow](admin/recommended-workflow.md) | Best practices |

---

## Quick Reference

### Admin Console Map

Groups in the admin nav (one page per route):

| Group | Sections |
|-------|----------|
| **Overview** | Overview |
| **Library** | Media server, Libraries, File locations, Gap analysis |
| **Integrations** | TMDB, OMDb, MDBList, Trakt, Seerr, LLDAP, Outgoing email, n8n, Tavily, fastCRW, Streaming providers, Ratings refresh |
| **AI models** | Providers & roles, Spend, Cost estimate, Embeddings, Decision model, Synopsis translation, Analysis bench, Offsite analysis |
| **Recommendations** | Algorithm & weights, Evaluation, Explanations, Output format, Library naming, Top Picks, Emby Home Rows, Shows You Watch, Discovery tuning, Genre strips, Channel web expansion |
| **Appearance** | Instance name & logo, Theme colours, Poster display, Language defaults, Translations |
| **Access** | Users, API keys, Deployment & security |
| **Communication** | Newsletters, Send groups |
| **Operations** | Jobs, Backup & restore, Poster repair, Logs, Database |
| **Help** | Admin guide |

### Default Job Schedule (seeds)

| Schedule | Jobs |
|----------|------|
| Every 15 min | `send-notification-emails` |
| Every 30 min | `sync-users` |
| Hourly | `sync-series-watch-history` (:05), `sync-watching-favorites` (:50) |
| Every 2 h | `sync-movie-watch-history` (:25) |
| Every 3 h | `sync-series` (:10), `sync-movie-libraries` (:20), `sync-series-libraries` (:35), `sync-movies` (:40) |
| Every 6 h | `enrich-metadata`, `generate-movie-embeddings` (:10), `generate-series-embeddings` (:20), `sync-trakt-ratings` (:30) |
| Daily 02:00–04:50 | `backup-database` 02:00, `refresh-ratings` 02:30, `sync-lldap-emails` 03:15, `cleanup-auth-state` 03:30, `reconcile-discovery-requests` 04:30, `find-season-recaps` 04:50 |
| Daily 05:00–07:00 | `refresh-top-picks` 05:00, `enrich-studio-logos` 05:30, `sync-home-sections` 05:45, `generate-discovery-suggestions` 06:00, `refresh-analysis-people` 06:40, `enrich-mdblist` 07:00 |
| Weekly (Sunday) | `generate-movie-recommendations` and `generate-series-recommendations` 04:00, `auto-request-top-picks`, `refresh-assistant-suggestions` and `refresh-ai-pricing` 00:00 |
| Manual until given a schedule | `full-reset-movie-recommendations`, `full-reset-series-recommendations`, `refresh-library-gaps`, `refresh-series-gaps`, `rebuild-taste-profiles`, `evaluate-recommender`, `refresh-embedding-centering`, `refresh-recommendation-explanations`, `check-recommendation-explanations`, `remove-legacy-libraries`, `generate-title-analysis`, `link-analysis-mentions`, `order-next-from-here`, `translate-title-synopses`, `translate-title-analyses`, `translate-person-biographies` |

All 45 jobs, seeded — edit per job in **Operations → Jobs** (see [Job scheduling](admin/job-scheduling.md)). The scheduler reads the `job_config` table seeded from these defaults (the definitions file's cron fields are not what it reads). Times follow `TZ` (default `America/New_York`). Missed runs do not catch up.

### Algorithm Defaults

| Weight | Movies | Series |
|--------|--------|--------|
| Similarity | 0.4 | 0.4 |
| Novelty (Genre Discovery) | 0 (off) | 0.2 |
| Rating | 0.2 | 0.2 |
| Diversity | 0.2 | 0.2 |

The first three are blended into the match score; only their shares matter, so they need not sum to 1. Diversity is applied afterwards, when the list is picked. The quality term scores each title's unified rating (IMDb with the critic scores for films, IMDb for series), not the media server's own rating.

Per-user picks default to **20** from a candidate pool of up to 50,000; reserved slots cover interest, taste-twin, and acclaimed picks. See [Algorithm tuning](admin/algorithm-tuning.md).

### Embedding Models

Embeddings run on OpenAI, Google, OpenRouter, Ollama, LM Studio or any OpenAI-compatible server, in tables from 256 to 4096 dimensions. Changing the model keeps the old set beside the new one. See [Embedding models](admin/embedding-models.md) for the catalog, the stored-sets panel and what switching costs.

---

## Support

- [User Guide](user-guide.md) — End-user documentation
- [API Reference](api-reference.md) — Developer API docs
- [Release Notes](release-notes/) — Version history

---

## Document Index

All admin documentation files:

### Setup
- [admin/setup-wizard.md](admin/setup-wizard.md)
- [admin/post-setup-checklist.md](admin/post-setup-checklist.md)
- [admin/windows-docker-desktop.md](admin/windows-docker-desktop.md)
- [admin/media-server.md](admin/media-server.md)
- [admin/libraries.md](admin/libraries.md)
- [admin/file-locations.md](admin/file-locations.md)

### Integrations
- [admin/integrations-overview.md](admin/integrations-overview.md)
- [admin/tmdb.md](admin/tmdb.md)
- [admin/omdb.md](admin/omdb.md)
- [admin/mdblist.md](admin/mdblist.md)
- [admin/trakt.md](admin/trakt.md)
- [admin/seerr.md](admin/seerr.md)
- [admin/lldap.md](admin/lldap.md)
- [admin/smtp.md](admin/smtp.md)
- [admin/n8n.md](admin/n8n.md)
- [admin/tavily.md](admin/tavily.md)
- [admin/crw.md](admin/crw.md)
- [admin/streaming.md](admin/streaming.md)
- [admin/ratings-refresh.md](admin/ratings-refresh.md)

### AI Configuration
- [admin/ai-providers.md](admin/ai-providers.md)
- [admin/embedding-models.md](admin/embedding-models.md)
- [admin/text-models.md](admin/text-models.md)
- [admin/chat-models.md](admin/chat-models.md)
- [admin/ai-spend.md](admin/ai-spend.md)
- [admin/cost-estimate.md](admin/cost-estimate.md)
- [admin/decision-model.md](admin/decision-model.md)
- [admin/synopsis-translation.md](admin/synopsis-translation.md)
- [admin/analysis-bench.md](admin/analysis-bench.md)
- [admin/offsite-analysis.md](admin/offsite-analysis.md)

### Appearance
- [admin/branding.md](admin/branding.md)
- [admin/theme-colors.md](admin/theme-colors.md)
- [admin/poster-display.md](admin/poster-display.md)
- [admin/language-defaults.md](admin/language-defaults.md)
- [admin/translations.md](admin/translations.md)

### AI Recommendations
- [admin/algorithm-tuning.md](admin/algorithm-tuning.md)
- [admin/ai-explanations.md](admin/ai-explanations.md)
- [admin/home-rows.md](admin/home-rows.md)
- [admin/output-format.md](admin/output-format.md)
- [admin/library-titles.md](admin/library-titles.md)
- [admin/evaluation.md](admin/evaluation.md)
- [admin/discovery-tuning.md](admin/discovery-tuning.md)
- [admin/genre-strips.md](admin/genre-strips.md)
- [admin/channels-web-expand.md](admin/channels-web-expand.md)

### Features & Library
- [admin/top-picks.md](admin/top-picks.md)
- [admin/shows-you-watch.md](admin/shows-you-watch.md)
- [admin/gap-analysis.md](admin/gap-analysis.md)
- [admin/overview.md](admin/overview.md)

### Communication
- [admin/newsletters.md](admin/newsletters.md)

### Jobs
- [admin/jobs-overview.md](admin/jobs-overview.md)
- [admin/job-scheduling.md](admin/job-scheduling.md)
- [admin/movie-jobs.md](admin/movie-jobs.md)
- [admin/series-jobs.md](admin/series-jobs.md)
- [admin/global-jobs.md](admin/global-jobs.md)

### Users & Access
- [admin/user-management.md](admin/user-management.md)
- [admin/user-permissions.md](admin/user-permissions.md)
- [admin/api-keys.md](admin/api-keys.md)
- [admin/deployment.md](admin/deployment.md)

### Operations
- [admin/jobs-overview.md](admin/jobs-overview.md)
- [admin/job-scheduling.md](admin/job-scheduling.md)
- [admin/movie-jobs.md](admin/movie-jobs.md)
- [admin/series-jobs.md](admin/series-jobs.md)
- [admin/global-jobs.md](admin/global-jobs.md)
- [admin/maintenance.md](admin/maintenance.md)
- [admin/backup-restore.md](admin/backup-restore.md)
- [admin/database-management.md](admin/database-management.md)
- [admin/logs.md](admin/logs.md)
- [admin/api-errors.md](admin/api-errors.md)
- [admin/recommended-workflow.md](admin/recommended-workflow.md)
- [admin/external-database.md](admin/external-database.md)
- [admin/windows-docker-desktop.md](admin/windows-docker-desktop.md)
