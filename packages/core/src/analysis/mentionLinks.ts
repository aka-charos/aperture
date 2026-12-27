/**
 * The links a section of an analysis carries, people and works together, and
 * the strip of everything it names. Pure; pinned by `mentionLinks.test.ts`.
 *
 * Two sources meet here. People found by rule (`./personLinks.ts`, phase 1)
 * are laid first and keep their ranges. Mentions a model listed and the job
 * resolved (`./mentionsJob.ts`) are laid over what is left: each at the first
 * place its words stand in the section, never over a range already taken, and
 * once per target per section, the way the people are. A mention whose target
 * this viewer may not open never reaches this module (`./mentionsLoad.ts`).
 */

import { findSurface, findSurfaces } from './mentionExtraction.js'
import {
  analysisVocabulary,
  foldNameWords,
  foldedName,
  opensSentenceAsWord,
  runsOnFromName,
  type DecidedNames,
  type LinkedSections,
  type PersonLink,
} from './personLinks.js'
import type { MentionTarget, WorkMediaType } from './workResolution.js'

/** A link as the panel receives it, told apart by `kind`. */
export type AnalysisLink =
  | (PersonLink & { kind: 'person' })
  | {
      start: number
      end: number
      kind: 'title'
      mediaType: WorkMediaType
      id: string
      label: string
    }
  | {
      start: number
      end: number
      kind: 'external'
      mediaType: WorkMediaType
      tmdbId: number
      label: string
      year: number | null
    }

/** One entry of the strip under a translation. */
export type StripItem =
  | { kind: 'person'; name: string }
  | { kind: 'title'; mediaType: WorkMediaType; id: string; label: string }
  | {
      kind: 'external'
      mediaType: WorkMediaType
      tmdbId: number
      label: string
      year: number | null
    }

/** A stored mention this viewer may see linked. */
export interface VisibleMention {
  surface: string
  target: MentionTarget
}

const personKey = (name: string) => `person:${foldNameWords(name).join(' ')}`

function linkKey(link: AnalysisLink): string {
  if (link.kind === 'title') return `title:${link.mediaType}:${link.id}`
  if (link.kind === 'external') return `external:${link.mediaType}:${link.tmdbId}`
  return personKey(link.name)
}

function targetKey(target: MentionTarget): string {
  if (target.kind === 'title') return `title:${target.mediaType}:${target.id}`
  if (target.kind === 'external') return `external:${target.mediaType}:${target.tmdbId}`
  return personKey(target.name)
}

function linkFor(start: number, end: number, target: MentionTarget): AnalysisLink {
  if (target.kind === 'title') {
    return {
      start,
      end,
      kind: 'title',
      mediaType: target.mediaType,
      id: target.id,
      label: target.label,
    }
  }
  if (target.kind === 'external') {
    return {
      start,
      end,
      kind: 'external',
      mediaType: target.mediaType,
      tmdbId: target.tmdbId,
      label: target.label,
      year: target.year,
    }
  }
  return { start, end, name: target.name, kind: 'person' }
}

/** A surface of digits alone ("2001", "1917") reads as a year as often as a title: never linked. */
export const NUMBER_ONLY = /^[\p{N}\s.,:-]+$/u

/** A key for a work target; null for a person. */
const workKey = (target: MentionTarget): string | null => (target.kind === 'person' ? null : targetKey(target))

/** A stored mention as read back: its target may be none (a book, an unresolved name). */
export interface StoredMentionLike {
  surface: string
  target: MentionTarget | null
}

const surfaceKey = (surface: string): string => surface.trim().replace(/\s+/g, ' ')

/**
 * The stored mentions that may be laid, before the viewer's scope: those with
 * a target whose surface no OTHER thing shares. Placement knows only a
 * surface, never which occurrence the model meant, so when "Solaris" is Lem's
 * novel, Tarkovsky's film and Soderbergh's, or "Anderson" is two directors,
 * each link would land on whichever occurrence comes first. Every mention of
 * such a surface is dropped, the ones with no target included: they are why
 * the surface is ambiguous. The same target listed twice is one thing.
 */
