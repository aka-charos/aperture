/**
 * The author term: a candidate by a director (films) or creator (shows) whose
 * work the viewer keeps finishing gets a small, stated lift on its match.
 *
 * Why it exists (F-202): the canonical text carries the director, but the taste
 * vector averages hundreds of titles, so "four Wes Anderson films finished"
 * reaches the ranking as a faint pull on a 3,072-dimension average. Measured,
 * unwatched films by a director a viewer finished three times sat 16-35% of the
 * way down their pool. A held-out test put `weight x min(1, n/3)` at 0.06 at
 * neutral-to-better on prediction while doubling those titles in the top 25.
 *
 * Pure and free of the database, so the rule is pinned by authorAffinity.test.ts
 * and both pipelines read the same one.
 *
 * What counts is the viewer's own record, read the way Next from here reads it
 * (nextFromHere/rules.ts `titleWeight`): a rating decides alone (6+ for, 5
 * nothing, 4 or below against), an unrated title finished is a mild yes, a
 * title started and dropped says nothing. A title is LIKED, and so counts
 * towards the tie's strength, only from Next from here's `LIKED_WEIGHT` (a 7,
 * or finished unrated): a lukewarm 6 still counts for the person's mean but
 * never makes them someone the viewer "keeps coming back to". A person whose
 * record with this viewer is mixed to negative gets no lift, however many
 * titles they made.
 */

import { LIKED_WEIGHT, titleWeight } from '../../nextFromHere/rules.js'
import { normalizeName } from '../../trails/rules.js'

/** The lift a full-strength author tie adds to a match (0-1 score units). */
export const DEFAULT_AUTHOR_WEIGHT = 0.06

/**
 * The admin ceiling. Past this the term stops being a nudge: at 0.3 a proven
 * director's weakest film outranks most of the viewer's best matches.
 */
export const MAX_AUTHOR_WEIGHT = 0.3

/** Liked titles by one person at which the tie reaches full strength. */
export const AUTHOR_FULL_AT = 3

/** How many of the viewer's titles are stored per person, for the panel and the writer. */
export const AUTHOR_TITLES_STORED = 5

/** A show counts as finished at this share of the library's regular episodes. */
export const SERIES_FINISHED_SHARE = 0.5

/** One title in the viewer's record, with the people who made it. */
export interface AuthorRecordTitle {
  id: string
  /** Directors (films) or creators (shows), as stored. */
  people: string[]
  /** The viewer's 1-10 rating, or null. */
  rating: number | null
  /** Played (film) or watched past SERIES_FINISHED_SHARE (show). */
  finished: boolean
}

/** What the viewer's record says about one person. */
export interface AuthorStanding {
  /** As first written in the record. */
  name: string
  /** Titles of theirs the viewer liked, strongest first (capped at AUTHOR_TITLES_STORED). */
  likedIds: string[]
  /** How many titles of theirs the viewer liked (uncapped). */
  liked: number
  /** In (0, 1]: min(1, liked / AUTHOR_FULL_AT). */
  affinity: number
}

/** Folded name → standing, for people whose record with this viewer is positive. */
export type AuthorIndex = Map<string, AuthorStanding>

/**
 * Build the index once per run from the viewer's record.
 *
 * A person is kept only with at least one liked title and a positive mean over
 * every title of theirs the viewer has an opinion on (titleWeight != 0), so two
 * films loved and two hated is a mixed record, and gets nothing. The mean's sign
 * is the sum's, which is what is tested.
 */
export function buildAuthorIndex(record: readonly AuthorRecordTitle[]): AuthorIndex {
  const people = new Map<string, { name: string; total: number; liked: Array<{ id: string; weight: number }> }>()
  for (const title of record) {
    const weight = titleWeight({ rating: title.rating, finished: title.finished })
    if (weight === 0) continue
    // One credit per person per title, whatever the source repeats.
    const seen = new Set<string>()
    for (const raw of title.people) {
      if (typeof raw !== 'string') continue
      const key = normalizeName(raw)
      if (!key || seen.has(key)) continue
      seen.add(key)
      let entry = people.get(key)
      if (!entry) {
        entry = { name: raw.trim(), total: 0, liked: [] }
        people.set(key, entry)
      }
      entry.total += weight
      if (weight >= LIKED_WEIGHT) entry.liked.push({ id: title.id, weight })
    }
  }

  const index: AuthorIndex = new Map()
  for (const [key, entry] of people) {
    if (entry.liked.length === 0 || entry.total <= 0) continue
    // Strongest first; the record's own order breaks ties, so a caller that
    // reads it most-recent-first shows the most recent.
    const likedIds = entry.liked
      .map((item, order) => ({ ...item, order }))
      .sort((a, b) => b.weight - a.weight || a.order - b.order)
      .slice(0, AUTHOR_TITLES_STORED)
      .map((item) => item.id)
    index.set(key, {
      name: entry.name,
      likedIds,
      liked: entry.liked.length,
      affinity: Math.min(1, entry.liked.length / AUTHOR_FULL_AT),
    })
  }
  return index
}

/** A candidate's tie to the viewer's record: its strongest person decides. */
export interface AuthorMatch {
  /** In (0, 1]. */
  affinity: number
  /** Every person of the candidate the index holds, strongest first. */
  people: AuthorStanding[]
}

