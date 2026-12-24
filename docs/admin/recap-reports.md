# Recap Reports

Season recaps that viewers reported as the **wrong video**, waiting for you to confirm or dismiss each report. The recaps themselves come from the [Season Recaps job](series-jobs.md#season-recaps).

## Where It Lives

Admin console → **Library** → **Recap reports** (`/admin/library/recap-reports`).

You don't have to check it: while anything is waiting, the **Admin** button in the app bar carries an orange count, its menu opens with a "reported recaps waiting for you" line that leads here, and the console's nav shows the same count beside **Recap reports**. The count is checked about once a minute.

## What a Report Does

On a show's page a viewer presses **Wrong video?** under a season's recap and picks a reason: a different season, a different show, not a recap (an episode, trailer or review), doesn't play, or something else, with an optional note. Until you rule:

- **The recap stays, covered, for everyone.** Every viewer sees it under a cover saying it was reported, even those who already pressed "I've seen it": a recap of the wrong season is usually a spoiler. **Watch anyway** still plays it.
- **The reporter can undo it.** Their row offers **Undo report** while the report is open, for a press by mistake.
- **The job leaves the season alone.** The Season Recaps job doesn't re-check a season with an open report, so it can't find the same video again while you decide.

A report never removes anything by itself.

## Ruling on a Report

Each reported recap is listed with its show (linked to the show's page), the season, the video's own title and channel, and every report on it: reason, who sent it, when, and any note. **Watch** plays the video here.

| Button | What happens |
|---|---|
| **Confirm: wrong video** | The video is never picked for that season again. The season is cleared, so viewers see no recap for it until the next Season Recaps run finds another one (or none). |
| **Dismiss: video is fine** | The recap is shown normally again, under the usual spoiler cover only. |

Either way every open report on that video closes and records your name. If someone else ruled first, the reporter withdrew it, or the season now shows another video, the page says the report was already closed and drops it from the list.

A viewer can report a recap you dismissed again later; it comes back here as a new report.

## Good to Know

- A recap is shared by every viewer and every library copy of a show, so one ruling is for everyone.
- Reports made before this page existed took effect at once; they are kept, as confirmed, in the record.
- Accounts that were removed show as "A removed account".