export function unambiguousMentions<M extends StoredMentionLike>(
  stored: readonly M[]
): Array<M & { target: MentionTarget }> {
  const targetsBySurface = new Map<string, Set<string>>()
  for (const mention of stored) {
    if (!mention?.surface) continue
    const surface = surfaceKey(mention.surface)
    if (!targetsBySurface.has(surface)) targetsBySurface.set(surface, new Set())
    targetsBySurface.get(surface)!.add(mention.target ? targetKey(mention.target) : 'none')
  }
  return stored.filter(
    (mention): mention is M & { target: MentionTarget } =>
      Boolean(mention?.surface && mention.target) && targetsBySurface.get(surfaceKey(mention.surface))!.size === 1
  )
}

/** What a section's placement knows about the whole analysis. */
export interface PlacementContext {
  /** Works an earlier section already linked (a work links once per analysis). */
  worksLinked?: ReadonlySet<string>
  /** Every text of the analysis, original and translation: which words are words, who is named in full. */
  analysisTexts?: readonly string[]
  /** The same, read once (`analysisVocabulary` over `analysisTexts`). */
  vocabulary?: ReadonlySet<string>
  /** What the people links decide about the title's own names (`LinkedSections.decided`). */
  decided?: DecidedNames
}

/**
 * A mention the people links' knowledge of the title rules out: a person by a
 * surname of the title's own credits who is none of them, or by a character's
 * name (its surname word included); a work by a character's name. A person
 * the analysis also names in full may share a character's name, as the people
 * links allow (a biopic's subject, an actor known by the role).
 */
function ruledOut(mention: VisibleMention, decided: DecidedNames | undefined, namedInFull: boolean): boolean {
  if (!decided) return false
  const surface = foldedName(mention.surface)
  if (mention.target.kind !== 'person') return decided.characterNames.has(surface)
  const owners = decided.ownSurnames.get(surface)
  if (owners && !owners.includes(foldedName(mention.target.name))) return true
  if (namedInFull) return false
  const surname = foldNameWords(mention.surface).at(-1) ?? ''
  return decided.characterNames.has(surface) || decided.characterNames.has(surname)
}

/**
 * The work and person links a section gains from the stored mentions, given
 * the people links it already holds. Longer surfaces claim their words first,
 * so "Mad Max: Fury Road" is not cut down to a shorter title inside it.
 *
 * A person links once per section, as the people links do. A WORK links once
 * per analysis: `worksLinked` holds the works an earlier section already
 * linked, because a title word read again further on often means something
 * else ("The Predator himself is played by…" is the creature, not the film).
 * A one-word mention that is an ordinary word is not linked where it opens a
 * sentence ("Taken together", "Black humour"), unless it is a person the
 * analysis also names in full. Never laid where the people links' knowledge
 * of the title rules it out (`ruledOut`).
 */
export function layMentionLinks(
  text: string,
  taken: readonly PersonLink[],
  mentions: readonly VisibleMention[],
  context: PlacementContext = {}
): AnalysisLink[] {
  const worksLinked = context.worksLinked ?? new Set<string>()
  const analysisTexts = context.analysisTexts ?? [text]
  const vocabulary = context.vocabulary ?? analysisVocabulary(analysisTexts)
  const occupied = taken.map((link) => [link.start, link.end] as const)
  const seen = new Set(taken.map((link) => personKey(link.name)))
  const free = (start: number, end: number) => occupied.every(([s, e]) => end <= s || start >= e)
  // "Flight 93" inside "United Airlines Flight 93" is the flight; "Alien" in
  // "Alien Resurrection" another film: never linked there.
  const runsOn = runsOnFromName(text, vocabulary)
  const asWord = opensSentenceAsWord(text, vocabulary)
  const added: AnalysisLink[] = []
  const ordered = [...mentions].sort((a, b) => b.surface.length - a.surface.length)
  for (const mention of ordered) {
    const key = targetKey(mention.target)
    if (seen.has(key)) continue
    const work = workKey(mention.target)
    if (work && worksLinked.has(work)) continue
    if (NUMBER_ONLY.test(mention.surface)) continue
    const target = mention.target
    const namedInFull =
      target.kind === 'person' && analysisTexts.some((t) => findSurface(t, target.name) >= 0)
    if (ruledOut(mention, context.decided, namedInFull)) continue
    const oneWord = !/\s/.test(mention.surface.trim())
    const at = findSurfaces(text, mention.surface).find(
      ({ start, end }) =>
        free(start, end) && !runsOn(start, end) && !(oneWord && !namedInFull && asWord(start))
    )
    if (!at) continue
    occupied.push([at.start, at.end])
    seen.add(key)
    added.push(linkFor(at.start, at.end, mention.target))
  }
  return added.sort((a, b) => a.start - b.start)
}

