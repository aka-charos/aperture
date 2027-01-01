/**
 * What the explanation model is allowed to know, and how much of it.
 *
 * The generator supplied a title, a year, a genre list and 250 characters of
 * the pick's own synopsis, plus the *bare titles* of the three nearest things
 * in the viewer's history. Nothing else — no synopsis for those three, no
 * themes, no crew. So when it wrote that two films "are both Korean
 * masterpieces about the poor infiltrating the lives of the wealthy", every
 * word of that came from the model's own pretrained knowledge of two famous
 * films; the pipeline had supplied only the pairing. That is fine for canonical
 * cinema and silently disastrous for anything obscure, where the model has
 * nothing to recall and the instruction to be warm and exciting is the only
 * remaining pressure on what it writes.
 *
 * Kept in shared/ for the reason the parsing module is: the movie and series
 * generators are near-duplicates, and the numbers drifting apart between them
 * is a bug nobody would notice.
 */
import { formatEvidenceTags, type InterestEvidence } from './interestEvidence.js'
import { noveltyCounted, type RunBlendWeights } from './scoring.js'

/**
 * How much of a pick's own synopsis reaches the prompt.
 *
 * Raised from 250, which routinely cut off mid-sentence. Length is not the
 * constraint — the input side of these calls is cheap next to the output cap —
 * but dilution is, so this is not simply maximised: `overview` is the marketing
 * blurb, which characterises what a film *is*, and past a certain length there
 * is nothing left to add.
 *
 * `plot_full` (migration 0139) is deliberately NOT used here despite being much
 * longer and more specific. It is IMDb's user-submitted synopsis, which
 * routinely gives away the ending — the web UI hides it behind a "Read full
 * synopsis" button for exactly that reason — and the system prompt in both
 * generators instructs the model not to spoil. Handing it the spoilers and then
 * asking it not to spoil is a rule that only has to fail once, on a page the
 * viewer opened to decide whether to watch something.
 */
export const PICK_PLOT_CHARS = 600

/**
 * How much of an evidence title's synopsis reaches the prompt.
 *
 * Shorter than the pick's on purpose. Its job is to let the model say what the
 * two films actually share rather than assert a connection from the title
 * alone, and three of these ride along with every pick — at parity with
 * PICK_PLOT_CHARS the evidence would outweigh the film being explained.
 */
export const EVIDENCE_PLOT_CHARS = 220

/**
 * TMDb keywords carried per title.
 *
 * Worth more than their size: keywords are where a style is actually written
 * down. Almost no film noir has "noir" in its title or synopsis, and there is
 * no Film Noir genre — the same gap that forced a country filter onto the
 * assistant's search tools. Capped because the tail of a TMDb keyword list runs
 * to plot minutiae ("second-floor-apartment") that pull the model toward
 * trivia.
 */
export const KEYWORD_LIMIT = 10

/**
 * Truncate on a word boundary, with an ellipsis only when something was
 * actually removed.
 *
 * The generators used `substring(n) + '...'` unconditionally, so a two-sentence
 * synopsis was presented to the model as though it trailed off — and a model
 * shown a truncated-looking input has licence to fill in what came next, which
 * is the failure mode this whole module exists to reduce.
 */
export function clip(text: string | null | undefined, limit: number): string | null {
  if (!text) return null
  const trimmed = text.trim()
  if (!trimmed) return null
  if (trimmed.length <= limit) return trimmed

  const cut = trimmed.slice(0, limit)
  const lastSpace = cut.lastIndexOf(' ')
  // Only honour the word boundary if it isn't throwing away most of the budget
  // (a text with no spaces in `limit` characters is not prose).
  const body = lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut
  return `${body.replace(/[\s,;:]+$/, '')}…`
}

/**
 * A pick's novelty as the explanation may describe it: null when novelty had no
 * part in the run's blend, because then the score never read it and telling
 * the writer "expands taste" invites a reason the ranking did not use (movies
 * run with novelty off since F-205). Whether it had a part is noveltyCounted,
 * the rule the insights panel is also sent.
 */
export function noveltyForExplanation(
  novelty: number,
  weights: RunBlendWeights | null | undefined
): number | null {
  return noveltyCounted(weights) ? novelty : null
}

/**
 * The reception wording a pick block prints on its Rating line, per media type
 * (the two prompts differ). One rule for the block, the context-only reason
 * line and the explanation checker, which must all say the same thing.
 */
