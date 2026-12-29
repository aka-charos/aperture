/**
 * How Next from here words its reasons and keeps its state: the decisions only
 * (which string, which values, which address), so they can be pinned without
 * rendering. The page turns them into text with `t()`. Pinned by next.test.ts.
 */

import { ROW_KINDS, readRefList } from './trail'
import type {
  NextCriticItem,
  NextFromHereResponse,
  NextItem,
  NextPeopleRow,
  NextReason,
  NextRowMember,
  TrailEntityKind,
  TrailLink,
  TrailRole,
} from './types'

export type ReasonText =
  | { key: 'next.reason.feelClosestMovie' | 'next.reason.feelClosestSeries' }
  | { key: 'next.reason.feelMovie' | 'next.reason.feelSeries'; rank: number }
  | { key: 'next.reason.feelNearMovie' | 'next.reason.feelNearSeries' }
  | { key: 'next.reason.sharedSame'; name: string; role: TrailRole }
  | { key: 'next.reason.sharedDiffers'; name: string; there: TrailRole; here: TrailRole }
  | { key: 'next.reason.franchise'; name: string }
  | { key: 'next.reason.favouriteRated'; name: string; role: TrailRole; count: number; average: number }
  | { key: 'next.reason.favourite'; name: string; role: TrailRole; count: number }
  | { key: 'next.reason.companyMovies' | 'next.reason.companySeries'; name: string; ratio: number; count: number }
  | { key: 'next.reason.themes'; names: string[] }

/**
 * What ties the suggestion to the start comes first, most specific first: a
 * person or franchise on both, the themes they share, how close it feels.
 * Then what the viewer's own record says about the suggestion alone (a person
 * they keep coming back to, a studio or network they favour), which explains
 * why it suits them but never why it follows the start, so it never leads.
 * Every suggestion has a tie (core only suggests a neighbour or a shared
 * person), so the first reason is always one.
 */
const KINDS: Record<NextReason['kind'], { order: number; tie: boolean }> = {
  shared: { order: 0, tie: true },
  themes: { order: 1, tie: true },
  feel: { order: 2, tie: true },
  favourite: { order: 3, tie: false },
  company: { order: 4, tie: false },
}

export function orderReasons(reasons: readonly NextReason[]): NextReason[] {
  return [...reasons].sort((a, b) => KINDS[a.kind].order - KINDS[b.kind].order)
}

/**
 * The one reason a card has room for: what ties the suggestion to the title
 * it follows. Null only for a suggestion with no tie, which core never sends.
 */
export function tieReason(reasons: readonly NextReason[]): NextReason | null {
  return orderReasons(reasons).find((reason) => KINDS[reason.kind].tie) ?? null
}

/**
 * No reason names the start: every surface showing one is headed by that
 * title, and a page of cards would repeat its name on each of them.
 */
export function reasonText(reason: NextReason, type: 'movie' | 'series'): ReasonText {
  switch (reason.kind) {
    // The rank is among neighbours of the suggestion's own type (core ranks
    // films and shows apart), so the wording names which.
    case 'feel':
      return reason.rank <= 1
        ? { key: type === 'movie' ? 'next.reason.feelClosestMovie' : 'next.reason.feelClosestSeries' }
        : { key: type === 'movie' ? 'next.reason.feelMovie' : 'next.reason.feelSeries', rank: reason.rank }
    case 'shared': {
      if (reason.entity.kind === 'franchise') return { key: 'next.reason.franchise', name: reason.entity.name }
      const there = reason.rolesThere[0]
      const here = reason.rolesHere[0]
      return there === here || !there || !here
        ? { key: 'next.reason.sharedSame', name: reason.entity.name, role: here ?? there }
        : { key: 'next.reason.sharedDiffers', name: reason.entity.name, there, here }
    }
    case 'favourite':
      return reason.averageRating != null
        ? {
            key: 'next.reason.favouriteRated',
            name: reason.entity.name,
            role: reason.rolesHere[0],
            count: reason.liked,
            average: reason.averageRating,
          }
        : { key: 'next.reason.favourite', name: reason.entity.name, role: reason.rolesHere[0], count: reason.liked }
    case 'company':
      return {
        key: type === 'movie' ? 'next.reason.companyMovies' : 'next.reason.companySeries',
        name: reason.entity.name,
        ratio: reason.ratio,
        count: reason.finished,
      }
    case 'themes':
      return { key: 'next.reason.themes', names: reason.entities.map((entity) => entity.name) }
  }
}

/** Reasons shown under each title; the rest are not more convincing. */
const CARD_REASONS = 3

/**
 * What a "Close in feel" card says. Every title in that list is close, so
 * closeness is a number beside the title, and a sentence only where nothing
 * else ties the title to the start: a taste note must not lead.
 */