/** The strip: everything the links name, once each, in the order the text names it. */
export function stripOf(links: readonly AnalysisLink[]): StripItem[] {
  const seen = new Set<string>()
  const strip: StripItem[] = []
  for (const link of [...links].sort((a, b) => a.start - b.start)) {
    const key = linkKey(link)
    if (seen.has(key)) continue
    seen.add(key)
    if (link.kind === 'title')
      strip.push({ kind: 'title', mediaType: link.mediaType, id: link.id, label: link.label })
    else if (link.kind === 'external') {
      strip.push({
        kind: 'external',
        mediaType: link.mediaType,
        tmdbId: link.tmdbId,
        label: link.label,
        year: link.year,
      })
    } else strip.push({ kind: 'person', name: link.name })
  }
  return strip
}

const stripKey = (item: StripItem): string =>
  item.kind === 'title'
    ? `title:${item.mediaType}:${item.id}`
    : item.kind === 'external'
      ? `external:${item.mediaType}:${item.tmdbId}`
      : personKey(item.name)

/** Several sections' strips as one, in section order, each entry once. */
export function mergeStrips(strips: readonly (readonly StripItem[])[]): StripItem[] {
  const seen = new Set<string>()
  const merged: StripItem[] = []
  for (const item of strips.flat()) {
    const key = stripKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  return merged
}

/** A section as the panel receives it. */
export type WithLinks<S> = S & {
  links: AnalysisLink[]
  /** The people linked, for an older panel's strip. */
  people: string[]
  /** People and works, in the order named: the strip under a translation. */
  strip: StripItem[]
}

function sectionWith<S extends { text: string }>(
  section: S,
  people: readonly PersonLink[],
  mentions: readonly VisibleMention[],
  worksLinked: Set<string>,
  context: Omit<PlacementContext, 'worksLinked'>
): WithLinks<S> {
  const laid = layMentionLinks(section.text, people, mentions, { ...context, worksLinked })
  for (const link of laid) {
    if (link.kind !== 'person') worksLinked.add(linkKey(link))
  }
  const links: AnalysisLink[] = [...people.map((link) => ({ ...link, kind: 'person' as const })), ...laid].sort(
    (a, b) => a.start - b.start
  )
  const strip = stripOf(links)
  return {
    ...section,
    links,
    people: strip.flatMap((item) => (item.kind === 'person' ? [item.name] : [])),
    strip,
  }
}

/**
 * The sections with their links, people and strip attached. A translated
 * section carries the ORIGINAL's strip and people in the same place, since its
 * own text mostly spells the names in another script and translates titles;
 * when the translation is cut differently (translation/store.ts keeps the
 * original's sections only when the paragraphs line up), every translated
 * section lists everything.
 */
export function attachLinks<S extends { text: string }>(
  original: readonly S[],
  translation: readonly S[] | null,
  people: LinkedSections,
  mentions: readonly VisibleMention[] = []
): { original: WithLinks<S>[]; translation: WithLinks<S>[] | null } {
  // The analysis read once over both texts, as the people links read it.
  const analysisTexts = [...original, ...(translation ?? [])].map((section) => section.text)
  const context = {
    analysisTexts,
    vocabulary: analysisVocabulary(analysisTexts),
    decided: people.decided,
  }
  // Sections in reading order, so a work links where the analysis first names it.
  const originalWorks = new Set<string>()
  const withOriginal = original.map((section, i) =>
    sectionWith(section, people.original[i]?.links ?? [], mentions, originalWorks, context)
  )
  if (!translation) return { original: withOriginal, translation: null }
  const aligned = translation.length === original.length
  const everyStrip = mergeStrips(withOriginal.map((section) => section.strip))
  const everyone = everyStrip.flatMap((item) => (item.kind === 'person' ? [item.name] : []))
  const translatedWorks = new Set<string>()
  return {
    original: withOriginal,
    translation: translation.map((section, i) => {
      const own = sectionWith(section, people.translation?.[i]?.links ?? [], mentions, translatedWorks, context)
      return {
        ...own,
        strip: aligned ? (withOriginal[i]?.strip ?? []) : everyStrip,
        people: aligned ? (withOriginal[i]?.people ?? []) : everyone,
      }
    }),
  }
}
