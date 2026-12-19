# Language Defaults

Which **interface and AI output languages** users can select, and the default for each. They apply to the app people use: the **admin console and the setup wizard are always in English**, and so are the admin-only controls inside other pages.

## Where It Lives

Admin console → **Appearance** → **Language defaults** (`/admin/appearance/language`).

## The Four Controls

| Section | Control |
|---------|---------|
| **Interface (UI)** | **Available UI languages** (multi-select allowlist) + **Default UI language** (restricted to the allowlist) |
| **AI output** | **Available AI languages** + **Default AI language** |

Fourteen locales ship: en, es, de, fr, it, pt, nl, ru, ja, zh, ko, hi, ar, el (Arabic renders right-to-left). An **empty allowlist is rejected** — at least one language must stay enabled — and the active default is always kept selectable; deselecting the current default auto-moves it to the first enabled locale.

The locale list endpoint is public (the login page needs it pre-session).

## What the AI Language Actually Drives

The **AI Summaries language** is the language AI-written text is generated in: taste synopses, recommendation explanations, playlist/collection names and descriptions, and assistant replies — independent of the UI language, useful when a household browses in one language and reads summaries in another.

## What the UI Languages Also Drive

[Synopsis translation](synopsis-translation.md), when it is on, translates plots and film analyses into the enabled UI languages, so enabling a language here adds it as a translation target too (unless that card has a fixed list).

## Per-User Overrides

Users pick both languages from the **flag in the top bar** (see [Display](../features/user-settings/display.md#elsewhere)) — offered **only the locales you enabled**; the recommendations language can follow the app language or differ from it, and the flag is hidden when there is nothing to choose. A saved user override that you later remove from the allowlist falls back to the server default automatically. Right-to-left locales flip the whole interface direction, not just the text; the admin console stays left to right beside an app in Arabic. Changing the language while you are in the console changes the app around it, not the console.

---

**Related:** [Translations](translations.md) · [Display (user doc)](../features/user-settings/display.md)
