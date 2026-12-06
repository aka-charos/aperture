/**
 * What the preview card over an analysis link shows, from answers the app
 * already gives: a library title's detail route, the person page's two halves,
 * TMDb's detail for a title the library lacks. Pure; pinned by
 * `linkPreview.test.ts`. The card (`components/AnalysisLinkPreview.tsx`) only
 * draws it.
 *
 * The answers are typed loosely on purpose: the card reads a few fields of
 * routes whose full shapes live elsewhere, and a field it cannot read is left
 * out rather than drawn wrong.
 */
import type { LinkTarget } from './analysisLinks'
import { headlineRating } from './qualityRating'
import { joinSentences, splitSentences } from './sentences'

/** A pointer resting on a link this long opens its card; leaving link and card this long closes it. */
export const PREVIEW_OPEN_DELAY_MS = 350
export const PREVIEW_CLOSE_DELAY_MS = 250
/**
 * The synopsis or biography is cut near this many characters: enough for a
 * few sentences of context, not a teaser. The card scrolls past its height
 * on a short screen.
 */
export const PREVIEW_TEXT_CHARS = 750

export interface TitlePreview {
  kind: 'title' | 'external'
  mediaType: 'movie' | 'series'
  title: string
  /** "1999", or "2008–2013" for a series that ended. */
  years: string | null
  genres: string[]
  /** The headline rating, out of 10. */
  rating: number | null
  /** Minutes for a film; seasons for a series. */
  runtimeMinutes: number | null
  seasons: number | null
  synopsis: ClippedText | null
  posterUrl: string | null
  /** Media-server poster addresses go through the image proxy; TMDb's load directly. */
  posterIsProxied: boolean
}

export interface PersonPreview {
  kind: 'person'
  name: string
  imageUrl: string | null
  tmdbImageUrl: string | null
  /** "1946–2019" for someone who has died; null otherwise. */
  lifespan: string | null
  /** The birth year of someone living, for "Born 1962". */
  born: number | null
  birthPlace: string | null
  biography: ClippedText | null
  /** `biography` translates an earlier version of the biography; the original has changed since. */
  biographyOutdated: boolean
  movies: number | null
  series: number | null
  directed: number | null
  actedIn: number | null
}

export type LinkPreview = TitlePreview | PersonPreview

/**
 * The requests a target's card needs, in the order `previewFrom` reads them.
 * The first is the one the card waits for; the rest fill it in as they come.
 * A series asks as a preview, so a glance never makes the route refresh TMDb's
 * season totals. A person's card is drawn from the media server's record
 * (`quick`), then the titles (the counts) and the full profile (what TMDb adds
 * where the media server has nothing) fill in behind it, as the person page
 * does. Both profiles carry the page's language, for the biography's
 * translation.
 */
