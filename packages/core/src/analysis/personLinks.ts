/**
 * Which people an analysis names, and where: the links the panel draws over the
 * prose, and the strip of names under a translation. Pure; pinned by
 * `personLinks.test.ts`. The reads that feed it are `./personLinksLoad.ts`.
 *
 * THE PROSE IS NEVER CHANGED. Links travel beside the text as character
 * ranges within each section, so every other reader of `title_analysis` (the
 * explanation writers, the assistant, newsletters, the translator) sees exactly
 * what it saw before.
 *
 * TWO SOURCES, AND A WRONG LINK IS WORSE THAN NONE. Measured over every stored
 * analysis (F-212):
 *
 *  - The title's OWN credits. The writer is told to name makers for their
 *    choices ("Tovoli lit"), so most mentions are a bare surname, and a
 *    surname is safe only against this short list: matched there it was right
 *    about 96 times in 100. A full name matches loosely (accents, case, a
 *    middle initial, a reversed two-word name) because the list is short.
 *  - Other LIBRARY people, by full name only, exactly as the credits index
 *    keys them (`trails/rules.ts` `normalizeName`: case folded, accents kept,
 *    since "Jose" and "José" can be two people). A bare surname outside the
 *    title's credits is never linked: "German", "Polish" and "Berlin" each
 *    name a library maker.
 *
 * What stops a match that looks right (each one measured, each in the test):
 *
 *  - a name's words are separated by ONE space: never across a comma
 *    ("Zhang Yimou, Zhang Hanyu"), a dash, a line or a possessive;
 *  - a capitalised word glued to the front makes it someone else's longer name
 *    ("Royal Albert Hall", "Herbert Zimmermann", "Hong Kong"), unless that
 *    word starts the sentence or is a job ("Director Yuen Woo-ping");
 *  - a bare surname glued to a following capitalised word likewise
 *    ("Liu Bei", "Jackie Chan" when only another Chan is credited);
 *  - a surname two of the title's credits share ("Coen") links neither;
 *  - a surname that is also a character's name ("Captain Vidal") links only
 *    when the person is named in full somewhere in the analysis, or is the
 *    character (a biopic, someone playing themselves: Mozart, Fellini);
 *  - a surname shorter than three letters never links on its own.
 *
 * ONE LINK PER PERSON PER SECTION, at the first mention, the way an
 * encyclopedia links. The panel shows one section at a time, so a section is
 * the unit a reader meets a name in.
 */

/** Everything the matcher knows about one title. */
export interface PersonLinkContext {
  /** The title's own credits, as stored: directors or creators, writers, crew, cast. */
  credits: readonly string[]
  /** The characters its cast plays, as stored. */
  characters: readonly string[]
  /**
   * Another library person by the name as written, or null. The loader
   * answers from the credits index, already narrowed to the viewer's scope;
   * absent when that index is not built yet, which leaves only the title's
   * own credits.
   */
  libraryPerson?: (name: string) => string | null
}

/** One link: `[start, end)` within the section text, to the person page named `name`. */
export interface PersonLink {
  start: number
  end: number
  name: string
}

export interface SectionPeople {
  /** First mention of each person in the section, in text order. */
  links: PersonLink[]
  /** The people linked, in the order the section first names them. */
  people: string[]
}

interface Token {
  word: string
  start: number
  end: number
}

/**
 * Words keep an inner hyphen or apostrophe ("Kore-eda", "O'Brien"), so a
 * surname is never half a hyphenated name ("bin" of "Eun-bin"). A closing
 * possessive is left out of the word, so it is left out of the link.
 */
const WORD = /[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu
const POSSESSIVE = /^(.+?)['’]s$/u

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const match of text.matchAll(WORD)) {
    const possessive = POSSESSIVE.exec(match[0])
    const raw = possessive ? possessive[1] : match[0]
    const start = match.index ?? 0
    // Compared with a straight apostrophe whichever the text used; the range
    // still points at the text as written.
    tokens.push({ word: raw.replace(/’/g, "'"), start, end: start + raw.length })
  }
  return tokens
}

const wordsOf = (text: string): string[] => tokenize(text).map((token) => token.word)

