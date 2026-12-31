import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminT } from '@/i18n/englishOnly'
import { useNavigate } from 'react-router-dom'
import {
  Avatar,
  Box,
  Typography,
  Paper,
  Chip,
  Divider,
  LinearProgress,
  Tooltip,
  Collapse,
  IconButton,
  CircularProgress,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import TrendingUpIcon from '@mui/icons-material/TrendingUp'
import HubOutlinedIcon from '@mui/icons-material/HubOutlined'
import ThumbUpIcon from '@mui/icons-material/ThumbUp'
import ShuffleIcon from '@mui/icons-material/Shuffle'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import QueryStatsIcon from '@mui/icons-material/QueryStats'
import GroupsIcon from '@mui/icons-material/Groups'
import EditNoteIcon from '@mui/icons-material/EditNote'
import RefreshIcon from '@mui/icons-material/Refresh'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'
import MovieFilterIcon from '@mui/icons-material/MovieFilter'
import { getProxiedImageUrl, FALLBACK_POSTER_URL } from '@aperture/ui'
import { insightsHaveDetail } from '../helpers'
import { buildClosestRow, twinMarking } from '../closestRow'
import { readInterestPick } from '../interestPick'
import { formatRating, qualityCaption } from '../qualityCaption'
import { matchSteps, namedTieTitles } from '../matchSteps'
import type { RecommendationInsights, MediaType } from '../types'
import { HelpHint } from '@/components/HelpHint'

interface MovieInsightsProps {
  insights: RecommendationInsights
  mediaType?: MediaType
  /** Show an evidence item without routing (set when this sits inside a dialog). */
  onOpenMedia?: (mediaType: MediaType, id: string) => void
  /**
   * Rewrite this pick's explanation (one paid model call); resolves to an
   * error sentence or null. Absent hides the button — the page passes it to
   * admins only.
   */
  onRefreshExplanation?: () => Promise<string | null>
}

interface ScoreMeter {
  id: string
  icon: ReactElement
  label: string
  tooltip: string
  value: number | null
  /** Bar fill, which is not always the value — see noveltyFill. */
  fill: number
  color: 'info' | 'success' | 'warning'
  /**
   * The one-line qualifier under the bar: what share of the match this
   * component carried, and for Discovery the band its number lives in.
   *
   * Absent rather than empty when the run recorded no weights, because a
   * missing weight is "not stated", never a default — see blendWeightShares.
   */
  caption?: string
  /**
   * A line under the caption that needs attention: Quality uses it when the
   * stored score was computed from a rating the title no longer has.
   */
  note?: string
}

/**
 * The three components of the match, as labelled bars.
 *
 * One definition rendered in two places: the body rail of an expandable panel,
 * and the header of a flat one. The tooltips travel with it — they used to
 * live only in the body, so the variant with no body had no way to find out
 * what "Discovery" measured.
 */
function ScoreMeters({
  meters,
  format,
}: {
  meters: ScoreMeter[]
  format: (value: number | null) => string
}) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(9rem, 1fr))',
        columnGap: 2,
        rowGap: 1.25,
      }}
    >
      {meters.map(({ id, icon, label, tooltip, value, fill, color, caption, note }) => (
        <Tooltip key={id} title={tooltip} arrow>
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
              <Box sx={{ display: 'flex', color: `${color}.main` }}>{icon}</Box>
              <Typography variant="caption" sx={{ flex: 1 }} noWrap>
                {label}
              </Typography>
              <Typography variant="body2" fontWeight={700} color={`${color}.main`}>
                {format(value)}
              </Typography>
            </Box>
            {/* Discovery fills against the band its curve can occupy rather
                than 0-100 — see noveltyFill. The number above stays the real
                value, so the arithmetic below still adds up. */}
            <LinearProgress
              variant="determinate"
              value={fill}
              sx={{
                height: 4,
                borderRadius: 1,
                bgcolor: 'surface.fill',
                '& .MuiLinearProgress-bar': { bgcolor: `${color}.main` },
              }}
            />
            {/* Deliberately not in the header's one-line summary, which has no
                bars and no room — a weight without the thing it weighs is
                noise. This component is the one both rails share, so wherever
                a bar is drawn its multiplier is drawn with it. */}
            {caption && (
              <Typography
                variant="caption"
                color="text.secondary"
                display="block"
                sx={{ mt: 0.25, fontSize: '0.65rem', lineHeight: 1.4 }}
              >
                {caption}
              </Typography>
            )}
            {note && (
              <Typography
                variant="caption"
                color="warning.main"
                display="block"
                sx={{ mt: 0.25, fontSize: '0.65rem', lineHeight: 1.4 }}
              >
                {note}
              </Typography>
            )}
          </Box>
        </Tooltip>
      ))}
    </Box>
  )
}

/**
 * The lines under the meters: how the three become the match, how much this
 * pick varies from the rest of the list, and how its genres sit against the
 * reader's. Everything here is one caption tall and none of it is a score.
 */
