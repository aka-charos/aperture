/**
 * What a YouTube video's TITLE says about it, for the season recap finder.
 * Pure: no I/O, pinned by recaps.test.ts.
 *
 * The title is the one place that says which season a recap covers. TMDb's
 * placement can't be used for that: a third of its recaps are filed under
 * another season than the one they recap (usually the next one, "Season 1
 * Recap" under season 2). So every candidate, TMDb's included, is read here,
 * and anything this module is not sure about is refused. A missing recap
 * costs little; the wrong season's recap is a spoiler.
 */

export type TitleRefusal =
  | 'notRecap' // no recap word
  | 'otherKind' // trailer, review, reaction, ranking, …
  | 'episode' // a single episode, a finale, a premiere
  | 'noSeason' // names no season it covers
  | 'seasonsUnclear' // seasons that do not form one run, or a "before season K" that does not follow it
  | 'wholeSeries' // "full series", "every season" with no numbers
  | 'otherShow' // the show's name is not there as a name of its own

export interface TitleReading {
  /** The seasons the recap covers, inclusive. */
  covers: { from: number; to: number }
  /** K of a "before season K" phrase, when the title has one. */
  before: number | null
}

export type TitleVerdict = { ok: true; reading: TitleReading } | { ok: false; reason: TitleRefusal }

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8',
  nine: '9', ten: '10', eleven: '11', twelve: '12', first: '1', second: '2', third: '3',
  fourth: '4', fifth: '5', sixth: '6', seventh: '7', eighth: '8', ninth: '9', tenth: '10',
}

/**
 * Lowercase words and digits, one space apart. Accents dropped, `&` read as
 * "and", a dash between numbers read as "to" (before punctuation goes, so
 * "Season 1-3" stays a range), commas between numbers read as "and".
 */
export function foldTitle(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/(\d)\s*[-–—]\s*(s?\d)/g, '$1 to $2')
    .replace(/(\d)\s*,\s*(\d)/g, '$1 and $2')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map((w) => NUMBER_WORDS[w] ?? w)
    .join(' ')
}

/** A show's name as the title must hold it: year in brackets and a leading "the" dropped. */
export function foldShowName(name: string): string {
  return foldTitle(name.replace(/\(\s*\d{4}\s*\)/g, ' ')).replace(/^the /, '')
}

const RECAP_PATTERNS = [
  /\brecap(s|ped|ping)?\b/,
  /\bcatch ?up\b/,
  /\bstory so far\b/,
  /\bpreviously on\b/,
  /\brefresher\b/,
  /\bsummar(y|ized|ised)\b/,
  /\bin \d+ minutes?\b/,
]

const OTHER_KIND_PATTERNS = [
  /\btrailers?\b/,
  /\bteasers?\b/,
  /\breviews?\b/,
  /\breact(s|ion|ions|ing)?\b/,
  /\brank(ed|ing|ings|s)?\b/,
  /\btheor(y|ies)\b/,
  /\bpredictions?\b/,
  /\bbloopers?\b/,
  /\binterviews?\b/,
  /\bpodcast\b/,
  /\bbehind the scenes\b/,
  /\beaster eggs?\b/,
  /\b(things|details) you missed\b/,
  /\bmistakes\b/,
  /\bdeleted scenes?\b/,
  /\bopening credits\b/,
  // Folded: number words are digits by now ("first" is "1").
  /\b1 time watching\b/,
  /\btop \d+\b/,
  /\bhow to beat\b/,
  /\bvs\b/,
]

const EPISODE_PATTERNS = [
  /\bepisodes? \d+\b/,
  /\bep \d+\b/,
  /\bs\d+ ?e\d+\b/,
  /\be\d+\b/,
  /\bfinale\b/,
  /\bpremiere\b/,
  /\bpart \d+\b/,
  /\bchapter \d+\b/,
]

const WHOLE_SERIES_PATTERNS = [
  /\b(full|entire|whole|complete) series\b/,
  /\b(every|all) seasons?\b/,
  /\bentire (show|story)\b/,
]

/** Words that may stand right before the show's name without making it part of another name. */
const BEFORE_NAME_OK = new Set([
  'the', 'a', 'recap', 'recapping', 'of', 'on', 'in', 'for', 'official', 'previously', 'happened',
  'about', 'before', 'know', 'remember', 'everything', 'netflix', 'hbo', 'hbos', 'max', 'hulu',
  'apple', 'tv', 'prime', 'video', 'amazon', 'paramount', 'disney', 'peacock', 'fx', 'amc', 'bbc',
  'starz', 'showtime', 'and',
])

/** Tokens that may follow the show's name directly. */
const AFTER_NAME_OK = /^(season|seasons|series|s\d+|recap|recaps|full|complete|tv|show|story|catch|everything|what|official)$/

function tokens(folded: string): string[] {
  return folded ? folded.split(' ') : []
}

/**
 * Whether the title holds the show's name as a name of its own: "Dark" is in
 * "Dark Matter Season 1 Recap" but not as the show, so the words around it
 * decide. A year after the name ("Archer 2009") is skipped.
 */
