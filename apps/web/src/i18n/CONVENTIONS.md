# Web i18n conventions

## Usage

- Import `useTranslation` from `react-i18next` and call `const { t } = useTranslation()`.
- User-visible strings use `t('namespace.key')` or `t('namespace.key', { var: value })` for interpolation.
- Prefer plain `t()` over `<Trans>` unless you need inline markup; then use `Trans` from `react-i18next`.

## Key naming

- Use nested objects in `locales/*/translation.json` (e.g. `admin.dashboard.systemStatus`).
- **Admin strings are in English only; viewer strings are translated.** An admin string is one nobody but an admin ever sees, wherever it is drawn. Who sees a string is declared, not read off its prefix: [`audience.ts`](./audience.ts) lists the admin-only namespaces (`settings<Thing>`, `jobsUi`, `setup`, `adminInline`…), and everything else is a viewer's.
- **How the admin side stays English.** Admin screens and controls are mounted inside [`EnglishOnly`](../components/EnglishOnly.tsx), which hands [`englishI18n`](./englishOnly.ts) to every `useTranslation` and `Trans` under it, so shared components and viewer strings (`common.save`) read in English there too, left to right even beside an app in Arabic. Write ordinary `t()` inside it. Format dates and numbers with the `i18n` from `useTranslation()`, never the imported instance, which speaks the app's language.
- **One admin-only string inside a page everybody opens** goes under `adminInline` and is drawn with `const adminT = useAdminT()`. Name it `adminT`: the test looks for that call.
- **Admin dates and numbers are English too.** Use `adminDateTime` / `adminDate` / `adminTime` and `toLocaleString(ADMIN_LOCALE)` from [`lib/adminFormat.ts`](../lib/adminFormat.ts). A call that names no language follows the browser; `adminFormat.test.ts` fails on one.
- `audience.test.ts` re-derives all of this from the source, key by key, and runs in CI. It fails on an admin string a viewer can see, on a viewer string only an admin sees, on an admin screen mounted outside `EnglishOnly`, and on an admin namespace in any locale but English. When a genuinely admin-only module lives outside `pages/admin|settings|jobs|setup`, add it to `ADMIN_SURFACE_PATHS`. What it cannot see is a string gated by something other than the word `isAdmin` (a prop, a field only admins are sent): file those by hand.
- The audience is also what the Translations editor's **Audience** filter selects on, and what every script below copies.
- Keep keys stable once shipped; rename only with a migration pass across all locale files.

## Locales

- **Source of truth**: `locales/en/translation.json`.
- **Loading**: English is in the entry chunk as the fallback. Every other language is its own chunk, listed in [`localeLoaders.ts`](./localeLoaders.ts) and fetched when it becomes active; a new locale needs a line there and in `supportedLngs` in `config.ts`. Never import another locale's file statically, and read a locale's shipped strings through `loadLocaleTree`.
- Other languages under `locales/<code>/translation.json` should keep the **same key structure** as English's viewer strings, and hold no admin namespace. Until every key is localized, i18next still falls back to English for missing keys; you can also **copy** missing keys from English into each locale so files stay structurally aligned (see below).

### Syncing missing keys from English

From `apps/web`:

1. **`pnpm i18n:sync`** — Deep-merges the viewer strings of English into each non-English locale. **Existing translations are never overwritten.** New keys get English text until a translator replaces them.
2. **`pnpm i18n:delta`** (requires git) — Writes `scripts/i18n/delta/missing-from-en.json` (subtree that was absent in the **last committed** non-English locale vs current English; same shape for every locale) and splits it into `delta/chunk-NN.json` (~20KB each) for batched translation. Viewer strings only, like the sync.
3. After a model or translator produces `chunk-01-de.json` (same shape as `chunk-01.json`), apply it:

   `node scripts/i18n/apply-translated-chunk.mjs de scripts/i18n/delta/chunk-01-de.json`

   Repeat for each chunk and each locale. Commit English + locale updates before re-running `i18n:delta` so the git diff reflects only new gaps.

### Linguistic translation at scale