function MatchNotes({
  basePct,
  preferenceDeltaPct,
  authorDeltaPct,
  authorMatch,
  likedDeltaPct,
  likedMatch,
  isSeries,
  matchPct,
  diversity,
  enjoyedCount,
  newCount,
  weightPct,
}: {
  basePct: number | null
  preferenceDeltaPct: number
  authorDeltaPct: number
  authorMatch: RecommendationInsights['authorMatch']
  likedDeltaPct: number
  likedMatch: RecommendationInsights['likedMatch']
  isSeries: boolean
  matchPct: number
  diversity: number | null
  enjoyedCount: number
  newCount: number
  /** `novelty` null: the run gave it no weight, so it is not part of the blend. */
  weightPct: { similarity: number; novelty: number | null; rating: number } | null
}) {
  const { t, i18n } = useTranslation()
  // One line per person, titles joined the way the reader's language joins a
  // list, then "and N more" for the ones the server counted but did not send.
  const listFormat = new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
  const tieLines = (authorMatch?.people ?? []).map((person) => {
    const { named, more } = namedTieTitles(person.titles, person.liked)
    const items = more > 0 ? [...named, t('mediaDetail.insights.authorTieMore', { count: more })] : named
    return {
      name: person.name,
      text: t(isSeries ? 'mediaDetail.insights.authorTieSeries' : 'mediaDetail.insights.authorTieMovie', {
        name: person.name,
        titles: listFormat.format(items),
      }),
    }
  })

  const likedTies = namedTieTitles(likedMatch?.titles ?? [], likedMatch?.count ?? 0)
  const likedLine =
    likedTies.named.length > 0
      ? t('mediaDetail.insights.likedTie', {
          titles: listFormat.format(
            likedTies.more > 0
              ? [...likedTies.named, t('mediaDetail.insights.authorTieMore', { count: likedTies.more })]
              : likedTies.named
          ),
        })
      : null

  return (
    <Box
      sx={{
        pt: 1.25,
        borderTop: '1px solid',
        borderColor: 'divider',
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
      }}
    >
      {/* How those three become the match.
          Shown only when the run stored the pre-preference blend, i.e. from
          migration 0141 on. Older runs kept neither that nor the similarity
          value the blend consumed, and neither is recoverable — so rather than
          imply an arithmetic it cannot show, the panel omits this line. */}
      {basePct != null && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 0.75 }}>
          <Typography variant="caption" color="text.secondary">
            {weightPct
              ? weightPct.novelty == null
                ? t('mediaDetail.insights.blendedScoreWeightedNoNovelty', {
                    similarity: weightPct.similarity,
                    rating: weightPct.rating,
                  })
                : t('mediaDetail.insights.blendedScoreWeighted', {
                    similarity: weightPct.similarity,
                    novelty: weightPct.novelty,
                    rating: weightPct.rating,
                  })
              : t('mediaDetail.insights.blendedScore')}
          </Typography>
          <Typography variant="caption" fontWeight={700}>
            {basePct}%
          </Typography>
          {preferenceDeltaPct !== 0 && (
            <>
              <Typography variant="caption" color="text.secondary">
                {preferenceDeltaPct > 0
                  ? t('mediaDetail.insights.preferenceLift')
                  : t('mediaDetail.insights.preferenceDrop')}
              </Typography>
              <Typography
                variant="caption"
                fontWeight={700}
                color={preferenceDeltaPct > 0 ? 'success.main' : 'error.main'}
              >
                {preferenceDeltaPct > 0 ? '+' : '−'}
                {Math.abs(preferenceDeltaPct)}%
              </Typography>
            </>
          )}
          {authorDeltaPct > 0 && (
            <>
              <Typography variant="caption" color="text.secondary">
                {t(
                  tieLines.length > 0
                    ? isSeries
                      ? 'mediaDetail.insights.authorLiftSeries'
                      : 'mediaDetail.insights.authorLiftMovie'
                    : // The lift stands (it is part of the stored score), but a
                      // refresh found the tie no longer holds: say only that
                      // there was one, never that they keep watching them.
                      isSeries
                      ? 'mediaDetail.insights.authorLiftEarlierSeries'
                      : 'mediaDetail.insights.authorLiftEarlierMovie'
                )}
              </Typography>
              <Typography variant="caption" fontWeight={700} color="success.main">
                +{authorDeltaPct}%
              </Typography>
            </>
          )}
          {likedDeltaPct > 0 && (
            <>
              <Typography variant="caption" color="text.secondary">
                {t('mediaDetail.insights.likedLift')}
              </Typography>
              <Typography variant="caption" fontWeight={700} color="success.main">
                +{likedDeltaPct}%
              </Typography>
            </>
          )}
          <Typography variant="caption" color="text.secondary">
            {t('mediaDetail.insights.givesMatch')}
          </Typography>
          <Typography variant="caption" fontWeight={700} color="primary.main">
            {matchPct}%
          </Typography>
        </Box>
      )}

      {/* Who made it, when that is part of why: the author term (F-202). Its
          own line rather than a tooltip, because naming the titles is the
          whole point — "same director" alone asks to be taken on trust. */}
      {tieLines.map((line) => (
        <Box key={line.name} sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75 }}>
          <MovieFilterIcon sx={{ color: 'success.main', fontSize: 16, alignSelf: 'center' }} />
          <Typography variant="caption" color="text.secondary">
            {line.text}
          </Typography>
        </Box>
      ))}

      {/* The liked films it stands close to (F-236), named for the same reason. */}
      {likedLine && (
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75 }}>
          <FavoriteBorderIcon sx={{ color: 'success.main', fontSize: 16, alignSelf: 'center' }} />
          <Typography variant="caption" color="text.secondary">
            {likedLine}
          </Typography>
        </Box>
      )}

      {/* Variety — a property of the LIST, not of the match. It measures how
          much this pick differs from what was already chosen, and is blended
          into the selection ordering rather than into the score above. It is
          below the rule and outside the meter grid for that reason; rendering
          it as a fourth component of "How We Calculated Your Match" claimed it
          was one. The explainer stays on screen rather than moving into a
          tooltip, because that sentence is the whole of the distinction. */}
      {diversity != null && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 0.75 }}>
          <ShuffleIcon sx={{ color: 'secondary.main', fontSize: 16 }} />
          <Typography variant="caption" color="text.secondary">
            {t('mediaDetail.insights.varietyHeading')}
          </Typography>
          <Typography variant="caption" fontWeight={700} color="secondary.main">
            {Math.round(diversity * 100)}%
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t('mediaDetail.insights.varietyExplainer')}
          </Typography>
        </Box>
      )}

      {/* Genre Analysis — the count only. The genres themselves are chips on
          the title's own genre row at the top of the page, styled there with
          this same enjoyed/new distinction. */}
      {enjoyedCount + newCount > 0 && (
        <Typography variant="caption" color="text.secondary">
          {enjoyedCount > 0 && (
            <Box component="span" sx={{ color: 'success.main', fontWeight: 600 }}>
              {t('mediaDetail.insights.genresEnjoy', { count: enjoyedCount })}
            </Box>
          )}
          {enjoyedCount > 0 && newCount > 0 && ' • '}
          {newCount > 0 && (
            <Box component="span" sx={{ color: 'info.main', fontWeight: 600 }}>
              {t('mediaDetail.insights.genresNew', { count: newCount })}
            </Box>
          )}
        </Typography>
      )}
    </Box>
  )
}