export function previewRequests(target: LinkTarget, lang: string): string[] {
  if (target.kind === 'title') {
    const id = encodeURIComponent(target.id)
    const query = `lang=${encodeURIComponent(lang)}`
    return [target.mediaType === 'movie' ? `/api/movies/${id}?${query}` : `/api/series/${id}?${query}&preview=true`]
  }
  if (target.kind === 'external') {
    return [`/api/discover/tmdb/${target.mediaType === 'movie' ? 'movie' : 'tv'}/${target.tmdbId}`]
  }
  const name = encodeURIComponent(target.name)
  const query = `lang=${encodeURIComponent(lang)}`
  return [
    `/api/discover/person/${name}/profile?quick=true&${query}`,
    `/api/discover/person/${name}/titles`,
    `/api/discover/person/${name}/profile?${query}`,
  ]
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

/** A number, or null: NUMERIC columns arrive as strings, and NULL must not read as 0. */
const num = (value: unknown): number | null => {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

const positive = (value: unknown): number | null => {
  const n = num(value)
  return n != null && n > 0 ? n : null
}

const year = (value: unknown): number | null => {
  const n = num(value)
  return n != null && Number.isInteger(n) && n > 0 ? n : null
}

const yearOfDate = (value: unknown): number | null => {
  const s = text(value)
  return s && /^\d{4}/.test(s) ? Number(s.slice(0, 4)) : null
}

/** A synopsis or biography as the card shows it, and whether it was shortened (the card then says so). */
export interface ClippedText {
  text: string
  cut: boolean
}

/**
 * Cut near `max`: as many whole sentences as fit (`splitSentences`, which
 * never ends one at an abbreviation) when they come past half of it, else at
 * a word with an ellipsis. Text that fits is left as it is.
 */
export function clipText(value: string | null, max = PREVIEW_TEXT_CHARS): ClippedText | null {
  if (!value) return null
  const flat = value.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return { text: flat, cut: false }
  let kept = ''
  for (const sentence of splitSentences(flat)) {
    const next = kept ? joinSentences(kept, sentence) : sentence
    if (next.length > max) break
    kept = next
  }
  if (kept.length > max * 0.5) return { text: kept, cut: true }
  const words = flat.slice(0, max)
  const space = words.lastIndexOf(' ')
  return {
    text: `${(space > max * 0.6 ? words.slice(0, space) : words).replace(/[\s,;:.–—-]+$/, '')}…`,
    cut: true,
  }
}

const genreNames = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .map((g) => (typeof g === 'string' ? g : g && typeof g === 'object' ? (g as { name?: unknown }).name : null))
        .filter((g): g is string => typeof g === 'string' && g.trim() !== '')
    : []

/** The rating a title's own page headlines, by that page's own rule (`qualityRating.ts`). */
const libraryRating = (row: Record<string, unknown>): number | null =>
  headlineRating(row as Parameters<typeof headlineRating>[0])?.value ?? null

/** A library title's card, from its detail route. The synopsis in the page's language when one is stored. */
export function titlePreviewFrom(mediaType: 'movie' | 'series', row: Record<string, unknown>): TitlePreview {
  const localized = row.localized_synopsis as { overview?: unknown } | null | undefined
  const start = year(row.year)
  const end = mediaType === 'series' ? year(row.end_year) : null
  return {
    kind: 'title',
    mediaType,
    title: text(row.title) ?? '',
    years: start == null ? null : end != null && end !== start ? `${start}–${end}` : String(start),
    genres: genreNames(row.genres),
    rating: libraryRating(row),
    runtimeMinutes: mediaType === 'movie' ? positive(row.runtime_minutes) : null,
    // Emby leaves `total_seasons` empty; TMDb's count is what the show has.
    seasons: mediaType === 'series' ? (positive(row.total_seasons) ?? positive(row.tmdb_total_seasons)) : null,
    synopsis: clipText(text(localized?.overview) ?? text(row.overview)),
    posterUrl: text(row.poster_url),
    posterIsProxied: true,
  }
}

const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w185'

/** A card for a title the library lacks, from TMDb's detail. */
export function externalPreviewFrom(mediaType: 'movie' | 'series', row: Record<string, unknown>): TitlePreview {
  const poster = text(row.posterPath)
  return {
    kind: 'external',
    mediaType,
    title: text(row.title) ?? '',
    years: year(row.releaseYear) != null ? String(year(row.releaseYear)) : null,
    genres: genreNames(row.genres),
    rating: num(row.voteCount) ? num(row.voteAverage) : null,
    runtimeMinutes: mediaType === 'movie' ? positive(row.runtimeMinutes) : null,
    seasons: mediaType === 'series' ? positive(row.numberOfSeasons) : null,
    synopsis: clipText(text(row.overview)),
    posterUrl: poster ? `${TMDB_POSTER_BASE}${poster}` : null,
    posterIsProxied: false,
  }
}

/**
 * A person's card, from the person page's profile and (when it answered)
 * titles halves. The biography in the page's language when one is stored.
 */
export function personPreviewFrom(
  name: string,
  profile: Record<string, unknown>,
  titles: Record<string, unknown> | null
): PersonPreview {
  const born = yearOfDate(profile.birthDate)
  const died = yearOfDate(profile.deathDate)
  const stats = (titles?.stats ?? null) as Record<string, unknown> | null
  // The page language's translation when one is stored, even of an earlier
  // biography (then marked: the card says the original has been updated).
  const translation = profile.overviewTranslation as { text?: unknown; outdated?: unknown } | null | undefined
  const translatedBio = text(translation?.text)
  return {
    kind: 'person',
    name: text(profile.name) ?? name,
    imageUrl: text(profile.imageUrl),
    tmdbImageUrl: text(profile.tmdbFallbackImageUrl),
    lifespan: born != null && died != null ? `${born}–${died}` : null,
    born: died == null ? born : null,
    birthPlace: text(profile.birthPlace),
    biography: clipText(translatedBio ?? text(profile.overview)),
    biographyOutdated: translatedBio != null && translation?.outdated === true,
    movies: stats ? num(stats.totalMovies) : null,
    series: stats ? num(stats.totalSeries) : null,
    directed: stats ? num(stats.asDirector) : null,
    actedIn: stats ? num(stats.asActor) : null,
  }
}

/**
 * The card for a target from the answers of `previewRequests`, in order. A
 * person's later answers may be missing (still coming, or failed): the full
 * profile then stands in for nothing, and the counts stay unknown.
 */
export function previewFrom(
  target: LinkTarget,
  answers: readonly (Record<string, unknown> | null | undefined)[]
): LinkPreview {
  if (target.kind === 'title') return titlePreviewFrom(target.mediaType, answers[0] ?? {})
  if (target.kind === 'external') {
    const preview = externalPreviewFrom(target.mediaType, answers[0] ?? {})
    return preview.title ? preview : { ...preview, title: target.label }
  }
  return personPreviewFrom(target.name, answers[2] ?? answers[0] ?? {}, answers[1] ?? null)
}

/** What `plainClick` reads off a click or key press. */
interface ClickLike {
  button?: number
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/**
 * A plain left click, or a key press: anything else (new tab, new window)
 * keeps the link's own behaviour. MUI hands a non-native button's onClick the
 * KeyboardEvent itself for Enter and Space, which has no `button` at all.
 */
export const plainClick = (event: ClickLike) =>
  (!('button' in event) || event.button === 0) &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey
