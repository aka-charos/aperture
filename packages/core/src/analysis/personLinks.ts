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
 *    about 96 times in 100. A full name matches loosely (accents, a middle
 *    initial either side, a reversed two-word name) because the list is short.
 *  - Other LIBRARY people, by full name only, exactly as the credits index
 *    keys them (`trails/rules.ts` `normalizeName`: case folded, accents kept,
 *    since "Jose" and "José" can be two people). A bare surname outside the
 *    title's credits is never linked: "German", "Polish" and "Berlin" each
 *    name a library maker.
 *
 * What stops a match that looks right (each one measured, each in the test):
 *
 *  - a name is written as one: its words capitalised (an inner particle such
 *    as "von" aside) and separated by one space, or by ". " after an initial;
 *    never across a comma ("Zhang Yimou, Zhang Hanyu"), a dash, a line or a
 *    possessive, and never ordinary lower-case words ("how long will last");
 *  - a capitalised word glued to the front makes it someone else's longer
 *    name ("Royal Albert Hall", "Herbert Zimmermann", "Hong Kong"), unless it
 *    is a job ("Director Yuen Woo-ping"), or opens the sentence AND is an
 *    ordinary word ("From Ridley Scott's"). Opening a sentence alone is not
 *    enough: "Piero Tosi designed the sets" names someone other than the
 *    credited Giuseppe Tosi;
 *  - a bare surname glued to a following capitalised word likewise
 *    ("Liu Bei", "Jackie Chan" when only another Chan is credited);
 *  - a bare surname opening a sentence links only when it is not an ordinary
 *    word: "Black humour runs through it" is not Jack Black;
 *  - a surname two of the title's credits share ("Coen") links neither;
 *  - a surname that is also a character's name ("Captain Vidal") links only
 *    when the person is named in full somewhere in the analysis, or is the
 *    character (a biopic, someone playing themselves: Mozart, Fellini);
 *  - a surname shorter than three letters never links on its own.
 *
 * WHAT IS AN ORDINARY WORD is read off the analysis itself, where a word
 * written in lower case somewhere is a word and not only a name, plus a short
 * list of words that open sentences or are surnames as often as words
 * (`ORDINARY_WORDS`).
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
   * absent when that index is not ready, which leaves only the title's own
   * credits.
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
  /** A single letter written with a full stop after it: "K." in "Philip K. Dick". */
  initial: boolean
}

/**
 * Words keep an inner hyphen or apostrophe ("Kore-eda", "O'Brien"), so a
 * surname is never half a hyphenated name ("bin" of "Eun-bin"). A closing
 * possessive is left out of the word, so it is left out of the link.
 */
