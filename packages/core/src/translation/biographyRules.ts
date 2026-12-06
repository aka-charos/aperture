/**
 * People's biographies: which text is translated, and which (person, language)
 * pairs a run still owes. Pure; pinned by `biographyRules.test.ts`. The reads
 * and writes are in ./biographies.ts.
 *
 * A biography is the one a profile SHOWS (`shownBiography`): the media
 * server's, else TMDb's. The job translates that text, and a reader hashes the
 * text it is about to show ({@link biographyHash}): a stored translation of
 * another text is of an earlier biography, shown marked outdated until the job
 * translates the new one.
 */
import { createHash } from 'node:crypto'
import type { AppLocaleCode } from '../lib/locales.js'
import { normalizePersonNameKey } from '../tmdb/personCachePolicy.js'

/**
 * The biography a person's profile shows: the media server's own record when
 * it holds one, else TMDb's. The profile route and the translation job both
 * decide it here, so the job translates what readers see.
 */
export function shownBiography(
  serverOverview: string | null | undefined,
  tmdbBiography: string | null | undefined
): string | null {
  return serverOverview?.trim() || tmdbBiography?.trim() || null
}

/**
 * md5 of the text, as hex: the same value Postgres' `md5()` gives for the
 * text, so a stored hash can be compared in SQL or here.
 */
export function biographyHash(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex')
}

/**
 * The key and hash a stored translation of this biography is found by, or
 * null when there is no biography. The job stores under the key and hash; a
 * reader asks by the key and compares the hash ({@link biographyTranslationUse}).
 */
export function biographyLookup(
  name: string,
  biography: string | null | undefined
): { nameKey: string; hash: string } | null {
  const text = biography?.trim()
  const nameKey = normalizePersonNameKey(name)
  if (!text || !nameKey) return null
  return { nameKey, hash: biographyHash(text) }
}

/**
 * What a reader gets from the stored translation into their language:
 * - `current`: it translates exactly the biography shown;
 * - `outdated`: it translates an earlier biography, and is still shown, marked,
 *   until the job translates the new one (the reader keeps their language);
 * - `withheld`: the new biography is itself written in the reader's language
 *   (`writtenIn`, by its alphabet), so it shows instead.
 *
 * `writtenIn` is null when the alphabet cannot tell (any Latin script): the
 * translation is kept, since a Latin-script text is not known to be the
 * reader's language and dropping it is what this rule exists to avoid.
 */
export function biographyTranslationUse(
  current: boolean,
  writtenIn: string | null,
  language: string
): 'current' | 'outdated' | 'withheld' {
  if (current) return 'current'
  return writtenIn != null && writtenIn === language ? 'withheld' : 'outdated'
}

/**
 * The biography a person's profile shows, as the API decides it, and where it
 * came from: `server` (the media server's record) or `tmdb`.
 */
export interface ShownBiography {
  name: string
  text: string
  from: 'server' | 'tmdb'
}

/**
 * The language to assume when a biography's alphabet does not say (any Latin
 * script): English for TMDb's, which is asked for in English, else the
 * configured source language.
 */
export function biographyFallbackLanguage(from: ShownBiography['from'], configured: AppLocaleCode): AppLocaleCode {
  return from === 'tmdb' ? 'en' : configured
}

/** One person and the biography their profile shows. */
export interface BiographySource {
  nameKey: string
  /** As the analyses spell it; for log lines. */
  name: string
  text: string
  hash: string
  /** The language the text is written in (`aperture_text_language`). */
  sourceLanguage: AppLocaleCode
}

/** What is stored for a (person, language), keyed by {@link biographyPairKey}. */
export interface StoredBiographyState {
  /** Hash of the biography the stored translation translated. */
  translatedHash?: string
  /** Hash of the biography that last failed, and when. */
  failedHash?: string
  failedAt?: Date
}

export interface PendingBiography extends BiographySource {
  language: AppLocaleCode
  /** This exact text failed into this language on an earlier run. */
  retry: boolean
}

export const biographyPairKey = (nameKey: string, language: string) => `${nameKey}:${language}`

/**
 * The pairs still owed, in the order a run takes them: every pair never tried
 * first, in the people's order (the analyses' order, so the same every run)
 * and then the languages', then the pairs whose current text failed before,
 * oldest failure first so the tail rotates (0197's rule). A pair is owed when
 * the language is not the one the biography is written in and no translation
 * of exactly this text is stored.
 */
export function pendingBiographies(
  sources: readonly BiographySource[],
  languages: readonly AppLocaleCode[],
  stored: ReadonlyMap<string, StoredBiographyState>
): PendingBiography[] {
  const fresh: PendingBiography[] = []
  const retries: Array<PendingBiography & { failedAt: number }> = []
  for (const source of sources) {
    for (const language of languages) {
      if (language === source.sourceLanguage) continue
      const state = stored.get(biographyPairKey(source.nameKey, language))
      if (state?.translatedHash === source.hash) continue
      if (state?.failedHash === source.hash) {
        retries.push({ ...source, language, retry: true, failedAt: state.failedAt?.getTime() ?? 0 })
      } else {
        fresh.push({ ...source, language, retry: false })
      }
    }
  }
  retries.sort((a, b) => a.failedAt - b.failedAt)
  return [...fresh, ...retries.map(({ failedAt: _failedAt, ...pair }) => pair)]
}
