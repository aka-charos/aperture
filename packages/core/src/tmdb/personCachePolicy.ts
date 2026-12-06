/**
 * When a stored TMDb answer about a person (the name search, the credits, the
 * biography and dates) is used, and when TMDb is asked again. Pure; pinned by
 * `personCachePolicy.test.ts`.
 *
 * A person's record barely moves: a biography is rewritten rarely, a death
 * date once, and the credits matter here only to confirm TMDb's person is the
 * library's and to find titles the library's name match missed. So a stored
 * answer is always served as it is, and TMDb is asked again behind it:
 *
 * - A person someone VIEWS (person page, analysis hover card, any read) is
 *   checked again at most once per {@link PERSON_VIEW_RECHECK_MS}. The read
 *   answers from the cache at once and the check runs behind it; the answer
 *   says so (`refreshing`), and the client asks once more to draw what came
 *   back.
 * - The job `refresh-analysis-people` keeps the people the analyses link
 *   filled, and asks again about anyone older than
 *   {@link PERSON_DATA_MAX_AGE_MS}, waiting for the answer (`due` mode), so
 *   nobody nobody views goes stale for ever.
 *
 * Only a person never asked about is waited for on a view.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The key every person cache, and the biography translations, store a name
 * under. Pure, so the translation rules (`translation/biographyRules.ts`) can
 * share it without the database.
 */
export function normalizePersonNameKey(decodedName: string): string {
  return decodedName.trim().toLowerCase()
}

/** How often a person someone views is checked again, behind the answer. */
export const PERSON_VIEW_RECHECK_MS = 7 * DAY_MS

/** How old a stored answer may grow before the refresh job asks again. */
export const PERSON_DATA_MAX_AGE_MS = 90 * DAY_MS

/**
 * How long a background check that FAILED keeps another from starting for the
 * same person (in memory): without it, every view of a person TMDb cannot
 * answer for would send another request.
 */
export const PERSON_RECHECK_FAILURE_BACKOFF_MS = 60 * 60 * 1000

/**
 * `view`: a person is being looked at, so answer now. `due`: the refresh job,
 * which waits for TMDb when an answer is past {@link PERSON_DATA_MAX_AGE_MS}.
 */
export type PersonCacheMode = 'view' | 'due'

export type CachedAnswerUse =
  /** Nothing stored: ask TMDb and wait. */
  | { use: 'fetch' }
  /** Use the stored answer; `recheck` = ask TMDb behind it. */
  | { use: 'stored'; recheck: boolean }

/**
 * What to do with a stored answer of this age (ms since TMDb answered; null =
 * nothing stored).
 */
export function cachedAnswerUse(ageMs: number | null, mode: PersonCacheMode): CachedAnswerUse {
  if (ageMs == null || !Number.isFinite(ageMs)) return { use: 'fetch' }
  if (mode === 'due') {
    return ageMs >= PERSON_DATA_MAX_AGE_MS ? { use: 'fetch' } : { use: 'stored', recheck: false }
  }
  return { use: 'stored', recheck: ageMs >= PERSON_VIEW_RECHECK_MS }
}

/** Age of a stored answer, or null when there is none. */
export function answerAgeMs(answeredAt: Date | string | null | undefined, now: number): number | null {
  if (answeredAt == null) return null
  const at = new Date(answeredAt).getTime()
  return Number.isFinite(at) ? Math.max(0, now - at) : null
}

/** A person's stored TMDb answers, as the refresh job reads them. */
export interface PersonCacheState {
  /** No row at all: never looked up. */
  stored: boolean
  notFound: boolean
  tmdbPersonId: number | null
  /** When the name search answered (the row's `updated_at` for a not-found row). */
  searchedAt: Date | string | null
  creditsCachedAt: Date | string | null
  detailsCachedAt: Date | string | null
}

/**
 * Whether the refresh job should ask TMDb about this person now: never asked,
 * or a stored answer past {@link PERSON_DATA_MAX_AGE_MS}. Details never asked
 * for are not due: they are read only once TMDb's person agrees with the
 * library and the media server leaves a field empty, and a person they were
 * never needed for would otherwise be asked about on every run.
 */
export function personDataDue(state: PersonCacheState, now: number): boolean {
  if (!state.stored) return true
  const old = (at: Date | string | null) => {
    const age = answerAgeMs(at, now)
    return age == null || age >= PERSON_DATA_MAX_AGE_MS
  }
  if (state.notFound || state.tmdbPersonId == null) return old(state.searchedAt)
  if (state.creditsCachedAt == null || old(state.creditsCachedAt)) return true
  return state.detailsCachedAt != null && old(state.detailsCachedAt)
}
