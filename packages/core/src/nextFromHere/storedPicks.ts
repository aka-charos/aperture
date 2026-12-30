/**
 * What a stored model order says about one title, for one viewer (F-228).
 * Next from here (index.ts) reads it by position in the credits index; every
 * other list that starts from one title (the chat's "similar to", the graphs)
 * reads it by title through `listOrderFor`. The rule for the order itself is
 * pure, in modelOrder.ts, so all of them put the same titles first.
 */

import type { LibraryScope } from '../lib/libraryScope.js'
import { createChildLogger } from '../lib/logger.js'
import type { TrailView } from '../trails/graph.js'
import { viewFor } from '../trails/index.js'
import { formatTitleRef, type TitleRef } from '../trails/rules.js'
import { similaritiesTo } from './closeness.js'
import { inPickedOrder } from './modelOrder.js'
import { loadModelOrder, neverComparedWith, type StoredOrder } from './orderStore.js'
import { getUseModelOrder } from './settings.js'
import type { Neighbour } from './taste.js'

const logger = createChildLogger('next-from-here')

export interface StoredPicks {
  /** What a language model put closest to the start, closest first, each with its similarity. */
  picked: Neighbour[]
  order: StoredOrder
}

/**
 * The start's stored order; null when it has none, the operator switched the
 * stored orders off, or it could not be read (the caller then lists by
 * similarity, as it does for a title never asked about). Picks outside the
 * viewer's scope are left out, unless they may open another copy.
 */
export async function storedPicksOf(view: TrailView, start: number): Promise<StoredPicks | null> {
  const ref = view.index.titles[start]
  try {
    if (!(await getUseModelOrder())) return null
    const order = await loadModelOrder(ref)
    if (!order) return null
    const titles: number[] = []
    for (const pick of order.picks) {
      const named = view.index.byRef.get(pick)
      if (named === undefined) continue
      const copies = view.index.copies.get(view.index.workOf[named]) ?? []
      const title = [named, ...copies].find((copy) => view.allowed[copy])
      if (title !== undefined && title !== start && !titles.includes(title)) titles.push(title)
    }
    return { picked: await similaritiesTo(view, start, titles), order }
  } catch (err) {
    logger.warn({ err, ref: formatTitleRef(ref) }, 'The stored order of a title could not be read')
    return null
  }
}

/** Of these titles, those no model compared with the start (orderStore.ts); none when that could not be read. */
export async function neverComparedAmong(order: StoredOrder, titles: readonly TitleRef[]): Promise<Set<string>> {
  try {
    return await neverComparedWith(order, titles)
  } catch (err) {
    logger.warn({ err, ref: formatTitleRef(order.ref) }, 'Could not tell which neighbours of a title are new')
    return new Set()
  }
}

/** A title a language model put close to another, in the copy this viewer may open. */
export interface PickedTitle extends TitleRef {
  /** On the scale of `getSimilarMovies`/`getSimilarSeries`. */
  similarity: number
}

/** A stored order as a list outside Next from here uses it. */
export interface ListOrder {
  /** Closest first. A list adds those its own search did not reach, then calls `arrange`. */
  picked: PickedTitle[]
  /** `items`, closest first by similarity, in the order Next from here would list them. */
  arrange: <T>(items: readonly T[], refOf: (item: T) => TitleRef) => Promise<T[]>
}

/**
 * The order to list a title's neighbours in, or null to list them by
 * similarity: no order is stored, the switch is off, the title is not in
 * `scope`, or nothing it names may be shown. Never throws.
 */
export async function listOrderFor(scope: LibraryScope, { type, id }: TitleRef): Promise<ListOrder | null> {
  let view: TrailView
  try {
    view = await viewFor(scope)
  } catch (err) {
    logger.warn({ err, type, id }, 'No credits index to read a stored order with')
    return null
  }
  const start = view.index.byRef.get(formatTitleRef({ type, id }))
  if (start === undefined || !view.allowed[start]) return null
  const stored = await storedPicksOf(view, start)
  if (!stored || stored.picked.length === 0) return null
  const picked = stored.picked.map(({ title, similarity }) => {
    const named = view.index.titles[title]
    return { type: named.type, id: named.id, similarity }
  })
  const picks = picked.map(formatTitleRef)
  return {
    picked,
    arrange: async (items, refOf) => {
      const byRef = new Map(items.map((item) => [formatTitleRef(refOf(item)), item]))
      const fresh = await neverComparedAmong(stored.order, items.map(refOf))
      return inPickedOrder([...byRef.keys()], picks, fresh).map((ref) => byRef.get(ref)!)
    },
  }
}
