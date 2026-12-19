/**
 * What a stored analysis names besides its own subject, as a model lists it,
 * and the checks every listed mention must pass before it is kept. Pure;
 * pinned by `mentionExtraction.test.ts`. The call itself is
 * `./mentionsJob.ts`; where a kept mention links is `./workResolution.ts`.
 *
 * THE MODEL SAYS WHAT A NAME IS; IT NEVER DECIDES A LINK. Matching titles
 * against the library alone picks the wrong film ("Haggis's Crash" lands on
 * Cronenberg's), cuts a title short ("The Killing of Two Lovers" on "The
 * Killing") and links newspapers (F-212). A model reading the sentence knows
 * which work is meant and roughly when and by whom it was made; code then
 * resolves that against the library and TMDb, and refuses when unsure.
 *
 * A MENTION THE TEXT DOES NOT CONTAIN IS DROPPED. The model's `surface` must
 * appear word for word, so a work it invented, or a title it "corrected",
 * cannot become a link. Measured on 50 analyses: all 273 listed surfaces were
 * found (F-213); the check is what makes that a guarantee.
 */

import { z } from 'zod'
import { analysisVocabulary, foldNameWords, runsOnFromName } from './personLinks.js'

/**
 * Bump when the prompt, the checks or the resolution rules change what is
 * stored: every row is read again. Its links stay up until it is, unless
 * {@link OLDEST_SHOWN_PROMPT_VERSION} moves with it.
 *
 * 2: a library title is no longer linked on its bare name, a person the
 * analysis names in full is left to the people links, and an on/off model
 * reads with its thinking off (F-215).
 */
export const EXTRACTION_PROMPT_VERSION = 2

/**
 * The oldest version whose rows are still shown while they wait to be read
 * again. Move it only when older rows are wrong enough that no link is better:
 * it hides every one of them until the job has worked through the library.
 */
export const OLDEST_SHOWN_PROMPT_VERSION = 1

export const MENTION_KINDS = ['film', 'series', 'book', 'play', 'person', 'other'] as const
export type MentionKind = (typeof MENTION_KINDS)[number]

/** One mention as the model lists it. */
export interface ExtractedMention {
  /** Exactly as the analysis writes it. */
  surface: string
  kind: MentionKind
  /** A work's own title, best known in English; a person's full name. */
  title: string | null
  /** A work's title in its original language, when that differs. */
  original: string | null
  year: number | null
  /** A film's director, a series' creator, a book's or play's author. */
  maker: string | null
}

/** The analysed title, so its own name is not listed as a mention of itself. */
export interface ExtractionSubject {
  mediaType: 'movie' | 'series'
  title: string
  originalTitle: string | null
  year: number | null
  makers: readonly string[]
}

/** The structured answer asked for. Nulls rather than optional fields: a model drops optional ones. */
export const ExtractionAnswerSchema = z.object({
  mentions: z.array(
    z.object({
      surface: z.string(),
      kind: z.enum(MENTION_KINDS),
      title: z.string().nullable(),
      original: z.string().nullable(),
      year: z.number().int().nullable(),
      maker: z.string().nullable(),
    })
  ),
})

/** The most mentions one analysis may yield; past it the answer is a runaway list. */
export const MAX_MENTIONS = 80

/** The one prompt, for the structured call and the plain-text fallback alike. */
export function extractionPrompt(subject: ExtractionSubject, text: string): string {
  const kind = subject.mediaType === 'movie' ? 'film' : 'series'
  const makers = subject.makers.filter(Boolean)
  const by = makers.length
    ? `, ${subject.mediaType === 'movie' ? 'directed' : 'created'} by ${makers.join(' and ')}`
    : ''
  return [
    `Below is a short critical article about the ${kind} "${subject.title}"${subject.year ? ` (${subject.year})` : ''}${by}.`,
    '',
    'List every OTHER work the article names - films, television series, books, plays, and other works such as paintings, songs or games - and every person it names by surname or by a short form of their name only. Leave out people it writes with their full name.',
    '',
    'For each one give:',
    '- surface: the name exactly as the article writes it, character for character, without a possessive "\'s".',
    '- kind: film, series, book, play, person or other.',
    '- title: for a work, its own title as it is best known in English; for a person, their full name.',
    '- original: for a work first made in another language, its title in that language; otherwise null.',
    '- year: the year the work was first released or published, when you know it; otherwise null. Null for a person.',
    "- maker: who made the work - a film's director, a series' creator, a book's or play's author - when you know it; otherwise null. Null for a person.",
    '',
    "Do not list the article's own subject. Do not list companies, festivals, awards, publications, places or characters: a name the article uses for a character is not a person. When you are not sure what a name refers to, leave it out.",
    '',
    'Answer with JSON only: {"mentions": [...]}',
    '',
    'ARTICLE:',
    '<<<',
    text,
    '>>>',
  ].join('\n')
}