/** Lower-case words that may sit inside a capitalised name ("Lars von Trier"). */
const PARTICLES: ReadonlySet<string> = new Set([
  'al', 'da', 'das', 'de', 'del', 'della', 'den', 'der', 'di', 'do', 'dos', 'du',
  'el', 'la', 'le', 'ten', 'ter', 'van', 'von', 'y', 'zu',
])

/**
 * A capitalised word in front of a name that is a job, not part of the name:
 * the prompt forbids "Cinematographer Tovoli" and the writer still sometimes
 * opens a sentence that way.
 */
const JOB_WORDS: ReadonlySet<string> = new Set([
  'Actor', 'Actress', 'Author', 'Cinematographer', 'Composer', 'Creator', 'Director', 'Directors',
  'Editor', 'Editors', 'Filmmaker', 'Novelist', 'Playwright', 'Producer', 'Producers',
  'Screenwriter', 'Showrunner', 'Star', 'Writer', 'Writers',
])

/** A single-letter middle word, with or without its full stop ("Paul T. Scheuring"). */
const INITIAL = /^\p{L}\.?$/u

const isCapitalised = (word: string): boolean => /^\p{Lu}/u.test(word)

/**
 * Letters that carry their mark inside them, so NFD leaves them whole:
 * "Rafał" is spelled "Rafal" as often as not.
 */
const UNDECOMPOSED: Readonly<Record<string, string>> = {
  ł: 'l', ø: 'o', đ: 'd', ð: 'd', ħ: 'h', ı: 'i', ŀ: 'l', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th',
}

/** Accents, case and the letters above folded away: own credits only. */
function loose(word: string): string {
  return word
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[łøđðħıŀæœßþ]/g, (letter) => UNDECOMPOSED[letter] ?? letter)
}

/** A name's words with middle initials dropped. */
function withoutInitials(words: readonly string[]): string[] {
  return words.filter((word, i) => !(i > 0 && i < words.length - 1 && INITIAL.test(word)))
}

/** The loose comparison key: initials dropped, hyphens split, accents folded. */
function looseKey(words: readonly string[]): string {
  return withoutInitials(words)
    .flatMap((word) => word.split('-'))
    .map(loose)
    .join(' ')
}

const gapBetween = (text: string, a: Token, b: Token): string => text.slice(a.end, b.start)

/** Every word of the run separated from the last by exactly one space. */
function spaced(text: string, tokens: readonly Token[], from: number, count: number): boolean {
  for (let i = from + 1; i < from + count; i++) {
    if (gapBetween(text, tokens[i - 1], tokens[i]) !== ' ') return false
  }
  return true
}

