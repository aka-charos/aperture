/**
 * The two reads the finder makes through fastCRW: a YouTube search (links
 * only, no scraping) and one video's watch page (raw HTML, for its facts).
 *
 * Both go through fastCRW's own browser, never a direct request from here:
 * YouTube's search and watch pages are not its API, and this is the one
 * place that reads them. Low volume by design (a background job, one answer
 * stored per season). If YouTube changes its pages, reads come back without
 * facts and every candidate is refused; nothing is guessed.
 */
import { createChildLogger } from '../lib/logger.js'
import { CrwError, readCrwWarnings, recordCrwError, type CrwConfig } from '../lib/crw.js'
import type { RecapCandidate } from './choose.js'
import { readWatchPage, youtubeVideoId, type WatchPageReading } from './watchPage.js'

const logger = createChildLogger('recaps')

/** Search hits read per season. */
export const SEARCH_RESULTS = 10
/** A search through fastCRW's YouTube engine; it answers in about ten seconds. */
const SEARCH_TIMEOUT_MS = 90_000
/** One watch page; about three seconds when fastCRW is free, longer while it serves an analysis. */
const PAGE_TIMEOUT_MS = 120_000

function headers(config: CrwConfig): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey?.trim()) h.Authorization = `Bearer ${config.apiKey.trim()}`
  return h
}

function baseUrl(config: CrwConfig): string {
  return config.baseUrl.trim().replace(/\/+$/, '')
}

async function postJson(config: CrwConfig, path: string, body: unknown, timeoutMs: number): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${baseUrl(config)}${path}`, {
      method: 'POST',
      headers: headers(config),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await recordCrwError(0, `Network/timeout (${path}): ${message}`)
    throw new CrwError(`fastCRW request failed: ${message}`, 0)
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    await recordCrwError(response.status, text)
    throw new CrwError(`fastCRW returned ${response.status}: ${text.slice(0, 200)}`, response.status)
  }
  const json = (await response.json().catch(() => null)) as unknown
  if (json === null) throw new CrwError('fastCRW returned a body that is not JSON', response.status)
  return json
}

function resultList(json: unknown): unknown[] | null {
  const body = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const data = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : {}
  if (Array.isArray(data.results)) return data.results
  if (Array.isArray(body.results)) return body.results
  if (Array.isArray(body.data)) return body.data
  return null
}

/**
 * YouTube videos for a query, in the engine's order. Throws when fastCRW
 * fails, and when it answers nothing while reporting warnings: a blocked
 * engine answers an empty list, which must not be stored as "no recap".
 */
export async function searchYoutube(config: CrwConfig, query: string): Promise<RecapCandidate[]> {
  const json = await postJson(
    config,
    '/v1/search',
    { query, limit: SEARCH_RESULTS, engines: ['youtube'] },
    SEARCH_TIMEOUT_MS
  )
  const list = resultList(json)
  if (!list) throw new CrwError('fastCRW search answered without a results list')
  const out: RecapCandidate[] = []
  for (const raw of list) {
    const item = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const url = typeof item.url === 'string' ? item.url : ''
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    const videoId = youtubeVideoId(url)
    if (videoId && title) out.push({ videoId, listedTitle: title, source: 'search' })
  }
  const warnings = readCrwWarnings(json)
  if (out.length === 0 && warnings.length > 0) {
    throw new CrwError(`fastCRW YouTube search answered nothing: ${warnings.join('; ').slice(0, 200)}`)
  }
  if (warnings.length > 0) logger.warn({ query, warnings }, 'YouTube search reported warnings')
  return out
}

/** One video's facts from its watch page. Throws only when fastCRW itself fails. */
export async function readVideoPage(config: CrwConfig, videoId: string): Promise<WatchPageReading> {
  const json = await postJson(
    config,
    '/v1/scrape',
    { url: `https://www.youtube.com/watch?v=${videoId}`, formats: ['rawHtml'] },
    PAGE_TIMEOUT_MS
  )
  const body = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const data = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body
  const html = typeof data.rawHtml === 'string' ? data.rawHtml : typeof data.html === 'string' ? data.html : ''
  const reading = readWatchPage(html, videoId)
  if (!reading.ok) logger.info({ videoId, reason: reading.reason, bytes: html.length }, 'Watch page had no usable facts')
  return reading
}