export function receptionLabel(mediaType: 'movie' | 'series', ratingScore: number | null): string {
  const score = ratingScore ?? 0
  if (score > 0.7) return mediaType === 'movie' ? 'highly acclaimed' : 'critically acclaimed'
  if (score > 0.5) return 'well received'
  return 'mixed'
}

/** The prompt's "Novelty: …" entry, or nothing when novelty did not count. */
export function noveltyPromptEntry(novelty: number | null): string {
  if (novelty == null) return ''
  return `Novelty: ${novelty > 0.5 ? 'expands taste' : 'familiar'} | `
}

// ============================================================================
// Reserved-slot picks: saying why the pick is there, and not saying why it isn't
// ============================================================================

/**
 * The words that differ between the movie and series prompts. Everything below
 * is shared, because the two generators are near-duplicates and a rule present
 * in one and missing from the other is invisible until someone reads both.
 */
export interface ExplanationNouns {
  /** "movies" / "series" */
  plural: string
  /** "movie" / "show" */
  singular: string
}

export const MOVIE_NOUNS: ExplanationNouns = { plural: 'movies', singular: 'movie' }
export const SERIES_NOUNS: ExplanationNouns = { plural: 'series', singular: 'show' }

/**
 * Why a pick is in the list when the ranking is not the answer.
 *
 * All three markers mean the same structural thing: the diversity selector did
 * NOT choose this title, a reserved slot did. The similarity evidence is
 * therefore an account of what the pick resembles, never of why it is here.
 */
export interface SlotMarkers {
  interestText?: string | null
  /**
   * The genres/keywords on the title that say the interest
   * (shared/interestEvidence.ts). Absent on an interest pick means it was
   * chosen by embedding nearness to the phrase (runs from before evidence
   * existed, and the refresh found no tag either), so the prompt must not let
   * the model claim it IS what was asked for.
   */
  interestEvidence?: InterestEvidence | null
  fromTasteTwin?: boolean
  /**
   * Titles both viewers played, nearest to the pick first
   * (recommender/twinNearShared.ts). Titles from the READER's own history, so
   * naming them leaks nothing about the donor.
   *
   * These used to be the RAREST shared titles, with the instruction "that
   * shared ground is the reason this is in the list, so build the explanation
   * on it". Rarity proves two people match and says nothing about the pick, so
   * the model was ordered to find a thread through four arbitrary films and
   * wrote one ("Synecdoche, New York lives where those four meet"). The reason
   * a borrowed pick is here is the other viewer; these are offered as material
   * the model may use where the connection is concrete, never as a bridge it
   * must build.
   *
   * Absent when nothing was found or the run predates `sharedIds`; the bare
   * anonymous line is the fallback.
   */
  twinSharedTitles?: string[]
  /**
   * Where a twin pick ranked on its OWN score, before the twin slot placed it.
   * Without it the model only knows "the other viewer is the reason" and
   * writes the contrast as total — "rather than any pattern in your own
   * viewing" — about a film that scored a 90% taste match and came 26th
   * against a list of 20. See twinStandingLine.
   */
  ownStanding?: OwnStanding
  fromAcclaimed?: boolean
}

/**
 * A pick's own place in the run: `rank` among the `scored` titles that COULD
 * have been picked (favourites excluded at selection are not counted — they
 * never compete for a slot), against a final list of `listSize`.
 *
 * Built once, by the pipeline that scored the run (`ownStandingAt`), and
 * stored on the pick's `twinMatch` so the explanation writer, the refresh, the
 * explanation checker and the insights banner all read the same numbers
 * instead of each re-deriving them from columns that count different pools.
 */
export interface OwnStanding {
  rank: number
  scored: number
  listSize: number
}

/** Where a twin pick stood on its own score. */
export type TwinStandingBand = 'inside' | 'near' | 'strong' | 'far'

/**
 * How far outside the list counts as "nearly made it": within twice the list
 * size. Provisional and deliberately tight — saying a pick nearly made it when
 * it did not is the overclaim this exists to remove, in the other direction.
 */
export const TWIN_NEAR_MISS_FACTOR = 2

/** The top share of the scored pool that still counts as a strong match on its own. */
export const TWIN_STRONG_SHARE = 0.05

/**
 * The standing of the title at `index` in the run's selectable candidates,
 * sorted by finalScore. Undefined when the title is not among them, or any
 * count is unusable — never a guessed rank.
 */
