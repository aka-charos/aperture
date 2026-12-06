/**
 * Job `refresh-analysis-people`: keeps the TMDb data of every person the title
 * analyses link stored, so an analysis hover card (and the person page)
 * answers from the cache instead of waiting on TMDb.
 *
 * Each run lists the people the stored analyses link, as a household-wide
 * reader would see them linked (core analysis `analysisLinkedPeople`), and asks
 * TMDb only about those that are due (core tmdb/personCachePolicy.ts
 * `personDataDue`): never looked up, or a stored answer past
 * `PERSON_DATA_MAX_AGE_MS`. A run where nobody is due asks TMDb nothing, so it
 * is seeded daily: new analyses get their people the next morning, and the
 * three-monthly refresh is spread over the days instead of arriving at once.
 *
 * A person is read exactly as the profile route reads them, in `due` mode
 * (personPage.ts `loadPersonProfile`), so the same caches are filled: the name
 * search, the credits, TMDb's biography and dates when TMDb's person agrees
 * with the library and the media server leaves a field empty, and the media
 * server's own record. Agreement is judged in the household's scope; a viewer
 * whose scope disagrees simply never uses what was stored.
 */

import type { FastifyBaseLogger } from 'fastify'
import {
  analysisLinkedPeople,
  forgetPersonDetails,
  loadConfiguredLibraries,
  loadPersonCacheStates,
  getPersonMediaServerDetails,
  personMediaServerDetailsDue,
  normalizePersonNameKey,
  PERSON_DATA_MAX_AGE_MS,
  personDataDue,
  resolveLibraryScope,
  type LibraryScope,
  type PersonCacheState,
} from '@aperture/core'
import { loadPersonProfile } from './personPage.js'

/**
 * People in a row TMDb left unanswered before the run stops as failed: TMDb is
 * down or the key is refused, and asking about the rest would only repeat it.
 */
export const UNANSWERED_IN_A_ROW_LIMIT = 10

export interface RefreshAnalysisPeopleResult {
  /** Analyses whose links were read. */
  analyses: number
  /** Distinct people they link. */
  people: number
  /** People due for a TMDb check this run. */
  due: number
  /** Due people TMDb answered for (now stored and current). */
  refreshed: number
  /** Due people still without a current answer (TMDb failed, or the read threw). */
  unanswered: number
  /**
   * Other people whose stored media-server record was missing or past its
   * time, read again from the media server (no TMDb request).
   */
  mediaServerRefreshed: number
  cancelled: boolean
  /** Stopped after {@link UNANSWERED_IN_A_ROW_LIMIT} unanswered in a row. */
  stopped: boolean
}

export interface RefreshAnalysisPeopleOptions {
  log: FastifyBaseLogger
  onLog: (level: 'info' | 'warn' | 'error', message: string) => void
  onListed: (due: number) => void
  onProgress: (done: number, total: number, current: string) => void
  shouldCancel: () => boolean
}

const NEVER_LOOKED_UP: PersonCacheState = {
  stored: false,
  notFound: false,
  tmdbPersonId: null,
  searchedAt: null,
  creditsCachedAt: null,
  detailsCachedAt: null,
}

/**
 * The scope the analyses' people are listed in: the household, every library
 * the operator has switched on, no account's narrowing, no rating ceiling.
 * Shared with `translate-person-biographies`, which translates for the same
 * people.
 */
export async function householdScope(): Promise<LibraryScope> {
  return resolveLibraryScope({
    libraries: await loadConfiguredLibraries(),
    userLibraryIds: null,
    maxParentalRating: null,
  })
}

/** A stored answer missing, or past the refresh job's age. */
function answerIsOld(at: Date | string | null): boolean {
  if (at == null) return true
  const time = new Date(at).getTime()
  return !Number.isFinite(time) || Date.now() - time >= PERSON_DATA_MAX_AGE_MS
}

async function stateOf(name: string): Promise<PersonCacheState> {
  return (await loadPersonCacheStates([name])).get(normalizePersonNameKey(name)) ?? NEVER_LOOKED_UP
}

export async function refreshAnalysisPeople(
  options: RefreshAnalysisPeopleOptions
): Promise<RefreshAnalysisPeopleResult> {
  const { log, onLog, shouldCancel } = options
  const scope = await householdScope()

  const listed = await analysisLinkedPeople(scope, { shouldCancel })
  const result: RefreshAnalysisPeopleResult = {
    analyses: listed.analyses,
    people: listed.names.length,
    due: 0,
    refreshed: 0,
    unanswered: 0,
    mediaServerRefreshed: 0,
    cancelled: listed.cancelled,
    stopped: false,
  }
  if (listed.cancelled) return result

  const now = Date.now()
  const states = await loadPersonCacheStates(listed.names)
  const due = listed.names.filter((name) =>
    personDataDue(states.get(normalizePersonNameKey(name)) ?? NEVER_LOOKED_UP, now)
  )
  result.due = due.length
  options.onListed(due.length)
  onLog(
    'info',
    `${listed.analyses} analyses link ${listed.names.length} people; ${due.length} need TMDb asked (never looked up, or older than 90 days)`
  )

  let unansweredInARow = 0
  for (const [index, name] of due.entries()) {
    if (shouldCancel()) {
      result.cancelled = true
      break
    }
    options.onProgress(index, due.length, name)
    let answered = false
    try {
      let detailsWanted = true
      await loadPersonProfile(scope, name, log, {
        mode: 'due',
        onFacts: (facts) => {
          detailsWanted = facts.tmdbDetailsWanted
        },
      })
      let state = await stateOf(name)
      // Stored details past their age that this read did not want (the media
      // server now fills every field, or TMDb's person no longer agrees with
      // the library, decided on credits TMDb has just answered): no page
      // shows them and the translation job ignores them, so they are
      // forgotten rather than fetched again; a later read that wants them
      // asks TMDb then. Without it the person would stay due on every run.
      if (
        personDataDue(state, Date.now()) &&
        !detailsWanted &&
        state.detailsCachedAt != null &&
        !answerIsOld(state.creditsCachedAt)
      ) {
        await forgetPersonDetails(name)
        state = await stateOf(name)
      }
      answered = !personDataDue(state, Date.now())
    } catch (err) {
      log.warn({ err, name }, 'Refreshing a person the analyses link failed')
    }

    if (answered) {
      result.refreshed += 1
      unansweredInARow = 0
    } else {
      result.unanswered += 1
      unansweredInARow += 1
      if (unansweredInARow >= UNANSWERED_IN_A_ROW_LIMIT) {
        result.stopped = true
        onLog('error', `TMDb answered for none of ${UNANSWERED_IN_A_ROW_LIMIT} people in a row; stopping`)
        break
      }
    }
  }
  options.onProgress(result.refreshed + result.unanswered, due.length, '')

  // The media server's record of everyone else: a TMDb-current person nobody
  // has opened would otherwise keep a media-server biography as old as their
  // last view, and the translation job translates what is stored.
  if (!result.cancelled) {
    const dueKeys = new Set(due.map(normalizePersonNameKey))
    const stale = (await personMediaServerDetailsDue(listed.names)).filter(
      (name) => !dueKeys.has(normalizePersonNameKey(name))
    )
    if (stale.length > 0) {
      onLog('info', `${stale.length} people's media-server records are older than a week; reading them again`)
    }
    for (const name of stale) {
      if (shouldCancel()) {
        result.cancelled = true
        break
      }
      await getPersonMediaServerDetails(name)
      result.mediaServerRefreshed += 1
    }
  }
  return result
}
