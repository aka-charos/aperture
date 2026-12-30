/**
 * "What critics connect": the library titles a title's stored analysis names,
 * and the ones whose analysis names it, each with the sentence that says so.
 * Pure; pinned by `critics.test.ts`. The reads are `./criticsLoad.ts`.
 *
 * It exists because no closeness measure finds these (F-232): over half of the
 * films critics tie to a title stand outside its hundred nearest, and averaging
 * a source that does find them into the order buries them again. So they are
 * a list of their own, and each states its evidence.
 *
 * An analysis names other works for many reasons, and only some are a reason
 * to watch one after the other. Kept: a work named in a passage about what the
 * title is doing, the tradition it belongs to, or what critics made of it,
 * which is where a comparison or a later film's debt is written down. Left out:
 *
 *  - a work named only where the making is told (a crew's earlier job, a
 *    release date moved);
 *  - a sentence naming someone who worked on both ("Jaye Davidson, known for
 *    The Crying Game"): that is a credit, not a kinship. A later sentence may
 *    still make the tie;
 *  - a work by the same director or creator, or of the same franchise, which
 *    has its own row on the page.
 *
 * A name is only taken for the work where the analysis panel would link it
 * (analysis/mentionLinks.ts): never inside a longer name ("Alien" in "Alien
 * Resurrection"), as an ordinary word opening a sentence, as a character of
 * the title's own, or as a bare number.
 */

import { findSurfaces } from '../analysis/mentionExtraction.js'
import { NUMBER_ONLY } from '../analysis/mentionLinks.js'
import { splitAnalysisParagraphs, type ParagraphMap } from '../analysis/paragraphMap.js'
import {
  analysisVocabulary,
  characterNameKeys,
  foldNameWords,
  foldedName,
  opensSentenceAsWord,
  runsOnFromName,
} from '../analysis/personLinks.js'
import type { AnalysisQuestionId } from '../analysis/prompt.js'
import { splitSentences } from '../lib/sentences.js'

/** Titles shown at most. */
export const CRITIC_ITEMS = 12

/** What a passage must be about to tie two titles. `dispute` is what older analyses call part of `reception`. */
const KINSHIP: ReadonlySet<AnalysisQuestionId> = new Set(['tradition', 'work', 'reception', 'dispute'])

export interface CriticText {
  analysis: string
  paragraphMap: ParagraphMap | null
  /** The analysis in the viewer's language, when there is one for this very text. */
  translation: string | null
  /** The characters the analysed title's cast plays, as stored. */
  characters: readonly string[]
  /** Every work the analysis names, as it writes them: a sentence is never cut inside one. */
  titles: readonly string[]
}

const plain = (sentence: string) => sentence.replace(/\*+/g, '').trim()

/** `text` with every place that holds one of `names` rewritten. Longer names first, so none is cut by a shorter one inside it. */
function rewriteNames(text: string, names: readonly string[], rewrite: (found: string) => string): string {
  return [...new Set(names)]
    .sort((a, b) => b.length - a.length)
    .reduce(
      (out, name) =>
        findSurfaces(out, name).reduceRight(
          (kept, { start, end }) => kept.slice(0, start) + rewrite(kept.slice(start, end)) + kept.slice(end),
          out
        ),
      text
    )
}

/** Stands for a space inside a title while the text is cut; a private-use character no prose holds. */
const HELD_SPACE = '\uE000'

/** A title's last word that is short for something: its full stop ends no sentence, which the cutter sees by the space before it. */
const ABBREVIATED_END = /\s+(?=(?:jr|sr|inc|vol|co|ltd)\.?$)/i

/** The sentences of a paragraph, never cut inside a title ("Mamma Mia! Here We Go Again"). */
function sentencesOf(paragraph: string, titles: readonly string[]): string[] {
  const held = rewriteNames(paragraph, titles, (title) => {
    const [head, ...end] = title.split(ABBREVIATED_END)
    return [head.replace(/\s+/g, HELD_SPACE), ...end].join(' ')
  })
  return splitSentences(held).map((sentence) => sentence.replaceAll(HELD_SPACE, ' '))
}

/** What follows a surname without being one. */
const NAME_SUFFIX = new Set(['jr', 'sr', 'ii', 'iii', 'iv'])

/**
 * Whether the sentence names one of `people`: their surname, written as a name
 * and not as someone else's. A different first name in front makes it another
 * person's ("Peter Jackson" is not Samuel L. Jackson); one that starts with the
 * same letter may be a spelling of theirs (Alexander, Aleksandr). A name inside
 * the work's own title is nobody's ("Fantastic Mr. Fox").
 *
 * Wider than the panel's rule for a link on a name (analysis/personLinks.ts),
 * which leaves out surnames of two letters and most respellings: there a doubt
 * costs a link, here it would present a credit as a kinship.
 */