export function ownStandingAt(index: number, scored: number, listSize: number): OwnStanding | undefined {
  const standing = { rank: index + 1, scored, listSize }
  return index >= 0 && isUsableStanding(standing) ? standing : undefined
}

function isUsableStanding(standing: OwnStanding): boolean {
  const { rank, scored, listSize } = standing
  return (
    [rank, scored, listSize].every((n) => Number.isInteger(n) && n > 0) && rank <= scored
  )
}

/**
 * Read a stored standing back off score_breakdown JSONB. Anything malformed is
 * undefined: the twin line then carries no standing, which is what it did
 * before standings existed.
 */
export function readOwnStanding(value: unknown): OwnStanding | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { rank, scored, listSize } = value as Record<string, unknown>
  if (typeof rank !== 'number' || typeof scored !== 'number' || typeof listSize !== 'number') {
    return undefined
  }
  const standing = { rank, scored, listSize }
  return isUsableStanding(standing) ? standing : undefined
}

/**
 * Which band a standing falls in. `inside` is its own band: a twin pick that
 * out-scored most of the list on its own and was passed over at selection
 * (diversity, or reserved slots taking the room) did not "nearly" make it.
 */
export function twinStandingBand(standing: OwnStanding | undefined): TwinStandingBand | null {
  if (!standing || !isUsableStanding(standing)) return null
  const { rank, scored, listSize } = standing
  if (rank <= listSize) return 'inside'
  if (rank <= listSize * TWIN_NEAR_MISS_FACTOR) return 'near'
  if (rank <= scored * TWIN_STRONG_SHARE) return 'strong'
  return 'far'
}

/**
 * The same standing as a plain fact, for the explanation checker's state —
 * the checker must be shown what the writer was shown (F-144 rule 1), but not
 * the writer's instructions. Null exactly when twinStandingLine is.
 */
export function describeStanding(standing: OwnStanding | undefined): string | null {
  const band = twinStandingBand(standing)
  if (!band || !standing) return null
  const reach = {
    inside: "inside the list's range, but passed over at selection",
    near: 'just outside the list — it nearly made it by itself',
    strong: 'well outside the list, though a strong match',
    far: 'far outside the list',
  }[band]
  return `On its own score it ranked #${standing.rank.toLocaleString('en-US')} of ${standing.scored.toLocaleString('en-US')} titles scored, against a list of ${standing.listSize.toLocaleString('en-US')}: ${reach}`
}

/**
 * The sentence that tells the model how close a twin pick came on its own,
 * with the numbers, so it can say so honestly. Null when the standing is
 * absent or malformed, which leaves the twin line as it was.
 *
 * Bands are decided here rather than by the model, which reads "#26 of
 * 12,451" as either far or close depending on the run. The numbers are for
 * the model's judgement; the prose may give the rank but never the pool size,
 * which is a fact about the library, not the viewer.
 */
export function twinStandingLine(standing: OwnStanding | undefined): string | null {
  const band = twinStandingBand(standing)
  if (!band || !standing) return null

  const format = (n: number) => n.toLocaleString('en-US')
  const place = `#${format(standing.rank)} of ${format(standing.scored)} titles scored, against a list of ${format(standing.listSize)}`
  const numbers = 'Never quote the number of titles scored to the reader'
  switch (band) {
    case 'inside':
      return `On its own score it ranked ${place} — inside the list's range by itself, but the selection passed it over; the other viewer's watching is what secured its place. Say that their own taste already rated it highly. ${numbers}`
    case 'near':
      return `On its own score it ranked ${place} — it nearly made the list by itself, and the other viewer's watching tipped it in. Say that; do not write as though their own taste had nothing to do with it. ${numbers}`
    case 'strong':
      return `On its own score it ranked ${place} — a strong match for them, but well outside the list; the other viewer's watching is what brought it in. ${numbers}`
    case 'far':
      return `On its own score it ranked ${place}, far outside the list — the other viewer's watching is essentially the whole reason. ${numbers}`
  }
}

/**
 * How many shared titles reach the prompt. They arrive nearest first, so the
 * tail is progressively less like the pick, and every entry costs prompt
 * budget on every pick.
 */
export const TWIN_SHARED_TITLE_LIMIT = 4

export function isReservedSlotPick(slot: SlotMarkers): boolean {
  return Boolean(slot.interestText || slot.fromTasteTwin || slot.fromAcclaimed)
}

