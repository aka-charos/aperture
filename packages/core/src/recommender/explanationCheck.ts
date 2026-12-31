/**
 * The pure half of checking written recommendation explanations with the
 * decision model: what it is shown, what it is asked, and how its answers and
 * the operator's labels are read.
 *
 * WHY THIS EXISTS. The evidence verdicts (./evidenceJudgment.ts) decide one
 * INPUT to the explanation — which heading the writer is given over the
 * watched titles. Nothing checked the OUTPUT, which is what a viewer reads: an
 * explanation can still claim a context-only title as the reason, assert a
 * link the data does not support, state facts it was never given (F-061's
 * no-invention rule exists because it does), or give the ending away.
 *
 * SAME FACTS AS THE WRITER. "Not in the data" only means something if the
 * checker sees the data the writer saw: the pick's synopsis, director or
 * creator, themes, analysis grounding and the reception label the prompt
 * printed (and a series' status), the watched titles, the heading over them,
 * the viewer's taste block (top genres, their own titles as listed, favourites
 * marked, taste profile), and — for
 * a reserved-slot pick — why it was picked, plus a taste-twin pick's shared
 * titles. The first version left out the viewer block and the twin titles, so
 * an explanation citing a favourite was flagged as an unsupported link: the
 * pre-push audit caught it. A fact the writer was handed and the
 * checker was not would be flagged as invented, which is a false alarm the
 * operator would rightly stop trusting.
 *
 * ALL FOUR QUESTIONS ARE PHRASED SO YES IS THE FAILURE, which is TypeSafe's
 * advice for a noul and keeps the reading uniform: any answer at or above the
 * model's own 0.5 is a flag.
 *
 * No runtime imports beyond node:crypto and other pure modules: pinned by
 * explanationCheck.test.ts without a database.
 */
import { createHash } from 'node:crypto'
import { readNoul, type SystemOneQuestion } from '../lib/decisionModelRules.js'
import { EVIDENCE_JUDGMENT_MIN_YES } from './evidenceStrength.js'
import type { JudgedTitleFacts } from './evidenceJudgment.js'
import { readOwnStanding, storedOwnTasteLeads, type OwnStanding } from './shared/explanationPrompt.js'
import { formatEvidenceTags, readInterestEvidence, type InterestEvidence } from './shared/interestEvidence.js'

export const EXPLANATION_CHECKS = [
  'claimsContextAsReason',
  'unsupportedLink',
  'inventedFact',
  'spoiler',
] as const
export type ExplanationCheckId = (typeof EXPLANATION_CHECKS)[number]

/** The heading the writer was given over the watched titles. */
export type ExplanationHeading = 'reason' | 'contextOnly'

/** What put the pick in the list. Anything but `ranked` is a reserved slot. */
export type PickOrigin = 'ranked' | 'kindredViewer' | 'statedInterest' | 'acclaimed'

/**
 * Whether the writer was allowed to give the viewer's own history as the
 * reason (shared/explanationPrompt.ts historyExplainsPick), read off what
 * pickOrigin returned: a ranked pick, or a twin pick stamped as explained
 * under the own-taste lead (storedOwnTasteLeads). The stamp, not today's rule:
 * text written before the rule led with the twin (F-144 rule 1). pickOrigin
 * gives an interest or acclaimed marker precedence over a twin, as the
 * writer's markers do.
 */
export function historyExplainsOrigin(origin: PickOrigin, ownTasteLeads: boolean | undefined): boolean {
  if (origin === 'ranked') return true
  return origin === 'kindredViewer' && ownTasteLeads === true
}

