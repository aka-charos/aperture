/**
 * Sentences of prose, for the two places that cut text at one: the Film
 * Analysis panel re-flowing a row written with no blank line, and the preview
 * card over an analysis link shortening a synopsis or biography. Pure; pinned
 * by `sentences.test.ts`.
 *
 * A wrong split is the failure that shows (a cut after "Dr." reads as a
 * broken sentence presented as whole), a missed one only makes a piece
 * longer, so every rule errs toward not splitting:
 *
 * - a break is terminal punctuation (with any closing quote or bracket), then
 *   a space, then something that can open a sentence: a capital in any
 *   script, a digit, or an opening quote or bracket;
 * - never after a capitalised word of at most three letters or an initial
 *   ("Dr.", "Mr.", "St.", "Jr.", "J.", "U.S."), which is far more often an
 *   abbreviation than a sentence's last word;
 * - Chinese and Japanese full stops break with no space after them;
 * - a piece shorter than `MIN_SENTENCE_CHARS` joins what follows, which
 *   catches the abbreviations the rule above lets through.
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
