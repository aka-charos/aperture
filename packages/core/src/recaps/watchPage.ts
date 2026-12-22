/**
 * The facts a YouTube watch page carries about its video, read from the
 * player data the page embeds (`ytInitialPlayerResponse`). Pure: the page is
 * fetched elsewhere (./youtube.ts, through fastCRW). Pinned by recaps.test.ts.
 *
 * A fact the page does not state is not guessed: the reader answers null with
 * why, and the finder refuses a video it could not read.
 */

export type EnglishCaptions = 'manual' | 'auto' | 'none'

export interface VideoFacts {
  videoId: string
  title: string
  channelName: string
  channelId: string | null
  lengthSeconds: number
  viewCount: number
  /** ISO 8601, as the page states it (with its offset). */
  publishedAt: string
  live: boolean
  /** The page says the video plays (`playabilityStatus.status` is OK). */
  playable: boolean
  /** The owner allows the embedded player. */
  embeddable: boolean
  /** The best English caption track: written by someone (`manual`), YouTube's speech recognition (`auto`), or none. */
  englishCaptions: EnglishCaptions
}

export type WatchPageReading =
  | { ok: true; facts: VideoFacts }
  | { ok: false; reason: 'noPlayerData' | 'otherVideo' | 'missingFacts' }

const MARKER = 'ytInitialPlayerResponse'

/**
 * The JSON object starting at `start` (a `{`), found by matching braces with
 * strings skipped, so a `}` inside a title does not end it.
 */
export function sliceJsonObject(text: string, start: number): string | null {
  if (text[start] !== '{') return null
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

function playerResponse(html: string): Record<string, unknown> | null {
  let from = 0
  while (true) {
    const at = html.indexOf(MARKER, from)
    if (at < 0) return null
    const brace = html.indexOf('{', at)
    // `var ytInitialPlayerResponse = {…};` — the object follows within a few characters.
    if (brace > at && brace - at < 40) {
      const json = sliceJsonObject(html, brace)
      if (json) {
        try {
          return JSON.parse(json) as Record<string, unknown>
        } catch {
          // Another mention of the name; keep looking.
        }
      }
    }
    from = at + MARKER.length
  }
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const int = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
}

/** English first by a person, then by speech recognition (`kind: "asr"`). */
export function englishCaptionsOf(player: Record<string, unknown>): EnglishCaptions {
  const tracks = obj(obj(player.captions).playerCaptionsTracklistRenderer).captionTracks
  if (!Array.isArray(tracks)) return 'none'
  let best: EnglishCaptions = 'none'
  for (const raw of tracks) {
    const track = obj(raw)
    const lang = str(track.languageCode)?.toLowerCase() ?? ''
    if (lang !== 'en' && !lang.startsWith('en-')) continue
    if (track.kind === 'asr') {
      if (best === 'none') best = 'auto'
    } else {
      best = 'manual'
    }
  }
  return best
}

/** Read the facts for `videoId` from its watch page HTML. */
export function readWatchPage(html: string, videoId: string): WatchPageReading {
  const player = playerResponse(html)
  if (!player) return { ok: false, reason: 'noPlayerData' }

  const details = obj(player.videoDetails)
  // A consent page or a redirect can carry another video's data (or none).
  if (str(details.videoId) !== videoId) return { ok: false, reason: 'otherVideo' }

  const micro = obj(obj(player.microformat).playerMicroformatRenderer)
  const playability = obj(player.playabilityStatus)

  const title = str(details.title)
  const channelName = str(details.author) ?? str(micro.ownerChannelName)
  const lengthSeconds = int(details.lengthSeconds)
  const viewCount = int(details.viewCount)
  const publishedAt = str(micro.publishDate) ?? str(micro.uploadDate)
  const status = str(playability.status)
  if (!title || !channelName || lengthSeconds === null || viewCount === null || !publishedAt || !status) {
    return { ok: false, reason: 'missingFacts' }
  }
  if (Number.isNaN(Date.parse(publishedAt))) return { ok: false, reason: 'missingFacts' }

  return {
    ok: true,
    facts: {
      videoId,
      title,
      channelName,
      channelId: str(details.channelId),
      lengthSeconds,
      viewCount,
      publishedAt,
      live: details.isLiveContent === true || micro.isLiveContent === true,
      playable: status === 'OK',
      // Absent is not permission.
      embeddable: playability.playableInEmbed === true,
      englishCaptions: englishCaptionsOf(player),
    },
  }
}

/** The 11-character id in a YouTube watch, short or embed address; null for anything else. */
export function youtubeVideoId(url: string): string | null {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^(www|m)\./, '')
    let id: string | null = null
    if (host === 'youtu.be') id = u.pathname.split('/').filter(Boolean)[0] ?? null
    else if (host === 'youtube.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v')
      else {
        const m = /^\/(embed|shorts|v)\/([^/]+)/.exec(u.pathname)
        id = m ? m[2] : null
      }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}
