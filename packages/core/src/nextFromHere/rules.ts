/**
 * Next from here: what to watch after a title, told in reasons a person can
 * check. Two signals with two different jobs:
 *
 * - **How close it feels**, from the embedding (the similarity graph's
 *   signal), decides the ORDER, with the themes both titles carry (TMDb
 *   keywords, by rarity) and a shared director, creator or writer lifting a
 *   title. Nothing else moves it: an actor on both, however prominent, says
 *   nothing about whether the two are alike (F-226).
 * - **Who made it**, from the named credits (the Trails index), decides what
 *   is SAID (the reasons) and what the people rows list.
 *
 * A credit is a reason only in a role that shapes a title (director, creator,
 * writer, cinematographer, composer, a lead, a franchise); bit parts, editors
 * and studios link nothing here. In the people rows credits are weighed by the
 * VIEWER'S OWN TASTE, never by how rare they are in the library: a person
 * counts when they recur across titles this viewer finished and rated well. A
 * TV network counts by the Watcher Identity's own skew measure (`skewOf`): how
 * much more of its shows the viewer finishes than its share of the library
 * predicts.
 *
 * Pure, pinned by nextFromHere.test.ts. Every weight is provisional.
 */

import { roleBit, type LinkRole } from '../trails/rules.js'

/** The roles that make a credit a reason. Everything else links nothing here. */
export const MAJOR_ROLES: readonly LinkRole[] = [
  'franchise',
  'director',
  'creator',
  'writer',
  'cinematographer',
  'composer',
  'lead',
]

export const MAJOR_MASK = MAJOR_ROLES.reduce((mask, role) => mask | roleBit(role), 0)

/** A network's own bit; the network kind is a company credited as broadcaster. */
export const NETWORK_MASK = roleBit('network')

/**
 * How much one title says about what its makers are worth to this viewer.
 * A rating is the strongest evidence and decides alone; an unrated title
 * finished is a mild yes; one started and dropped says nothing either way
 * (people stop shows for every reason). Disliked titles count against.
 */
export function titleWeight(input: { rating: number | null; finished: boolean }): number {
  const { rating, finished } = input
  if (rating != null && Number.isFinite(rating)) {
    if (rating >= 9) return 1
    if (rating >= 8) return 0.9
    if (rating >= 7) return 0.7
    if (rating >= 6) return 0.3
    if (rating >= 5) return 0
    if (rating >= 4) return -0.4
    return -1
  }
  return finished ? 0.5 : 0
}

/** A title counts as one the viewer liked at or above this weight. */
export const LIKED_WEIGHT = 0.5

/** "Keeps coming back to": a person needs this many liked titles to count. */
export const MIN_PERSON_TITLES = 2

/**
 * How strong a reason sharing someone with the start is, by the role they
 * have here: which of several shared credits a card, a map line or a people
 * row puts first. It does NOT order the suggestions (`creditLift` does). The
 * author of a title (its director, or a show's creator) is the strongest
 * link; a writer credit counts less, because it also names source-material
 * authors and story credits (F-200); a lead counts the same, craft roles
 * less, and a franchise the least: the next part of a series is the one
 * recommendation nobody needs.
 */
export function sharedRoleStrength(mask: number): number {
  if (mask & (roleBit('director') | roleBit('creator'))) return 1
  if (mask & (roleBit('writer') | roleBit('lead'))) return 0.6
  if (mask & (roleBit('cinematographer') | roleBit('composer'))) return 0.4
  if (mask & roleBit('franchise')) return 0.3
  return 0
}

/**
 * How far a tie moves a suggestion up, in units of the start's own neighbour
 * spread (`neighbourSpread`), never in cosine: cosine bands are a few points
 * wide and differ by embedding model, so a fixed step would mean something
 * else after a model change.
 *
 * Closeness stays in charge: no single tie is worth the whole spread, so none
 * carries the last neighbour past the fifth. Themes at 0.6 scored higher
 * against both judges and were rejected: they put Goodbye Christopher Robin
 * under a run of live-action remakes on Christopher Robin's own page.
 *
 * Measured against TMDb's recommendations (213 starts) and the films a stored
 * analysis compares its subject to (171), F-226. Themes help under both. A
 * shared director, creator or writer helps under the second and costs almost
 * nothing under the first. A shared lead gave no consistent gain, and a camera
 * or music credit counted against, so neither lifts anything. Provisional.
 */
export const TIE_WEIGHTS = { themes: 0.2, author: 0.8, writer: 0.4 } as const