function namesOneOf(
  sentence: string,
  surface: string,
  people: readonly string[],
  vocabulary: ReadonlySet<string>
): boolean {
  if (people.length === 0) return false
  const said = rewriteNames(sentence, [surface], () => 'it')
  const opensAsWord = opensSentenceAsWord(said, vocabulary)
  const words = [...said.matchAll(/[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*/gu)].map((match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }))
  const isName = (word: string) => !/^\p{Ll}/u.test(word)
  /** The word in front that is part of the same name, middle initials passed over. */
  const inFront = (i: number): string | null => {
    for (let j = i - 1; j >= 0; j--) {
      const gap = said.slice(words[j].end, words[j + 1].start)
      const initial = words[j].text.length === 1
      if (gap !== ' ' && !(initial && (gap === '. ' || gap === '.'))) return null
      if (!isName(words[j].text) || opensAsWord(words[j].start)) return null
      if (!initial) return words[j].text
    }
    return null
  }
  return people.some((person) => {
    const name = foldNameWords(person).filter((word) => !NAME_SUFFIX.has(word))
    const surname = name.at(-1)
    return words.some(({ text }, i) => {
      if (!surname || !isName(text) || foldNameWords(text).at(-1) !== surname) return false
      const first = foldNameWords(inFront(i) ?? '')[0]
      return !first || name.includes(first) || name[0][0] === first[0]
    })
  })
}

/**
 * The translation's counterpart of the sentence at `at`. The sentences naming
 * the work are matched in order when as many do in both; a title that was
 * itself translated is matched by place, when the paragraph was translated
 * sentence for sentence. Null when neither tells which one it is.
 */
function counterpart(
  theirs: readonly string[],
  sentences: readonly string[],
  at: number,
  surface: string
): string | null {
  const naming = (list: readonly string[]) =>
    list.flatMap((sentence, i) => (findSurfaces(sentence, surface).length > 0 ? [i] : []))
  const [mine, others] = [naming(sentences), naming(theirs)]
  if (mine.length === others.length) return theirs[others[mine.indexOf(at)]]
  return theirs.length === sentences.length ? theirs[at] : null
}

/**
 * The first sentence of the analysis that ties it to the work written as
 * `surface`, or null when none does. `sharedPeople` are those credited on both.
 * An analysis with no paragraph map says nothing about what a passage is for,
 * so it ties nothing.
 */
export function criticSentence(text: CriticText, surface: string, sharedPeople: readonly string[]): string | null {
  const oneWord = !/\s/.test(surface.trim())
  if (NUMBER_ONLY.test(surface)) return null
  if (characterNameKeys(text.characters).has(foldedName(surface))) return null
  const vocabulary = analysisVocabulary([text.analysis])
  const namesWork = (sentence: string) => {
    const runsOn = runsOnFromName(sentence, vocabulary)
    const asWord = opensSentenceAsWord(sentence, vocabulary)
    return findSurfaces(sentence, surface).some(({ start, end }) => !runsOn(start, end) && !(oneWord && asWord(start)))
  }
  const titles = [surface, ...text.titles]
  const paragraphs = splitAnalysisParagraphs(text.analysis)
  const translated = text.translation ? splitAnalysisParagraphs(text.translation) : []
  const questions = new Map((text.paragraphMap ?? []).map((entry) => [entry.paragraph, entry.questions]))
  for (const [index, paragraph] of paragraphs.entries()) {
    const asked = questions.get(index + 1) ?? []
    if (asked.length === 0 || !asked.every((question) => KINSHIP.has(question))) continue
    if (findSurfaces(paragraph, surface).length === 0) continue
    const sentences = sentencesOf(paragraph, titles)
    const at = sentences.findIndex(
      (sentence) => namesWork(sentence) && !namesOneOf(sentence, surface, sharedPeople, vocabulary)
    )
    if (at < 0) continue
    const inTheirs =
      translated.length === paragraphs.length
        ? counterpart(sentencesOf(translated[index], titles), sentences, at, surface)
        : null
    return plain(inTheirs ?? sentences[at])
  }
  return null
}

export interface CriticLink {
  title: number
  sentence: string
  /** Whose analysis says it: the start's, or this title's own. */
  source: 'start' | 'title'
}

/**
 * The list as shown: one entry per work, what the start's own analysis says
 * before what other analyses say of it, unseen before seen.
 */
export function pickCritics(
  links: readonly CriticLink[],
  workOf: (title: number) => number,
  seen: (title: number) => boolean
): Array<CriticLink & { seen: boolean }> {
  const works = new Set<number>()
  const kept: Array<CriticLink & { seen: boolean }> = []
  for (const source of ['start', 'title'] as const) {
    for (const link of links) {
      if (link.source !== source || works.has(workOf(link.title))) continue
      works.add(workOf(link.title))
      kept.push({ ...link, seen: seen(link.title) })
    }
  }
  return [...kept.filter((link) => !link.seen), ...kept.filter((link) => link.seen)].slice(0, CRITIC_ITEMS)
}