const WORD = /[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu
const POSSESSIVE = /^(.+?)['’]s$/u
const SINGLE_LETTER = /^\p{L}$/u

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  for (const match of text.matchAll(WORD)) {
    const possessive = POSSESSIVE.exec(match[0])
    const raw = possessive ? possessive[1] : match[0]
    const start = match.index ?? 0
    const end = start + raw.length
    // Compared with a straight apostrophe whichever the text used; the range
    // still points at the text as written.
    tokens.push({
      word: raw.replace(/’/g, "'"),
      start,
      end,
      initial: SINGLE_LETTER.test(raw) && text[end] === '.',
    })
  }
  return tokens
}

const wordsOf = (text: string): string[] => tokenize(text).map((token) => token.word)

/** Lower-case words that may sit inside a capitalised name ("Lars von Trier"). */
export const NAME_PARTICLES: ReadonlySet<string> = new Set([
  'af', 'al', 'av', 'ben', 'bin', 'da', 'das', 'de', 'degli', 'dei', 'del', 'della', 'delle', 'dello',
  'den', 'der', 'des', 'di', 'do', 'dos', 'du', 'el', 'ibn', 'la', 'le', 'lo', 'op', 'ten', 'ter', 'van',
  'vom', 'von', 'y', 'zu', 'zum', 'zur',
])

/**
 * A capitalised word in front of a name that is a job, not part of the name:
 * the prompt forbids "Cinematographer Tovoli" and the writer still sometimes
 * opens a sentence that way.
 */
const JOB_WORDS: ReadonlySet<string> = new Set([
  'Actor', 'Actors', 'Actress', 'Author', 'Cameraman', 'Cinematographer', 'Cinematographers', 'Composer', 'Composers',
  'Creator', 'Director', 'Directors', 'Editor', 'Editors', 'Filmmaker', 'Filmmakers', 'Novelist',
  'Playwright', 'Producer', 'Producers', 'Screenwriter', 'Screenwriters', 'Showrunner', 'Star', 'Writer',
  'Writers',
])

/**
 * Words that open sentences, or are surnames as often as words, in lower case.
 * The analysis's own lower-case words cover most of the rest; this list covers
 * a short analysis that never happens to write "against" or "black" in the
 * middle of a sentence. Examples of the principle, not a closed set.
 */
const ORDINARY_WORDS: ReadonlySet<string> = new Set([
  // openers
  'a', 'after', 'again', 'against', 'all', 'along', 'also', 'although', 'among', 'an', 'and', 'another',
  'as', 'at', 'because', 'before', 'behind', 'beneath', 'beside', 'besides', 'between', 'beyond', 'both',
  'but', 'by', 'despite', 'during', 'each', 'earlier', 'even', 'eventually', 'every', 'finally', 'for',
  'from', 'given', 'hence', 'here', 'her', 'his', 'how', 'however', 'if', 'in', 'indeed', 'initially',
  'instead', 'into', 'its', 'just', 'later', 'like', 'many', 'meanwhile', 'most', 'much', 'neither',
  'nevertheless', 'no', 'nor', 'not', 'now', 'of', 'on', 'once', 'one', 'only', 'or', 'originally',
  'over', 'perhaps', 'rather', 'since', 'so', 'some', 'still', 'such', 'that', 'the', 'their', 'then',
  'there', 'therefore', 'these', 'this', 'those', 'though', 'through', 'thus', 'to', 'today', 'ultimately',
  'under', 'unlike', 'until', 'watch', 'what', 'when', 'where', 'whereas', 'whether', 'which', 'while',
  'who', 'whose', 'why', 'with', 'within', 'without', 'yet',
  // Greek articles: translations are linked too, and open most of their sentences
  'ένα', 'ένας', 'η', 'μια', 'μία', 'ο', 'οι', 'τα', 'της', 'το', 'του', 'των',
  // surnames that are words
  'baker', 'bell', 'black', 'brown', 'bush', 'carpenter', 'cook', 'field', 'fields', 'ford', 'fox',
  'gold', 'grace', 'gray', 'green', 'grey', 'hall', 'hill', 'hope', 'hunt', 'king', 'lane', 'little',
  'long', 'love', 'marsh', 'may', 'miller', 'moon', 'park', 'price', 'reed', 'rich', 'rose', 'rush',
  'sharp', 'short', 'small', 'stone', 'story', 'strong', 'swift', 'walker', 'white', 'will', 'wise',
  'wood', 'woods', 'young',
])

/**
 * A word cased the way a name is: capitalised, or from a script without case
 * (a name written in Chinese characters has no capital to look for).
 */
const NAME_CASED = /^[\p{Lu}\p{Lt}\p{Lo}]/u
const isCapitalised = (word: string): boolean => /^\p{Lu}/u.test(word)

/**
 * Letters that carry their mark inside them, so NFD leaves them whole:
 * "Rafał" is spelled "Rafal" as often as not.
 */
const UNDECOMPOSED: Readonly<Record<string, string>> = {
  ł: 'l', ø: 'o', đ: 'd', ð: 'd', ħ: 'h', ı: 'i', ŀ: 'l', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th',
}

/** A name's words, accents, case and the letters above folded: "Kieślowski" -> "kieslowski". */
export function foldNameWords(name: string): string[] {
  return wordsOf(name).flatMap((word) => word.split('-')).map(loose)
}

/** Accents, case and the letters above folded away: own credits only. */
function loose(word: string): string {
  return word
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[łøđðħıŀæœßþ]/g, (letter) => UNDECOMPOSED[letter] ?? letter)
}

