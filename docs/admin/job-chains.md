# Job Chains

Run jobs one after another: each step starts when the one before it ends, so a step always works on what the step before it wrote.

## Where It Lives

Admin console → **Operations** → **Jobs** (`/admin/ops/jobs`), **Chains** tab (`/admin/ops/jobs#chains`).

Each chain is a card: its name, when it runs and when it next will, how its last run went, and its steps as a row of chips. While it runs, the chips fill in one by one (done, failed, waiting, skipped) and the step being worked shows its job's progress. Click a chip to open that job's card and its log.

## Making a Chain

**New chain** offers an empty chain or one of the starting chains below. Either way it opens in the editor first, set to run only when you start it, so nothing runs until you choose when.

In the editor:

- **Steps** — add jobs from the list (grouped as on the job tabs) and drag them into order. A chain holds up to 12 steps, and a job appears once
- **If it fails** — per step: **stop** the chain (the default), or **carry on** to the next step. Carry on suits a step nothing after it needs, such as MDBList when its daily quota runs out. A step that is cancelled always stops the chain
- **When it runs** — the same choices as a job's schedule (daily, weekly on chosen days, every two weeks, every N hours, or only when you run it), in the same time zone
- **Also runs on its own** — a step whose job has its own schedule says so, with a link that switches that schedule off. Nothing switches it off for you: a job can keep its own timer and be in a chain

The editor warns, without refusing, when a step comes before a job whose output it reads — for example **Generate Movie Embeddings** before **Enrich Metadata**, whose keywords and crew go into the embedded text.

## How a Chain Runs

- **Each step is a normal job run.** It is started exactly as the job's **Run** button starts it, so it shows on its card and in the running-jobs widget, writes its own history row, and keeps every rule the job already has: one run at a time, the media-server jobs taking turns, the per-run item cap, the legacy-library switch
- **A scheduled chain's steps are scheduled runs.** The recommendation jobs' activity gate behaves as it does on their own timer; **Run now** runs every step as a manual run, which always does the work
- **If a step's job is already running** when its turn comes, the chain looks at when that run started. One that started after the previous step ended counts as the step (the chain waits for it and takes its outcome). One that started earlier may have missed what the previous step wrote, so the chain waits for it to finish and then runs the job again. A chain you started with **Run now** only counts a run someone else started by hand: a run on the job's own schedule may skip work (the recommendation jobs' activity gate), so it is waited out and the job runs again. The chip says which happened
- **Stop** ends the chain: no further step starts, and a step the chain started itself is cancelled, even one that has only just begun. A run it joined was started by someone else and keeps going
- **One run of a chain at a time.** A firing while it is still running is skipped and logged
- **A restart** ends a running chain. Its run shows as interrupted, and its next firing starts it afresh from step one. Missed firings are not caught up, as for jobs
- **Switching a chain's schedule off** (the switch on its card) stops its firings; **Run now** still works
- **A chain that no longer fits the jobs** (after an update removed or renamed one of its jobs, or made one run only when started) does not run, on schedule or from Run now. Its card says why; its schedule switch still turns it off, and the editor fixes the steps

## Starting Chains

| Chain | Steps |
|-------|-------|
| Movie library refresh | Sync Movies → Enrich Metadata → Enrich MDBList (carries on) → Generate Movie Embeddings → Translate Title Synopses |
| TV library refresh | Sync Series → Enrich Metadata → Enrich MDBList (carries on) → Generate Series Embeddings → Translate Title Synopses |
| Recommendations | Sync Movie Watch History → Sync Series Watch History → Refresh Ratings (carries on) → Generate Movie Recommendations (carries on) → Generate Series Recommendations (carries on) → Sync Home Sections |
| Top Picks and home rows | Refresh Top Picks → Sync Home Sections |
| Discovery | Reconcile Discovery Requests → Generate Discovery Suggestions |
| Title analysis | Generate Title Analysis → Read Links from Analyses (carries on) → Refresh Analysis People (carries on) → Translate Person Biographies (carries on) → Translate Title Analyses |

Edit any of them before saving. Jobs that only run when someone starts them (the full resets, rebuilding taste profiles, removing legacy libraries and the other one-off sweeps) can be in a chain that runs only when you start it, never in a scheduled one.

## History

The history button lists a chain's last runs: when, whether on schedule or from Run now, how long, and how each step ended. The 50 newest runs per chain are kept. Deleting a chain deletes its history; its jobs and their own schedules are untouched.

---

**Related:** [Job scheduling](job-scheduling.md) · [Jobs overview](jobs-overview.md)
