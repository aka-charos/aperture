/**
 * Who a viewer may see NAMED in a title's watch counters — the pure decision
 * behind `watcherVisibility.ts`, split out so it is pinned without loading the
 * database pool. No runtime imports.
 *
 * - An admin sees everyone (`all`) — a superset of their connections, so no
 *   connection query is run for them.
 * - A viewer with no visible connections sees nobody (`none`): the response
 *   carries no `watchers` key at all, exactly as before connections existed.
 * - A viewer with connections sees those connections AND THEMSELVES (`users`).
 *   Leaving the viewer out would count their own play among the anonymous
 *   "others" on a page they are looking at — "Joe and 1 other" where the other
 *   is them.
 */

/**
 * One named person in a watch-stats response, as a response schema. Dates are
 * untyped so they serialise as `JSON.stringify` would: a typed date throws on an
 * invalid one and turns a missing date into a 500.
 */
export const WATCHER_RESPONSE_SCHEMA = {
  type: 'object' as const,
  properties: {
    userId: { type: 'string' as const },
    name: { type: 'string' as const },
    playCount: { type: 'number' as const },
    episodesWatched: { type: 'number' as const },
    lastWatched: {},
    favorite: { type: 'boolean' as const },
  },
}

export type WatcherAudience =
  /** Every watcher may be named (admins). */
  | { kind: 'all' }
  /** Nobody may be named — the caller omits the field entirely. */
  | { kind: 'none' }
  /** Only these users may be named: the viewer and their visible connections. */
  | { kind: 'users'; userIds: string[] }

export function resolveWatcherAudience(
  viewer: { id: string; isAdmin: boolean },
  visibleConnectionIds: readonly string[]
): WatcherAudience {
  if (viewer.isAdmin) return { kind: 'all' }
  if (visibleConnectionIds.length === 0) return { kind: 'none' }
  return { kind: 'users', userIds: [viewer.id, ...visibleConnectionIds] }
}

/**
 * The decided value the client picks its copy from ("only admins can see these
 * names" vs "names are shown only for you and your connections"). Only
 * meaningful when names were sent, so `none` has no label. The client is told
 * the answer, never the rule (F-134): it must not work this out from isAdmin.
 */
export function audienceLabel(audience: WatcherAudience): 'all' | 'connections' | undefined {
  if (audience.kind === 'all') return 'all'
  if (audience.kind === 'users') return 'connections'
  return undefined
}

export interface WatcherEntry {
  userId: string
  name: string
  /** Plays for a movie; episode plays for a series. */
  playCount: number
  /** Episodes of this series the user has played. Absent for a movie. */
  episodesWatched?: number
  lastWatched: string | null
  favorite: boolean
}

/** One person's row for a movie: they played it, favorited it, or both. */
export interface MovieAudienceRow {
  userId: string
  name: string
  /** `WATCH_HISTORY_PLAYED_SQL` for this row, decided in SQL. */
  played: boolean
  isFavorite: boolean
  playCount: number | null
  lastPlayedAt: Date | null
}

/**
 * The two named lists behind a movie's counters, from one read. Watchers are
 * the people who PLAYED it. Favoriters are everyone who favorited it, played or
 * not, because the favorites counter counts bookmarks too: a person who only
 * bookmarked the film carries no plays and no date, so nothing in the dialog
 * says they watched it. Both keep the order the rows came in.
 */
export function splitMovieAudienceRows(rows: readonly MovieAudienceRow[]): {
  watchers: WatcherEntry[]
  favoriters: WatcherEntry[]
} {
  const watchers: WatcherEntry[] = []
  const favoriters: WatcherEntry[] = []
  for (const r of rows) {
    const entry: WatcherEntry = {
      userId: r.userId,
      name: r.name,
      playCount: r.played ? (r.playCount ?? 0) : 0,
      lastWatched: r.played && r.lastPlayedAt ? r.lastPlayedAt.toISOString() : null,
      favorite: r.isFavorite,
    }
    if (r.played) watchers.push(entry)
    if (r.isFavorite) favoriters.push(entry)
  }
  return { watchers, favoriters }
}
