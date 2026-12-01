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
 * `newsletter/build.ts` asks the media server directly); emails refuse WebP
 * anyway (core `email/rules.ts`).
 *
 * A media server that cannot encode WebP must not cost every poster, so the
 * route asks again without the encoding (`fallbackQuery`) when the first
 * answer is a failure other than "no such image".
 *
 * Pure so the rule is pinned by a test. A caller that names a size has chosen
 * the image and gets nothing added: studio logos do, and a `mark` logo is
 * transparent, which a lossy re-encode could flatten. A quality or format the
 * caller names is never overridden either.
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
 * The query string to forward. For a kind we size, when the caller named no
 * size: a default width, plus (with `encoding`, the default)
 * `DEFAULT_IMAGE_QUALITY` and `DEFAULT_IMAGE_FORMAT` unless the caller named
 * them. A caller that named a size, and every other kind, is forwarded as it
 * came. `queryString` is the raw `?a=b` suffix of the incoming request, or ''.
 */
export function withDefaultImageOptions(
  imagePath: string,
  queryString: string,
  { encoding = true }: { encoding?: boolean } = {}
): string {
  const width = defaultWidthFor(imagePath)
  if (width == null) return queryString

  const named = new Set([...new URLSearchParams(queryString).keys()].map((key) => key.toLowerCase()))
  if (SIZE_PARAMS.some((key) => named.has(key))) return queryString
  const extras = [`maxWidth=${width}`]
  if (encoding && !named.has('quality')) extras.push(`quality=${DEFAULT_IMAGE_QUALITY}`)
  if (encoding && !named.has('format')) extras.push(`format=${DEFAULT_IMAGE_FORMAT}`)

  const extra = extras.join('&')
  if (!queryString || queryString === '?') return `?${extra}`
  return `${queryString}&${extra}`
}

/**
 * The query to ask again with when the first answer to `withDefaultImageOptions`
 * failed: the same request without the encoding, or null when the encoding
 * added nothing (asking again would repeat the same request).
 */
export function fallbackQuery(imagePath: string, queryString: string): string | null {
  const plain = withDefaultImageOptions(imagePath, queryString, { encoding: false })
  return plain === withDefaultImageOptions(imagePath, queryString) ? null : plain
}

/** Whether an upstream status is worth asking again without the encoding: a failure, but not "no such image". */
export function retryWithoutEncoding(status: number): boolean {
  return status >= 400 && status !== 404
}