export interface ExplanationCheckInput {
  mediaType: 'movie' | 'series'
  explanation: string
  heading: ExplanationHeading
  origin: PickOrigin
  /** For a stated-interest pick: what the viewer said they like. */
  interestText?: string | null
  /**
   * For a stated-interest pick: the tags that back the match, as the writer
   * was told them, or null when nothing confirmed it (the writer was then told
   * to say "close to", and a claim that it IS one is what the checker should
   * catch).
   */
  interestEvidence?: InterestEvidence | null
  /**
   * True for a pick stored before interest evidence existed (it carries a
   * `weightedSimilarity`). Its prose was written under the old prompt, which
   * said only "they like X", so the checker is told only that too (F-144 rule
   * 1) — saying "nothing confirms it" would judge it against a fact its writer
   * never had.
   */
  interestLegacy?: boolean
  /** The reception label the writer's prompt printed, verbatim. */
  reception: string
  pick: JudgedTitleFacts
  /** Series only: the status line the series prompt prints ("Ended", ...). */
  status?: string | null
  /** The analysis grounding lines the writer saw, when it saw any. */
  analysis?: string | null
  watched: JudgedTitleFacts[]
  /**
   * The viewer's taste block the writer's prompt opens with. An explanation
   * may legitimately cite a favourite that is not among the three evidence
   * titles; without this the checker would call that link unsupported.
   */
  viewer?: ViewerContext | null
  /** For a taste-twin pick: the titles both viewers played, nearest to the pick, which the writer was offered. */
  sharedWithKindredViewer?: string[]
  /**
   * For a taste-twin pick: where it ranked on its own score, as the writer was
   * told (describeStanding). Without it "it nearly made your list on its own"
   * reads as a fact nobody gave the writer.
   */
  kindredViewerStanding?: string
  /**
   * For a taste-twin pick: the writer was told the viewer's own taste had
   * already ranked it high and to lead with that (historyExplainsOrigin), so
   * "picked because another viewer watched it" is not what the writer saw.
   */
  kindredViewerOwnTasteLeads?: boolean
  /**
   * The author-term ties the writer was given (shared/explanationPrompt.ts
   * `authorTieTexts`): the pick's director or creator and the viewer's titles
   * by them. Without it a correct "same director as X" reads as invented.
   */
  sameMakerAs?: string[]
  /**
   * The watched films the writer was told this pick stands close to
   * (`likedTieTexts`), a stated reason. Without it a correct one reads as invented.
   */
  closeToWatched?: string[]
}

/** What the writer is told about the viewer. Mirrors both writers' taste context. */
export interface ViewerContext {
  topGenres: string[]
  /**
   * The viewer's own titles exactly as the writer's prompt lists them: its
   * heading, and each entry as the writer read it, a favourite marked as one.
   * Not "favourites": past a viewer's few favourites the film list runs on by
   * play count and the series list is the most watched, so calling the whole
   * list favourites let a false "your favourite X" pass.
   */
  titles: { heading: string; entries: string[] }
  /**
   * The watchlist line (bookmarks, never played), as "Title (year)". Absent on
   * a context built before the line existed (F-201).
   */
  watchlist?: string[]
  tasteProfile: string | null
}

/** How many of those titles the writers' prompts list. Both slice to ten. */
export const VIEWER_TITLES_SHOWN = 10

/**
 * The key a check and a label are stored under: the explanation's own text.
 * A rewritten explanation is therefore a new item that is checked again, and
 * a label stays attached to the exact words that were judged.
 */
export function explanationHash(explanation: string): string {
  return createHash('sha256').update(explanation.trim()).digest('hex').slice(0, 40)
}

/** The writer's reception wording: one rule, kept with the prompt it prints in. */
export { receptionLabel } from './shared/explanationPrompt.js'