export function cardReasons(reasons: readonly NextReason[]): { rank: number | null; reasons: NextReason[] } {
  const ordered = orderReasons(reasons)
  const feel = ordered.find((reason) => reason.kind === 'feel')
  const otherTie = ordered.some((reason) => reason.kind !== 'feel' && KINDS[reason.kind].tie)
  return {
    rank: feel?.kind === 'feel' ? feel.rank : null,
    reasons: ordered.filter((reason) => reason.kind !== 'feel' || !otherTie).slice(0, CARD_REASONS),
  }
}

/** A reason on such a card: worded as anywhere else, less the rank its number already gives. */
export function cardReasonText(reason: NextReason, type: 'movie' | 'series'): ReasonText {
  return reason.kind === 'feel' && reason.rank > 1
    ? { key: type === 'movie' ? 'next.reason.feelNearMovie' : 'next.reason.feelNearSeries' }
    : reasonText(reason, type)
}

/**
 * The number beside the title. Films and shows are ranked apart, so one of the
 * other kind than the start says which it is, or two cards would both be #1.
 */
export function rankMark(
  rank: number | null,
  type: 'movie' | 'series',
  startType: 'movie' | 'series'
): { key: 'next.rank.same' | 'next.rank.movie' | 'next.rank.series'; rank: number } | null {
  if (rank == null) return null
  return { key: type === startType ? 'next.rank.same' : `next.rank.${type}`, rank }
}

// ---------------------------------------------------------------------------
// The people rows
// ---------------------------------------------------------------------------

export type RowNote =
  | { key: 'next.row.favouriteRated'; count: number; average: number }
  | { key: 'next.row.favourite'; count: number }
  | { key: 'next.row.companyMovies' | 'next.row.companySeries'; ratio: number; count: number }
  | { key: 'next.row.seenSome'; seen: number; total: number }
  | { key: 'next.row.seenNone'; total: number }

/**
 * The line under a row's name: what the viewer's own record says of them
 * when it says something (the reason the row sits where it does), else how
 * much of their work the viewer has seen. `type` is the start's media type,
 * the one a company's skew was measured in.
 */
export function rowNote(row: NextPeopleRow, type: 'movie' | 'series'): RowNote {
  if (row.favourite) {
    return row.favourite.averageRating != null
      ? { key: 'next.row.favouriteRated', count: row.favourite.liked, average: row.favourite.averageRating }
      : { key: 'next.row.favourite', count: row.favourite.liked }
  }
  if (row.company) {
    return {
      key: type === 'movie' ? 'next.row.companyMovies' : 'next.row.companySeries',
      ratio: row.company.ratio,
      count: row.company.finished,
    }
  }
  return row.seenCount > 0
    ? { key: 'next.row.seenSome', seen: row.seenCount, total: row.total }
    : { key: 'next.row.seenNone', total: row.total }
}

/**
 * A franchise entity's TMDb collection id, from its stable key
 * (`franchise:#<id>`, core trails/graph.ts), for its page; null otherwise.
 */
export function franchiseIdFromKey(key: string): string | null {
  const match = /^franchise:#(\d+)$/.exec(key)
  return match ? match[1] : null
}

/**
 * The "close in feel" list as shown: the suggestions, with the titles the
 * viewer has seen standing where they rank among them, or left out when the
 * viewer hides what they have seen.
 */
export function closeItems(
  data: Pick<NextFromHereResponse, 'close' | 'closeSeen'>,
  hideSeen: boolean
): Array<{ item: NextItem; seen: boolean }> {
  const seen = hideSeen ? [] : (data.closeSeen ?? [])
  const at = (position: number) =>
    seen.filter((item) => item.position === position).map((item) => ({ item, seen: true }))
  return [...data.close.flatMap((item, index) => [...at(index), { item, seen: false }]), ...at(data.close.length)]
}

/** What critics connect, as shown: all of it, or only the unseen when the viewer hides what they have seen. */
export function criticItems(data: Pick<NextFromHereResponse, 'critics'>, hideSeen: boolean): NextCriticItem[] {
  const items = data.critics ?? []
  return hideSeen ? items.filter((item) => !item.seen) : items
}

/**
 * Whether the page has nothing to list after the start. Seen titles critics
 * connect are content only while seen titles show, or hiding them would leave
 * the page blank with no word of why.
 */
export function nothingToShow(
  data: Pick<NextFromHereResponse, 'close' | 'people' | 'moreRows' | 'critics'>,
  hideSeen: boolean
): boolean {
  return (
    data.close.length === 0 &&
    data.people.length === 0 &&
    data.moreRows.length === 0 &&
    criticItems(data, hideSeen).length === 0
  )
}

