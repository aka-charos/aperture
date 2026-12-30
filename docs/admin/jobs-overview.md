# Jobs Overview

Background jobs power everything periodic in Aperture — syncing, embeddings, recommendations, backups. This is the operations surface for all 39 of them.

## Where It Lives

Admin console → **Operations** → **Jobs** (`/admin/ops/jobs`). Tabs: **Movies / TV Series / Global** job cards (34 jobs), plus a **Schedule** tab listing every job, including the six that have no card (`sync-users`, `refresh-assistant-suggestions`, `backup-database`, `cleanup-auth-state`, `refresh-library-gaps`, `refresh-series-gaps`), with enable toggles, and a **Chains** tab for jobs that run one after another ([Job chains](job-chains.md)).

A **Running Jobs** widget in the app bar shows what's active from anywhere; each row in it opens that job's card with its log. The admin search (⌘⇧K / Ctrl+Shift+K) finds every job by name.

## How Execution Works

- **One slot per job** — starting a job that's already running is rejected, and a message at the bottom of the screen says why. A stopped job keeps its slot until its work has actually ended. *Different* jobs run concurrently. To run jobs in order, each starting when the one before it ends, put them in a [chain](job-chains.md)
- **Stop ends a wait for an AI model at once** — "Stop Job" asks for confirmation. A job waiting for a model (analyses, the links read from them, Next from here's order, explanations, embeddings, translations) then drops the request, and most end within a second or two. What it had finished is kept; the rest stays due. A model that never answers is given up on by itself, after ten minutes for most of these jobs
- **Two jobs finish something first after a Stop** — an embeddings job that has stored new vectors re-centres the library before it ends, which takes a few minutes for a large movie library: skipping it would leave every recommendation run without a usable set. A recommendations job stopped while it writes a viewer's explanations leaves that viewer the list they had; a viewer with no list yet (a first run, or a full reset) gets theirs finished first. The card says what is still being finished, and Run works again when it has
- **Other jobs stop between steps** — they check for a Stop between units of work. The media-server syncs, the taste profile rebuild, Top Picks, poster repair and a few other jobs don't check at all: the card says cancelled, but the work runs to its end
- **No auto-retry, no priority system** — a failed job waits for its next schedule or a manual run
- **Per-job history** — the history dialog shows past runs with their logs; job cards also offer an inline "Show Logs (n)" toggle
- Scheduled recommendation runs consult an **activity gate** (a user with no new activity may be skipped) — manual runs always execute
- AI work done inside jobs is attributed per job in the [AI spend](ai-spend.md) dashboard
- **Legacy library jobs** (`sync-movie-libraries`, `sync-series-libraries`, `refresh-top-picks`) do nothing while legacy library output is switched off on [Output format](output-format.md): their cards are greyed with the reason, and a scheduled run records itself as skipped

## Job States

Jobs are **running** or **idle**. Past runs are completed, failed, or cancelled. There is no "queued" state — a job refused to start is simply refused.

## Failure Surfaces

- The run history shows the failure and its logs
- Integration failures additionally raise [API error](api-errors.md) alerts on the integration pages
- Interrupted metadata enrichment offers a **Resume / Dismiss** banner on the jobs page
- The discovery job reports its unmet prerequisites instead of running (e.g. Seerr not configured)

---

**Related:** [Job scheduling](job-scheduling.md) · [Job chains](job-chains.md) · [Global jobs](global-jobs.md) · [Movie jobs](movie-jobs.md)