export function MovieInsights({ insights, mediaType = 'movie', onOpenMedia, onRefreshExplanation }: MovieInsightsProps) {
  const { t, i18n } = useTranslation()
  const adminT = useAdminT()
  const navigate = useNavigate()
  const theme = useTheme()
  // State for the per-pick "rewrite explanation" button, declared before the
  // early return below like every other hook here.
  const [rewriting, setRewriting] = useState(false)
  const [rewriteError, setRewriteError] = useState<string | null>(null)

  // One of the run's picks, as opposed to a title the run merely scored. This
  // used to be a second condition on the early return below, so the panel could
  // only ever explain a dozen films per user — everything else was scored,
  // discarded before it reached the database, and reported as never considered.
  // A pick opens expanded, because its prose explanation is the point of the
  // panel and a collapsed one would read as though there were nothing inside.
  // A merely-scored title opens collapsed: it is not a recommendation, so it
  // should not take a screen by default. Neither is a dead end any more — the
  // header carries all three component scores, so the collapsed panel already
  // says everything the meters below say.
  const isPick = insights.isSelected === true
  const [insightsExpanded, setInsightsExpanded] = useState(isPick)

  // Whether there is a body worth opening. Without one the panel was a chevron
  // over a copy of its own header: the same three percentages, again, with a
  // genre count for company. It renders flat instead — meters and all — and
  // the page puts it in a column rather than across the whole width. See
  // insightsHaveDetail.
  const collapsible = insightsHaveDetail(insights)

  if (!insights.isRecommended) {
    return null
  }

  const isSeriesView = mediaType === 'series'
  const similarityTooltip = isSeriesView
    ? t('mediaDetail.insights.subtitleSeries')
    : t('mediaDetail.insights.subtitleMovie')
  const matchPct = Math.round((insights.scores?.final || 0) * 100)

  // The value the score blend actually consumed — the raw cosine rescaled
  // against the run's own candidate pool.
  //
  // Showing the raw cosine here was the bug: embeddings of one library sit in a
  // cone a few points wide, so a strong match reads as a middling percentage,
  // and worse, it is not the number `final` is made from. The panel showed
  // 78 / 72 / 85 under a headline of 90, which no weighted average of those
  // three can produce. Falls back to the raw value for runs written before
  // migration 0141 stored it, which at least keeps the card populated.
  const tasteMatch = insights.scores?.normalizedSimilarity ?? insights.scores?.similarity ?? null

  // Present only from 0141 on. Its absence is what hides the arithmetic line
  // rather than showing one that cannot be checked.
  //
  // The delta is derived from the two ROUNDED percentages, not rounded
  // separately from the underlying floats. Rounding each of three numbers
  // independently lets them disagree by a point — 0.824 and 0.897 render as 82
  // and 90 while their difference renders as 7 — and a line that visibly fails
  // to add up is worse than no line, since the whole purpose of it is that the
  // reader can check the arithmetic.
  // The author step (F-202) and the liked-films step (F-236) sit between the
  // preferences and the match; all come from one pure rule so the printed line
  // adds up.
  const { basePct, preferenceDeltaPct, authorDeltaPct, likedDeltaPct } = matchSteps({
    final: insights.scores?.final,
    base: insights.scores?.base,
    authorLift: insights.authorMatch?.lift,
    likedLift: insights.likedMatch?.lift,
  })

  // Novelty's response curve floors well above zero (it is a peaked function,
  // not a fraction), so its bar is filled against the range it can occupy. The
  // scale comes from the API, which reads core's own constants — the web app
  // never imports @aperture/core, and hardcoding them here would let the bar
  // drift the first time the curve is retuned.
  // The three multipliers, as percentages. Without them the panel asks the
  // reader to accept that 75 / 76 / 28 makes 63 — which it does, at 50/25/25,
  // but nothing on the page said so and the obvious reading (an average) gives
  // 60, so a correct panel looked broken. Null for runs predating migration
  // 0147, where the honest move is to say nothing rather than to assume the
  // current config applied: weights are per user and an admin can move them.
  // These are the EFFECTIVE shares -- each configured weight after the
  // spread correction in effectiveBlendWeights -- because they are what
  // multiplies the three component scores to produce the match below, and a
  // panel whose printed numbers do not reproduce its own headline is the fault
  // migration 0147 exists to answer.
  //
  // They therefore do NOT equal the admin card's sliders, and cannot: the
  // novelty gain is derived per run from this user's own candidate pool, which
  // global config knows nothing about. The caption says "of this match" rather
  // than "of the blend" for exactly that reason -- it is a property of this
  // calculation, not a setting, and naming it as one invited a comparison that
  // can never balance.
  //
  // A run whose blend gave novelty no part (movies since F-205) scored nothing
  // on it, so Discovery is left out of the meters and the blend line: a bar
  // beside "0% of this match" reads as part of why the title is here. The API
  // decides it with the explanation writer's rule; absent keeps the old panel.
  const noveltyCounted = insights.noveltyCounted !== false
  const weightPct = insights.scoreWeights
    ? {
        similarity: Math.round(insights.scoreWeights.similarity * 100),
        novelty: noveltyCounted ? Math.round(insights.scoreWeights.novelty * 100) : null,
        rating: Math.round(insights.scoreWeights.rating * 100),
      }
    : null

  const noveltyScale = insights.scoreScales?.novelty
  const noveltyFill =
    insights.scores?.novelty != null && noveltyScale && noveltyScale.max > noveltyScale.min
      ? Math.min(
          100,
          Math.max(
            0,
            ((insights.scores.novelty - noveltyScale.min) /
              (noveltyScale.max - noveltyScale.min)) *
              100
          )
        )
      : (insights.scores?.novelty ?? 0) * 100

  // A band is only worth stating when it is NARROWER than the full range. The
  // curve used to floor at 47% and cap at 84%, which a reader could not guess
  // and the caption had to spell out; it now spans all of [0,1], where the
  // same caption would read "scale 0-100%" and the tooltip would promise that
  // the score "always sits between 0% and 100%". Both are noise, so both go.
  // Kept as a check rather than deleted outright because the scale rides in
  // from core's constants and a future retune could narrow it again.
  const noveltyBand =
    noveltyScale && (noveltyScale.min > 0.001 || noveltyScale.max < 0.999) ? noveltyScale : null

  // Quality says which rating it is: the stored score is what the title's
  // rating gave when the run scored it, which is not always the headline at
  // the top of the page. The server decides which (qualityBasis); the panel
  // only words it (qualityCaption.ts).
  const qualityText = qualityCaption(insights.qualityBasis)
  const qualityFrom = qualityText.from
    ? t(`mediaDetail.insights.${qualityText.from.key}`, qualityText.from.values)
    : null
  const qualityNote = qualityText.note
    ? t(`mediaDetail.insights.${qualityText.note.key}`, qualityText.note.values)
    : undefined
  // The curve's worked examples come from the server; an older API sends
  // none, and the tooltip then says what Quality is without them.
  const ratingExamples = insights.scoreScales?.rating ?? []
  const qualityTooltip = [
    t('mediaDetail.insights.tooltipQuality'),
    ratingExamples.length > 0
      ? t('mediaDetail.insights.tooltipQualityScale', {
          examples: ratingExamples
            .map(({ rating, score }) =>
              t('mediaDetail.insights.ratingScoreExample', {
                rating: formatRating(rating),
                pct: Math.round(score * 100),
              })
            )
            .join(', '),
        })
      : null,
  ]
    .filter(Boolean)
    .join(' ')

  const discoveryTooltip = noveltyBand
    ? t('mediaDetail.insights.tooltipDiscoveryRanged', {
        min: Math.round(noveltyBand.min * 100),
        max: Math.round(noveltyBand.max * 100),
      })
    : t('mediaDetail.insights.tooltipDiscovery')

  // Present only when a reserved taste-twin slot put this title in the list
  // (recommender/shared/twinSlots.ts). The server strips the donor's id before
  // it gets here; who the twin is arrives separately as `twinDonor`, and only
  // when they are one of the reader's connections. Otherwise the line says
  // "someone".
  const fromTasteTwin =
    typeof insights.scoreBreakdown?.twinMatch === 'object' &&
    insights.scoreBreakdown.twinMatch !== null

  // Same for a stated interest. Both are *reserved slot* picks, which is the
  // distinction the evidence carousel below has to respect: a slot filler was
  // chosen by something other than the ranking, so labelling the similarity
  // lookup "why we think you'll like this" states a cause that isn't one.
  const fromInterest =
    typeof insights.scoreBreakdown?.interestMatch === 'object' &&
    insights.scoreBreakdown.interestMatch !== null
  // What the banner says about it: the interest, and the tags that back it.
  const interestPick = readInterestPick(insights.scoreBreakdown)

  // And an acclaimed slot. Same rule: the ranking is precisely what did not
  // choose this title, so the similarity lookup below must not be labelled as
  // the reason it is here.
  const fromAcclaimed =
    typeof insights.scoreBreakdown?.acclaimedMatch === 'object' &&
    insights.scoreBreakdown.acclaimedMatch !== null
  // Except a twin pick the viewer's own score had already placed inside or
  // just outside the list and explained that way (decided server-side,
  // `twinLedByOwnTaste`): its explanation leads with the viewer's own viewing
  // (core historyExplainsPick, F-203), so its carousel may be the reason,
  // under the same distance floor as a ranked pick.
  const twinLedByOwnTaste =
    fromTasteTwin && !fromInterest && !fromAcclaimed && insights.twinLedByOwnTaste === true
  const fromReservedSlot = (fromTasteTwin && !twinLedByOwnTaste) || fromInterest || fromAcclaimed

  // The second reason the same carousel can stop being a reason, and it applies
  // to ranked picks too. storeEvidence keeps the three nearest titles in this
  // viewer's history with no distance floor, so a history holding nothing near
  // the pick still yields three rows -- which is how Metropolis came to be
  // explained by Das Boot at 0.67. The server decides (evidenceSupportsCause,
  // core recommender/evidenceStrength.ts): an optional decision model's stored
  // verdict when there is one, else a raw cosine bar tied to the embedding
  // model -- and this bundle never imports @aperture/core. Despite the name,
  // `false` can therefore mean "close, but not a real connection".
  //
  // `undefined` is a run from before the field existed and deliberately reads
  // as permitted: `=== false` rather than `!`, so an older pick keeps the
  // heading it shipped with instead of every historic run being demoted at
  // once.
  const evidenceIsTooFar = insights.evidenceSupportsCause === false

  // Either route lands on the same non-causal heading: the carousel is still
  // shown, still ordered, still labelled with its distances -- it just stops
  // claiming to be the cause.
  const evidenceIsNotTheReason = fromReservedSlot || evidenceIsTooFar

  // Empty unless a twin slot placed this title *and* its run stored the shared
  // titles nearest the pick. Older runs stored the rarest ones instead, which
  // the server drops rather than show.
  const twinShared = insights.twinShared ?? []
  const twinDonor = insights.twinDonor

  // One pick's explanation, rewritten on demand. Only a selected pick has one.
  const canRewrite = Boolean(onRefreshExplanation) && insights.isSelected === true
  const rewriteExplanation = async () => {
    if (!onRefreshExplanation || rewriting) return
    setRewriting(true)
    setRewriteError(null)
    const error = await onRefreshExplanation()
    setRewriteError(error)
    setRewriting(false)
  }

  // The evidence and a twin pick's shared titles (both viewers played them,
  // nearest the pick) as ONE row, closest first, the twin's marked. They were
  // two rows that contradicted each other — see closestRow.ts.
  const closestRow = buildClosestRow({
    evidence: (insights.evidence ?? []).flatMap((ev) => {
      const item = ev.similar_movie || ev.similar_series
      return item
        ? [{ id: ev.id, similarity: ev.similarity, evidence_type: ev.evidence_type, item }]
        : []
    }),
    twinShared,
  })
  // Badges when only some titles are the twin's; one caption when all are,
  // since a badge on every poster says nothing the caption does not.
  const marking = twinMarking(closestRow)
  const twinName = twinDonor ? { name: twinDonor.name } : undefined
  const twinCaption =
    marking === 'all'
      ? twinDonor
        ? isSeriesView
          ? t('mediaDetail.insights.closestAllTwinConnectionSeries', twinName)
          : t('mediaDetail.insights.closestAllTwinConnectionMovie', twinName)
        : isSeriesView
          ? t('mediaDetail.insights.closestAllTwinSeries')
          : t('mediaDetail.insights.closestAllTwinMovie')
      : twinDonor
        ? isSeriesView
          ? t('mediaDetail.insights.closestWithTwinConnectionSeries', twinName)
          : t('mediaDetail.insights.closestWithTwinConnectionMovie', twinName)
        : isSeriesView
          ? t('mediaDetail.insights.closestWithTwinSeries')
          : t('mediaDetail.insights.closestWithTwinMovie')
  const twinMarkLabel = twinDonor
    ? t('mediaDetail.insights.twinMarkConnection', { name: twinDonor.name })
    : t('mediaDetail.insights.twinMark')

  // The two lists partition the title's genres exactly (both routes filter the
  // same DB column against the viewer's top genres), so these counts always add
  // up to the number of chips rendered in the hero.
  const enjoyedCount = insights.genreAnalysis?.matchingGenres.length ?? 0
  const newCount = insights.genreAnalysis?.newGenres.length ?? 0

  const openItem = (id: string) =>
    onOpenMedia
      ? onOpenMedia(mediaType, id)
      : navigate(`/${mediaType === 'movie' ? 'movies' : 'series'}/${id}`)

  // The three components of the match, built once and rendered twice: as a
  // one-line summary in the header, and as meters in the body. Three `h4`
  // percentages in three padded cards used to cost 154px of page to say what
  // fits in the header of a collapsed panel.
  const allScoreMeters: ScoreMeter[] = [
    {
      id: 'taste',
      icon: <TrendingUpIcon sx={{ fontSize: 16 }} />,
      label: t('mediaDetail.insights.tasteMatch'),
      tooltip: similarityTooltip,
      value: tasteMatch,
      fill: (tasteMatch ?? 0) * 100,
      color: 'info',
      caption: weightPct
        ? t('mediaDetail.insights.weightShare', { pct: weightPct.similarity })
        : undefined,
    },
    {
      id: 'discovery',
      icon: <HubOutlinedIcon sx={{ fontSize: 16 }} />,
      label: t('mediaDetail.insights.discovery'),
      tooltip: discoveryTooltip,
      value: insights.scores?.novelty ?? null,
      fill: noveltyFill,
      color: 'success',
// Carries its weight, and its range too whenever that range is narrower
      // than the bar it is drawn in (see noveltyBand). The curve is peaked, so
      // a band is a real constraint on what this number can read — but only
      // worth saying when there is one.
      caption:
        [
          weightPct?.novelty != null
            ? t('mediaDetail.insights.weightShare', { pct: weightPct.novelty })
            : null,
          noveltyBand
            ? t('mediaDetail.insights.scaleRange', {
                min: Math.round(noveltyBand.min * 100),
                max: Math.round(noveltyBand.max * 100),
              })
            : null,
        ]
          .filter(Boolean)
          .join(' · ') || undefined,
    },
    {
      id: 'quality',
      icon: <ThumbUpIcon sx={{ fontSize: 16 }} />,
      label: t('mediaDetail.insights.quality'),
      tooltip: qualityTooltip,
      value: insights.scores?.rating ?? null,
      fill: (insights.scores?.rating ?? 0) * 100,
      color: 'warning',
      caption:
        [qualityFrom, weightPct ? t('mediaDetail.insights.weightShare', { pct: weightPct.rating }) : null]
          .filter(Boolean)
          .join(' · ') || undefined,
      note: qualityNote,
    },
  ]
  const scoreMeters = allScoreMeters.filter((meter) => meter.id !== 'discovery' || noveltyCounted)

  const formatScore = (value: number | null) =>
    value != null ? `${Math.round(value * 100)}%` : t('mediaDetail.insights.na')

  return (
    // Padding only for the full-width form. The flat one sits inside the
    // detail page's left column, which supplies both margin and gutter.
    <Box sx={collapsible ? { mt: 4, px: { xs: 0, sm: 3 } } : undefined}>
      <Paper
        data-tour="title-insights"
        sx={{
          borderRadius: 3,
          overflow: 'hidden',
          // A scored-but-not-picked title gets the same numbers without the
          // recommendation styling, so the page can't be misread as claiming
          // the recommender chose it.
          background: isPick
            ? `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.1)} 0%, ${alpha(theme.palette.secondary.main, 0.1)} 100%)`
            : 'transparent',
          border: '1px solid',
          borderColor: isPick ? 'primary.main' : 'divider',
        }}
      >
        {/* Header. Carries the whole score story, so the panel says something
            while collapsed and the body below is elaboration rather than the
            only place the numbers exist — and so that a panel with no body
            loses nothing by not having one. */}
        <Box
          sx={{
            p: 2,
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            ...(collapsible
              ? { cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }
              : null),
          }}
          onClick={collapsible ? () => setInsightsExpanded(!insightsExpanded) : undefined}
        >
          <Box
            sx={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              columnGap: 2,
              rowGap: 1,
            }}
          >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flex: '1 1 16rem', minWidth: 0 }}>
            <Box
              sx={{
                width: 48,
                height: 48,
                borderRadius: 2,
                background: isPick
                  ? theme.palette.gradient.primaryToSecondary
                  : alpha(theme.palette.text.primary, 0.08),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {isPick ? (
                <AutoAwesomeIcon sx={{ color: 'white', fontSize: 28 }} />
              ) : (
                <QueryStatsIcon sx={{ color: 'text.secondary', fontSize: 28 }} />
              )}
            </Box>
            <Box>
              <Typography variant="h6" fontWeight={700} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                {isPick
                  ? t('mediaDetail.insights.recommendedForYou')
                  : t('mediaDetail.insights.consideredForYou')}
                <HelpHint doc="recommendations" anchor="understanding-a-pick-in-depth" />
                {insights.rank != null && (
                  <Chip
                    label={`#${insights.rank}`}
                    size="small"
                    sx={{
                      bgcolor: isPick ? 'primary.main' : 'action.selected',
                      color: isPick ? 'white' : 'text.primary',
                      fontWeight: 700,
                      height: 22,
                    }}
                  />
                )}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {/* A rank means nothing without the size of the field it was
                    ranked in, so the two are never shown apart. */}
                {!isPick && insights.totalCandidates
                  ? t('mediaDetail.insights.consideredSubtitle', {
                      pct: matchPct,
                      total: insights.totalCandidates.toLocaleString(i18n.language),
                    })
                  : t('mediaDetail.insights.matchSubtitle', { pct: matchPct })}
              </Typography>
            </Box>
          </Box>

            {/* The three component scores. Bars when this is all there is,
                bare numbers when a body below repeats them with bars anyway.
                Either way it wraps under the title on a narrow container
                rather than at a breakpoint, because this panel also renders
                inside MediaDetailModal. */}
            {collapsible ? (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, rowGap: 0.5 }}>
                {scoreMeters.map(({ id, label, value, color }) => (
                  <Box key={id} sx={{ display: 'flex', alignItems: 'baseline', gap: 0.5 }}>
                    <Typography variant="caption" color="text.secondary">
                      {label}
                    </Typography>
                    <Typography variant="body2" fontWeight={700} color={`${color}.main`}>
                      {formatScore(value)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            ) : (
              <Box sx={{ flex: '1 1 20rem', minWidth: 0 }}>
                <ScoreMeters meters={scoreMeters} format={formatScore} />
              </Box>
            )}
          </Box>
          {collapsible && (
            <IconButton>
              {insightsExpanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            </IconButton>
          )}
        </Box>

        {!collapsible && (
          <Box sx={{ px: 2, pb: 2 }}>
            <MatchNotes
              basePct={basePct}
              preferenceDeltaPct={preferenceDeltaPct}
              authorDeltaPct={authorDeltaPct}
              authorMatch={insights.authorMatch}
              likedDeltaPct={likedDeltaPct}
              likedMatch={insights.likedMatch}
              isSeries={isSeriesView}
              matchPct={matchPct}
              diversity={insights.scores?.diversity ?? null}
              enjoyedCount={enjoyedCount}
              newCount={newCount}
              weightPct={weightPct}
            />
          </Box>
        )}

        <Collapse in={collapsible && insightsExpanded}>
          <Divider />
          <Box sx={{ p: 2.5 }}>
            {/* Above the explanation because it is the reason this title is in
                the list at all — the scores below describe it, they did not
                choose it. */}
            {fromTasteTwin && (
              <Paper
                sx={{
                  p: 2,
                  mb: 2.5,
                  bgcolor: 'background.default',
                  borderRadius: 2,
                  borderInlineStart: '3px solid',
                  borderInlineStartColor: 'secondary.main',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {twinDonor ? (
                    <Avatar
                      src={twinDonor.avatarUrl}
                      alt=""
                      sx={{
                        width: 28,
                        height: 28,
                        flexShrink: 0,
                        fontSize: '0.85rem',
                        border: '2px solid',
                        borderColor: alpha(theme.palette.secondary.main, 0.6),
                      }}
                    >
                      {twinDonor.name.charAt(0).toUpperCase()}
                    </Avatar>
                  ) : (
                    <GroupsIcon sx={{ color: 'secondary.main', fontSize: 20 }} />
                  )}
                  <Typography variant="body2" color="text.secondary">
                    {insights.twinCameClose === true
                      ? twinDonor
                        ? t('mediaDetail.insights.tasteTwinConnectionClose', { name: twinDonor.name })
                        : t('mediaDetail.insights.tasteTwinClose')
                      : twinDonor
                        ? t('mediaDetail.insights.tasteTwinConnection', { name: twinDonor.name })
                        : t('mediaDetail.insights.tasteTwin')}
                  </Typography>
                </Box>
                {/* The titles the two of them share used to be listed here as
                    "what identified the match": the rarest ones, an arbitrary
                    slice of a tie that had nothing to do with the pick. They
                    are now the shared titles nearest the pick, and they join
                    the closest-titles row below, marked as the twin's too. */}
              </Paper>
            )}

            {/* The same place for a stated interest, which used to have no
                banner at all: the reason existed only in the AI prose. It says
                what backs the match — the title's own tags — or, for an older
                pick chosen by embedding nearness, that nothing does. */}
            {interestPick && (
              <Paper
                sx={{
                  p: 2,
                  mb: 2.5,
                  bgcolor: 'background.default',
                  borderRadius: 2,
                  borderInlineStart: '3px solid',
                  borderInlineStartColor: 'secondary.main',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <EditNoteIcon sx={{ color: 'secondary.main', fontSize: 20, flexShrink: 0 }} />
                  <Typography variant="body2" color="text.secondary">
                    {interestPick.tags
                      ? t('mediaDetail.insights.interestPickTagged', {
                          interest: interestPick.interest,
                          tags: interestPick.tags.join(', '),
                        })
                      : t('mediaDetail.insights.interestPickUntagged', {
                          interest: interestPick.interest,
                        })}
                  </Typography>
                </Box>
              </Paper>
            )}

            {/* Prose and numbers side by side rather than stacked.
                Everything below the header used to be one column down the
                middle of a full-page-width panel: four section headings, four
                32px gaps and a row of three padded score cards, about 550px of
                page for three percentages and two one-line facts, with the
                right half of every row empty.

                The split is flex basis, not breakpoints — same reasoning as
                TitleAnalysis, which this mirrors: the panel also renders
                inside MediaDetailModal and beside the assistant dock, so the
                window's width is not the width it gets. When there is no
                explanation to show, the rail is the only child and takes the
                full width, at which point its own auto-fit grid puts the three
                meters back in a row. One layout, both variants. */}
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-start',
                gap: 2.5,
                mb: 2.5,
              }}
            >
              {/* The generated "why" — prose before numbers, matching the order
                  the same text is written into the media-server plot. Absent
                  whenever AI explanations are switched off. */}
              {insights.aiExplanation && (
                <Box
                  sx={{
                    flex: '1 1 26rem',
                    minWidth: 0,
                    maxWidth: '80ch',
                    borderInlineStart: '3px solid',
                    borderInlineStartColor: 'primary.main',
                    pl: 2,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                    <AutoAwesomeIcon sx={{ color: 'primary.main', fontSize: 18 }} />
                    <Typography variant="subtitle2" fontWeight={600}>
                      {t('mediaDetail.insights.aiExplanationTitle')}
                    </Typography>
                    {canRewrite && (
                      <Tooltip title={adminT('adminInline.insights.rewrite')}>
                        <span>
                          <IconButton
                            size="small"
                            onClick={rewriteExplanation}
                            disabled={rewriting}
                            aria-label={adminT('adminInline.insights.rewrite')}
                            sx={{ ml: 'auto' }}
                          >
                            {rewriting ? (
                              <CircularProgress size={16} />
                            ) : (
                              <RefreshIcon fontSize="small" />
                            )}
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}
                  </Box>
                  <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                    {insights.aiExplanation}
                  </Typography>
                  {rewriteError && (
                    <Typography variant="caption" color="error" display="block" sx={{ mt: 1 }}>
                      {adminT('adminInline.insights.rewriteFailed', { detail: rewriteError })}
                    </Typography>
                  )}
                </Box>
              )}

              <Box sx={{ flex: '1 1 17rem', minWidth: 0 }}>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  display="block"
                  sx={{ mb: 1 }}
                >
                  {t('mediaDetail.insights.howWeCalculated')}
                </Typography>

                <Box sx={{ mb: 1.5 }}>
                  <ScoreMeters meters={scoreMeters} format={formatScore} />
                </Box>

                <MatchNotes
                  basePct={basePct}
                  preferenceDeltaPct={preferenceDeltaPct}
                  authorDeltaPct={authorDeltaPct}
                  authorMatch={insights.authorMatch}
                  likedDeltaPct={likedDeltaPct}
                  likedMatch={insights.likedMatch}
                  isSeries={isSeriesView}
                  matchPct={matchPct}
                  diversity={insights.scores?.diversity ?? null}
                  enjoyedCount={enjoyedCount}
                  newCount={newCount}
                  weightPct={weightPct}
                />
              </Box>
            </Box>

            {/* Closest titles in the reader's history, merged with a twin
                pick's shared titles (closestRow.ts) */}
            {closestRow.length > 0 && (
              <Box>
                {/* These rows are the pick's nearest neighbours in the reader's
                    own history by embedding cosine, found *after* selection.
                    For a ranked pick that is a fair account of why it is here.
                    For a reserved-slot pick it is not — the ranking is exactly
                    what did not choose it — and calling it "why we think you'll
                    like this" directly contradicts the banner at the top of the
                    panel. Same rows either way; only the claim changes.

                    On a twin pick the row also holds the titles both viewers
                    played nearest the pick, marked. The banner already says
                    what put it here, so the caption then says what the marks
                    mean instead of repeating "not why it was picked". */}
                {/* Heading and its qualifier on one wrapping line rather than
                    two stacked blocks — the qualifier is a clause about the
                    heading, and it read as a paragraph of its own. */}
                <Box
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'baseline',
                    columnGap: 1,
                    mb: 1.5,
                  }}
                >
                  <Typography variant="subtitle2" fontWeight={600}>
                    {evidenceIsNotTheReason
                      ? t('mediaDetail.insights.closestInLibrary')
                      : t('mediaDetail.insights.whyWeThink')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {marking !== 'none'
                      ? twinCaption
                      : evidenceIsNotTheReason
                        ? isSeriesView
                          ? t('mediaDetail.insights.closestInLibrarySeries')
                          : t('mediaDetail.insights.closestInLibraryMovie')
                        : isSeriesView
                          ? t('mediaDetail.insights.basedOnHistorySeries')
                          : t('mediaDetail.insights.basedOnHistoryMovie')}
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 1.5, overflowX: 'auto', pb: 1 }}>
                  {closestRow.map((row) => (
                    <Paper
                      key={row.key}
                      onClick={() => openItem(row.id)}
                      sx={{
                        flexShrink: 0,
                        width: 92,
                        cursor: 'pointer',
                        borderRadius: 2,
                        overflow: 'hidden',
                        transition: 'transform 0.2s',
                        '&:hover': { transform: 'scale(1.05)' },
                        bgcolor: 'background.default',
                      }}
                    >
                      <Box sx={{ height: 124, bgcolor: 'surface.fill', position: 'relative' }}>
                        <Box
                          component="img"
                          src={getProxiedImageUrl(row.poster_url)}
                          alt={row.title}
                          onError={(e) => {
                            const target = e.target as HTMLImageElement
                            target.src = FALLBACK_POSTER_URL
                          }}
                          sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                        {row.similarity != null && (
                          <Chip
                            label={`${Math.round(row.similarity * 100)}%`}
                            size="small"
                            sx={{
                              position: 'absolute',
                              top: 4,
                              right: 4,
                              height: 20,
                              fontSize: '0.65rem',
                              fontWeight: 700,
                              bgcolor: alpha(theme.palette.primary.main, 0.9),
                              color: 'surface.onBrand',
                            }}
                          />
                        )}
                        <Chip
                          label={row.evidenceType === 'favorite' ? '❤️' : row.evidenceType === 'recent' ? '🕐' : '✓'}
                          size="small"
                          sx={{
                            position: 'absolute',
                            bottom: 4,
                            left: 4,
                            height: 20,
                            minWidth: 20,
                            fontSize: '0.7rem',
                            bgcolor: 'rgba(0,0,0,0.7)',
                          }}
                        />
                        {marking === 'some' && row.sharedWithTwin && (
                          <Tooltip title={twinMarkLabel}>
                            <Avatar
                              src={twinDonor?.avatarUrl}
                              alt={twinMarkLabel}
                              sx={{
                                position: 'absolute',
                                bottom: 4,
                                right: 4,
                                width: 22,
                                height: 22,
                                fontSize: '0.7rem',
                                bgcolor: 'secondary.main',
                                border: '2px solid',
                                borderColor: 'background.default',
                              }}
                            >
                              {twinDonor ? (
                                twinDonor.name.charAt(0).toUpperCase()
                              ) : (
                                <GroupsIcon sx={{ fontSize: 14 }} />
                              )}
                            </Avatar>
                          </Tooltip>
                        )}
                      </Box>
                      <Box sx={{ p: 1 }}>
                        <Typography variant="caption" fontWeight={500} noWrap display="block">
                          {row.title}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {row.year ?? t('mediaDetail.insights.na')}
                        </Typography>
                      </Box>
                    </Paper>
                  ))}
                </Box>
              </Box>
            )}
          </Box>
        </Collapse>
      </Paper>
    </Box>
  )
}