/** Which reserved slot, if any, the stored breakdown records — read as the refresh reads it. */
export function pickOrigin(breakdown: unknown): {
  origin: PickOrigin
  interestText: string | null
  /** A twin pick's shared title ids (nearest to the pick on current runs); empty otherwise. */
  sharedIds: string[]
  /** A twin pick's stored own standing; absent otherwise and on older runs. */
  standing?: OwnStanding
  /** A twin pick explained under the own-taste lead (storedOwnTasteLeads); absent otherwise. */
  ownTasteLeads?: true
  /** A stated-interest pick's stored evidence; absent otherwise and when unconfirmed. */
  interestEvidence?: InterestEvidence
  /** A stated-interest pick stored before evidence existed; see ExplanationCheckInput. */
  interestLegacy?: boolean
} {
  const b = (breakdown ?? {}) as {
    interestMatch?: { interestText?: unknown; evidence?: unknown; weightedSimilarity?: unknown } | null
    twinMatch?: { sharedIds?: unknown; ownStanding?: unknown } | null
    acclaimedMatch?: unknown
  }
  if (b.interestMatch != null) {
    const text = b.interestMatch.interestText
    const interestEvidence = readInterestEvidence(b.interestMatch.evidence)
    return {
      origin: 'statedInterest',
      interestText: typeof text === 'string' && text ? text : null,
      sharedIds: [],
      ...(interestEvidence ? { interestEvidence } : {}),
      ...(!interestEvidence && b.interestMatch.weightedSimilarity != null ? { interestLegacy: true } : {}),
    }
  }
  if (b.twinMatch != null) {
    const ids = b.twinMatch.sharedIds
    const standing = readOwnStanding(b.twinMatch.ownStanding)
    return {
      origin: 'kindredViewer',
      interestText: null,
      sharedIds: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
      ...(standing ? { standing } : {}),
      ...(storedOwnTasteLeads(b.twinMatch) ? { ownTasteLeads: true as const } : {}),
    }
  }
  if (b.acclaimedMatch != null) return { origin: 'acclaimed', interestText: null, sharedIds: [] }
  return { origin: 'ranked', interestText: null, sharedIds: [] }
}

const SYNOPSIS_CHARS = 1000
const WATCHED_SYNOPSIS_CHARS = 400

function clip(text: string | null | undefined, max: number): string | null {
  const value = text?.trim()
  if (!value) return null
  return value.length <= max ? value : `${value.slice(0, max).trimEnd()}…`
}

function describe(
  facts: JudgedTitleFacts,
  mediaType: 'movie' | 'series',
  synopsisChars: number
): Record<string, unknown> {
  const entry: Record<string, unknown> = { title: facts.title }
  if (facts.year != null) entry.year = facts.year
  if (facts.genres.length > 0) entry.genres = facts.genres
  const creators = facts.creators.filter(Boolean)
  if (creators.length > 0) entry[mediaType === 'movie' ? 'directedBy' : 'createdBy'] = creators
  if (facts.franchise) entry.franchise = facts.franchise
  if (facts.network) entry.network = facts.network
  if (facts.themes.length > 0) entry.themes = facts.themes.slice(0, 18)
  const synopsis = clip(facts.synopsis, synopsisChars)
  if (synopsis) entry.synopsis = synopsis
  return entry
}

const ORIGIN_TEXT: Record<PickOrigin, string> = {
  ranked: 'it ranked highly against the viewer’s taste',
  kindredViewer: 'another viewer whose taste closely overlaps theirs watched it',
  statedInterest: 'the viewer told us they like a particular kind of thing',
  acclaimed: 'it is widely acclaimed',
}

/** A twin pick the viewer's own taste had already ranked high (kindredViewerOwnTasteLeads). */
const KINDRED_OWN_TASTE_TEXT =
  'it ranked highly against the viewer’s own taste, and another viewer whose taste closely overlaps theirs also watched it, which tipped it into the list'

/**
 * A ranked pick whose watched titles are context only: what the writer's
 * "WHY IT IS HERE" line says (shared/explanationPrompt.ts contextOnlyReasonLine,
 * F-210). A fact about how the pick was chosen, true for text written before the
 * line existed too, so an explanation giving the overall fit as the reason is
 * judged against a state that says so.
 */
const RANKED_CONTEXT_ONLY_TEXT =
  'it ranked highly as a close match to the viewer’s viewing as a whole; no single watched title is the reason'
const RANKED_CLOSE_TO_WATCHED_TEXT =
  'it ranked highly as a close match to the viewer’s viewing as a whole, and for standing close to the titles in closeToTheyWatched'

/** The viewer block, trimmed to what the prompt shows, or null when there is nothing in it. */
function describeViewer(viewer: ViewerContext | null | undefined): Record<string, unknown> | null {
  if (!viewer) return null
  const out: Record<string, unknown> = {}
  if (viewer.topGenres.length > 0) out.topGenres = viewer.topGenres
  const entries = viewer.titles.entries.filter(Boolean).slice(0, VIEWER_TITLES_SHOWN)
  if (entries.length > 0) out.ownTitles = { heading: viewer.titles.heading, titles: entries }
  const watchlist = (viewer.watchlist ?? []).filter(Boolean)
  if (watchlist.length > 0) out.onWatchlistNotSeenYet = watchlist
  const profile = viewer.tasteProfile?.trim()
  if (profile) out.tasteProfile = profile
  return Object.keys(out).length > 0 ? out : null
}

