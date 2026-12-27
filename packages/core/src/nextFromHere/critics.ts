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
 * title is doing or the tradition it belongs to. Left out:
 *
 *  - a work named only where the making or the reception is told (a crew's
 *    earlier job, a festival rival, a reviewer's aside);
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

const KINSHIP: ReadonlySet<AnalysisQuestionId> = new Set(['tradition', 'work'])

export interface CriticText {
  analysis: string
  paragraphMap: ParagraphMap | null
  /** The analysis in the viewer's language, when there is one for this very text. */
  translation: string | null
  /** The characters the analysed title's cast plays, as stored. */
  characters: readonly string[]
}

const plain = (sentence: string) => sentence.replace(/\*+/g, '').trim()

/** What follows a surname without being one. */
const NAME_SUFFIX = new Set(['jr', 'sr', 'ii', 'iii', 'iv'])

/** Whether the sentence names one of `people`, by their surname written as a name ("King", never "king"). */
function namesOneOf(sentence: string, people: readonly string[]): boolean {
  if (people.length === 0) return false
  const names = (sentence.match(/[\p{L}\p{M}'’-]+/gu) ?? []).filter((word) => !/^\p{Ll}/u.test(word))
  const words = new Set(names.flatMap(foldNameWords))
  return people.some((name) => {
    const surname = foldNameWords(name).filter((word) => !NAME_SUFFIX.has(word)).at(-1)
    return surname != null && words.has(surname)
  })
}

/**
 * The translation's counterpart of the sentence at `at`. The sentences naming
 * the work are matched in order when as many do in both; a title that was
 * itself translated is matched by place, when the paragraph was translated
 * sentence for sentence. Null when neither tells which one it is.
 */
function counterpart(translated: string, sentences: readonly string[], at: number, surface: string): string | null {
  const theirs = splitSentences(translated)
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
  const paragraphs = splitAnalysisParagraphs(text.analysis)
  const translated = text.translation ? splitAnalysisParagraphs(text.translation) : []
  const questions = new Map((text.paragraphMap ?? []).map((entry) => [entry.paragraph, entry.questions]))
  for (const [index, paragraph] of paragraphs.entries()) {
    const asked = questions.get(index + 1) ?? []
    if (asked.length === 0 || !asked.every((question) => KINSHIP.has(question))) continue
    const sentences = splitSentences(paragraph)
    const at = sentences.findIndex((sentence) => namesWork(sentence) && !namesOneOf(sentence, sharedPeople))
    if (at < 0) continue
    const inTheirs = translated.length === paragraphs.length ? counterpart(translated[index], sentences, at, surface) : null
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