Filling **all** missing strings (~1.4k per locale × 13 non-English locales) is done in batches: translate each `chunk-NN.json` per target language, then apply with `apply-translated-chunk.mjs`. Cursor subagents or an MT API with a glossary for product terms (`Aperture`, `TMDb`, `Seerr`, etc.) work well; preserve `{{…}}` interpolation and `_plural` keys exactly.

## Pluralization

- i18next (v21+, v26 here) picks a key by the language's **CLDR plural category**: `key_one` / `key_other` in English, but `_few` and `_many` in Russian, `_zero` / `_two` / `_few` / `_many` in Arabic, `_two` in Hebrew, `_many` in Spanish, French, Italian and Portuguese (millions), and `_other` alone in Japanese, Korean and Chinese. `new Intl.PluralRules(lang).resolvedOptions().pluralCategories` lists them. The old `_plural` suffix is not read.
- **A missing category falls back to ENGLISH, not to the language's own `_other`** (measured: a Russian file with only `_one` / `_other` renders "3 titles" in English for 2, 3, 5 and 11). `i18n:sync` only stamps the categories English has, so a translated plural must add the language's other categories by hand. Most plural strings translated before 2026-09-29 carry only `_one` / `_other` and leak English for those counts; the social-feature strings carry every category.
- A label with a count that does not inflect (`Watched: {{count}}`) can be a single key without a suffix: i18next tries the category first and then the bare key, in the same language.

## RTL (Arabic)

- **RTL locale list** is defined in web as [`localeDirection.ts`](./localeDirection.ts) and must stay aligned with `isRtlLocale` / `RTL_LOCALE_CODES` in [`packages/core/src/lib/locales.ts`](../../packages/core/src/lib/locales.ts) (core is not imported in the browser bundle). The app sets `document.documentElement.dir` and uses MUI **`direction`** plus Emotion **`stylis-plugin-rtl`** via [`RtlProviders`](../RtlProviders.tsx).
- Prefer **logical CSS** in new UI: `marginInline*`, `paddingInline*`, `borderInline*`, `insetInlineStart` / `insetInlineEnd` instead of `left`/`right` where mirroring matters.
- **Menus and anchored overlays**: if you hardcode `anchorOrigin` / `transformOrigin` with `horizontal: 'right'`, flip to `'left'` when `theme.direction === 'rtl'` (see `Layout` user menu).
- **Horizontal scroll / carousels**: `scrollBy({ left })` is not mirrored by CSS; use `theme.direction` or test in RTL and invert deltas where needed (see `BaseCarousel`, `ContentCarousel`, `Home` carousels).
- **Canvas/SVG graphs** (e.g. similarity graph) may stay LTR for coordinates; treat full mirroring as a follow-up if needed.

## English-only exceptions

- **`apps/web/src/pages/setup/constants/waitingMessages.ts`** — Large rotating list of humor/cultural-reference strings used during setup job waits. Do **not** move these into `translation.json` unless there is a deliberate project to translate or replace them; i18n tooling should not flag this file as “missing keys.”

## API error messages (frontend)

- The API often returns **English** `error` / `message` strings. Full backend localization is separate (e.g. `Accept-Language` and server catalogs).
- **Pragmatic pattern**: keep the **raw server text** for debugging, and optionally frame it with translated chrome:
  - Use `withServerMessageDetail(t, message)` from `lib/withServerMessageDetail.ts`, which maps to `common.errors.serverMessage` (`{{message}}` in English; other locales may add a prefix or label).
  - For assistant tool failures, use `assistant.toolErrorTitle` + `assistant.toolErrorBody` (see `ToolResultError`).
- **Optional**: if an endpoint returns a **stable machine-readable `code`**, you can map `code → i18n key` in a small object next to the caller and show `t('errors.<code>')` with a fallback to `withServerMessageDetail`. Do not invent codes; only map what the API actually returns.
- **Assistant stream errors** follow this pattern: the chat endpoint emits `AI_ERROR:<code>:<detail>` (codes defined in `apps/api/src/routes/assistant/helpers/errors.ts`), mapped to `assistant.streamError*` keys in `Thread.tsx` with the raw detail shown as debugging context.