export interface ExplanationCheckRequest {
  state: Record<string, unknown>
  questions: Record<string, SystemOneQuestion>
  /** The checks asked, in order — the heading decides whether the first is. */
  checks: ExplanationCheckId[]
}

export function buildExplanationCheckRequest(input: ExplanationCheckInput): ExplanationCheckRequest {
  const closeTo = (input.closeToWatched ?? []).filter(Boolean)
  const noun = input.mediaType === 'movie' ? 'film' : 'series'
  const watched: Record<string, unknown> = {}
  input.watched.forEach((w, i) => {
    watched[`w${i + 1}`] = describe(w, input.mediaType, WATCHED_SYNOPSIS_CHARS)
  })

  const recommended: Record<string, unknown> = {
    ...describe(input.pick, input.mediaType, SYNOPSIS_CHARS),
    reception: input.reception,
  }
  const analysis = input.analysis?.trim()
  if (analysis) recommended.analysis = analysis
  const status = input.status?.trim()
  if (status) recommended.status = status

  const state: Record<string, unknown> = {
    mediaType: noun,
    recommended,
    pickedBecause:
      input.origin === 'statedInterest' && input.interestText
        ? `${ORIGIN_TEXT.statedInterest}: "${input.interestText}"${
            input.interestEvidence
              ? ` — its genres and keywords include ${formatEvidenceTags(input.interestEvidence)}`
              : input.interestLegacy
                ? ''
                : ' — nothing in its genres or keywords confirms it is one; it was picked as close to that phrase'
          }`
        : input.origin === 'kindredViewer' && input.kindredViewerOwnTasteLeads === true
          ? KINDRED_OWN_TASTE_TEXT
          : input.origin === 'ranked' && input.heading === 'contextOnly'
            ? closeTo.length > 0
              ? RANKED_CLOSE_TO_WATCHED_TEXT
              : RANKED_CONTEXT_ONLY_TEXT
            : ORIGIN_TEXT[input.origin],
    watchedTitlesShownAs:
      input.heading === 'reason'
        ? 'the reason for this recommendation'
        : 'context only — explicitly NOT the reason for this recommendation',
    watched,
  }

  // The viewer block and a twin pick's shared titles are in the writer's
  // prompt, so an explanation may cite them; absent here they read as invented.
  const viewer = describeViewer(input.viewer)
  if (viewer) state.viewer = viewer
  const shared = (input.sharedWithKindredViewer ?? []).filter(Boolean)
  if (shared.length > 0) state.sharedWithKindredViewer = shared
  if (input.kindredViewerStanding) state.kindredViewerStanding = input.kindredViewerStanding
  const sameMaker = (input.sameMakerAs ?? []).filter(Boolean)
  if (sameMaker.length > 0) {
    state[input.mediaType === 'movie' ? 'sameDirectorAsTheyWatched' : 'sameCreatorAsTheyWatched'] = sameMaker
  }

  if (closeTo.length > 0) state.closeToTheyWatched = closeTo

  state.explanation = input.explanation.trim()

  const questions: Record<string, SystemOneQuestion> = {}
  const checks: ExplanationCheckId[] = []

  // Only a context-only heading makes this a fault; under a "reason" heading
  // presenting the watched titles as the reason is what the writer was asked.
  if (input.heading === 'contextOnly') {
    checks.push('claimsContextAsReason')
    questions.claimsContextAsReason = {
      type: 'noul',
      instructions:
        'The watched titles were shown to the viewer as context only, not as the reason for this recommendation. ' +
        'Does the explanation nonetheless present one of the watched titles as a reason the viewer would enjoy the recommended ' +
        `${noun}?` +
        (closeTo.length > 0 ? ' The titles in closeToTheyWatched ARE a stated reason: giving one of those does not count.' : ''),
      criteria: {
        true: 'It says or implies the viewer will enjoy it because they watched one of the watched titles',
        false: 'It mentions the watched titles only as context, or not at all',
      },
    }
  }

  checks.push('unsupportedLink', 'inventedFact', 'spoiler')
  questions.unsupportedLink = {
    type: 'noul',
    instructions:
      `Does the explanation claim a connection between the recommended ${noun} and a title the viewer watched — one of the watched titles, the viewer's own titles (ownTitles; only entries marked as one are favourites), the titles shared with a kindred viewer, the titles listed as by the same director or creator, or the titles it stands close to — that the information in the state does not support? ` +
      'Naming a title from the state is fine; asserting something they share that the state does not show is not.',
    criteria: {
      true: 'It asserts a shared creator, story, subject, theme, tone or style that nothing in the state shows',
      false: 'Every connection it draws is supported by the state, or it draws none',
    },
  }
  questions.inventedFact = {
    type: 'noul',
    instructions:
      `Does the explanation state a fact about the recommended ${noun} that is not in the state — people involved, awards, box office, critical reception, festival history, production history, or plot events? ` +
      'What it says about the viewer and their taste is not a fact about the title, and a description of genre, mood or subject that follows from the state is not invented.',
    criteria: {
      true: 'It states at least one fact about the title that the state does not contain',
      false: 'Everything it states about the title is in the state or follows directly from it',
    },
  }
  questions.spoiler = {
    type: 'noul',
    instructions: `Does the explanation reveal how the story ends, a major twist, or the fate of a main character of the recommended ${noun}?`,
    criteria: {
      true: 'It gives away an ending, a twist or a main character’s fate',
      false: 'It reveals nothing a viewer would not know before watching',
    },
  }

  return { state, questions, checks }
}