const text = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

const yearOf = (value: unknown): number | null => {
  const year = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isInteger(year) && year > -3000 && year < 3000 ? year : null
}

/**
 * Whatever the model answered, as mentions: the structured answer as is, or a
 * plain-text answer's JSON (an object with `mentions`, or a bare list), with
 * kinds, years and blanks made sane. Anything unreadable yields none.
 */
export function readExtraction(raw: unknown): ExtractedMention[] {
  const list = Array.isArray(raw) ? raw : (raw as { mentions?: unknown } | null)?.mentions
  if (!Array.isArray(list)) return []
  const mentions: ExtractedMention[] = []
  for (const entry of list.slice(0, MAX_MENTIONS)) {
    const record = (entry ?? {}) as Record<string, unknown>
    const surface = text(record.surface)
    if (!surface) continue
    const kind = (MENTION_KINDS as readonly string[]).includes(String(record.kind))
      ? (record.kind as MentionKind)
      : 'other'
    mentions.push({
      surface,
      kind,
      title: text(record.title),
      original: text(record.original),
      year: kind === 'person' ? null : yearOf(record.year),
      maker: kind === 'person' ? null : text(record.maker),
    })
  }
  return mentions
}

/**
 * Whether a failed structured call is worth asking again as plain text. Yes
 * when the answer could not be read (no object, a schema it broke) or the
 * request itself was refused as malformed (400/422: a provider without
 * structured output says so that way). No when the provider refused the call
 * (a key, quota, a missing model) or did not answer: the text call would fail
 * the same way, and cost a second call where it does answer.
 */
export function textFallbackAfter(error: { isProviderError: boolean; status?: number }): boolean {
  if (!error.isProviderError) return true
  return error.status === 400 || error.status === 422
}

/**
 * The list without a work repeated with nothing to check it by. A model may
 * name a film twice and give its year or maker once; the entry without either
 * resolves to nothing (`decideLibraryWork`), and one surface that is both a
 * film and nothing links neither (`unambiguousMentions`). Only the same kind
 * under the same surface and title is a repeat: a book of that name still
 * makes the surface ambiguous.
 */
export function withoutFactlessRepeats(mentions: readonly ExtractedMention[]): ExtractedMention[] {
  const isWork = (m: ExtractedMention) => m.kind === 'film' || m.kind === 'series'
  const hasFacts = (m: ExtractedMention) => m.year != null || m.maker != null
  const key = (m: ExtractedMention) =>
    JSON.stringify([m.kind, foldTitle(m.surface), foldTitle(m.title ?? m.surface)])
  const known = new Set(mentions.filter((m) => isWork(m) && hasFacts(m)).map(key))
  return mentions.filter((m) => !isWork(m) || hasFacts(m) || !known.has(key(m)))
}

/** Why a mention was kept or dropped. */
export type MentionCheck = 'kept' | 'not-in-text' | 'self' | 'subject-name' | 'full-name' | 'runs-on'

export interface CheckedMention extends ExtractedMention {
  check: MentionCheck
}

/** Every place `surface` stands in `text` as whole words, in order. */
export function findSurfaces(text: string, surface: string): Array<{ start: number; end: number }> {
  const found: Array<{ start: number; end: number }> = []
  let offset = 0
  while (offset < text.length) {
    const at = findSurface(text.slice(offset), surface)
    if (at < 0) break
    const start = offset + at
    // The match may have folded whitespace runs; measure it on the text itself.
    const words = surface.trim().split(/\s+/)
    let end = start
    let cursor = start
    for (const word of words) {
      const i = text.indexOf(word, cursor)
      if (i < 0) break
      end = i + word.length
      cursor = end
    }
    found.push({ start, end })
    offset = end
  }
  return found
}

