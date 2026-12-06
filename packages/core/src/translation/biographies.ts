/**
 * People's biographies, machine-translated into the enabled UI languages: the
 * job `translate-person-biographies` over the people the title analyses link,
 * and the read a person profile makes. Rules in ./biographyRules.ts (pure).
 *
 * The job runs the same loop as synopses and analyses (`runTranslationPass`):
 * the same endpoint, model, languages, pacing key, Stop, failure ordering and
 * "five failures in a row" stop. The pairs are worked out at the start of a
 * run, in JS, because the people come from the analyses' links rather than a
 * table; each pair is handed out once.
 */
import { query } from '../lib/db.js'
import { createChildLogger } from '../lib/logger.js'
import { isValidAppLocale, type AppLocaleCode } from '../lib/locales.js'
import { resolveEffectiveUiLanguage } from '../lib/userSettings.js'
import { getSystemLanguageDefaults } from '../settings/systemSettings.js'
import { normalizePersonNameKey } from '../tmdb/person.js'
import { checkTranslationReadiness, getTranslationConfig, translateText } from './client.js'
import { runTranslationPass, type PendingPair, type TranslationJobOptions, type TranslationJobResult } from './job.js'
import { localeLiteral, textLanguageSql } from './pending.js'
import {
  biographyHash,
  biographyPairKey,
  pendingBiographies,
  shownBiography,
  type BiographySource,
  type PendingBiography,
  type StoredBiographyState,
} from './biographyRules.js'
import { resolveTranslationLanguages } from './rules.js'

const logger = createChildLogger('translation-biographies')

/**
 * Pairs attempted per run unless the operator sets otherwise. A biography is
 * a paragraph or two, one request like a synopsis.
 */
export const DEFAULT_MAX_BIOGRAPHY_TRANSLATIONS_PER_RUN = 300

/** For log lines and the per-run log; biographies have no other field. */
const FIELD = 'biography'

/** The biography each person's profile shows, with its language; people with none are left out. */
async function loadBiographySources(
  names: readonly string[],
  fallback: AppLocaleCode
): Promise<BiographySource[]> {
  // Keyed as the caches key a name; the first spelling is kept.
  const byKey = new Map<string, string>()
  for (const name of names) {
    const key = normalizePersonNameKey(name)
    if (key && !byKey.has(key)) byKey.set(key, name)
  }
  if (byKey.size === 0) return []
  const keys = [...byKey.keys()]
  const rows = await query<{ name_key: string; server_overview: string | null; tmdb_biography: string | null }>(
    `SELECT k.name_key, ms.overview AS server_overview, tp.biography AS tmdb_biography
       FROM unnest($1::text[]) WITH ORDINALITY AS k(name_key, position)
       LEFT JOIN person_media_server_cache ms ON ms.name_key = k.name_key
       LEFT JOIN person_tmdb_profile_cache tp ON tp.name_key = k.name_key
      ORDER BY k.position`,
    [keys]
  )
  const withText = rows.rows
    .map((row) => ({ nameKey: row.name_key, text: shownBiography(row.server_overview, row.tmdb_biography) }))
    .filter((row): row is { nameKey: string; text: string } => row.text != null)
  if (withText.length === 0) return []

  // The language each is written in, by the one SQL function every reader asks.
  const languages = await query<{ position: string; language: string }>(
    `SELECT t.position::text AS position, ${textLanguageSql('t.text', localeLiteral(fallback))} AS language
       FROM unnest($1::text[]) WITH ORDINALITY AS t(text, position)`,
    [withText.map((row) => row.text)]
  )
  const languageAt = new Map(languages.rows.map((row) => [Number(row.position), row.language]))
  return withText.map((row, index) => {
    const detected = languageAt.get(index + 1)
    return {
      nameKey: row.nameKey,
      name: byKey.get(row.nameKey) ?? row.nameKey,
      text: row.text,
      hash: biographyHash(row.text),
      sourceLanguage: isValidAppLocale(detected) ? detected : fallback,
    }
  })
}

/** What is stored for these people: translated hashes and recorded failures. */
async function loadStoredStates(nameKeys: readonly string[]): Promise<Map<string, StoredBiographyState>> {
  const states = new Map<string, StoredBiographyState>()
  if (nameKeys.length === 0) return states
  const [translated, failed] = await Promise.all([
    query<{ name_key: string; language: string; source_hash: string }>(
      `SELECT name_key, language, source_hash FROM person_translations WHERE name_key = ANY($1::text[])`,
      [nameKeys]
    ),
    query<{ name_key: string; language: string; source_hash: string; last_failed_at: Date }>(
      `SELECT name_key, language, source_hash, last_failed_at
         FROM person_translation_failures WHERE name_key = ANY($1::text[])`,
      [nameKeys]
    ),
  ])
  const entry = (nameKey: string, language: string) => {
    const key = biographyPairKey(nameKey, language)
    const state = states.get(key) ?? {}
    states.set(key, state)
    return state
  }
  for (const row of translated.rows) entry(row.name_key, row.language).translatedHash = row.source_hash
  for (const row of failed.rows) {
    const state = entry(row.name_key, row.language)
    state.failedHash = row.source_hash
    state.failedAt = row.last_failed_at
  }
  return states
}

/**
 * Store a translation; the same statement deletes a failure recorded for the
 * pair, so a pair that finally translates leaves the back of the queue.
 */
