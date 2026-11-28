/**
 * A section of the Film Analysis panel as paragraphs of plain text and linked
 * names. Pure; pinned by `analysisLinks.test.ts`.
 *
 * The server decides who is named and where (core analysis/personLinks.ts) and
 * sends ranges within the section's own text. This only cuts that text into
 * the paragraphs the panel draws — on blank lines, trimmed, exactly as its
 * plain path does — and lays each range over the paragraph holding it. A range
 * that does not fit (a newer server, a stray shape) is left out, never drawn
 * over the wrong words.
 *
 * Only for sections the panel shows paragraph by paragraph. A row written with
 * no blank line at all is re-flowed by sentence there, which moves the words
 * the ranges point at, so such a row is drawn without links.
 */

export interface AnalysisPersonLink {
  start: number
  end: number
  name: string
}

export interface ProseRun {
  text: string
  /** The person page this run links to; absent for plain text. */
  person?: string
}

/** The section's paragraphs, each a list of runs, in order. */
export function linkedParagraphs(text: string, links: readonly AnalysisPersonLink[] = []): ProseRun[][] {
  const ordered = links
    .filter((link) => Number.isInteger(link.start) && Number.isInteger(link.end) && link.start < link.end && link.name)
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
      runs.push({ text: text.slice(link.start, link.end), person: link.name })
      cursor = link.end
    }
    if (cursor < end) runs.push({ text: text.slice(cursor, end) })
    paragraphs.push(runs)
  }
  return paragraphs
}