/** Null when no person of the candidate is in the index. */
export function authorMatchFor(people: readonly string[] | null | undefined, index: AuthorIndex): AuthorMatch | null {
  if (!people || people.length === 0 || index.size === 0) return null
  const found: AuthorStanding[] = []
  const seen = new Set<string>()
  for (const raw of people) {
    if (typeof raw !== 'string') continue
    const key = normalizeName(raw)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const standing = index.get(key)
    if (standing) found.push(standing)
  }
  if (found.length === 0) return null
  found.sort((a, b) => b.liked - a.liked || a.name.localeCompare(b.name))
  return { affinity: found[0].affinity, people: found }
}

/**
 * The lift actually applied to `score`: `weight x affinity`, never past 1.
 * A weight outside [0, MAX_AUTHOR_WEIGHT] or not finite is read as 0 (off),
 * never clamped up into a lift nobody configured.
 */
export function authorLift(score: number, affinity: number, weight: number): number {
  if (!Number.isFinite(weight) || weight <= 0 || weight > MAX_AUTHOR_WEIGHT) return 0
  if (!Number.isFinite(affinity) || affinity <= 0) return 0
  return Math.max(0, Math.min(1, score + weight * Math.min(1, affinity)) - score)
}

/**
 * Apply the term to a scored pool, in place: each candidate's finalScore gains
 * its lift. Returns what each lifted candidate stores. Run AFTER the preference
 * nudge, so the panel can show it as its own step and the lift is exactly what
 * the setting says (the nudge would otherwise scale it by remaining headroom).
 *
 * The caller re-sorts. A weight of 0 (off) touches nothing and returns empty.
 */
export function applyAuthorLifts<C extends { id: string; finalScore: number }>(
  candidates: C[],
  peopleById: ReadonlyMap<string, readonly string[]>,
  index: AuthorIndex,
  weight: number
): Map<string, StoredAuthorMatch> {
  const stored = new Map<string, StoredAuthorMatch>()
  if (authorLift(0, 1, weight) === 0 || index.size === 0) return stored
  for (const candidate of candidates) {
    const match = authorMatchFor(peopleById.get(candidate.id), index)
    if (!match) continue
    const lift = authorLift(candidate.finalScore, match.affinity, weight)
    candidate.finalScore += lift
    stored.set(candidate.id, storedAuthorMatch(match, lift))
  }
  return stored
}

/** What a candidate stores in score_breakdown.authorMatch. */
export interface StoredAuthorMatch {
  /** The lift applied to the match, after the cap at 1. */
  lift: number
  people: Array<{ name: string; titleIds: string[]; liked: number }>
}

export function storedAuthorMatch(match: AuthorMatch, lift: number): StoredAuthorMatch {
  return {
    lift,
    people: match.people.map((p) => ({ name: p.name, titleIds: p.likedIds, liked: p.liked })),
  }
}

/**
 * A stored tie re-read against the viewer's record as it is now, keeping the
 * lift the run applied (that is part of the score the run stored; only the
 * people and titles it names are refreshed). Nobody left in the record = the
 * lift with `people: []`, which every reader shows as the step with no name.
 *
 * The pick itself never counts: at run time it was unwatched, but the viewer
 * may have watched it since, and a tie naming the recommended title as one of
 * its own director's films would be nonsense. When the record holds the pick,
 * the index is rebuilt without it (so `liked` and the affinity are right too);
 * otherwise the shared index is used as is.
 */
export function retieAuthorMatch(
  stored: StoredAuthorMatch,
  pickId: string,
  people: readonly string[] | null | undefined,
  record: readonly AuthorRecordTitle[],
  index: AuthorIndex = buildAuthorIndex(record)
): StoredAuthorMatch {
  const own = record.some((title) => title.id === pickId)
    ? buildAuthorIndex(record.filter((title) => title.id !== pickId))
    : index
  const match = authorMatchFor(people, own)
  return match ? storedAuthorMatch(match, stored.lift) : { lift: stored.lift, people: [] }
}

/**
 * Read score_breakdown.authorMatch back. Defensive at every step: the column
 * is JSONB with no schema, and runs from before the term have no key at all,
 * which reads as null (no tie, no lift).
 *
 * A stored lift with no readable person still reads back, with `people: []`:
 * the lift is part of the score the run stored, and the panel must keep it as
 * its own step even once the refresh finds nobody left to name
 * (explanationRefresh.ts) or the titles left the library.
 */
export function readAuthorMatch(scoreBreakdown: unknown): StoredAuthorMatch | null {
  if (typeof scoreBreakdown !== 'object' || scoreBreakdown === null) return null
  const raw = (scoreBreakdown as Record<string, unknown>).authorMatch
  if (typeof raw !== 'object' || raw === null) return null
  const { lift, people } = raw as Record<string, unknown>
  if (typeof lift !== 'number' || !Number.isFinite(lift) || !Array.isArray(people)) return null
  const read: StoredAuthorMatch['people'] = []
  for (const person of people) {
    if (typeof person !== 'object' || person === null) continue
    const { name, titleIds, liked } = person as Record<string, unknown>
    if (typeof name !== 'string' || !name || !Array.isArray(titleIds)) continue
    const ids = titleIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    read.push({ name, titleIds: ids, liked: typeof liked === 'number' && Number.isFinite(liked) ? liked : ids.length })
  }
  return { lift, people: read }
}
