/**
 * A list of a given length out of a search that can look deeper. Pure (the
 * search is injected), pinned by fillList.test.ts.
 *
 * Whatever a list may not show (titles the viewer has seen) has to go before
 * the list is cut to its length. Cutting first looked right while the nearest
 * titles were a mix; a language model's picks lead the list now and are often
 * the well-known ones, so for someone who has seen those nothing was left.
 */

/** Past this many titles the search stops: what is left is no longer near. */
export const DEEPEST_SEARCH = 240

/**
 * `list(found)` for a search deep enough to give `limit` entries: `found` is
 * the nearest `depth` titles, `list` drops, orders and cuts them. Each further
 * search is twice as deep, until the list is full, the search has no more, or
 * DEEPEST_SEARCH is reached.
 */
export async function fillList<Found extends { length: number }, Entry>(
  limit: number,
  firstDepth: number,
  search: (depth: number) => Promise<Found>,
  list: (found: Found) => Entry[] | Promise<Entry[]>
): Promise<Entry[]> {
  for (let depth = firstDepth; ; depth = Math.min(depth * 2, DEEPEST_SEARCH)) {
    const found = await search(depth)
    const entries = await list(found)
    if (entries.length >= limit || found.length < depth || depth >= DEEPEST_SEARCH) return entries
  }
}