/** The token opens a sentence: start of text, a line, or after . ! ? (and a closing quote). */
function opensSentence(text: string, token: Token): boolean {
  const from = Math.max(0, token.start - 6)
  const before = text.slice(from, token.start)
  if (/\n\s*$/.test(before)) return true
  const trimmed = before.replace(/\s+$/, '')
  if (trimmed === '') return from === 0
  return /[.!?]["'”’»)]?$/u.test(trimmed)
}

/** A capitalised word glued to the front of the run that makes it someone else's name. */
function gluedBefore(text: string, tokens: readonly Token[], i: number): boolean {
  const previous = tokens[i - 1]
  if (!previous || gapBetween(text, previous, tokens[i]) !== ' ') return false
  if (!isCapitalised(previous.word) || JOB_WORDS.has(previous.word)) return false
  return !opensSentence(text, previous)
}

function gluedAfter(text: string, tokens: readonly Token[], last: number): boolean {
  const next = tokens[last + 1]
  return Boolean(next && gapBetween(text, tokens[last], next) === ' ' && isCapitalised(next.word))
}

/** A text cut into words once, with each word's loose parts folded once. */
interface PreparedText {
  text: string
  tokens: Token[]
  /** Per token: its hyphen-separated parts, folded by `loose`. */
  parts: string[][]
}

function prepareText(text: string): PreparedText {
  const tokens = tokenize(text)
  return { text, tokens, parts: tokens.map((token) => token.word.split('-').map(loose)) }
}

/**
 * How many whole tokens from `i` spell `wanted` (a loose key's parts), or 0.
 * A match always starts and ends on a whole word.
 */
function looseMatchAt(prepared: PreparedText, i: number, wanted: readonly string[]): number {
  const { text, tokens, parts } = prepared
  let matched = 0
  for (let j = i; j < tokens.length; j++) {
    if (j > i && gapBetween(text, tokens[j - 1], tokens[j]) !== ' ') return 0
    for (const part of parts[j]) {
      if (matched >= wanted.length || part !== wanted[matched]) return 0
      matched += 1
    }
    if (matched === wanted.length) return j - i + 1
  }
  return 0
}

interface CreditVariant {
  /** The loose key's parts, in order. */
  parts: string[]
  name: string
}

interface PreparedTitle {
  /** Variants by their first loose part, longest first. */
  variantsByFirstPart: Map<string, CreditVariant[]>
  /** Surname (the words after the first, or the last word) -> the credits carrying it. */
  surnames: Map<string, Set<string>>
  /** Surnames by their first word, longest first. */
  surnamesByFirstWord: Map<string, string[]>
  characterWords: Set<string>
  /** Credits that ARE a character: a biopic's subject, someone playing themselves. */
  playsThemselves: Set<string>
  libraryPerson: PersonLinkContext['libraryPerson']
}

function prepare(context: PersonLinkContext): PreparedTitle {
  const variantsByFirstPart = new Map<string, CreditVariant[]>()
  const addVariant = (key: string, name: string) => {
    const parts = key.split(' ')
    if (!variantsByFirstPart.has(parts[0])) variantsByFirstPart.set(parts[0], [])
    variantsByFirstPart.get(parts[0])!.push({ parts, name })
  }
  const surnames = new Map<string, Set<string>>()
  const credits = [...new Set(context.credits.map((name) => name.trim()).filter(Boolean))]
  for (const name of credits) {
    const words = withoutInitials(wordsOf(name))
    if (words.length < 2) continue
    addVariant(looseKey(words), name)
    if (words.length === 2) {
      // Chinese, Korean and Japanese names are often stored given-name first
      // and written family-name first ("Yimou Zhang", "Zhang Yimou").
      addVariant(looseKey([words[1], words[0]]), name)
    }
    for (const tail of new Set([words.slice(1).join(' '), words[words.length - 1]])) {
      if (!surnames.has(tail)) surnames.set(tail, new Set())
      surnames.get(tail)!.add(name)
    }
  }
  for (const list of variantsByFirstPart.values()) list.sort((a, b) => b.parts.length - a.parts.length)

  const surnamesByFirstWord = new Map<string, string[]>()
  for (const surname of surnames.keys()) {
    const first = surname.split(' ')[0]
    if (!surnamesByFirstWord.has(first)) surnamesByFirstWord.set(first, [])
    surnamesByFirstWord.get(first)!.push(surname)
  }
  for (const list of surnamesByFirstWord.values()) {
    list.sort((a, b) => b.split(' ').length - a.split(' ').length)
  }

  const characters = context.characters.map((name) => name?.trim()).filter((name): name is string => Boolean(name))
  // Whole words only: "Ann Lee" must not be found inside "Joann Leeds".
  const characterKeys = characters.map((name) => ` ${looseKey(wordsOf(name))} `)
  const playsThemselves = new Set(
    credits.filter((name) => {
      const key = looseKey(wordsOf(name))
      return key.includes(' ') && characterKeys.some((character) => character.includes(` ${key} `))
    })
  )

  return {
    variantsByFirstPart,
    surnames,
    surnamesByFirstWord,
    characterWords: new Set(characters.flatMap(wordsOf)),
    playsThemselves,
    libraryPerson: context.libraryPerson,
  }
}

interface Mention extends PersonLink {
  /** A full name, as opposed to a bare surname. */
  full: boolean
}

/**
 * Every mention in one text. `namedInFull` = credits the whole analysis names
 * in full; null asks for the full-name step alone (how that set is built).
 */
function findMentions(
  prepared: PreparedText,
  title: PreparedTitle,
  namedInFull: ReadonlySet<string> | null
): Mention[] {
  const { text, tokens, parts } = prepared
  const used = new Uint8Array(tokens.length)
  const mentions: Mention[] = []
  const free = (i: number, count: number) => {
    for (let j = i; j < i + count; j++) if (used[j]) return false
    return true
  }
  const take = (i: number, count: number, name: string, full: boolean) => {
    for (let j = i; j < i + count; j++) used[j] = 1
    mentions.push({ start: tokens[i].start, end: tokens[i + count - 1].end, name, full })
  }

  // 1. The title's own credits, full names.
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue
    for (const variant of title.variantsByFirstPart.get(parts[i][0]) ?? []) {
      const width = looseMatchAt(prepared, i, variant.parts)
      if (!width || !free(i, width)) continue
      take(i, width, variant.name, true)
      i += width - 1
      break
    }
  }
  if (!namedInFull) return mentions

  // 2. The title's own credits, bare surnames.
  for (let i = 0; i < tokens.length; i++) {
    if (used[i] || !isCapitalised(tokens[i].word)) continue
    for (const surname of title.surnamesByFirstWord.get(tokens[i].word) ?? []) {
      const words = surname.split(' ')
      if (!words.every((word, j) => tokens[i + j]?.word === word)) continue
      if (!spaced(text, tokens, i, words.length) || !free(i, words.length)) continue
      const owners = title.surnames.get(surname)!
      if (owners.size !== 1 || surname.length < 3) break
      const last = i + words.length - 1
      if (gluedBefore(text, tokens, i) || gluedAfter(text, tokens, last)) break
      const name = [...owners][0]
      if (
        words.length === 1 &&
        title.characterWords.has(surname) &&
        !namedInFull.has(name) &&
        !title.playsThemselves.has(name)
      ) {
        break
      }
      take(i, words.length, name, false)
      i = last
      break
    }
  }

  // 3. Other library people, full names only.
  if (title.libraryPerson) {
    for (let i = 0; i < tokens.length; i++) {
      if (used[i] || !isCapitalised(tokens[i].word)) continue
      for (let count = 4; count >= 2; count--) {
        if (i + count > tokens.length || !free(i, count) || !spaced(text, tokens, i, count)) continue
        const words = tokens.slice(i, i + count).map((token) => token.word)
        if (!words.every((word, j) => isCapitalised(word) || (j > 0 && j < count - 1 && PARTICLES.has(word)))) {
          continue
        }
        const name =
          title.libraryPerson(words.join(' ')) ?? (count === 2 ? title.libraryPerson(`${words[1]} ${words[0]}`) : null)
        if (!name) continue
        if (gluedBefore(text, tokens, i)) break
        take(i, count, name, true)
        i += count - 1
        break
      }
    }
  }

  return mentions.sort((a, b) => a.start - b.start)
}

