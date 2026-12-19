/**
 * Pages about ANOTHER FILM OF THE SAME NAME, dropped before they reach the prompt.
 *
 * WHY THIS EXISTS. Of the 39 films Qwen4 wrote on 2026-12-18, five carried a
 * page about a different film: the BFI on the 2019 *Waves* for the Czech one
 * of 2024, Ebert on the 1998 *Twilight* for György Fehér's, the BFI on the 1945
 * *Dead of Night* for Bob Clark's, three pages on the Indian *Kill* for
 * Okamoto's *Kill!*, and Ebert on John Sayles's *Silver City* for the 1951
 * western. Nothing could see it. `isOffTopic` asks whether the page names the
 * film, which a namesake does by definition (and skips a title under five
 * letters, so *Kill!* and *Mass* were never asked about at all); the decision
 * model scored these pages 0.56 to 0.95, because its question gives a title and
 * a year and they are good reviews. The curated search makes them likely: asked
 * for an obscure film on twenty named sites, an engine answers with the famous
 * one.
 *
 * THE DIRECTOR DECIDES, NOT THE YEAR, and the obvious rule is the wrong one.
 * The library dates a film by its release here as often as by its making, so
 * *Ikiru* is 1956, *Häxan* 1929 and *Show Me Love* 2003. Of 133 fetched pages
 * whose own heading gave a year more than three from the library's, 68 named
 * the film's director, and all but four of those were the right film: dropping
 * on the year alone would have lost them. The other 65 did not name the
 * director, and 63 were another film or an empty page.
 *
 * MEASURED AS BUILT, 2026-12-19: every page of the 39 films above and of 40
 * random ones, 625 pages, 17 dropped. Checked one by one, 13 were another film and
 * four carried no text about any (a Film Comment index stub, three Slant pages
 * that arrived as site news), so no page worth having was lost.
 *
 * SO A PAGE GOES ONLY WHEN ALL OF THIS HOLDS:
 *
 *   1. No part of any director's name is on it ({@link directorWords}).
 *   2. Its prose is mostly in Latin letters. A Persian or Japanese page writes
 *      the name in its own script, and its silence means nothing. Addresses and
 *      tags are not prose ({@link withoutMarkup}): counted, they made a page of
 *      ja.wikipedia.org 60% Latin, where its prose is 3%.
 *   3. It does not place itself in the film's year. When it says which film it
 *      is on - a year in its heading or ending its address, or a caption,
 *      "Silver City (Sophia Turkiewicz, Australia, 1984)" - every such year is
 *      another's AND its text never gives the film's own year. When it says
 *      nothing, no year within one of the film's appears in its text.
 *
 * Its own year does not settle it alone because that can be the REVIEW'S:
 * Ebert's page on *The Empire Strikes Back* ends in "-1997", for the re-release,
 * never names Kershner, and says "the film was made in 1980".
 *
 * AND ONLY WHEN SOME OTHER PAGE DOES NAME THE DIRECTOR. That is what shows the
 * library's credit is spelled the way critics spell it. Without one the test
 * says nothing and every page is kept, so a wrong or differently transliterated
 * credit can never empty a retrieval. Those same pages also teach the film's
 * other year: a page that names the director and is headed "Thirst (1949)", or
 * headed with no year and captions it so, makes 1949 this film's year too,
 * whatever the library says. 104 films have three or more stored sources
 * agreeing on a year the library does not have.
 *
 * FILMS ONLY, AND ONLY WITH A CREDIT IN LATIN LETTERS. Critics do not name a
 * series' directors, and head a review with the season's year. A director
 * stored as "Πέννυ Παναγιωτοπούλου" is named by every Greek page and by no
 * English one, which would condemn exactly the English ones.
 *
 * WHAT IT LETS THROUGH, on purpose: a remake's review that mentions the
 * original's director or its year, a page naming nobody but giving the right
 * year, and everything about a title with no director on file.
 *
 * PURE AND DB-FREE, like ./sourceQuality.ts beside it. [F-222]
 */
import { NAME_PARTICLES, foldNameWords } from './personLinks.js'
import { cleanSourceText } from './sourceCleanup.js'
import { sourcesTooThin, type RetrievedSource } from './sourceFloor.js'

/** Below this share of Latin letters a page is not asked for a Latin name. */
export const NAMESAKE_MIN_LATIN_SHARE = 0.5

/** Years this close are one year: a premiere and a release, a festival and a review. */
const YEAR_TOLERANCE = 1

/** Shorter than this, a part of a name ("Ho", "Ye", "Jr") is found on any page. */
const MIN_NAME_LETTERS = 3

export interface NamesakePage {
  domain: string
  title: string
  text: string
  url?: string
}

export interface DroppedNamesake {
  domain: string
  title: string
  /** Carried because a dropped page is recorded nowhere else. */
  url?: string
  /** Characters of text it had, so a caller can tell what dropping it cost. */
  chars: number
  /** The years its heading, address or captions gave, when they gave any. */
  ownYears: number[]
}

/**
 * The words that count as naming a director: every part of every name in Latin
 * letters, folded, without particles.
 *
 * EVERY PART, NOT THE SURNAME, because which part is the surname is not
 * knowable here ("Yang Ik-joon", "Lou Ye") and romanisation moves the other one
 * ("Zhangke", "Zhang-ke"). It errs toward keeping: a director called John is
 * "named" by any page with a John in its cast.
 */
export function directorWords(directors: readonly string[] | null | undefined): Set<string> {
  return new Set(
    (directors ?? [])
      .flatMap((name) => foldNameWords(name))
      .filter(
        (word) =>
          word.length >= MIN_NAME_LETTERS &&
          /^\p{Script=Latin}/u.test(word) &&
          !NAME_PARTICLES.has(word)
      )
  )
}