export function titleNamesShow(title: string, showNames: readonly string[]): boolean {
  const words = tokens(foldTitle(title))
  for (const raw of showNames) {
    const name = tokens(foldShowName(raw))
    if (name.length === 0) continue
    for (let i = 0; i + name.length <= words.length; i++) {
      if (!name.every((w, j) => words[i + j] === w)) continue
      const before = words[i - 1]
      if (before !== undefined && !BEFORE_NAME_OK.has(before) && !/^\d+$/.test(before)) continue
      let k = i + name.length
      if (/^(19|20)\d{2}$/.test(words[k] ?? '')) k++
      const after = words[k]
      if (after === undefined || AFTER_NAME_OK.test(after)) return true
    }
  }
  return false
}

interface SeasonMention {
  numbers: number[]
  /** Part of a "before season K" phrase. */
  marker: boolean
}

/** Every "season N", "seasons N to M", "s2", "series 2 and 3" in the folded title. */
function seasonMentions(words: string[]): SeasonMention[] {
  const out: SeasonMention[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    let j = i
    const numbers: number[] = []
    const compact = /^s(\d+)$/.exec(w)
    if (compact) {
      numbers.push(Number(compact[1]))
      j = i + 1
    } else if ((w === 'season' || w === 'seasons' || w === 'series') && /^\d+$/.test(words[i + 1] ?? '')) {
      numbers.push(Number(words[i + 1]))
      j = i + 2
    } else {
      continue
    }
    // Continue a list or range: "1 to 3", "1 and 2", "s1 to s3", "1 2 and 3".
    while (j < words.length) {
      const sep = words[j]
      const next = words[j + (sep === 'to' || sep === 'and' ? 1 : 0)]
      const num = /^s?(\d+)$/.exec(next ?? '')
      if (!num) break
      const n = Number(num[1])
      if (sep === 'to') {
        const from = numbers[numbers.length - 1]
        for (let k = from + 1; k <= n; k++) numbers.push(k)
        j += 2
      } else if (sep === 'and') {
        numbers.push(n)
        j += 2
      } else {
        // A bare number after a season number is a list only when an "and"
        // closes it later ("1 2 and 3"); otherwise it is something else.
        if (!words.slice(j, j + 4).includes('and')) break
        numbers.push(n)
        j += 1
      }
    }
    const lead = words.slice(Math.max(0, i - 3), i)
    const marker =
      lead.includes('before') ||
      (lead.includes('ahead') && lead.includes('of')) ||
      (lead.includes('prior') && lead.includes('to')) ||
      lead.includes('until')
    out.push({ numbers, marker })
    i = j - 1
  }
  return out
}

/** Read a title. `showNames` empty skips the name check (a TMDb-listed video is tied to the show by TMDb). */
export function readRecapTitle(title: string, showNames: readonly string[]): TitleVerdict {
  const folded = foldTitle(title)
  const words = tokens(folded)

  if (!RECAP_PATTERNS.some((p) => p.test(folded))) return { ok: false, reason: 'notRecap' }
  if (OTHER_KIND_PATTERNS.some((p) => p.test(folded))) return { ok: false, reason: 'otherKind' }

  const mentions = seasonMentions(words)
  // The "before season K" phrase is read first, so its words cannot be taken
  // for an episode ("before the season 3 premiere").
  const markers = mentions.filter((m) => m.marker)
  const covered = mentions.filter((m) => !m.marker)
  const withoutMarkers = markers.length
    ? folded.replace(/\b(before|ahead of|prior to|until)( the)? (season|seasons|series|s)? ?\d+( premiere| premieres| returns| drops)?/g, ' ')
    : folded
  if (EPISODE_PATTERNS.some((p) => p.test(withoutMarkers))) return { ok: false, reason: 'episode' }

  if (covered.length === 0) {
    if (WHOLE_SERIES_PATTERNS.some((p) => p.test(folded))) return { ok: false, reason: 'wholeSeries' }
    return { ok: false, reason: 'noSeason' }
  }

  const seasons = [...new Set(covered.flatMap((m) => m.numbers))].sort((a, b) => a - b)
  if (seasons.length === 0 || seasons[0] < 1) return { ok: false, reason: 'noSeason' }
  const from = seasons[0]
  const to = seasons[seasons.length - 1]
  // One unbroken run: "Season 1 and 3" says something this module can't vouch for.
  if (to - from + 1 !== seasons.length) return { ok: false, reason: 'seasonsUnclear' }

  const markerNumbers = [...new Set(markers.flatMap((m) => m.numbers))]
  if (markerNumbers.length > 1) return { ok: false, reason: 'seasonsUnclear' }
  const before = markerNumbers[0] ?? null
  if (before !== null && before !== to + 1) return { ok: false, reason: 'seasonsUnclear' }

  if (showNames.length > 0 && !titleNamesShow(title, showNames)) return { ok: false, reason: 'otherShow' }

  return { ok: true, reading: { covers: { from, to }, before } }
}

/**
 * Whether a reading is a recap OF season `n`: it covers `n` and nothing after
 * it. A run ending at `n` ("Seasons 1 to 3" for season 3) passes; one going
 * past it would spoil, and one stopping short doesn't recap it.
 */
export function readingFitsSeason(reading: TitleReading, n: number): boolean {
  return reading.covers.to === n && reading.covers.from <= n
}
