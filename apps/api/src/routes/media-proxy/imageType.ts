/**
 * The content type to answer an image with: the media server's own header,
 * else read off the first bytes, since the proxy asks for WebP and a guessed
 * `image/jpeg` would be cached as wrong for as long as the image is.
 *
 * Pure so the rule is pinned by a test.
 */

/** The image type the body's first bytes name, or null when they name none we know. */
export function sniffImageType(body: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...body.subarray(start, end))
  if (body.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return 'image/jpeg'
  if (body.length >= 8 && body[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (body.length >= 6 && ascii(0, 4) === 'GIF8') return 'image/gif'
  return null
}

/** The header the media server sent when it sent one, else the sniffed type, else a generic binary type. */
export function imageContentType(header: string | null, body: Uint8Array): string {
  if (header && header.trim() !== '') return header
  return sniffImageType(body) ?? 'application/octet-stream'
}