/** A row's titles as shown: all of them, or only the unseen when the viewer hides what they have seen. */
export function rowMembers(row: NextPeopleRow, hideSeen: boolean): NextRowMember[] {
  return hideSeen ? row.members.filter((member) => !member.seen) : row.members
}

// ---------------------------------------------------------------------------
// Stepping on: the trail
// ---------------------------------------------------------------------------

/**
 * What joins the start to a suggestion stepped to, for the trail strip: the
 * strongest person or franchise they share, or null when they share no one
 * (the strip then draws a plain arrow — close in feel, nothing named).
 */
export function itemLink(item: NextItem): TrailLink | null {
  const shared = item.reasons.find((reason) => reason.kind === 'shared')
  if (!shared || shared.kind !== 'shared') return null
  return { ...shared.entity, rolesFrom: shared.rolesThere, rolesTo: shared.rolesHere }
}

/** What joins the start to a title stepped to from one of its rows: the row's person itself. */
export function rowLink(row: NextPeopleRow, member: NextRowMember): TrailLink {
  return { ...row.entity, rolesFrom: row.rolesThere, rolesTo: member.roles }
}

export type NextView = 'list' | 'map'

export interface NextUrlState {
  /** Titles stepped through, oldest first; the last is the start. Empty: the API chooses. */
  trail: string[]
  view: NextView
  /** Leave the viewer's seen titles out of the lists; the suggestions themselves never hold them. */
  hideSeen: boolean
  /** Only rows of these kinds; empty means every kind. */
  kinds: TrailEntityKind[]
}

function readKinds(value: string | null): TrailEntityKind[] {
  if (!value) return []
  const wanted = new Set(value.split(','))
  // In the chips' own order, so one selection has one address.
  return ROW_KINDS.filter((kind) => wanted.has(kind))
}

/**
 * The page's state from its address. `trail` drops malformed refs, keeps
 * repeats once and keeps the newest `maxTrail`; `?title=` (what a title page
 * links with) reads as a trail of one.
 */
export function readNextUrl(params: URLSearchParams, maxTrail = Number.MAX_SAFE_INTEGER): NextUrlState {
  const trail = readRefList(params.get('trail'), maxTrail)
  return {
    trail: trail.length > 0 ? trail : readRefList(params.get('title'), 1),
    view: params.get('view') === 'map' ? 'map' : 'list',
    hideSeen: params.get('hide') === 'seen',
    kinds: readKinds(params.get('kinds')),
  }
}

/** The state as URL parameters; defaults are left out, so one state has one address. */
export function writeNextUrl(state: NextUrlState): URLSearchParams {
  const params = new URLSearchParams()
  if (state.trail.length === 1) params.set('title', state.trail[0])
  else if (state.trail.length > 1) params.set('trail', state.trail.join(','))
  if (state.view === 'map') params.set('view', 'map')
  if (state.hideSeen) params.set('hide', 'seen')
  const kinds = ROW_KINDS.filter((kind) => state.kinds.includes(kind))
  // Every kind chosen is no filter, so it is written as none.
  if (kinds.length > 0 && kinds.length < ROW_KINDS.length) params.set('kinds', kinds.join(','))
  return params
}

/** Whether a row shows under the chosen kinds (none chosen shows every row). */
export function rowShown(row: Pick<NextPeopleRow, 'entity'>, kinds: readonly TrailEntityKind[]): boolean {
  return kinds.length === 0 || kinds.includes(row.entity.kind)
}

/** The address a title's own page links to: Next from here, starting at it. */
export function nextPath(ref: string): string {
  return `/next?${writeNextUrl({ trail: [ref], view: 'list', hideSeen: false, kinds: [] }).toString()}`
}

/**
 * The Next from here address for an old Trails one (`/trails?trail=…`): the
 * same trail. The retired filters are dropped — Next leaves out what the
 * viewer has seen by itself, and Trails' kinds filtered threads, not rows.
 */
export function nextPathFromTrails(params: URLSearchParams): string {
  const trail = readRefList(params.get('trail'), Number.MAX_SAFE_INTEGER)
  const query = writeNextUrl({ trail, view: 'list', hideSeen: false, kinds: [] }).toString()
  return query ? `/next?${query}` : '/next'
}

/**
 * The API query for a trail: its last title is the start, the rest are never
 * suggested again. `lang` is the language the page is in, for the sentences
 * critics are quoted by; only the page's own list takes it.
 */
export function nextQuery(trail: readonly string[], lang?: string): string {
  const params = new URLSearchParams()
  if (trail.length > 0) params.set('title', trail[trail.length - 1])
  if (trail.length > 1) params.set('avoid', trail.slice(0, -1).join(','))
  if (lang) params.set('lang', lang)
  const query = params.toString()
  return query ? `?${query}` : ''
}
