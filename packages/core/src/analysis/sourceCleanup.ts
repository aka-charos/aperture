/**
 * Cutting the furniture out of a page we are keeping.
 *
 * WHY THIS EXISTS, AND WHY IT IS NOT ./sourceQuality.ts. That module decides
 * whether a PAGE is worth anything. This one takes a page that is worth
 * something and removes the parts of it that are not. They are different
 * judgements and neither can do the other's job: the second Requiem for a Dream
 * bench retrieved eleven documents, and the four best of them carried a
 * navigation menu, a cast list of image URLs, a streaming-service ad and an
 * embedded video player's settings panel between the paragraphs that answered
 * the questions.
 *
 * WHAT MAKES IT EXPENSIVE IS THE ORDER OF TWO TRUNCATIONS, both head-first.
 * `crwSearch` clips each page at `maxContentChars` (12,000 by default), and
 * `budgetSources` then water-fills `sourceBudgetChars` across what survives and
 * clips again - so every document on that bench arrived at ~6,390 characters,
 * being its own FIRST 6,390. A page puts its menu first. IMDb's title page
 * spent the whole of its slice on two navigation menus and delivered a genre
 * tag list; Wikipedia - the one document carrying the making and reception
 * facts - spent its slice on the lead and the Plot section and was cut off
 * before Production. The budget also allocates by raw length, so a page that is
 * nine parts menu is handed the same share as an article and spends it on the
 * menu. Bloat is rewarded until something strips it.
 *
 * SO THIS RUNS BEFORE THE BUDGET, NOT AFTER. Stripping afterwards would tidy
 * text the slice had already been spent on.
 *
 * FOUR MECHANISMS, ALL CONSERVATIVE.
 *
 * A RUN of links with no prose in it is a menu; ONE is a caption or a "read
 * more". The predicate is ./sourceQuality.ts's own `isLinkOnlyLine`, already
 * pinned there, so the two modules cannot disagree about what a link line is.
 * The run is measured in LINKS, not lines, because IMDb's navigation bar is one
 * line carrying a dozen of them and a line count sees that as a run of one -
 * which would leave the single largest waste in the retrieval untouched.
 *
 * A FURNITURE SECTION is the site talking about itself under its own heading -
 * Where to Watch, More Like This, Related Movie News - which no link rule can
 * see, because the text under those headings is prose. Rotten Tomatoes lost SIX
 * characters to the link strip on the version-16 bench and carried all of that.
 *
 * A WIDGET LINE is an interface control flattened into markdown, with no links
 * in it at all: the video player's settings panel through the middle of the
 * Ebert review. It is recognised by having no sentence and running words
 * together with no space, three times or more.
 *
 * A PLOT SECTION is content the prompt forbids the model to use, and every
 * version since 7 has spent rules forbidding it. Carrying 4,000 characters of
 * it is paying for the temptation. Only unambiguous headings match - "Plot",
 * "Synopsis", "Storyline" and their two-word forms, nothing else - because
 * "Story" and "Summary" are ordinary words in an essay's own headings, and
 * missing a section costs a share of the budget while removing the wrong one
 * costs the analysis.
 *
 * IT NEVER EMPTIES A DOCUMENT. Removing parts is this module's job; deciding
 * that a whole page is worthless is ./sourceQuality.ts's, and a page that is
 * nothing but a plot summary is a judgement that belongs there with evidence
 * behind it rather than here as a side effect. When a strip would leave nothing
 * at all, the original is returned unchanged and nothing is reported.
 *
 * PURE AND DB-FREE, like the modules it runs between.
 */
import { isLinkOnlyLine } from './sourceQuality.js'

/**
 * Links in one unbroken run before it counts as navigation.
 *
 * Counted in LINKS rather than in lines, since a navigation bar can be one line
 * carrying a dozen of them. Four is a "related reviews" box at the foot of an
 * article; five upwards, with no prose between any of them, is a menu.
 */
export const NAVIGATION_RUN_LINES = 5

/**
 * Headings whose section is plot.
 *
 * Deliberately exact. "Plot and structure" is missed, which costs budget;
 * "Summary" is not matched, which would cost an essay its own conclusion.
 */
