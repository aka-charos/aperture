/**
 * Sentences of prose. The web's `pages/media-detail/sentences.ts` is the same
 * code (the bundle never imports core) and holds the reasons for each rule;
 * `sentences.test.ts` here fails when the two differ.
 */

/** A shorter run than this is not a sentence: it joins what follows. */
export const MIN_SENTENCE_CHARS = 40

const BREAK = new RegExp(
  [
    // Latin-style: punctuation, closers, then whitespace before a sentence opener,
    // but not after an initial or a short capitalised abbreviation (the word
    // starting the text, after a space or bracket, or after another initial's
    // stop, as in "U.S.").
    String.raw`(?<!(?:^|[\s(.])\p{Lu}\p{Ll}{0,2}[.])(?<=[.!?…]["'”’»)\]]*)\s+(?=["'“‘«(\[]?[\p{Lu}\p{N}])`,
    // CJK: the full-width stops end a sentence on their own.
    String.raw`|(?<=[。！？][」』）]*)`,
  ].join(''),
  'gu'
)

/** Two sentences put back together: a space between them, none after a CJK stop. */
export const joinSentences = (previous: string, next: string) =>
  `${previous}${/[。！？」』）]$/u.test(previous) ? '' : ' '}${next}`

/** The text's sentences, in order, each trimmed. Rejoined with `joinSentences` they give back the text's words. */
export function splitSentences(text: string): string[] {
  const pieces = text
    .split(BREAK)
    .map((p) => p.trim())
    .filter(Boolean)
  const merged: string[] = []
  for (const piece of pieces) {
    const previous = merged[merged.length - 1]
    if (previous !== undefined && previous.length < MIN_SENTENCE_CHARS) {
      merged[merged.length - 1] = joinSentences(previous, piece)
    } else {
      merged.push(piece)
    }
  }
  return merged
}
