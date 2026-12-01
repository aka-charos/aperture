/**
 * How large an image the proxy asks the media server for.
 *
 * Library rows store image URLs with no size, and the proxy forwarded them as
 * they were, so Emby answered with the ORIGINAL file: measured on one title
 * page, posters of 2.2, 2.5 and 3.2 MB each, every one drawn into a box a few
 * hundred pixels wide. Asking for a width makes the server resize (and cache
 * the resized copy) before anything crosses the network.
 *
 * The same holds for how the resized copy is encoded. Emby's default quality
 * is near lossless: a 720 px poster measured 345 KB on average over five live
 * titles, 79 KB at quality 80 and 48 KB as WebP at quality 80, with no
 * difference visible at the size it is drawn. Every browser the app supports
 * draws WebP. Newsletter posters never pass through here (core
 * `newsletter/build.ts` asks the media server directly), and must not: some
 * mail apps cannot show WebP.
 *
 * Pure so the rule is pinned by a test, and so a caller that DOES name a size,
 * quality or format is never overridden: a parameter already on the request wins.
 *
 * Browsers cache a tagged image for thirty days (`cacheControl.ts`), and these
 * defaults are not in the address the browser asked for, so a change to one
 * reaches a cached image only when that cache lets go.
 */

/** Widths per image kind, at roughly twice the largest box each is drawn in. */
export const DEFAULT_IMAGE_WIDTHS = {
  /** A poster: the detail hero is the biggest place one is drawn. */
  itemPrimary: 720,
  /** A backdrop spans the page. */
  backdrop: 1920,
  /** Wide thumbnails (episode stills, series thumbs). */
  thumb: 960,
  /** A cast or crew photo, drawn as a small avatar or card. */
  person: 400,
} as const

/** JPEG/WebP quality asked for, 0–100. */
export const DEFAULT_IMAGE_QUALITY = 80

/** Encoding asked for; both Emby and Jellyfin read `format=webp`. */
export const DEFAULT_IMAGE_FORMAT = 'webp'

/** Every parameter Emby and Jellyfin read as a size; one present means the caller chose. */
const SIZE_PARAMS = ['maxwidth', 'maxheight', 'width', 'height', 'fillwidth', 'fillheight']

/** The width to request for this image path, or null to leave it as it is. */
export function defaultWidthFor(imagePath: string): number | null {
  const path = imagePath.split('?')[0]
  // Items/{id}/Images/{Type}[/{index}]
  const item = /^Items\/[^/]+\/Images\/([^/]+)/i.exec(path)
  if (item) {
    switch (item[1].toLowerCase()) {
      case 'primary':
        return DEFAULT_IMAGE_WIDTHS.itemPrimary
      case 'backdrop':
        return DEFAULT_IMAGE_WIDTHS.backdrop
      case 'thumb':
      case 'banner':
        return DEFAULT_IMAGE_WIDTHS.thumb
      default:
        // Logos, disc art and the rest are small already, and a logo's
        // transparency is worth more than its bytes.
        return null
    }
  }
  if (/^Persons\/[^/]+\/Images\/Primary/i.test(path)) return DEFAULT_IMAGE_WIDTHS.person
  return null
}

/**
 * The query string to forward. For a kind we size: a default width when the
 * caller named no size, `DEFAULT_IMAGE_QUALITY` when it named no quality, and
 * `DEFAULT_IMAGE_FORMAT` when it named no format, each decided on its own (a
 * studio logo names its width and still gets the quality and format). Other
 * kinds are forwarded as they came. `queryString` is the raw `?a=b` suffix of
 * the incoming request, or ''.
 */
export function withDefaultImageOptions(imagePath: string, queryString: string): string {
  const width = defaultWidthFor(imagePath)
  if (width == null) return queryString

  const params = new URLSearchParams(queryString.startsWith('?') ? queryString.slice(1) : queryString)
  const named = new Set([...params.keys()].map((key) => key.toLowerCase()))
  const extras: string[] = []
  if (!SIZE_PARAMS.some((key) => named.has(key))) extras.push(`maxWidth=${width}`)
  if (!named.has('quality')) extras.push(`quality=${DEFAULT_IMAGE_QUALITY}`)
  if (!named.has('format')) extras.push(`format=${DEFAULT_IMAGE_FORMAT}`)
  if (extras.length === 0) return queryString

  const extra = extras.join('&')
  if (!queryString || queryString === '?') return `?${extra}`
  return `${queryString}&${extra}`
}