/**
 * The first mention of each person, and the people in that order. One person
 * reached two ways (the title's credit and the library's spelling of the same
 * name) is still one person, judged by the loose key.
 */
function firstMentions(mentions: readonly Mention[]): SectionPeople {
  const seen = new Set<string>()
  const links: PersonLink[] = []
  for (const mention of mentions) {
    const key = looseKey(wordsOf(mention.name))
    if (seen.has(key)) continue
    seen.add(key)
    links.push({ start: mention.start, end: mention.end, name: mention.name })
  }
  return { links, people: links.map((link) => link.name) }
}

/**
 * The people each section of an analysis names, one entry per section in the
 * same order. Sections are the texts the panel renders (core `segments.ts`);
 * a link's range is within its own section's text.
 *
 * `alsoNamedIn` is more text by the same analysis whose full names count for
 * the character rule: the original, when the sections are a translation.
 */
export function linkAnalysisPeople(
  sections: readonly string[],
  context: PersonLinkContext,
  alsoNamedIn: readonly string[] = []
): SectionPeople[] {
  const title = prepare(context)
  const prepared = sections.map(prepareText)
  // A credit named in full anywhere in the analysis is who its bare surname
  // means, even in a section where that surname is also a character's name.
  const namedInFull = new Set<string>()
  for (const text of [...prepared, ...alsoNamedIn.map(prepareText)]) {
    for (const mention of findMentions(text, title, null)) namedInFull.add(mention.name)
  }
  return prepared.map((text) => firstMentions(findMentions(text, title, namedInFull)))
}

/** Everyone the analysis links, in the order it first names them across sections. */
export function analysisPeople(sections: readonly SectionPeople[]): string[] {
  return [...new Set(sections.flatMap((section) => section.people))]
}