const INITIAL_WORD = /^\p{L}\.?$/u

/** A name's words with middle initials dropped. */
function withoutInitials(words: readonly string[]): string[] {
  return words.filter((word, i) => !(i > 0 && i < words.length - 1 && INITIAL_WORD.test(word)))
}

/** The loose comparison key: initials dropped, hyphens split, accents folded. */
function looseKey(words: readonly string[]): string {
  return withoutInitials(words)
    .flatMap((word) => word.split('-'))
    .map(loose)
    .join(' ')
}

/** Two words of one name: one space between them, or ". " (or "." in "F.W.") after an initial. */
function joined(text: string, a: Token, b: Token): boolean {
  const gap = text.slice(a.end, b.start)
  return gap === ' ' || (a.initial && (gap === '. ' || gap === '.'))
}

/** Every word of the run joined to the last as one name. */
function joinedRun(text: string, tokens: readonly Token[], from: number, count: number): boolean {
  for (let i = from + 1; i < from + count; i++) {
    if (!joined(text, tokens[i - 1], tokens[i])) return false
  }
  return true
}

/** Quotation marks and brackets that may open a sentence ahead of its first word. */
const OPENING_MARKS = /["'“‘«([]+$/u

/** The token opens a sentence: start of text, a line, or after . ! ? (and any quote marks). */
function opensSentence(text: string, token: Token): boolean {
  const from = Math.max(0, token.start - 8)
  const before = text.slice(from, token.start).replace(OPENING_MARKS, '')
  if (/\n\s*$/.test(before)) return true
  const trimmed = before.replace(/\s+$/, '')
  if (trimmed === '') return from === 0
  return /[.!?]["'”’»)\]]?$/u.test(trimmed)
}

/** The words this analysis writes in lower case somewhere: those are words, not only names. */
type Vocabulary = ReadonlySet<string>

function vocabularyOf(texts: readonly PreparedText[]): Vocabulary {
  const words = new Set<string>()
  for (const { tokens } of texts) {
    for (const token of tokens) {
      if (/^\p{Ll}/u.test(token.word)) words.add(token.word)
    }
  }
  return words
}

function isOrdinaryWord(word: string, vocabulary: Vocabulary): boolean {
  const lower = word.toLowerCase()
  return ORDINARY_WORDS.has(lower) || vocabulary.has(lower)
}

/** "Oscar-winning", "Cannes-born": capitalised, but an adjective, never part of a name. */
const HYPHENATED_ADJECTIVE = /^\p{Lu}[\p{L}\p{M}]*-\p{Ll}/u

/**
 * A capitalised word glued to the front of the run that makes it someone
 * else's name. A job in front is not part of the name; neither is an ordinary
 * word capitalised only because it opens the sentence, nor an adjective such
 * as "Oscar-winning".
 */
function gluedBefore(text: string, tokens: readonly Token[], i: number, vocabulary: Vocabulary): boolean {
  const previous = tokens[i - 1]
  if (!previous || !joined(text, previous, tokens[i])) return false
  if (!isCapitalised(previous.word) || JOB_WORDS.has(previous.word)) return false
  if (HYPHENATED_ADJECTIVE.test(previous.word)) return false
  return !(opensSentence(text, previous) && isOrdinaryWord(previous.word, vocabulary))
}

/**
 * The words a whole analysis writes in lower case somewhere, for the two
 * checks below. Built once per analysis, over every section (and the
 * translation's), as the people links read it: a word one section writes in
 * lower case is a word in every section.
 */
export function analysisVocabulary(texts: readonly string[]): ReadonlySet<string> {
  return vocabularyOf(texts.map(prepareText))
}

/**
 * Whether the words at `[start, end)` in `text` are part of a longer
 * capitalised name rather than the one a mention claims: glued to a
 * capitalised word in front ("United Airlines Flight 93", "Royal Albert Hall")
 * or behind ("Alien Resurrection" is not "Alien"). Same rule as the people
 * links, for the stored mentions (core analysis/mentionExtraction.ts and
 * mentionLinks.ts). Built once per text: ask it about each occurrence.
 */
export function runsOnFromName(text: string, vocabulary: ReadonlySet<string>): (start: number, end: number) => boolean {
  const tokens = tokenize(text)
  return (start, end) => {
    const first = tokens.findIndex((token) => token.start === start)
    if (first > 0 && gluedBefore(text, tokens, first, vocabulary)) return true
    const last = tokens.findIndex((token) => token.end === end)
    return last >= 0 && gluedAfter(text, tokens, last)
  }
}

/**
 * Whether the word at `start` opens a sentence and is an ordinary word there
 * (one the analysis also writes in lower case, or `ORDINARY_WORDS`): "Taken
 * together", "Gravity pulls", "Black humour". A one-word mention is not linked
 * at such a place.
 */
export function opensSentenceAsWord(text: string, vocabulary: ReadonlySet<string>): (start: number) => boolean {
  const tokens = tokenize(text)
  return (start) => {
    const token = tokens.find((t) => t.start === start)
    return token != null && opensSentence(text, token) && isOrdinaryWord(token.word, vocabulary)
  }
}

/** At most one letter added, dropped or changed: "Yuri" / "Yuriy", "Arthur" / "Artur", "Gang" / "Kang". */
export function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) return false
    if (a.length > b.length) i += 1
    else if (b.length > a.length) j += 1
    else {
      i += 1
      j += 1
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

/**
 * The word in front of a bare surname is the credit's own first name, or a
 * spelling of it: "Yuri Kuznetsov" for a credited Yuriy Kuznetsov, "Roy Chow"
 * for Roy Hin Yeung Chow, "Chris" for Christopher, "Hannes" for Johannes,
 * "Shinichi" for Shin'ichi. Then the two words are that person, written in
 * full; any other first name ("Piero" before a credited Giuseppe Tosi) is
 * someone else.
 */
export function sameFirstName(written: string, credit: string): boolean {
  const first = wordsOf(credit)[0]
  if (!first) return false
  const a = loose(written)
  const b = loose(first)
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length < 2) return false
  if (long.startsWith(short)) return true
  if (short.length >= 4 && long.endsWith(short)) return true
  return short.length >= 4 && withinOneEdit(a, b)
}

function gluedAfter(text: string, tokens: readonly Token[], last: number): boolean {
  const next = tokens[last + 1]
  return Boolean(next && text.slice(tokens[last].end, next.start) === ' ' && isCapitalised(next.word))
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
 * A match starts and ends on a whole word, every word written as a name
 * (capitalised, an inner particle aside), and an initial the text writes and
 * the key dropped is passed over ("Samuel L. Jackson" against "samuel jackson").
 */
function looseMatchAt(prepared: PreparedText, i: number, wanted: readonly string[]): number {
  const { text, tokens, parts } = prepared
  let matched = 0
  for (let j = i; j < tokens.length; j++) {
    const token = tokens[j]
    if (j > i) {
      if (!joined(text, tokens[j - 1], token)) return 0
      if (token.initial && parts[j][0] !== wanted[matched]) continue
    }
    const inner = j > i && matched < wanted.length - 1
    if (!NAME_CASED.test(token.word) && !(inner && NAME_PARTICLES.has(token.word))) return 0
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
  /** Surname (as written in the credit) -> the credits carrying it. */
  surnames: Map<string, Set<string>>
  /**
   * Surnames by their first word, longest first. A particle opening a surname
   * ("von Sydow") is keyed in lower case, so a sentence may capitalise it.
   */
  surnamesByFirstWord: Map<string, string[]>
  characterWords: Set<string>
  /** Credits that ARE a character: a biopic's subject, someone playing themselves. */
  playsThemselves: Set<string>
  libraryPerson: PersonLinkContext['libraryPerson']
}

/** Korean and Cantonese given names romanised with a lower-case second syllable: "Joon-ho", "Kar-wai". */
const ROMANISED_GIVEN_NAME = /^\p{Lu}\p{Ll}+-\p{Ll}+$/u

const surnameKey = (word: string): string => (NAME_PARTICLES.has(word.toLowerCase()) ? word.toLowerCase() : word)

/**
 * A surname as one key whatever case its opening particle was stored in, so
 * "Louis de Funès" and "Olivier De Funès" share "de Funès" and, sharing it,
 * neither is linked by it.
 */
const surnameOf = (surname: string): string => {
  const [first, ...rest] = surname.split(' ')
  return [surnameKey(first), ...rest].join(' ')
}

function prepare(context: PersonLinkContext): PreparedTitle {
  const variantsByFirstPart = new Map<string, CreditVariant[]>()
  const addVariant = (key: string, name: string) => {
    const parts = key.split(' ')
    if (!variantsByFirstPart.has(parts[0])) variantsByFirstPart.set(parts[0], [])
    variantsByFirstPart.get(parts[0])!.push({ parts, name })
  }
  const surnames = new Map<string, Set<string>>()
  const addSurname = (written: string, name: string) => {
    const surname = surnameOf(written)
    if (!surnames.has(surname)) surnames.set(surname, new Set())
    surnames.get(surname)!.add(name)
  }
  const credits = [...new Set(context.credits.map((name) => name.trim()).filter(Boolean))]
  for (const name of credits) {
    const words = withoutInitials(wordsOf(name))
    if (words.length < 2) continue
    addVariant(looseKey(words), name)
    if (words.length === 2) {
      // Chinese, Korean and Japanese names are often stored given-name first
      // and written family-name first ("Yimou Zhang", "Zhang Yimou").
      addVariant(looseKey([words[1], words[0]]), name)
      // ...and sometimes stored family-name first ("Bong Joon-ho"), where the
      // family name is the FIRST word. Only on the romanised given-name shape,
      // so a Western "Olivia Newton-John" offers no bare "Olivia".
      if (ROMANISED_GIVEN_NAME.test(words[1])) addSurname(words[0], name)
    }
    for (const tail of new Set([words.slice(1).join(' '), words[words.length - 1]])) addSurname(tail, name)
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

/**
 * The spellings a library name is looked up under: as written, with the other
 * apostrophe (the index keeps whichever the credit was stored with), and with
 * the full stop after an initial dropped ("Philip K Dick").
 */
function libraryLookups(written: string): string[] {
  const lookups = new Set([written])
  if (/['’]/.test(written)) {
    lookups.add(written.replace(/’/g, "'"))
    lookups.add(written.replace(/'/g, '’'))
  }
  for (const spelling of [...lookups]) lookups.add(spelling.replace(/(?<=(?:^|\s)\p{L})\. /gu, ' '))
  return [...lookups]
}

function findLibraryPerson(title: PreparedTitle, written: string): string | null {
  for (const spelling of libraryLookups(written)) {
    const name = title.libraryPerson?.(spelling)
    if (name) return name
  }
  return null
}

interface Analysis {
  /** Credits named in full anywhere in the analysis. */
  namedInFull: ReadonlySet<string>
  vocabulary: Vocabulary
}

/** Every full-name mention of the title's own credits in one text (step 1 below). */
function fullCreditMentions(prepared: PreparedText, title: PreparedTitle, used: Uint8Array): PersonLink[] {
  const { tokens, parts } = prepared
  const mentions: PersonLink[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue
    for (const variant of title.variantsByFirstPart.get(parts[i][0]) ?? []) {
      const width = looseMatchAt(prepared, i, variant.parts)
      if (!width) continue
      let free = true
      for (let j = i; j < i + width; j++) if (used[j]) free = false
      if (!free) continue
      for (let j = i; j < i + width; j++) used[j] = 1
      mentions.push({ start: tokens[i].start, end: tokens[i + width - 1].end, name: variant.name })
      i += width - 1
      break
    }
  }
  return mentions
}

/** Every mention in one text. */
function findMentions(prepared: PreparedText, title: PreparedTitle, analysis: Analysis): PersonLink[] {
  const { text, tokens } = prepared
  const used = new Uint8Array(tokens.length)
  const free = (i: number, count: number) => {
    for (let j = i; j < i + count; j++) if (used[j]) return false
    return true
  }
  const mentions: PersonLink[] = []
  const take = (i: number, count: number, name: string) => {
    for (let j = i; j < i + count; j++) used[j] = 1
    mentions.push({ start: tokens[i].start, end: tokens[i + count - 1].end, name })
  }

  // 1. The title's own credits, full names.
  mentions.push(...fullCreditMentions(prepared, title, used))

  // 2. The title's own credits, bare surnames.
  for (let i = 0; i < tokens.length; i++) {
    if (used[i] || !NAME_CASED.test(tokens[i].word)) continue
    for (const surname of title.surnamesByFirstWord.get(surnameKey(tokens[i].word)) ?? []) {
      const words = surname.split(' ')
      const matches = words.every((word, j) => {
        const written = tokens[i + j]?.word
        return j === 0 ? written !== undefined && surnameKey(written) === word : written === word
      })
      if (!matches || !joinedRun(text, tokens, i, words.length) || !free(i, words.length)) continue
      const owners = title.surnames.get(surname)!
      if (owners.size !== 1 || surname.length < 3) break
      const name = [...owners][0]
      const last = i + words.length - 1
      if (gluedAfter(text, tokens, last)) break
      if (gluedBefore(text, tokens, i, analysis.vocabulary)) {
        // Someone else's full name, unless the word in front is this
        // person's own first name spelled another way: then it is them, in full.
        const first = i - 1
        if (used[first] || !sameFirstName(tokens[first].word, name)) break
        if (gluedBefore(text, tokens, first, analysis.vocabulary)) break
        take(first, words.length + 1, name)
        i = last
        break
      }
      // "Black humour runs through it": an ordinary word that opens a
      // sentence is capitalised for the sentence, not for the name, unless the
      // analysis names this person in full ("Field told The New Yorker" in an
      // analysis that names Todd Field).
      if (
        words.length === 1 &&
        opensSentence(text, tokens[i]) &&
        isOrdinaryWord(surname, analysis.vocabulary) &&
        !analysis.namedInFull.has(name)
      ) {
        break
      }
      if (
        words.length === 1 &&
        title.characterWords.has(surname) &&
        !analysis.namedInFull.has(name) &&
        !title.playsThemselves.has(name)
      ) {
        break
      }
      take(i, words.length, name)
      i = last
      break
    }
  }

  // 3. Other library people, full names only.
  if (title.libraryPerson) {
    for (let i = 0; i < tokens.length; i++) {
      if (used[i] || !NAME_CASED.test(tokens[i].word)) continue
      for (let count = 4; count >= 2; count--) {
        if (i + count > tokens.length || !free(i, count) || !joinedRun(text, tokens, i, count)) continue
        const words = tokens.slice(i, i + count).map((token) => token.word)
        if (!words.every((word, j) => NAME_CASED.test(word) || (j > 0 && j < count - 1 && NAME_PARTICLES.has(word)))) {
          continue
        }
        const written = text.slice(tokens[i].start, tokens[i + count - 1].end)
        const name =
          findLibraryPerson(title, written) ??
          (count === 2 ? findLibraryPerson(title, `${words[1]} ${words[0]}`) : null)
        if (!name) continue
        if (gluedBefore(text, tokens, i, analysis.vocabulary)) break
        take(i, count, name)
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
function firstMentions(mentions: readonly PersonLink[]): SectionPeople {
  const seen = new Set<string>()
  const links: PersonLink[] = []
  for (const mention of mentions) {
    const key = looseKey(wordsOf(mention.name))
    if (seen.has(key)) continue
    seen.add(key)
    links.push(mention)
  }
  return { links, people: links.map((link) => link.name) }
}

/** What the whole analysis says about its names: who it names in full, which words it uses as words. */
function readAnalysis(texts: readonly PreparedText[], title: PreparedTitle): Analysis {
  const namedInFull = new Set<string>()
  for (const prepared of texts) {
    for (const mention of fullCreditMentions(prepared, title, new Uint8Array(prepared.tokens.length))) {
      namedInFull.add(mention.name)
    }
  }
  return { namedInFull, vocabulary: vocabularyOf(texts) }
}

export interface LinkedSections {
  original: SectionPeople[]
  /** Null when there is no translation. */
  translation: SectionPeople[] | null
  /**
   * What these rules know that a stored mention must respect (`./mentionLinks.ts`).
   * Absent: nothing.
   */
  decided?: DecidedNames
}

/** Names folded as `foldNameWords` joined: "De Funès" -> "de funes". */
export interface DecidedNames {
  /**
   * Each surname of the title's own credits -> the credits carrying it. A
   * stored mention may name ONE of them where these rules could not choose
   * (four Hemsworths are credited on "Furiosa"; the model, reading the
   * sentence, knows it is Chris), never someone else: a bare "Tosi" in an
   * analysis crediting Giuseppe Tosi is not another Tosi.
   */
  ownSurnames: ReadonlyMap<string, readonly string[]>
  /**
   * Every character's name and each word of it, particles aside: "Vidal" is
   * the captain, and "Joker" in an analysis of a Batman film is the
   * character, not the 2019 film.
   */
  characterNames: ReadonlySet<string>
}

export const foldedName = (name: string): string => foldNameWords(name).join(' ')

/** The names stored mentions leave to these rules (`LinkedSections.decided`). */
function decidedNames(title: PreparedTitle, characters: readonly string[]): DecidedNames {
  const ownSurnames = new Map<string, string[]>()
  for (const [surname, owners] of title.surnames) {
    const key = foldedName(surname)
    if (!key) continue
    ownSurnames.set(key, [...new Set([...(ownSurnames.get(key) ?? []), ...[...owners].map(foldedName)])])
  }
  return { ownSurnames, characterNames: characterNameKeys(characters) }
}

/** Every character's name and each word of it, particles aside, folded (`DecidedNames.characterNames`). */
export function characterNameKeys(characters: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>()
  for (const character of characters) {
    if (!character?.trim()) continue
    names.add(foldedName(character))
    for (const word of wordsOf(character)) {
      if (NAME_PARTICLES.has(word.toLowerCase()) || word.length < 2) continue
      names.add(foldedName(word))
    }
  }
  names.delete('')
  return names
}

/**
 * The people each section of an analysis names, and of its translation when
 * there is one, one entry per section in the same order. Sections are the
 * texts the panel renders (core `segments.ts`); a link's range is within its
 * own section's text. The analysis is read once, over both: a credit named in
 * full anywhere is who its bare surname means, and a word written in lower
 * case anywhere is a word.
 */
export function linkSections(
  original: readonly string[],
  translation: readonly string[] | null,
  context: PersonLinkContext
): LinkedSections {
  const title = prepare(context)
  const originalTexts = original.map(prepareText)
  const translatedTexts = translation ? translation.map(prepareText) : null
  const analysis = readAnalysis([...originalTexts, ...(translatedTexts ?? [])], title)
  const link = (texts: readonly PreparedText[]) => texts.map((text) => firstMentions(findMentions(text, title, analysis)))
  return {
    original: link(originalTexts),
    translation: translatedTexts ? link(translatedTexts) : null,
    decided: decidedNames(title, context.characters),
  }
}

/** One analysis's sections, no translation: `linkSections` for the original alone. */
export function linkAnalysisPeople(sections: readonly string[], context: PersonLinkContext): SectionPeople[] {
  return linkSections(sections, null, context).original
}

/** Everyone the analysis links, in the order it first names them across sections. */
export function analysisPeople(sections: readonly SectionPeople[]): string[] {
  return [...new Set(sections.flatMap((section) => section.people))]
}

// Attaching these links (and the work links of ./mentionLinks.ts) to the
// sections the panel receives is `attachLinks` in ./mentionLinks.ts.