const yearsIn = (text: string): number[] =>
  [...text.matchAll(/(?<!\d)(?:19|20)\d\d(?!\d)/g)].map((match) => Number(match[0]))

/**
 * A page's text with HTML tags and every link's address cut, and its words kept.
 *
 * AN ADDRESS IS NOT SOMETHING THE PAGE SAYS. Of ten measured pages about
 * another film whose text seemed to give this film's year, six gave it only
 * inside a link to a third film's review ("/reviews/sabrina-1995").
 */
export function withoutMarkup(text: string): string {
  return text
    .replace(/<[a-z/!][^<>]*>/gi, ' ')
    .replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"]*")?\)/g, ']')
    .replace(/\bhttps?:\/\/[^\s<>)\]]+/gi, ' ')
}

/**
 * The years a page is headed with: in its title, and ending its address
 * ("/reviews/twilight-1998"). Never a year elsewhere in the address, which is
 * when the page was published.
 */
export function headingYears(page: Pick<NamesakePage, 'title' | 'url'>): number[] {
  const slug = /-((?:19|20)\d\d)\/?(?:\.html?)?$/.exec((page.url ?? '').split(/[?#]/)[0])
  return [...new Set([...yearsIn(page.title), ...(slug ? [Number(slug[1])] : [])])]
}

/**
 * The years a page captions the film with: "Title (… 1984 …)", the form critics
 * and databases print a credit in.
 *
 * Read because a year in the running text can be the story's: the 1984
 * *Silver City* is set in 1950, which passed for the western of 1951.
 */
export function captionYears(body: string, names: readonly string[]): number[] {
  // Whitespace last: a scraped table cell can put seven spaces between the two.
  const plain = withoutMarkup(body)
    .replace(/[*_[\]\\]/g, '')
    .replace(/\s+/g, ' ')
  const years = names
    .map((name) => name.trim())
    .filter(Boolean)
    .flatMap((name) => {
      const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const caption = new RegExp(
        `(?<![\\p{L}\\p{N}])${literal}[\\s"'\u2019\u201d:,]{0,4}\\(([^()]{0,80})\\)`,
        'giu'
      )
      return [...plain.matchAll(caption)].flatMap((match) => yearsIn(match[1]))
    })
  return [...new Set(years)]
}

function latinShare(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters === 0) return 0
  return (text.match(/\p{Script=Latin}/gu)?.length ?? 0) / letters
}

/**
 * Drop the pages about another film of the same name. Order is preserved.
 *
 * YEARS ARE READ FROM THE CLEANED PAGE, since a site's menu and its "latest"
 * rail are full of other films' years. THE NAME IS LOOKED FOR IN ALL OF IT,
 * since cleaning can take a credits table and the name with it (four right
 * pages of 825), and finding one too many only keeps a page.
 */
export function dropNamesakes<T extends NamesakePage>(
  sources: readonly T[],
  film: {
    mediaType: 'movie' | 'series'
    /** Every name the film goes by, for {@link captionYears}. */
    names: readonly string[]
    year: number | null
    directors?: readonly string[] | null
  }
): { kept: T[]; dropped: DroppedNamesake[] } {
  const wanted = directorWords(film.directors)
  if (film.mediaType !== 'movie' || wanted.size === 0 || film.year == null) {
    return { kept: [...sources], dropped: [] }
  }

  const pages = sources.map((source) => {
    const text = withoutMarkup(cleanSourceText(source.text).text)
    return {
      text,
      heading: headingYears(source),
      captions: captionYears(text, film.names),
      named: foldNameWords(`${source.title}\n${source.text}`).some((word) => wanted.has(word)),
    }
  })
  if (!pages.some((page) => page.named)) return { kept: [...sources], dropped: [] }

  // A caption teaches only where the heading gives no year: an encyclopedia's
  // "for the 1984 film, see Silver City (1984 film)" is a caption as well.
  const filmYears = [
    film.year,
    ...pages
      .filter((page) => page.named)
      .flatMap((page) => (page.heading.length > 0 ? page.heading : page.captions)),
  ]
  const isFilmYear = (year: number) =>
    filmYears.some((known) => Math.abs(known - year) <= YEAR_TOLERANCE)

  const dropped: DroppedNamesake[] = []
  const kept = sources.filter((source, i) => {
    const page = pages[i]
    if (page.named || latinShare(page.text) < NAMESAKE_MIN_LATIN_SHARE) return true
    const own = [...new Set([...page.heading, ...page.captions])]
    const said = yearsIn(page.text)
    // With years of its own, all another's, only the film's EXACT year in its
    // text keeps it. A year either side is too weak there: the 1984 *Silver
    // City* is set in 1950, one off the western's 1951.
    const ours =
      own.length > 0
        ? own.some(isFilmYear) || said.some((year) => filmYears.includes(year))
        : said.some(isFilmYear)
    if (ours) return true
    dropped.push({
      domain: source.domain,
      title: source.title,
      ...(source.url ? { url: source.url } : {}),
      chars: page.text.length,
      ownYears: own,
    })
    return false
  })
  return { kept, dropped }
}

/**
 * Whether dropping these pages is what left a title too thin to write from.
 *
 * THE QUESTION THE FLOOR CANNOT ASK. Left to it, the title would be stored as a
 * decline, which is permanent and says only "thin sources", when what the
 * search really found was mostly another film. `false` when the title was
 * already too thin with them, which is an ordinary decline.
 */
export function namesakesLeftTooLittle(
  left: readonly RetrievedSource[],
  dropped: readonly DroppedNamesake[]
): boolean {
  if (dropped.length === 0 || !sourcesTooThin(left)) return false
  return !sourcesTooThin([...left, ...dropped.map(({ domain, chars }) => ({ domain, chars }))])
}
