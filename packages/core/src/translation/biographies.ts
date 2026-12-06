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
import { textLanguageSql } from './pending.js'
import {
  biographyFallbackLanguage,
  biographyHash,
  biographyLookup,
  biographyPairKey,
  biographyTranslationUse,
  pendingBiographies,
  type BiographySource,
  type PendingBiography,
  type ShownBiography,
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

/**
 * The people's biographies with their hash and language; a person listed
 * twice (two spellings of one key) keeps the first.
 */
async function toSources(
  shown: readonly ShownBiography[],
  fallback: AppLocaleCode
): Promise<BiographySource[]> {
  const byKey = new Map<string, ShownBiography>()
  for (const person of shown) {
    const key = normalizePersonNameKey(person.name)
    const text = person.text.trim()
    if (key && text && !byKey.has(key)) byKey.set(key, { ...person, text })
  }
  if (byKey.size === 0) return []
  const people = [...byKey.entries()]

  // The language each is written in, by the one SQL function every reader
  // asks. A TMDb biography is asked for in English, so English is its fallback;
  // the media server's falls back to the configured source language.
  const languages = await query<{ position: string; language: string }>(
    `SELECT t.position::text AS position, ${textLanguageSql('t.text', 't.fallback')} AS language
       FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS t(text, fallback, position)`,
    [people.map(([, p]) => p.text), people.map(([, p]) => biographyFallbackLanguage(p.from, fallback))]
  )
  const languageAt = new Map(languages.rows.map((row) => [Number(row.position), row.language]))
  return people.map(([nameKey, person], index) => {
    const detected = languageAt.get(index + 1)
    return {
      nameKey,
      name: person.name,
      text: person.text,
      hash: biographyHash(person.text),
      sourceLanguage: isValidAppLocale(detected) ? detected : biographyFallbackLanguage(person.from, fallback),
    }
  })
}

/**
 * Forget what no reader can be shown: the people the analyses no longer link,
 * and the people whose stored answers settle that their profile has no
 * biography (`withoutKeys`). A translation of a biography since replaced is
 * KEPT: readers are shown it, marked outdated, until this run's translation of
 * the new text overwrites it (a failure leaves it up). Failures recorded for a
 * replaced text say nothing about the new one and go. Called only for a
 * complete listing; an empty one removes nothing too (no analysis links
 * anyone, or something went wrong), since translations cost requests to
 * rebuild.
 */
async function pruneStaleBiographies(
  listedKeys: readonly string[],
  withoutKeys: readonly string[],
  sources: readonly BiographySource[]
): Promise<number> {
  if (listedKeys.length === 0) return 0
  const gone = `(name_key <> ALL($1::text[]) OR name_key = ANY($2::text[]))`
  await query(
    `DELETE FROM person_translation_failures t
      WHERE ${gone}
         OR EXISTS (SELECT 1 FROM unnest($3::text[], $4::text[]) AS cur(name_key, hash)
                     WHERE cur.name_key = t.name_key AND cur.hash <> t.source_hash)`,
    [listedKeys, withoutKeys, sources.map((s) => s.nameKey), sources.map((s) => s.hash)]
  )
  const removed = await query(`DELETE FROM person_translations WHERE ${gone}`, [listedKeys, withoutKeys])
  return removed.rowCount ?? 0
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
   * The people to translate for and the biography each one's profile shows,
   * read only once the run is known to be able to do anything (listing them
   * reads every analysis): the people the analyses link, with the biography the
   * API's profile rule decides from stored answers (`storedShownBiographies`),
   * so the job translates exactly what a reader is shown. `names` is everyone
   * listed, `biographies` those with one. `cancelled` ends the run with
   * nothing done.
   */
  listPeople: () => Promise<{
    names: string[]
    biographies: ShownBiography[]
    /** Listed people whose stored answers settle that their profile shows no biography. */
    withoutBiography: string[]
    /**
     * The listing left nobody out (every analysis read, the Trails index
     * there). Translations are pruned only by a complete listing.
     */
    complete: boolean
    cancelled: boolean
  }>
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
  const sources = await toSources(listed.biographies, config.sourceLanguage)
  const listedKeys = [...new Set(listed.names.map(normalizePersonNameKey).filter(Boolean))]
  const withoutKeys = [...new Set(listed.withoutBiography.map(normalizePersonNameKey).filter(Boolean))]
  const pruned = listed.complete ? await pruneStaleBiographies(listedKeys, withoutKeys, sources) : 0
  if (!listed.complete) {
    options.onLog?.('warn', 'The people list is incomplete this run; no translations were removed')
  }
  const queue = pendingBiographies(sources, languages, await loadStoredStates(sources.map((s) => s.nameKey)))
  options.onListed?.(listed.names.length)
  options.onLog?.(
    'info',
    `${listed.names.length} people linked from the analyses; ${sources.length} have a biography to translate` +
      (pruned > 0 ? `; removed ${pruned} translation(s) no reader can be shown` : '')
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
  /**
   * The translation is of an earlier biography: the one shown has changed
   * since, and the next `translate-person-biographies` run translates it.
   * Absent = a translation of exactly the biography shown.
   */
  outdated?: true
}

/**
 * The translation of `biography` (the text the profile is about to show) into
 * the reader's language, or null. `requested` is the language the page is
 * displayed in, sent by the client; anything else falls back to the viewer's
 * effective UI language (`userId` null: no fallback, nothing read without
 * `requested`). A translation of an earlier biography is still returned,
 * marked `outdated`, so the reader keeps their language until the job
 * translates the new text and can open the updated original; except when the
 * new biography is itself written in the reader's language.
 *
 * NEVER THROWS: a profile must not fail over an optional translation.
 */
export async function resolveLocalizedBiography(
  name: string,
  biography: string | null,
  requested: string | null | undefined,
  userId: string | null
): Promise<LocalizedBiography | null> {
  const lookup = biographyLookup(name, biography)
  if (!lookup) return null
  try {
    const language = isValidAppLocale(requested)
      ? requested
      : userId != null
        ? await resolveEffectiveUiLanguage(userId)
        : null
    if (!language) return null
    // The stored translation whatever text it was made from: one of an earlier
    // biography is still served, marked, until the job translates the new one.
    const row = (
      await query<{ translated_text: string; source_language: string; current: boolean }>(
        `SELECT translated_text, source_language, source_hash = $3 AS current
           FROM person_translations
          WHERE name_key = $1 AND language = $2`,
        [lookup.nameKey, language, lookup.hash]
      )
    ).rows[0]
    if (!row?.translated_text) return null
    // Only an outdated translation needs the new text's language (rare): the
    // alphabet's answer, or null for Latin script, which it cannot tell apart.
    const writtenIn = row.current
      ? null
      : ((
          await query<{ written_in: string | null }>(
            `SELECT ${textLanguageSql('$1::text', 'NULL')} AS written_in`,
            [biography]
          )
        ).rows[0]?.written_in ?? null)
    const use = biographyTranslationUse(row.current, writtenIn, language)
    if (use === 'withheld') return null
    return {
      language,
      sourceLanguage: isValidAppLocale(row.source_language) ? row.source_language : language,
      text: row.translated_text,
      ...(use === 'outdated' ? { outdated: true as const } : {}),
    }
  } catch (err) {
    logger.warn({ err, name }, 'Could not read the biography translation; showing the original')
    return null
  }
}
