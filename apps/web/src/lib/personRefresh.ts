/**
 * A person answer (`/api/discover/person/:name/profile` or `/titles`) comes
 * from the server's cache at once. When TMDb is being asked again behind it,
 * the answer says `refreshing: true`, and the client asks ONCE more with
 * `settle=true`: that request waits for the check and answers with what it
 * stored, so an updated biography or credit replaces the cached one on screen.
 * Pure; pinned by `personRefresh.test.ts`.
 */

/** The address to ask again with, or null when the answer needs no second look. */
export function settleRequest(url: string, body: unknown): string | null {
  if (body == null || typeof body !== 'object' || (body as { refreshing?: unknown }).refreshing !== true) {
    return null
  }
  // Never chains: a settled answer is final, whatever it says.
  if (/[?&]settle=true(?:&|$)/.test(url)) return null
  return `${url}${url.includes('?') ? '&' : '?'}settle=true`
}
