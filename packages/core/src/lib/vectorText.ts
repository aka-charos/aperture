/**
 * pgvector's text form (`vector::text`, `halfvec::text`, or a halfvec column
 * node-pg returns as a string), `[0.1,-0.2,3e-05]`, as numbers. Pure; the one
 * parser for every embedding read as text in core and the API.
 *
 * Null when the text is not a usable vector: empty, or any element that is not
 * a finite number. Callers must handle that, never pass NaN on -- a silent NaN
 * is how the hand-written parser this replaced hid: `/[[]]/g` matched only the
 * two-character string `[]`, so the brackets stayed on, the first and last
 * numbers parsed as NaN, and the MMR similarity dropped every movie vector as
 * unusable, so movie diversity did nothing from 2026-08-24 to 2026-11-25
 * (F-207). vectorText.test.ts pins a real string, and its test "no source file
 * parses vector text by hand" fails on a hand-written parse anywhere else.
 */
export function parseVectorText(text: string): number[] | null {
  const inner = text.trim().replace(/^\[/, '').replace(/\]$/, '')
  if (inner.trim() === '') return null
  const values: number[] = []
  for (const part of inner.split(',')) {
    // Number('') is 0, so an empty element must be refused before converting.
    if (part.trim() === '') return null
    const value = Number(part)
    if (!Number.isFinite(value)) return null
    values.push(value)
  }
  return values
}
