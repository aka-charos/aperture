/**
 * The question a model is asked about one title: the title and its nearest
 * neighbours, chosen by the page's own scoring with no viewer in it (nothing
 * seen, nobody's favourites), across every enabled library. Used by the job
 * and by the batches worked through outside the app. F-228.
 */

import { createHash } from 'node:crypto'
import { query } from '../lib/db.js'
import type { LibraryScope } from '../lib/libraryScope.js'
import { resolve } from '../trails/index.js'
import { formatTitleRef, type TitleRef } from '../trails/rules.js'
import { similaritiesTo } from './closeness.js'
import { MIN_CANDIDATES, type OrderQuestion, type OrderSubject } from './orderPrompt.js'
import { creditLift } from './rules.js'
import { searchNeighbours } from './search.js'
import { scoreCandidates, tasteContext, type Candidate } from './taste.js'

/** Candidates of the title's own media type, and of the other. Past the 80th of its own, a model found almost nothing right. */
const OWN_TYPE = 80
const OTHER_TYPE = 30
/** Deep enough for both: 100 of its own type and 50 of the other (similarity/crossMedia.ts). */
const SEARCH_LIMIT = 150

export type QuestionResult =
  | { status: 'ok'; question: OrderQuestion }
  /** Out of the enabled libraries, or gone. */
  | { status: 'missing' }
  /** Too little to choose between: no embedding, or a very small library. */
  | { status: 'tooFew'; title: string; candidates: number }

/** Order that says nothing about where a title stood: the same every time for one start. */
function shuffled(start: string, refs: readonly string[]): string[] {
  const key = (ref: string) => createHash('md5').update(`${start}|${ref}`).digest('hex')
  return refs
    .map((ref) => ({ ref, key: key(ref) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ ref }) => ref)
}

async function loadFacts(refs: readonly string[]): Promise<Map<string, OrderSubject>> {
  const facts = new Map<string, OrderSubject>()
  await Promise.all(
    (['movie', 'series'] as const).map(async (type) => {
      const ids = refs.filter((ref) => ref.startsWith(`${type}:`)).map((ref) => ref.slice(type.length + 1))
      if (ids.length === 0) return
      const rows = await query<{
        id: string
        title: string
        year: number | null
        genres: string[] | null
        overview: string | null
        keywords: string[] | null
      }>(
        `SELECT id::text AS id, title, year, genres, overview, keywords
           FROM ${type === 'movie' ? 'movies' : 'series'} WHERE id = ANY($1::uuid[])`,
        [ids]
      )
      for (const row of rows.rows) {
        const ref = formatTitleRef({ type, id: row.id })
        facts.set(ref, {
          ref,
          type,
          title: row.title,
          year: row.year,
          genres: row.genres ?? [],
          overview: row.overview,
          keywords: row.keywords ?? [],
        })
      }
    })
  )
  return facts
}

/**
 * Throws when a lookup fails: that says nothing about the title, and reading it
 * as `tooFew` would put the title aside for a week.
 */
export async function orderQuestion(scope: LibraryScope, ref: TitleRef): Promise<QuestionResult> {
  const { view, titles } = await resolve(scope, [ref])
  const start = titles[0]
  if (start == null) return { status: 'missing' }
  const startRef = formatTitleRef(ref)

  const { neighbours } = await searchNeighbours(view, scope, start, SEARCH_LIMIT)
  const record = new Map()
  const context = tasteContext(view, record)
  const score = (near: typeof neighbours): Candidate[] =>
    near.length === 0
      ? []
      : scoreCandidates({ view, start, neighbours: near, record, exclude: () => false, context })
  // A title by the same director, creator or writer may lie outside the search
  // and still be close; measured, it stands among the neighbours.
  const byTheSamePeople = score(neighbours)
    .filter((candidate) => candidate.quadrant === 'linkedDifferent')
    .filter((candidate) =>
      candidate.reasons.some(
        (reason) => reason.kind === 'shared' && Math.min(creditLift(reason.rolesStartMask), creditLift(reason.rolesHereMask)) > 0
      )
    )
    .map((candidate) => candidate.title)
  const near = [...neighbours, ...(await similaritiesTo(view, start, byTheSamePeople))].sort(
    (a, b) => b.similarity - a.similarity
  )

  const startType = view.index.titles[start].type
  const room = { own: OWN_TYPE, other: OTHER_TYPE }
  const chosen: string[] = []
  for (const candidate of score(near)) {
    if (candidate.quadrant === 'linkedDifferent') continue
    const title = view.index.titles[candidate.title]
    const side = title.type === startType ? 'own' : 'other'
    if (room[side] === 0) continue
    room[side] -= 1
    chosen.push(formatTitleRef(title))
  }

  const facts = await loadFacts([startRef, ...chosen])
  const subject = facts.get(startRef)
  if (!subject) return { status: 'missing' }
  const candidates = shuffled(startRef, chosen).flatMap((candidate) => facts.get(candidate) ?? [])
  if (candidates.length < MIN_CANDIDATES) {
    return { status: 'tooFew', title: subject.title, candidates: candidates.length }
  }
  return { status: 'ok', question: { subject, candidates } }
}