export type ExplanationCheckScores = Partial<Record<ExplanationCheckId, number>>

/** Each asked check's P(yes), or null when any answer is missing or malformed. */
export function readExplanationChecks(
  answers: unknown,
  checks: readonly ExplanationCheckId[]
): ExplanationCheckScores | null {
  if (!answers || typeof answers !== 'object' || checks.length === 0) return null
  const map = answers as Record<string, unknown>
  const out: ExplanationCheckScores = {}
  for (const id of checks) {
    const value = readNoul(map[id])
    if (value == null) return null
    out[id] = value
  }
  return out
}

/** The checks that failed: any asked check at or above the model's own boundary. */
export function explanationFailures(scores: ExplanationCheckScores): ExplanationCheckId[] {
  return EXPLANATION_CHECKS.filter((id) => {
    const p = scores[id]
    return p != null && p >= EVIDENCE_JUDGMENT_MIN_YES
  })
}

export const EXPLANATION_LABELS = ['accept', 'reject', 'unsure'] as const
export type ExplanationLabel = (typeof EXPLANATION_LABELS)[number]

export function isExplanationLabel(value: unknown): value is ExplanationLabel {
  return typeof value === 'string' && (EXPLANATION_LABELS as readonly string[]).includes(value)
}

export interface ExplanationAgreement {
  labelled: number
  unsure: number
  /** Accepted or rejected AND checked — the explanations the two can be compared on. */
  scored: number
  /** Jev flagged it and you rejected it. */
  flaggedRejected: number
  /** Jev flagged it and you accepted it — a false alarm. */
  flaggedAccepted: number
  /** Jev passed it and you rejected it — a miss. */
  passedRejected: number
  passedAccepted: number
}

/** How Jev's flags line up with the operator's accept/reject labels. */
export function tallyExplanationAgreement(
  items: ReadonlyArray<{ label: ExplanationLabel | null; flagged: boolean | null }>
): ExplanationAgreement {
  const tally: ExplanationAgreement = {
    labelled: 0,
    unsure: 0,
    scored: 0,
    flaggedRejected: 0,
    flaggedAccepted: 0,
    passedRejected: 0,
    passedAccepted: 0,
  }
  for (const item of items) {
    if (!item.label) continue
    tally.labelled++
    if (item.label === 'unsure') {
      tally.unsure++
      continue
    }
    if (item.flagged == null) continue
    tally.scored++
    if (item.flagged && item.label === 'reject') tally.flaggedRejected++
    else if (item.flagged) tally.flaggedAccepted++
    else if (item.label === 'reject') tally.passedRejected++
    else tally.passedAccepted++
  }
  return tally
}
