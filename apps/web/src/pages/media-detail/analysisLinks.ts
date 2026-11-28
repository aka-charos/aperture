/**
 * A section of the Film Analysis panel as paragraphs of plain text and linked
 * names. Pure; pinned by `analysisLinks.test.ts`.
 *
 * The server decides what is named and where (core analysis/personLinks.ts for
 * people by rule, analysis/mentionLinks.ts for the works and people the
 * mentions job read) and sends ranges within the section's own text. This only
 * cuts that text into the paragraphs the panel draws — on blank lines,
 * trimmed, exactly as its plain path does — and lays each range over the
 * paragraph holding it. A range that does not fit (a newer server, a stray
 * shape) is left out, never drawn over the wrong words.
 *
 * Only for sections the panel shows paragraph by paragraph. A row written with
 * no blank line at all is re-flowed by sentence there, which moves the words
 * the ranges point at, so such a row is drawn without links.
 *
 * The types mirror core's `AnalysisLink` / `StripItem` by hand (the bundle
 * never imports core).
 */

type MediaType = 'movie' | 'series'

/** Where a link goes: a person page, a library title, or TMDb's page for a title the library lacks. */
export type LinkTarget =
  | { kind: 'person'; name: string }
  | { kind: 'title'; mediaType: MediaType; id: string; label: string }
  | { kind: 'external'; mediaType: MediaType; tmdbId: number; label: string; year: number | null }

/** A link as the server sends it: a target and its range in the section's text. */
export type AnalysisLink = LinkTarget & { start: number; end: number }

/** One entry of the strip under a translation, in the order the original names it. */
export type StripItem = LinkTarget

export interface ProseRun {
  text: string
  /** Where this run links; absent for plain text. */
  target?: LinkTarget
}

const isMediaType = (value: unknown): value is MediaType => value === 'movie' || value === 'series'

/**
 * The target a server link or strip entry names, or null for a shape this
 * panel does not know. A link without `kind` is a person (the first server to
 * send links sent only people).
 */
export function targetOf(value: unknown): LinkTarget | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const kind = v.kind ?? 'person'
  if (kind === 'person') return typeof v.name === 'string' && v.name ? { kind, name: v.name } : null
  if (kind === 'title') {
    return isMediaType(v.mediaType) &&
      typeof v.id === 'string' &&
      v.id &&
      typeof v.label === 'string'
      ? { kind, mediaType: v.mediaType, id: v.id, label: v.label }
      : null
  }
  if (kind === 'external') {
    return isMediaType(v.mediaType) && Number.isInteger(v.tmdbId) && typeof v.label === 'string'
      ? {
          kind,
          mediaType: v.mediaType,
          tmdbId: v.tmdbId as number,
          label: v.label,
          year: Number.isInteger(v.year) ? (v.year as number) : null,
        }
      : null
  }
  return null
}

/** The strip's entries this panel can draw, each once. */
export function stripTargets(items: readonly unknown[] = []): LinkTarget[] {
  const seen = new Set<string>()
  const targets: LinkTarget[] = []
  for (const item of items) {
    const target = targetOf(item)
    if (!target) continue
    const key = targetKey(target)
    if (seen.has(key)) continue
    seen.add(key)
    targets.push(target)
  }
  return targets
}

/** One key per destination, for React keys and de-duplication. */
export function targetKey(target: LinkTarget): string {
  if (target.kind === 'person') return `person:${target.name}`
  if (target.kind === 'title') return `title:${target.mediaType}:${target.id}`
  return `external:${target.mediaType}:${target.tmdbId}`
}

/** The section's paragraphs, each a list of runs, in order. */
export function linkedParagraphs(text: string, links: readonly unknown[] = []): ProseRun[][] {
  const ordered = links
    .flatMap((link) => {
      const target = targetOf(link)
      if (!target) return []
      const { start, end } = link as { start: unknown; end: unknown }
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        (start as number) >= (end as number)
      )
        return []
      return [{ start: start as number, end: end as number, target }]
    })
    .sort((a, b) => a.start - b.start)

  const paragraphs: ProseRun[][] = []
  const separator = /\n{2,}/g
  let pieceStart = 0
  const pieces: Array<[number, number]> = []
  for (const match of text.matchAll(separator)) {
    pieces.push([pieceStart, match.index ?? 0])
    pieceStart = (match.index ?? 0) + match[0].length
  }
  pieces.push([pieceStart, text.length])

  for (const [from, to] of pieces) {
    const raw = text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    const start = from + lead
    const end = from + raw.trimEnd().length
    if (end <= start) continue

    const runs: ProseRun[] = []
    let cursor = start
    for (const link of ordered) {
      if (link.start < cursor || link.end > end || link.start < start) continue
      if (link.start > cursor) runs.push({ text: text.slice(cursor, link.start) })
      runs.push({ text: text.slice(link.start, link.end), target: link.target })
      cursor = link.end
    }
    if (cursor < end) runs.push({ text: text.slice(cursor, end) })
    paragraphs.push(runs)
  }
  return paragraphs
}