/**
 * A twin pick the viewer's OWN score already placed inside or just outside the
 * list (`inside` / `near`). On this instance most twin picks are that: the
 * twins are broad watchers, so the slot mostly takes the viewer's next titles
 * down, and an explanation opening with "someone whose taste matches yours"
 * credits another viewer for a pick the viewer's own taste had placed (F-203).
 * Such a pick leads with its own evidence and mentions the twin second.
 * Interest and acclaimed markers win: those picks keep their own reason.
 */
export function twinLeadsWithOwnTaste(slot: SlotMarkers): boolean {
  if (!slot.fromTasteTwin || slot.interestText || slot.fromAcclaimed) return false
  const band = twinStandingBand(slot.ownStanding)
  return band === 'inside' || band === 'near'
}

/**
 * Whether the viewer's own history may be given as the reason for a pick: a
 * ranked pick, or a twin pick their own taste already placed. The one test the
 * evidence heading, the author line and the explanation checker all read, so
 * the three cannot disagree about which picks may be explained from history.
 */
export function historyExplainsPick(slot: SlotMarkers): boolean {
  return !isReservedSlotPick(slot) || twinLeadsWithOwnTaste(slot)
}

/**
 * Whether a stored twin pick was explained under the own-taste lead: the
 * pipeline (storage.ts twinMatchExtras) and the explanation refresh stamp
 * `twinMatch.ownTasteLeads: true` exactly where twinLeadsWithOwnTaste held when
 * the text was written. Readers that judge or label stored prose read the
 * stamp, never today's rule over the standing: a pick explained before the
 * rule existed (no stamp) was told to lead with the twin, and must be read
 * that way (Absent = false: the old behaviour, F-203).
 */
export function storedOwnTasteLeads(twinMatch: unknown): boolean {
  return (
    typeof twinMatch === 'object' &&
    twinMatch !== null &&
    (twinMatch as Record<string, unknown>).ownTasteLeads === true
  )
}

/**
 * historyExplainsPick over a stored candidate row aliased `rc`, read off the
 * stamp (storedOwnTasteLeads): which picks the decision model judges and
 * labelling offers, those whose evidence may be the reason (F-203). Keys are
 * read as pickOrigin reads them (present AND not JSON null).
 */
export const HISTORY_EXPLAINS_PICK_SQL = `(
  COALESCE(jsonb_typeof(rc.score_breakdown->'interestMatch'), 'null') = 'null'
  AND COALESCE(jsonb_typeof(rc.score_breakdown->'acclaimedMatch'), 'null') = 'null'
  AND (
    COALESCE(jsonb_typeof(rc.score_breakdown->'twinMatch'), 'null') = 'null'
    OR COALESCE(rc.score_breakdown->'twinMatch'->'ownTasteLeads' = 'true'::jsonb, false)
  )
)`

/**
 * The two headings the evidence block can carry.
 *
 * Exported because the system prompt refers to them by name, and a rule naming
 * a heading the picks do not actually use is a rule that never fires.
 */
export const EVIDENCE_HEADING_RANKED = 'CLOSEST IN THEIR WATCH HISTORY'
export const EVIDENCE_HEADING_RESERVED = 'ALSO IN THEIR LIBRARY'

/**
 * Label the evidence block by what it can honestly claim.
 *
 * For a ranked pick, the three nearest titles in the viewer's history are a
 * fair account of why it scored where it did. For a reserved-slot pick they are
 * not -- the ranking is precisely what did not choose it -- and the insights
 * panel already says so in as many words. The prompt used to say the opposite,
 * which is how a Metropolis pick came to be explained by A Clockwork Orange and
 * Cloud Atlas directly underneath a caption stating those were not the reason.
 *
 * `evidenceIsClose` is the second way that account stops being fair, and it
 * applies to ranked picks too. storeEvidence keeps the three nearest watched
 * titles with NO distance floor, so a viewer whose history holds nothing near
 * the pick still gets three rows, and the model -- told to use this data and
 * invent nothing -- dutifully builds a reason out of them. Measured live, that
 * is how Das Boot at cosine 0.67 came to explain Metropolis. Decided by
 * hasCausalEvidence (recommender/evidenceStrength.ts), which owns the number.
 *
 * The argument is REQUIRED rather than defaulted, because a default is a
 * decision a caller can forget to make, and the two generators here are
 * near-duplicates that this module exists to stop drifting apart.
 *
 * Note the softened case reuses EVIDENCE_HEADING_RESERVED rather than adding a
 * third label: "context only, NOT why this was picked" is already exactly the
 * claim being made, and the prompt is easier for a model to follow with two
 * headings than with three.
 */
