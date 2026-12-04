/**
 * What an evidence title says about the viewer's history with it, and the
 * words the explanation writer is given for it. One rule for both media types'
 * storage and both writers, so a label can never claim more than the rule
 * established.
 *
 * The writer repeats these labels to the viewer ("a film you rewatch"), so each
 * one must be a fact the data shows:
 *
 * - A film is "rewatched" only at REWATCH_MIN_PLAYS (isFilmRewatch). The media
 *   server's play count runs high, one viewing in two sittings counting twice,
 *   so the old `playCount > 1` labelled a single viewing "rewatched often"
 *   (F-201). On the measured instance 44% of the rows so labelled were films
 *   played exactly twice.
 * - A show is "watched nearly every episode" only past SERIES_NEARLY_ALL_SHARE
 *   of the library's regular episodes (the same band the taste builder calls
 *   "finished it", completionMultiplier). The old rule, more than five episode
 *   rows, said nothing about pace yet was labelled "binged", and counted
 *   specials and unplayed favourites; 30% of the shows so labelled had been
 *   watched less than halfway. Any other started show is "watched part of it",
 *   never plain "watched", which reads as all of it.
 */

import { isFilmRewatch } from '../../taste-profile/favoriteStanding.js'

/**
 * Stored in `recommendation_evidence.evidence_type` (0013's CHECK also allows
 * 'recent', which nothing writes). 'highly_rated' is the column's old name for
 * "watched in depth": a film rewatched, a show watched nearly to the end. It
 * never meant a rating.
 */
export type EvidenceKind = 'favorite' | 'highly_rated' | 'watched'

/** Share of the library's regular episodes past which a show reads as watched nearly in full. */
export const SERIES_NEARLY_ALL_SHARE = 0.9

/** A film in the viewer's played history; `isFavorite` is a SETTLED favourite. */
export function filmEvidenceKind(
  film: { isFavorite: boolean; playCount: number } | undefined
): EvidenceKind {
  if (film?.isFavorite) return 'favorite'
  return isFilmRewatch(film?.playCount) ? 'highly_rated' : 'watched'
}

/**
 * A started show; `completion` is seriesCompletionRate (played regular
 * episodes over the library's), undefined when unknown, which claims nothing.
 */
export function seriesEvidenceKind(
  show: { isFavorite: boolean; completion?: number } | undefined
): EvidenceKind {
  if (show?.isFavorite) return 'favorite'
  return show?.completion != null && show.completion > SERIES_NEARLY_ALL_SHARE ? 'highly_rated' : 'watched'
}

/**
 * The kind the writer is given for a STORED evidence row, re-read from the
 * live fact rather than trusted.
 *
 * The stored kind is a verdict made under whatever rule stood when the run was
 * written, and a run's evidence outlives a rule change: the explanation
 * refresh and the Rewrite button read rows stored by older runs. Rendered with
 * today's words, a show stored as `highly_rated` under the old "more than five
 * episode rows" rule would read "watched nearly every episode", a stronger
 * false claim than the one the rule change removed. So anything but a
 * favourite is decided again here from the viewer's history now. A stored
 * favourite stands: settled standing is decided over the whole history at
 * storage time (favoriteStanding.ts), and its rule did not change.
 */
export function storedFilmEvidenceKind(stored: string, playCount: number | string | null | undefined): EvidenceKind {
  if (stored === 'favorite') return 'favorite'
  const plays = playCount == null ? 0 : Number(playCount)
  return filmEvidenceKind({ isFavorite: false, playCount: Number.isFinite(plays) ? plays : 0 })
}

/** As storedFilmEvidenceKind, for a show; `completion` is seriesCompletionRate now. */
export function storedSeriesEvidenceKind(stored: string, completion: number | undefined): EvidenceKind {
  if (stored === 'favorite') return 'favorite'
  return seriesEvidenceKind({ isFavorite: false, completion })
}

const LABELS: Record<'movie' | 'series', Record<EvidenceKind, string>> = {
  movie: {
    favorite: '⭐ a favorite of theirs',
    highly_rated: '🔁 rewatched',
    watched: 'watched',
  },
  series: {
    favorite: '⭐ a favorite of theirs',
    highly_rated: 'watched nearly every episode',
    watched: 'watched part of it',
  },
}

/**
 * The words the writer reads beside an evidence title. Takes the stored string
 * as it comes; anything else (an unknown or retired value) gets the plain
 * label, which claims the least.
 */
export function evidenceLabel(mediaType: 'movie' | 'series', kind: string): string {
  const labels = LABELS[mediaType]
  // Own keys only: `in` would also find 'constructor' and the like.
  return Object.prototype.hasOwnProperty.call(labels, kind) ? labels[kind as EvidenceKind] : labels.watched
}