/** Where `surface` stands in `text` as whole words, or -1. Spaces in it match any run of whitespace. */
export function findSurface(text: string, surface: string): number {
  const escaped = surface
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+')
  if (!escaped) return -1
  const match = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').exec(text)
  return match ? match.index : -1
}

/** A title folded for comparison: accents, case, punctuation and a possessive aside (the people links' own fold). */
export const foldTitle = (value: string | null | undefined): string => foldNameWords(String(value ?? '')).join(' ')

const subjectNames = (subject: ExtractionSubject): Set<string> =>
  new Set([foldTitle(subject.title), foldTitle(subject.originalTitle)].filter(Boolean))

/** The analysed title itself: the same name, and the same year when the model gives one. */
function isSubject(mention: ExtractedMention, subject: ExtractionSubject): boolean {
  if (mention.kind !== 'film' && mention.kind !== 'series') return false
  const own = subjectNames(subject)
  const names = [mention.title, mention.original, mention.surface].map(foldTitle).filter(Boolean)
  if (!names.some((name) => own.has(name))) return false
  return mention.year == null || subject.year == null || Math.abs(mention.year - subject.year) <= 1
}

/**
 * Another work WRITTEN with the subject's own name (Murnau's 1931 "Tabu" in an
 * analysis of the 2012 one). It is another work, but no place in the text can
 * be told for it: its link would land on the first "Tabu", which is nearly
 * always the subject. A wrong link is worse than none, so it is dropped. A
 * namesake the analysis writes otherwise ("Tabu: A Story of the South Seas")
 * is kept.
 */
function writtenAsSubject(mention: ExtractedMention, subject: ExtractionSubject): boolean {
  return subjectNames(subject).has(foldTitle(mention.surface))
}

/**
 * A person the analysis names in full: first name and surname both written.
 * The prompt asks for these to be left out, and a model reading with its
 * thinking off lists them anyway. They belong to the people links
 * (`./personLinks.ts`), which link a full name only when it is the title's own
 * credit or two library titles share it. Linked from here, any one credit of
 * that name would do, and a critic or a reporter lands on a bit player (F-215).
 * A surname of several words ("De Sica") carries no first name and is kept.
 */
function writtenInFull(mention: ExtractedMention): boolean {
  const full = foldNameWords(mention.title ?? '')
  if (full.length < 2) return false
  const written = foldNameWords(mention.surface)
  return written.length >= 2 && written.includes(full[0]) && written.includes(full[full.length - 1])
}

/**
 * Each mention checked against the text: found word for word, neither the
 * subject nor written with its name, not a person named in full, and written
 * at least once other than as part of a longer capitalised name ("United
 * Airlines Flight 93" is the flight, not the film "Flight 93"; "Alien
 * Resurrection" is not "Alien").
 */
export function checkMentions(
  analysisText: string,
  subject: ExtractionSubject,
  mentions: readonly ExtractedMention[]
): CheckedMention[] {
  const runsOn = runsOnFromName(analysisText, analysisVocabulary([analysisText]))
  return mentions.map((mention) => {
    const found = findSurfaces(analysisText, mention.surface)
    if (found.length === 0) return { ...mention, check: 'not-in-text' as const }
    if (isSubject(mention, subject)) return { ...mention, check: 'self' as const }
    if (mention.kind !== 'person' && writtenAsSubject(mention, subject))
      return { ...mention, check: 'subject-name' as const }
    if (mention.kind === 'person' && writtenInFull(mention)) return { ...mention, check: 'full-name' as const }
    // Dropped only when every occurrence is part of a longer name: a surname
    // first written inside the full name is still the mention further on.
    if (found.every(({ start, end }) => runsOn(start, end))) return { ...mention, check: 'runs-on' as const }
    return { ...mention, check: 'kept' as const }
  })
}