async function storeBiographyTranslation(pair: PendingBiography, text: string, model: string): Promise<void> {
  await query(
    `WITH cleared AS (
       DELETE FROM person_translation_failures WHERE name_key = $1 AND language = $2
     )
     INSERT INTO person_translations
       (name_key, language, source_hash, source_language, translated_text, model)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (name_key, language) DO UPDATE
       SET source_hash = EXCLUDED.source_hash,
           source_language = EXCLUDED.source_language,
           translated_text = EXCLUDED.translated_text,
           model = EXCLUDED.model,
           updated_at = NOW()`,
    [pair.nameKey, pair.language, pair.hash, pair.sourceLanguage, text, model]
  )
}

/** Record a failure (queued last on later runs). Never throws. */
async function recordBiographyFailure(pair: PendingBiography, error: string): Promise<void> {
  try {
    await query(
      `INSERT INTO person_translation_failures (name_key, language, source_hash, last_error)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (name_key, language) DO UPDATE
         SET failures = CASE WHEN person_translation_failures.source_hash = EXCLUDED.source_hash
                             THEN person_translation_failures.failures + 1 ELSE 1 END,
             first_failed_at = CASE WHEN person_translation_failures.source_hash = EXCLUDED.source_hash
                                    THEN person_translation_failures.first_failed_at ELSE NOW() END,
             source_hash = EXCLUDED.source_hash,
             last_error = EXCLUDED.last_error,
             last_failed_at = NOW()`,
      [pair.nameKey, pair.language, pair.hash, error.slice(0, 1000)]
    )
  } catch (err) {
    logger.warn({ err, nameKey: pair.nameKey, language: pair.language }, 'Could not record a failed biography translation')
  }
}

export interface BiographyJobOptions extends TranslationJobOptions {
  /**
   * The people to translate for, read only once the run is known to be able to
   * do anything (listing them reads every analysis): the people the analyses
   * link, as the executor lists them. `cancelled` ends the run with nothing done.
   */
  listPeople: () => Promise<{ names: string[]; cancelled: boolean }>
  /** Told once the people are listed, before the first request. */
  onListed?: (people: number) => void
}

export async function generateBiographyTranslations(options: BiographyJobOptions): Promise<TranslationJobResult> {
  const config = await getTranslationConfig()
  const { enabledUiLanguages } = await getSystemLanguageDefaults()
  const languages = resolveTranslationLanguages(config, enabledUiLanguages)

  if (!config.biographyEnabled) {
    throw new Error(
      "Biography translation is switched off. Turn it on in Admin → AI → Synopsis translation, under People's biographies."
    )
  }
  const readiness = checkTranslationReadiness(config, languages, 'biography')
  if (!readiness.ready) throw new Error(readiness.reason ?? 'Biography translation is not configured')

  const listed = await options.listPeople()
  if (listed.cancelled) {
    return { processed: 0, translated: 0, failed: 0, cancelled: true, budgetExhausted: false }
  }
  const sources = await loadBiographySources(listed.names, config.sourceLanguage)
  const queue = pendingBiographies(sources, languages, await loadStoredStates(sources.map((s) => s.nameKey)))
  options.onListed?.(listed.names.length)
  options.onLog?.(
    'info',
    `${listed.names.length} people linked from the analyses; ${sources.length} have a biography to translate`
  )

  const toPair = (pair: PendingBiography): PendingPair => ({
    id: pair.nameKey,
    title: pair.name,
    year: null,
    language: pair.language,
    retry: pair.retry,
    work: [
      {
        field: FIELD,
        text: pair.text,
        hash: pair.hash,
        sourceLanguage: pair.sourceLanguage,
        translate: (translateOptions) =>
          translateText(config, pair.text, pair.language, {
            ...translateOptions,
            sourceLanguage: pair.sourceLanguage,
            prompt: { kind: 'biography', instruction: config.instruction },
          }),
        store: (translation) => storeBiographyTranslation(pair, translation.text, translation.model),
        recordFailure: (error) => recordBiographyFailure(pair, error),
      },
    ],
  })

  return runTranslationPass(
    config,
    languages,
    {
      noun: 'biography',
      what: "people's biographies",
      unit: 'person',
      partitions: ['people'],
      countPending: async () => queue.length,
      // Each pair once: the queue is the run's whole list, worked out above.
      select: async (_partition, limit) => queue.splice(0, limit).map(toPair),
    },
    options,
    DEFAULT_MAX_BIOGRAPHY_TRANSLATIONS_PER_RUN
  )
}

/** A person's biography in the reader's language. */
export interface LocalizedBiography {
  language: AppLocaleCode
  /** What it was translated from. */
  sourceLanguage: AppLocaleCode
  text: string
}

/**
 * The translation of `biography` (the text the profile is about to show) into
 * the reader's language, or null. `requested` is the language the page is
 * displayed in, sent by the client; anything else falls back to the viewer's
 * effective UI language. Only a translation of exactly this text is read.
 *
 * NEVER THROWS: a profile must not fail over an optional translation.
 */
export async function resolveLocalizedBiography(
  name: string,
  biography: string | null,
  requested: string | null | undefined,
  userId: string
): Promise<LocalizedBiography | null> {
  if (!biography) return null
  try {
    const language = isValidAppLocale(requested) ? requested : await resolveEffectiveUiLanguage(userId)
    const row = (
      await query<{ translated_text: string; source_language: string }>(
        `SELECT translated_text, source_language FROM person_translations
          WHERE name_key = $1 AND language = $2 AND source_hash = $3`,
        [normalizePersonNameKey(name), language, biographyHash(biography)]
      )
    ).rows[0]
    if (!row?.translated_text) return null
    return {
      language,
      sourceLanguage: isValidAppLocale(row.source_language) ? row.source_language : language,
      text: row.translated_text,
    }
  } catch (err) {
    logger.warn({ err, name }, 'Could not read the biography translation; showing the original')
    return null
  }
}
