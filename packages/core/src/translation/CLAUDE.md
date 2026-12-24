# Synopsis translation — local rules

Loaded when working in `packages/core/src/translation/`. The integration's shared rules (endpoint, prompts, streaming, pacing, failures, synopses and analyses) are in the repo-root CLAUDE.md, "Synopsis translation is library METADATA". Evidence: [F-219](../../../../docs/aperture-forensics.md#f-219).

## People's biographies

- **Switch and job.** Own switch `biographyEnabled` (absent = off), job `translate-person-biographies`, seeded manual. It runs over the people `refresh-analysis-people` keeps (`analysisLinkedPeople` via `getHouseholdLibraryScope()`), using the synopsis `instruction` under a biography prompt (`buildBiographySystemPrompt`).
- **The job translates what the profile shows, decided by the API.** The job never reads the person caches itself. The executor hands it each person's text from `storedShownBiographies` (`apps/api/src/routes/discover/personPage.ts`).
  - That function decides from stored answers only, never asking TMDb or the media server. Its rule is `storedBiographyState`, pure, pinned against `profileFrom` in `test:routes`.
  - The media server's biography comes first, merged by `shownBiography` as the route merges it.
  - TMDb's biography counts only when its details were read for the person the name search found, and once that person agrees with the library according to the stored credits.
  - `none` is said only when stored answers settle it, because it deletes the person's translations. Anything not yet asked is `unknown`.
- **Source language.** A TMDb text falls back to English when its alphabet doesn't say (`biographyFallbackLanguage`); a media-server text falls back to the configured source language.
- **Storage.** Translations live in `person_translations`, keyed by (name_key, language), with md5 of the translated text (`biographyHash`, computed in JS and pinned against Postgres `md5()`). Failures go to `person_translation_failures`.
- **Reading.** A reader asks by key (`biographyLookup` → `resolveLocalizedBiography`, which never throws). `biographyTranslationUse` (pure) then decides:
  - `current`: the stored hash matches the text shown.
  - `outdated`: the stored translation is of an earlier text. It is still served, marked: the person page shows a notice with Show updated original, and the hover card adds a caption. This differs from synopses, which hide a stale translation.
  - `withheld`: the new text's alphabet proves it is in the reader's language. Latin script proves nothing, so the translation is kept.
  - Language detection runs only for an outdated row.
  - The quick profile asks with the page's `lang` only, with no settings read.
- **Pruning, each run, only on a complete listing** (`analysisLinkedPeople().complete`: a skipped analysis, a missing Trails index or mentions waiting for a re-read leave people out). The job deletes translations of people no longer listed, and of people `storedShownBiographies` reports as `withoutBiography`. It never deletes a replaced text's translation, which the next translation overwrites. It drops failures of replaced texts. An empty listing prunes nothing.
- **Pending pairs** are worked out in JS each run (`pendingBiographies`). `runTranslationPass` is generic over partitions, and each work item carries its own `store` and `recordFailure`. The settings card shows no pending count, because only the job lists the people.