export function evidenceHeading(
  slot: SlotMarkers,
  nouns: ExplanationNouns,
  evidenceIsClose: boolean
): string {
  return !historyExplainsPick(slot) || !evidenceIsClose
    ? `   📍 ${EVIDENCE_HEADING_RESERVED} (context only — NOT why this ${nouns.singular} was picked):`
    : `   🎯 ${EVIDENCE_HEADING_RANKED} (nearest first):`
}

/** The marker lines telling the model which reserved slot a pick came from. */
export function buildSlotLines(slot: SlotMarkers, nouns: ExplanationNouns): string {
  const lines: string[] = []

  if (slot.interestText) {
    // Used to say only "lead with that", which instructed the model to assert
    // the match whatever it was; with nothing to check it against, it wrote
    // "this is a dark comedy" about whichever title the embedding offered.
    lines.push(
      slot.interestEvidence
        ? `\n   ✍️ THEY ASKED FOR THIS: they told us they like "${slot.interestText}", and this ${nouns.singular}'s own genres and keywords say so: ${formatEvidenceTags(slot.interestEvidence)}. Open with that, in their words, and claim no more about the match than those tags say`
        : `\n   ✍️ THEY ASKED FOR THIS: they told us they like "${slot.interestText}". This ${nouns.singular} was picked as one of the titles closest to that phrase, and nothing in its genres or keywords confirms it is one — say it is close to what they asked for, never that it is one`
    )
  }

  if (slot.fromTasteTwin) {
    const shared = (slot.twinSharedTitles ?? []).slice(0, TWIN_SHARED_TITLE_LIMIT)
    const standing = twinStandingLine(slot.ownStanding)
    // Lead with the twin only when the twin is what brought the pick in; when
    // the viewer's own score had already placed it, their own viewing leads
    // (twinLeadsWithOwnTaste, F-203).
    const lead = twinLeadsWithOwnTaste(slot)
      ? `someone here whose taste closely overlaps theirs also watched it, but their own taste had already ranked it high, so lead with why it suits their own taste and mention the other viewer second (the ${nouns.plural} listed beneath it are that reason only when their heading says so)`
      : `someone here whose taste closely overlaps theirs watched it — that is why it is in the list, so lead with that`
    // The shared titles were read as "the closest in their history" and
    // crowded out a nearer, same-director evidence title (F-203), so they are
    // named for what they are.
    lines.push(
      shared.length > 0
        ? `\n   👥 A KINDRED VIEWER PICKED THIS: ${lead}.${standing ? ` ${standing}.` : ''} Titles they and the other viewer have both watched, in order of how near each is to this ${nouns.singular}: ${shared.join(', ')}. These are what the two of them have in common, not the ${nouns.plural} in their own history closest to this one: never call one the closest or most similar thing they have watched, and where a title listed beneath this recommendation under a heading that gives it as the reason is nearer (the same director, say), use that one instead. Use a shared title only where its connection to this ${nouns.singular} is concrete, after the reason; never link them to each other or present them as a group with a shared thread. Never name or describe the other viewer`
        : `\n   👥 A KINDRED VIEWER PICKED THIS: ${lead}, and never name or describe that person.${standing ? ` ${standing}` : ''}`
    )
  }

  if (slot.fromAcclaimed) {
    lines.push(
      `\n   🏆 WIDELY ACCLAIMED: in the list because of its standing, not because the ranking chose it — lead with what the ${nouns.singular} is and why it is held in that regard`
    )
  }

  return lines.join('')
}

/**
 * The bullets governing how the evidence block may be used.
 *
 * Replaces an unconditional `MUST: Reference the SPECIFIC watched movies listed
 * in "CLOSEST IN THEIR WATCH HISTORY"`, which applied to every pick including
 * the reserved-slot ones, and which the per-slot rules further down the prompt
 * then tried to walk back with weaker wording ("then use the similarity
 * evidence as support"). A model resolves that conflict toward the MUST, and
 * did.
 */
