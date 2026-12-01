/**
 * How long a browser may keep an image the proxy served.
 *
 * `private`, never `public`: the route is behind sign-in, and `public` lets a
 * shared cache in front of the app (a Cloudflare cache rule, a caching proxy)
 * keep the image and hand it to someone who never signed in.
 *
 * An address carrying the media server's `tag` names one revision of the image
 * (Emby and Jellyfin change the tag when the picture changes), so the browser
 * may keep it without asking again. Not for a year: the width the proxy asks
 * for is added on the server (`imageSize.ts`) and is not part of the address,
 * so a change to it reaches a cached poster only when the cache lets go.
 * `TAGGED_IMAGE_MAX_AGE_SECONDS` bounds that wait.
 *
 * An address without a tag may show a different picture tomorrow, so it keeps
 * the shorter life, refreshed in the background.
 *
 * Pure so the rule is pinned by a test.
 */

/** A tagged image is kept this long: thirty days. */
export const TAGGED_IMAGE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

/** An untagged image is fresh for a day, then served while a fresh copy is fetched for a week. */
export const UNTAGGED_IMAGE_MAX_AGE_SECONDS = 24 * 60 * 60
export const UNTAGGED_IMAGE_STALE_SECONDS = 7 * 24 * 60 * 60

/** The `Cache-Control` value for an image answered for this raw `?a=b` query string ('' for none). */
export function imageCacheControl(queryString: string): string {
  const params = new URLSearchParams(queryString.startsWith('?') ? queryString.slice(1) : queryString)
  let tagged = false
  for (const [key, value] of params) {
    if (key.toLowerCase() === 'tag' && value.trim() !== '') tagged = true
  }
  return tagged
    ? `private, max-age=${TAGGED_IMAGE_MAX_AGE_SECONDS}, immutable`
    : `private, max-age=${UNTAGGED_IMAGE_MAX_AGE_SECONDS}, stale-while-revalidate=${UNTAGGED_IMAGE_STALE_SECONDS}`
}
