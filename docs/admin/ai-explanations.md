# AI Explanations

Configure whether AI-generated explanations appear with recommendations.

## Where It Lives

Admin console → **Recommendations** → **Explanations** (`/admin/recommendations/explanations`).

## The Two Switches

| Switch | Effect |
|--------|--------|
| **Include AI Explanations** | The global default: each recommended title gets a "Why *Aperture* picked this for you" note in the detail page's insights panel. With legacy library output on, it is also written at the top of the title's description in the generated libraries (the NFO `<plot>`, with a credit line). Turning it off also skips the model call that writes them |
| **Allow Per-User Overrides** | Grants users the right to choose their own preference in User Settings |

## The Three-Tier Chain

The effective setting for a user resolves as: **global default → your per-user grant → the user's own choice**.

- Grant the override permission in the **AI Override** column of the [Users](user-permissions.md) page or on the user's detail page; without it, the user sees the effective value and can't change it
- With the permission granted, the user's pick (**Explain each pick**, on the Recommendations tab of their settings; see [Recommendations settings](../features/user-settings/recommendations.md#your-picks)) wins

## What Explanations Cost and When They Appear

Explanations are generated in batches of 10 during `generate-movie/series-recommendations`, by the [Text Generation](text-models.md) role. Two operational facts matter:

- **Changes apply from the next run onward** — the UI says so, and it means it
- **Turning the setting back on does not backfill** — runs generated while explanations were off keep empty explanation fields forever; use the manual **`refresh-recommendation-explanations`** job (cancellable) to write them for the newest completed run without re-scoring

## When an Explanation Is Written Again

A regeneration usually lands on most of the picks it had before, so Aperture keeps each pick's last explanation and reuses it when everything the model was shown for that pick is unchanged: the pick's own details and evidence titles, the viewer's taste profile and favourites, the AI language, and the Text Generation model, endpoint and reasoning setting. Anything that changes one of those writes the explanation again, including an Aperture update that changes what the model is shown: the update that turned novelty off for movies writes every movie explanation once more on the next run. This applies to the scheduled run, a viewer's **Regenerate**, and both full-reset jobs.

To rewrite explanations anyway, run **`refresh-recommendation-explanations`**, or use **Rewrite** on a single pick's explanation. Neither reuses anything, and what they write becomes the text later runs keep.

## Checking What They Say

An explanation is written from the pick's own data and the titles in the user's history closest to it. When a [decision model](decision-model.md) is configured, it decides whether those titles are presented as the reason or only as context, and the writer is told which. When they are only context, the writer of a pick the scores chose is given the reason that is true instead: the pick is a close match to the user's viewing as a whole (with its reception, when better than mixed), plus a same-director or same-creator tie when there is one. Taste-twin, stated-interest and acclaimed picks keep their own reason. Without a decision model nearly every pick's closest titles count as the reason, because the closest of a long history is almost always close. When those titles do count, a film that also moved up for being among the closest to films the user liked ([Close to films they liked](algorithm-tuning.md)) may name those films too, as films they watched. Whatever the pick, a statement about the user's taste has to name the quality of the pick it refers to, or it is left out. The same card can check the finished explanations for unsupported claims, invented facts and spoilers (`check-recommendation-explanations`); that check changes nothing viewers see.

---

**Related:** [Decision model](decision-model.md) · [Text generation models](text-models.md) · [Algorithm tuning](algorithm-tuning.md) · [User management](user-management.md)