/**
 * Rules for the two analysis-derived lines, shared by both generators.
 *
 * Both halves are load-bearing and they pull against each other.
 *
 * The first stops the material becoming the subject. Handing a model critical
 * writing about a film and asking for a reason invites it to paraphrase the
 * criticism — an account of the work, identical for every reader, which is
 * exactly what a recommendation explanation is not. The clip in
 * `analysis/grounding.ts` is the structural half of that guard; this is the
 * instructional half, and neither is sufficient alone.
 *
 * The second is a spoiler guard placed at the moment of writing rather than
 * upstream. The analysis prompt already asks its own writer not to name a prior
 * work whose ending carries across, and that rule holds well — but it is an
 * instruction, so it will eventually fail on some title, and a reason on a card
 * for a film the viewer has NOT seen is a worse place for that failure to land
 * than an article they chose to open. A rule near the decision beats a rule far
 * from it, which is why this sits here and not only in the retrieval prompt.
 */
export function buildAnalysisRules(nouns: ExplanationNouns): string {
  return `- The "What it is doing" and "Where it sits" lines, when present, are critical writing about the ${nouns.singular}. Use them to name ONE specific quality and connect that quality to what this person watches. Do NOT summarize them, do NOT quote them, and never let them become the explanation — a reason that describes the ${nouns.singular} without reference to this viewer has failed
- From "Where it sits", name the tradition, movement or style. NEVER name one specific earlier ${nouns.singular} as this one's model: knowing how that one ends can give away how this one ends`
}

export function buildEvidenceRules(nouns: ExplanationNouns): string {
  return `- For a recommendation showing "${EVIDENCE_HEADING_RANKED}": reference those specific ${nouns.plural} and explain what qualities they share with the recommendation, drawing on the synopses, themes and crew you have been given
- For a recommendation showing "${EVIDENCE_HEADING_RESERVED}": that list is context, not cause. It tells you what the viewer already has; it is NOT a reason and must never be presented as one. Lead with the marked reason instead (its "${CONTEXT_ONLY_REASON_LABEL}" line, or the slot marker), and mention those titles only if they genuinely illuminate the pick`
}

/**
 * The marker over a ranked pick whose evidence is context only. Exported
 * because the evidence rule names it.
 */
export const CONTEXT_ONLY_REASON_LABEL = 'WHY IT IS HERE'

/**
 * The true reason for a pick the viewer's history may explain but whose
 * nearest watched titles are not a reason (evidenceSupportsCause said no):
 * the score that placed it, which is the whole taste profile plus quality, not
 * any one title (F-210).
 *
 * Without it the writer of such a pick had a "context only" heading, a rule to
 * "lead with the marked reason", and no marked reason, so for 93 of 116 such
 * movie picks it built one from the evidence anyway ("those two films suggest
 * you have patience for exactly that"). The honest answer, which the model
 * sometimes found on its own ("a well-received film you have not seen"), is
 * now the instruction.
 *
 * '' for every other pick (a reserved slot keeps its own marker, a pick with
 * close evidence has its reason), so those blocks and their reuse
 * fingerprints stay byte-identical. That includes every twin pick, even one
 * stamped to lead with the viewer's own taste: its kindred-viewer marker already
 * says what leads, and a second lead instruction would compete with it.
 * `reception` is the block's own Rating word (receptionLabel), repeated only
 * when it is better than "mixed"; `authorRole` is set when the block carries a
 * same-director/creator line, which is a reason of its own.
 */
export function contextOnlyReasonLine(
  slot: SlotMarkers,
  nouns: ExplanationNouns,
  evidenceIsClose: boolean,
  options: { reception: string; authorRole: 'director' | 'creator' | null }
): string {
  if (evidenceIsClose || isReservedSlotPick(slot)) return ''
  const quality = options.reception !== 'mixed' ? `, and it is ${options.reception}` : ''
  const author = options.authorRole
    ? ` The "Same ${options.authorRole} as" line above is a real tie: give it as a reason.`
    : ''
  return `\n   🧭 ${CONTEXT_ONLY_REASON_LABEL}: it ranked high as a close match to their viewing as a whole${quality}; no single ${nouns.singular} in their history is the reason.${author} Say that plainly, then spend the explanation on what this ${nouns.singular} itself offers. Never present a title listed below as the reason`
}

/**
 * The rule for statements about the viewer's taste, shared by both writers
 * (F-210). Generalisations lifted from the Taste Profile with no link to the
 * pick ("where so much of what you watch treats people as adversaries") read
 * as insight and say nothing checkable; tied to a named quality of the pick
 * they are a reason.
 */