/** What a shared credit adds to the order, from the role on one side; the weaker side decides. */
export function creditLift(mask: number): number {
  if (mask & (roleBit('director') | roleBit('creator'))) return TIE_WEIGHTS.author
  if (mask & roleBit('writer')) return TIE_WEIGHTS.writer
  return 0
}

/** How much one shared keyword says: nothing on every title, the most on a handful. */
export function keywordRarity(count: number, titles: number): number {
  if (!(count > 0) || !(titles > 0)) return 0
  return Math.max(0, Math.log(titles / count))
}

/**
 * What the shared themes add, from their summed rarity. Logarithmic: the
 * first specific theme in common says most, and a long run of production
 * keywords ("live action remake") cannot outweigh how close two titles feel.
 */
export function themeLift(rarity: number): number {
  return rarity > 0 ? TIE_WEIGHTS.themes * Math.log1p(rarity) : 0
}

/** The neighbour the spread is measured from: past the few that may be sequels or near-copies. */
const SPREAD_FROM = 4
/** The neighbour it is measured to, however deep the search went, so a deeper one never changes the unit. */
export const SPREAD_NEIGHBOURS = 50

/**
 * The start's own unit of closeness: how far its neighbours of its own media
 * type spread, from the fifth to the fiftieth (or the last, with fewer).
 * `similarities` closest first. 0 when there is nothing to measure (one
 * neighbour, or all as close), and the order is then the embedding's alone.
 */
export function neighbourSpread(similarities: readonly number[]): number {
  const measured = Math.min(similarities.length, SPREAD_NEIGHBOURS)
  if (measured < 2) return 0
  const from = similarities[Math.min(SPREAD_FROM, measured - 2)]
  const spread = from - similarities[measured - 1]
  return Number.isFinite(spread) && spread > 0 ? spread : 0
}

/**
 * At most this many titles in one list through the same shared person (or
 * franchise), so a prolific director or a long series cannot fill it. The rest
 * of their work is their row on the Next from here page.
 */
export const MAX_PER_SHARED_ENTITY = 2

/** How strongly a favourite network counts against a favourite person. */
export const NETWORK_AFFINITY_SHARE = 0.7

/** Titles in the "close in feel" list. */
export const CLOSE_ITEMS = 12
/** Seen titles shown among them at most, the closest first. */
export const CLOSE_SEEN_ITEMS = 12
/**
 * Neighbours asked of the embedding, films and shows together: a third of the
 * places are kept for the other media type (similarity/crossMedia.ts), so this
 * is 50 of the start's own. Themes lift titles from deep in that list, and the
 * unit the lifts are in is measured over it (`SPREAD_NEIGHBOURS`), so a smaller
 * one changes every order (F-226).
 */
export const NEIGHBOUR_POOL = 75
/**
 * How deep the search goes (doubling from NEIGHBOUR_POOL) for a viewer who has
 * seen too many of the nearest titles to fill the list: 200 of the start's own.
 */
export const MAX_NEIGHBOUR_POOL = 300
/** Shared themes (TMDb keywords) named per suggestion, rarest first. */
export const THEMES_SHOWN = 3
/** People, franchises and favoured companies of the start given a row of their own. */
export const PEOPLE_ROWS = 8
/** Titles sent per row; the rest are counted. */
export const ROW_MEMBERS = 24
/**
 * How a row is ordered: mostly by what the viewer's record says of the
 * person (or company), then by the part they played in the start. A lead the
 * viewer keeps returning to outranks a director they have never seen.
 */
export const ROW_WEIGHTS = { affinity: 0.6, role: 0.4 } as const
/** Theme rows (TMDb keywords the start carries) below the people, rarest first. */
export const THEME_ROWS = 6
/** Studio and network rows below the people, rarest first. */
export const STUDIO_ROWS = 3
/** Steps the guided walk takes, each to the best suggestion from the step before. */
export const WALK_STEPS = 5
/**
 * How long a walk may take before it returns the steps it has: each step is
 * a neighbour query, run one after another, and a request held open long
 * is cut by the proxy in front of the API (F-141).
 */
export const WALK_BUDGET_MS = 20_000
/** Unseen titles from each row drawn on the map beside the close list. */
export const MAP_PER_ROW = 3
/** Lines drawn between titles on the map other than the start's own. */
export const MAX_MAP_LINKS = 60
/** Listable titles looked at per shared credit: a lead with sixty films is not read whole. */
export const LINKED_PER_ENTITY = 40
/** Recent titles offered as places to start from. */
export const STARTS_OFFERED = 8