const PLOT_HEADING =
  /^(#{1,6})\s*(?:plot|synopsis|storyline|plot summary|plot synopsis|synopsis of the plot)\s*:?\s*$/i

/**
 * Headings whose section is the site talking about itself.
 *
 * MEASURED, EVERY ONE, on the version-16 bench, where Rotten Tomatoes lost SIX
 * characters to the link-run strip and still carried Where to Watch, Movie
 * Clips, More Like This, Related Movie News, Videos and Photos - its furniture
 * is prose-shaped text under headings, which no link-counting rule can see.
 *
 * "Audience Reviews" and "User Reviews" are deliberately NOT here: every prompt
 * version allows one sentence on how ordinary viewers responded, so those are
 * thin material and not furniture. Credits are, since the prompt forbids
 * reciting them.
 */
const FURNITURE_HEADING =
  /^(#{1,6})\s*(?:where to watch|movie clips|more like this|related movie news|more from this title|more to explore|recently viewed|my rating|videos|photos|cast & crew|cast and crew|share|advertisement|follow .{0,24} on social|get the .{0,24} app|reader interactions|primary sidebar|related posts?|other things to explore|about the author|subscribe to (?:our )?(?:podcast|newsletter)|follow us.{0,30}|talk to us.{0,30}|search for.{0,10})\s*:?\s*$/i

const HEADING = /^(#{1,6})\s/

/** Words a non-link line may have and still be part of a menu around it. */
const FILLER_WORDS = 3

/** Words the closing line of a multi-line link may have and still be its tail. */
const LINK_TAIL_WORDS = 6

/**
 * A line that holds a menu together without being one of its links: a category
 * label ("Movies", "TV shows"), a code-fence, a bullet on its own, or the TAIL
 * of a link that opened on an earlier line.
 *
 * THE TAIL CASE IS A CAST LIST. Metacritic writes each of its eighteen cast
 * entries as one link over three lines - the actor's photograph, a blank, then
 * "Ellen BurstynSara Goldfarb](/person/ellen-burstyn/)" - so the photograph
 * scores one link, the closing line reads as content, and every entry breaks
 * the run at a weight of one. A line that CLOSES a markdown link is part of
 * that link and not prose, and requiring it to be short and unpunctuated keeps
 * a sentence ending in a link out of it.
 *
 * Checked only INSIDE a run, never to start one, and a sentence terminator
 * disqualifies it - the point is to bridge "Movies" between two navigation
 * bars, not to swallow a short sentence at the end of a paragraph.
 */
function isRunFiller(line: string): boolean {
  const trimmed = line.trim()
  // The tail of a link opened earlier. Tested BEFORE the sentence guard and
  // without it, because a cast entry's period is an initial: Metacritic's list
  // carries "Tyrone C. Love", "Mr. Rabinowitz" and "Dr. Pill", and a rule that
  // treated those as sentence ends broke the run at every third entry. What
  // keeps a real sentence out is the word count, since a sentence ending in a
  // link is not six words long.
  if (/\]\([^()\s]*\)$/.test(trimmed)) {
    const label = trimmed.replace(/\]\([^()]*\)$/, '')
    if (label.split(/\s+/).filter(Boolean).length <= LINK_TAIL_WORDS) return true
  }
  const bare = line.replace(/[#*_`>|[\]()!-]/g, ' ').trim()
  if (bare.length === 0) return true
  if (/[.!?。]/.test(bare)) return false
  return bare.split(/\s+/).filter(Boolean).length <= FILLER_WORDS
}

/**
 * How many links a line carries, when the line is NOTHING BUT links and a
 * label short enough to be one of the menu's own captions - and zero when it
 * is anything else.
 *
 * A PARTLY-LINK LINE BROKE EVERY RUN, which is what let a page consisting
 * ENTIRELY of menu lose nothing. Measured on the Suspiria bench: bfi.org.uk
 * writes each menu entry as `[Watch and discover](/)Open submenu` - links
 * plus a two-word label - which is neither link-only nor {@link isRunFiller},
 * so the run counter restarted at every single item and reached four where it
 * needed five. That page was stripped by 0%. Counting those lines takes it to
 * eight and the menu block goes.
 *
 * The same test as isRunFiller's second half with links required, so a line
 * carrying a sentence is never a menu entry however short it is.
 */
function menuLinkCount(line: string): number {
  const links = (line.match(/\]\(/g) ?? []).length
  if (links === 0) return 0
  if (isLinkOnlyLine(line)) return Math.max(1, links)
  let rest = line
  for (let pass = 0; pass < 3; pass += 1) {
    rest = rest.replace(/\([^()]*\)/g, '').replace(/\[[^[\]]*\]/g, '')
  }
  const bare = rest.replace(/[#*_`>|[\]()!-]/g, ' ').trim()
  if (/[.!?。]/.test(bare)) return 0
  return bare.split(/\s+/).filter(Boolean).length <= FILLER_WORDS ? Math.max(1, links) : 0
}

/**
 * Drop every run of link-only lines heavy enough to be a menu.
 *
 * MEASURED IN LINKS, NOT IN LINES, because a scraped navigation bar is not one
 * link per line. IMDb's is one LINE carrying a dozen - `[Release
 * calendar](…)[Top 250 movies](…)[Most popular movies](…)…` - so a rule
 * counting consecutive lines sees a run of one and leaves the largest single
 * waste in the retrieval untouched. A caption or a "read more" is one link; a
 * line with twelve is a menu by itself.
 *
 * FILLER BRIDGES A RUN. A menu is link bars separated by their own category
 * labels ("Movies", "TV shows", "Watch") and by code fences, and treating those
 * as the end of a run cuts every real menu into pieces below the threshold.
 * Blank lines bridge it for the same reason.
 *
 * ONLY UP TO THE LAST LINK IS CUT, so filler sitting between the menu and the
 * article that follows it - which is usually the article's own heading - is
 * never taken with it.
 */
export function stripNavigationRuns(text: string): string {
  const lines = text.split('\n')
  const keep = new Array<boolean>(lines.length).fill(true)

  let runStart = -1
  let lastLink = -1
  let weight = 0
  const closeRun = () => {
    if (weight >= NAVIGATION_RUN_LINES && runStart >= 0) {
      for (let i = runStart; i <= lastLink; i += 1) keep[i] = false
    }
    runStart = -1
    lastLink = -1
    weight = 0
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const links = menuLinkCount(line)
    if (links > 0) {
      if (runStart < 0) runStart = i
      lastLink = i
      weight += links
      continue
    }
    if (runStart >= 0 && isRunFiller(line)) continue
    closeRun()
  }
  closeRun()

  return lines.filter((_, i) => keep[i]).join('\n')
}

/**
 * Drop each plot section, from its heading to the next heading at the same or a
 * higher level.
 *
 * The level comparison is what keeps a "### Plot" inside a "## Production"
 * section from swallowing the rest of Production: a deeper heading continues
 * the section being removed, a shallower or equal one ends it.
 */
export function stripPlotSections(text: string): string {
  return stripSections(text, [PLOT_HEADING])
}

/** The same cut, for the headings a site puts its own machinery under. */
export function stripFurnitureSections(text: string): string {
  return stripSections(text, [FURNITURE_HEADING])
}

function stripSections(text: string, headings: readonly RegExp[]): string {
  const lines = text.split('\n')
  const out: string[] = []
  let removingAt: number | null = null

  for (const line of lines) {
    if (removingAt != null) {
      const heading = HEADING.exec(line)
      if (heading && heading[1].length <= removingAt) {
        removingAt = null
      } else {
        continue
      }
    }
    const match = headings.map((pattern) => pattern.exec(line)).find(Boolean)
    if (match) {
      removingAt = match[1].length
      continue
    }
    out.push(line)
  }

  return out.join('\n')
}

/**
 * A line of interface widget rather than of text.
 *
 * MEASURED ON THE EBERT REVIEW, which lost nothing to either strip above and
 * carried an embedded video player's settings panel through the middle of it:
 * "SettingsOffArabicChineseEnglishFrenchGermanHindiPortugueseSpanish", "Font
 * ColorwhiteFont Opacity100%Font Size100%Font FamilyArial", "100%75%50%25%".
 * There are no links in any of it, so nothing that counts links can see it.
 *
 * WHAT SEPARATES IT FROM PROSE is that a label run has no sentence in it and
 * runs several words together with no space. THREE such joins are required, so
 * an ordinary sentence naming Christopher McDonald or an iPhone is never
 * touched, and the line must have no terminator - which a real sentence has.
 */
export function isWidgetLine(line: string): boolean {
  const text = line.trim()
  if (text.length < 8 || /[.!?。]/.test(text)) return false
  if (text.length >= 8 && /^[\d%\s/|.,:-]+$/.test(text)) return true
  if (text.length < 20) return false
  return (text.match(/\p{Ll}\p{Lu}/gu) ?? []).length >= 3
}

/** Drop those lines. One is junk on its own, so no run is required. */
export function stripWidgetLines(text: string): string {
  return text
    .split('\n')
    .filter((line) => !isWidgetLine(line))
    .join('\n')
}

// ============================================================================
// Markup that carries nothing to a reader of text
// ============================================================================

/**
 * Drop every markdown image, and the thumbnail cards built out of them.
 *
 * AN IMAGE IS WORTH NOTHING TO A MODEL READING TEXT, and its alt text is almost
 * never a caption. Measured across the Suspiria retrieval: `![](…jpg)` with no
 * alt at all on the Ebert-site essay, `![ff-suspiria-featured](…)` - a
 * filename - nine times on one blog, `![Suspiria](…poster.jpg)` repeating the
 * title it sits under, and Metacritic's recommendation grid carrying each
 * related film's poster TWICE per card.
 *
 * THE NESTED FORM IS A CARD, not an image: `[![alt](img)](url)` is a thumbnail
 * that links somewhere, which is how every "related posts" strip is built. The
 * image goes first, which leaves `[](url)`, which {@link stripEmptyLinks}
 * removes, which leaves a blank line the run and whitespace logic already know
 * what to do with. THAT ORDERING IS THE POINT: these two strips are what make
 * the LINE tests work on a page built from cards, because a card line stops
 * being a partly-link line and starts being nothing.
 *
 * Safe against `isOffTopic`'s arithmetic by ORDER, not by luck:
 * `dropLowValueSources` runs before `cleanSources`, so the mention count is
 * taken on uncleaned text. Were that reversed this would matter, since alt
 * text frequently repeats the title.
 */
export function stripImages(text: string): string {
  // Bracket-free inside the label so an alt text carrying one cannot swallow
  // the rest of the line, and one level of nested parens in the URL because
  // image paths carry them.
  return text.replace(/!\[[^\]\n]*\]\([^()\s]*(?:\([^()]*\))?[^()\s]*\)/g, '')
}

/**
 * Drop a link with no label.
 *
 * `[](https://www.slantmagazine.com/dvd/suspiria-dvd/#respond)` is zero
 * information: no words, and a URL no reader will ever see. It is what a
 * comment anchor, a bare permalink and a stripped thumbnail leave behind.
 */
export function stripEmptyLinks(text: string): string {
  return text.replace(/\[\s*\]\([^()\s]*\)/g, '')
}

/**
 * Drop a link whose whole label is a number.
 *
 * `[0](https://…/suspiria-1977-review/#respond)` is a comment count, and the
 * same shape carries vote and reply tallies across every blog in the
 * retrieval. The LINK goes and the line stays, because that one sits on the
 * byline - "By [Max Allen](…) on January 31, 2024 [0](…)" - and the byline is
 * what `namesFromDocuments` reads a critic's name out of.
 */
export function stripCountLinks(text: string): string {
  return text.replace(/\[\s*[\d,.]{1,7}\s*\]\([^()\s]*\)/g, '')
}

/**
 * Phrases that are a site asking for something rather than saying something.
 *
 * MEASURED, NOT IMAGINED: every one is in the Suspiria retrieval - "Want to
 * Support the Show? Spend on Amazon Become a Patron" on a horror podcast's
 * review, "Subscribe on iTunes or see below to stream" and "Enter our
 * giveaways" on the page the filter dropped, "Subscribe to our Weekly
 * newsletter" above a generated review, "Follow Us Like a Predator".
 *
 * No question in the prompt can use any of it, and it is the one kind of
 * furniture carrying real words - so no link rule and no widget rule can see
 * it.
 *
 * EVERY ENTRY NAMES ITS OBJECT, which the first draft did not. A bare
 * `subscribe to` matched "viewers who subscribe to the idea that horror must
 * explain itself", a real sentence of criticism at 87 visible characters; a
 * bare `sign up for` is the same shape. A sentence terminator is NOT the guard
 * to use here, because a solicitation is frequently a whole sentence - naming
 * the newsletter, the podcast or the show is.
 */
const SOLICITATION = new RegExp(
  [
    'become a patron',
    'support (?:the show|us) on',
    'spend on amazon',
    'subscribe (?:on|below)\\b',
    // THE OBJECT HAS TO BE THE THING, not just a determiner. "subscribe to
    // (our|the|my)" was the first attempt and it matched "viewers who subscribe
    // to THE IDEA that horror must explain itself" - a real sentence of
    // criticism, 87 visible characters, caught. The noun is the guard.
    'subscribe to (?:our|the|my)[^.]{0,20}?(?:newsletter|podcast|show|channel|feed|mailing list)',
    'sign up (?:for|to) (?:our|the)[^.]{0,20}?(?:newsletter|list|updates)',
    'enter our giveaways?',
    'join our\\b',
    'our (?:weekly |semi-regular )?newsletter',
    // "follow us on Twitter", never a bare "follow us" - "Tovoli lit the
    // corridors to follow us through them" is prose.
    'follow (?:us|me) on\\b',
    'buy tickets',
    'add (?:to|my) watchlist',
    'rate and review',
    'leave a reply',
    'notify me of',
  ].join('|'),
  'i'
)

/**
 * How much visible text a solicitation line may carry.
 *
 * Measured on the line's VISIBLE text - links reduced to their labels -
 * because the Amazon entry is mostly a 200-character affiliate URL and would
 * clear any raw-length bound while reading as eleven words. A ceiling is what
 * keeps a paragraph that happens to mention a newsletter out of this.
 */
const SOLICITATION_MAX_CHARS = 140

/**
 * Furniture words that are a whole line on their own, with no heading marker.
 *
 * `FURNITURE_HEADING` needs a `#` to know where a section ends, so it cannot
 * see these: Metacritic prints "Advertisement" as a bare line twice in one
 * document, and the same word is the commonest standalone line in the whole
 * retrieval. An EXACT list, matched whole, because the risk of a prefix match
 * here is a sentence.
 */
const BARE_FURNITURE =
  /^(?:advertisement|advertisements|sponsored|promoted content|read more|share this|related|loading\.{0,3}|skip to content|menu|close|search)\.?$/i

/** A line's words, with every URL dropped and every link reduced to its label. */
function visibleText(line: string): string {
  return line
    .replace(/\]\([^()\s]*\)/g, ']')
    .replace(/[#*_`>|[\]!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isSolicitationLine(line: string): boolean {
  const visible = visibleText(line)
  if (visible.length === 0 || visible.length > SOLICITATION_MAX_CHARS) return false
  if (BARE_FURNITURE.test(visible)) return true
  return SOLICITATION.test(visible)
}

/** Drop those lines. One is junk on its own, so no run is required. */
export function stripSolicitationLines(text: string): string {
  return text
    .split('\n')
    .filter((line) => !isSolicitationLine(line))
    .join('\n')
}

export interface CleanableSource {
  domain: string
  text: string
}

export interface CleanedSource {
  domain: string
  /** Characters removed, for the retrieval log and the bench report. */
  stripped: number
}

/** One page cleaned, or returned untouched when cleaning would empty it. */
export function cleanSourceText(text: string): { text: string; stripped: number } {
  // MARKUP FIRST, LINES SECOND. Images and empty links are removed before any
  // line test runs, because that is what turns a thumbnail card from a
  // partly-link line - which breaks a navigation run - into a blank one, which
  // bridges it. Solicitation lines go in the same pass for the same reason.
  const markup = stripSolicitationLines(stripCountLinks(stripEmptyLinks(stripImages(text))))
  const cleaned = stripWidgetLines(
    stripFurnitureSections(stripPlotSections(stripNavigationRuns(markup)))
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (cleaned.length === 0) return { text, stripped: 0 }
  return { text: cleaned, stripped: Math.max(0, text.length - cleaned.length) }
}

/**
 * Clean every page, reporting what each one lost.
 *
 * Returns documents in their original order, since that is relevance order and
 * everything downstream depends on it.
 */
export function cleanSources<T extends CleanableSource>(
  sources: readonly T[]
): { kept: T[]; cleaned: CleanedSource[] } {
  const cleaned: CleanedSource[] = []
  const kept = sources.map((source) => {
    const result = cleanSourceText(source.text)
    if (result.stripped === 0) return source
    cleaned.push({ domain: source.domain, stripped: result.stripped })
    return { ...source, text: result.text }
  })
  return { kept, cleaned }
}

/**
 * The cleaned pages, each carrying how many characters cleaning took from it.
 *
 * ON THE PAGE, NOT IN A MAP BESIDE IT. The count used to sit in a map keyed by
 * domain, which gave both pages of a host the second one's number once a host
 * could reach the prompt twice (a review and an interview); a map keyed by the
 * page object would silently lose every count the first time a later step
 * returned copies. A field on the page survives both.
 *
 * `after` must be `cleanSources(before).kept`, which maps in order, so the two
 * lists line up index for index. Lists that do not line up are returned
 * unmarked rather than mismatched: a wrong count is worse than none.
 */
export function markStrippedChars<T extends { text: string; strippedChars?: number }>(
  before: readonly T[],
  after: readonly T[]
): T[] {
  if (before.length !== after.length) return [...after]
  return after.map((page, i) => {
    const stripped = before[i].text.length - page.text.length
    return stripped > 0 ? { ...page, strippedChars: stripped } : page
  })
}