export function buildTasteFactRule(nouns: ExplanationNouns): string {
  return `- Any statement about the viewer's taste (a pattern in what they watch, what they keep choosing, anything drawn from their Taste Profile) must name the quality of this ${nouns.singular} it refers to, taken from what is listed for it: its genres, themes, plot, crew, network or analysis lines. If you cannot name that quality, leave the statement out`
}

/**
 * How many watchlist titles the viewer block lists. Bookmarks are taste input
 * (taste-profile/favoriteStanding.ts), so the writer may know them, but they are
 * listed apart from what the viewer watched (F-201).
 */
export const WATCHLIST_SHOWN = 8

/** The heading of the watchlist line in both writers' viewer block. */
export const WATCHLIST_LABEL = 'On their watchlist, not seen yet'

/**
 * The rule for that line, sent with the line and only when there is one (a
 * viewer with no bookmarks is not told about a list they lack). Shared because
 * both generators carry the line, and the failure it prevents was real: unwatched favourites reached the prompt as
 * watched favourites, and the writer told a viewer about "the same pleasure"
 * a film gave them that they had never played.
 */
export function buildWatchlistRule(nouns: ExplanationNouns): string {
  return `(These are ${nouns.plural} the viewer saved but has NOT watched. You may say a recommendation sits close to one of them on their list; never say or imply they watched, enjoyed, loved or rewatched one.)`
}

/**
 * The watchlist line for a viewer block, followed by its rule, or null when
 * there is nothing to show.
 */
export function formatWatchlistLine(
  titles: ReadonlyArray<{ title: string; year: number | null }>,
  nouns: ExplanationNouns
): string | null {
  const shown = titles.slice(0, WATCHLIST_SHOWN)
  if (shown.length === 0) return null
  const line = `${WATCHLIST_LABEL}: ${shown.map((t) => `"${t.title}" (${t.year || 'N/A'})`).join(', ')}`
  return `${line}\n${buildWatchlistRule(nouns)}`
}

/** How many of the viewer's titles by one person the pick block names. */
export const AUTHOR_TITLES_SHOWN = 3

/**
 * Each tie as one phrase, `Name (they watched "A", "B" and 2 more)`: the text
 * the writer reads, and so also what the explanation checker is given, so the
 * two cannot describe different facts. People with no resolvable title drop.
 */
export function authorTieTexts(
  people: ReadonlyArray<{ name: string; titleIds: string[]; liked: number }> | undefined,
  titles: ReadonlyMap<string, string>
): string[] {
  const parts: string[] = []
  for (const person of people ?? []) {
    const named = person.titleIds.map((id) => titles.get(id)).filter((t): t is string => Boolean(t))
    if (named.length === 0) continue
    const shown = named.slice(0, AUTHOR_TITLES_SHOWN).map((t) => `"${t}"`)
    const more = Math.max(person.liked, named.length) - shown.length
    parts.push(`${person.name} (they watched ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''})`)
  }
  return parts
}

/**
 * The author-term line of a pick block (shared/authorAffinity.ts, F-202): who
 * made this pick that the viewer keeps coming back to, and which of their titles
 * the viewer watched. A stated fact, with its rule attached, sent only for a
 * pick that has a tie, so every other block (and its reuse fingerprint) stays
 * byte-identical. Null when no named title resolved.
 *
 * The titles are the viewer's PLAYED ones (recommender/authorRecord.ts reads
 * played only), which is what makes "they watched" true.
 */
export function formatAuthorLine(
  people: ReadonlyArray<{ name: string; titleIds: string[]; liked: number }> | undefined,
  titles: ReadonlyMap<string, string>,
  nouns: ExplanationNouns,
  role: 'director' | 'creator'
): string | null {
  const parts = authorTieTexts(people, titles)
  if (parts.length === 0) return null
  const label = role === 'director' ? 'Same director as' : 'Same creator as'
  return `   ${label} ${nouns.plural} they keep coming back to: ${parts.join('; ')}
   (A fact from their history: you may give this ${role} and those ${nouns.plural} as a reason, and name them. Do not say they loved or rewatched them.)`
}

/** How many liked films the line names before "others". */
const LIKED_TITLES_SHOWN = 3

/**
 * The liked films a pick stands close to, as the writer and the checker both
 * read them. Empty when none can be named. The line is part of what decides
 * whether an old explanation is reused (explanationReuse.ts), so nothing in it
 * may move on its own: the names are in alphabetical order, since a new film in
 * the library moves places on a list, and the rest are "others", since the
 * count changes with every film watched. The panel shows the count.
 */
export function likedTieTexts(
  match: { titleIds: string[]; count: number } | null | undefined,
  titles: ReadonlyMap<string, string>
): string[] {
  const named = (match?.titleIds ?? []).flatMap((id) => titles.get(id) ?? [])
  if (!match || named.length === 0) return []
  const shown = named
    .slice(0, LIKED_TITLES_SHOWN)
    .sort()
    .map((title) => `"${title}"`)
  return Math.max(match.count, named.length) > shown.length ? [...shown, 'others'] : shown
}

/**
 * The liked-titles line of a pick block (shared/likedLists.ts, F-236): the
 * watched films it stands among the closest to, which lifted it. Sent only when
 * that is part of why it is here (`likedIsReason`) AND the pick's closest
 * watched titles count as a reason (evidenceSupportsCause): these lists have no
 * distance floor, so they can name the very films that test has just turned
 * down. Every other block, and its reuse fingerprint, stays byte-identical. The
 * films are PLAYED ones, so
 * "they watched" is true; "liked" may rest on finishing it unrated, so the
 * line does not say it.
 */
export function formatLikedLine(
  match: { titleIds: string[]; count: number } | null | undefined,
  titles: ReadonlyMap<string, string>,
  nouns: ExplanationNouns
): string | null {
  const parts = likedTieTexts(match, titles)
  if (parts.length === 0) return null
  return `   ${LIKED_LINE_LABEL} ${parts.join(', ')}, which they watched
   (A fact, and part of why it is here: you may give one or two of those ${nouns.plural} as the reason and name them. Say what they share with this one only where the data given here shows it; otherwise say just that it sits close to them. Do not say they loved or rewatched them.)`
}

const LIKED_LINE_LABEL = 'Among the closest to'

/**
 * The three reserved-slot rules, in one place for both generators.
 *
 * Each now ends the same way -- the evidence may be used *only if it genuinely
 * fits*. Previously only the acclaimed rule was phrased that way; the interest
 * and twin rules said "then fill in with" and "then use as support", which are
 * instructions to use it rather than permission.
 */
export function buildSlotRules(nouns: ExplanationNouns): string {
  return `CRITICAL: Where a recommendation lists "${EVIDENCE_HEADING_RANKED}", those are the ${nouns.plural} it is genuinely closest to -- use that data and do not invent connections to random titles. Where it lists "${EVIDENCE_HEADING_RESERVED}" instead, the pick did NOT come from that similarity, and writing as though it did would be false.

CRITICAL: A few recommendations are marked "THEY ASKED FOR THIS" with an interest the user typed in themselves. Open by connecting the ${nouns.singular} to that interest in the user's own words, using the tags the marker names as the evidence, and claim no more than they say; where the marker says nothing confirms the match, say the ${nouns.singular} is close to what they asked for, never that it is one. Never justify one of these on viewing-history similarity -- that is not why it is in the list -- and draw on the titles listed beneath it only if they genuinely fit: never say they "already love" a technique, mood or trick in another title unless the data you were given shows that title has it.

CRITICAL: A few recommendations are marked "A KINDRED VIEWER PICKED THIS": another viewer with strongly overlapping taste watched them. Follow the marker on what leads: where it says their own taste had already ranked the ${nouns.singular} high, open with why it suits their own taste (the titles beneath it only when their heading gives them as the reason) and mention the kindred viewer second; otherwise say the kindred viewer first. Where the marker says how the pick ranked on its own score, report that as given: one that nearly made the list by itself also matches this user's own taste, and the explanation must not claim otherwise. Where the marker names titles the two of them have both watched, those are what they have in common with the other viewer, NOT the titles in this user's history closest to the ${nouns.singular}: never call one the closest, nearest or most similar thing they have watched. You may name one or two and say concretely what each shares with it, drawing on the data you were given, but never invent a thread running through them or claim the ${nouns.singular} sits "where they meet". The same goes for the titles listed beneath the recommendation: use them only if they genuinely fit. Refer to the other viewer only in general terms ("someone whose taste lines up with yours") -- you do not know who they are, so never name, guess at or describe them.

CRITICAL: A few recommendations are marked "WIDELY ACCLAIMED". Those are in the list because the ${nouns.singular} is very highly rated by a large number of viewers, which is a different reason from similarity to this user's history -- do not claim their viewing history led here. Say plainly that it is a landmark they have not seen yet, and use the titles listed beneath it only as secondary support if it genuinely fits.`
}
