import { Fragment, useState, useCallback, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink } from 'react-router-dom'
import {
  Box,
  Typography,
  Button,
  Chip,
  Paper,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Snackbar,
  CircularProgress,
} from '@mui/material'
import { alpha, darken, useTheme } from '@mui/material/styles'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import StarIcon from '@mui/icons-material/Star'
import TvIcon from '@mui/icons-material/Tv'
import MovieIcon from '@mui/icons-material/Movie'
import CalendarTodayIcon from '@mui/icons-material/CalendarToday'
import AccessTimeIcon from '@mui/icons-material/AccessTime'
import AddToQueueIcon from '@mui/icons-material/AddToQueue'
import NotesIcon from '@mui/icons-material/Notes'
import TranslateIcon from '@mui/icons-material/Translate'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import FavoriteIcon from '@mui/icons-material/Favorite'
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder'
import OndemandVideoIcon from '@mui/icons-material/OndemandVideo'
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents'
import ThumbUpIcon from '@mui/icons-material/ThumbUp'
import HubOutlinedIcon from '@mui/icons-material/HubOutlined'
import RecommendIcon from '@mui/icons-material/Recommend'
import SkipNextOutlinedIcon from '@mui/icons-material/SkipNextOutlined'
import type {
  Media,
  MediaServerInfo,
  MovieWatchStats,
  RecommendationInsights,
  SeriesWatchStats,
  WatchStatus,
} from '../types'
import { isMovie, isSeries } from '../types'
import { useServerDisplayName } from '../../../hooks/useServerDisplayName'
import { useWatchStatus } from '../../../hooks/useWatchStatus'
import { formatRuntime } from '../hooks'
import { hasCriticRatings, personPath, studioPath } from '../helpers'
import { RatingBadges } from './RatingBadges'
import { headlineRating } from '../qualityRating'
import { titleCountries, titleLanguages } from '../originFacts'
import { CommunityStrip } from './CommunityStrip'
import { ReportIssueButton } from './ReportIssueButton'
import { FileInfoButton } from './FileInfoButton'
import { StudioLogo } from '../../../components/StudioLogo'
import {
  StarRating,
  getProxiedImageUrl,
  FALLBACK_POSTER_URL,
  TrailerModal,
  WatchedBadge,
  EpisodeProgressBadge,
} from '@aperture/ui'
import { useGenreLabel } from '@/lib/genreLabel'
import { decorativeButtonColor, decorativeColor } from '@/theme'
import { heroTitleInCondensedFace } from '../heroTitle'
import { roomyQuery } from '../titlePageLayout'

// The "open in <server>" CTA is branded like the app it opens, not the instance's own
// theme — these are the media servers' own colors, not admin-configurable.
const EMBY_GREEN = '#52b54b'
const JELLYFIN_PURPLE = '#965ec7'

/**
 * Credits are a scan target, not a cast list — a director and a couple of
 * writers is what people look for at the top of a page. Anything past this is
 * counted rather than named.
 */
const CREW_NAMES_SHOWN = 4

/**
 * The hero's own width at which the poster moves beside the info. A 280px
 * poster plus its 32px margin leaves about 330px beside it, which still fits the
 * widest single action button. Lower than the 900px window breakpoint it
 * replaces would suggest, because the hero is narrower than the window by the
 * sidebar and padding: at 640 a 1024px window with the sidebar open stays side
 * by side, as it was before.
 */
const HERO_SIDE_BY_SIDE = '@container hero (min-width: 640px)'

/**
 * The hero's own width at which it takes its side padding and the full-size
 * title. The same width as the columns below take theirs (`roomyQuery`), so
 * the two keep one edge.
 */
const HERO_ROOMY = roomyQuery('hero')

/**
 * The widest the hero's content runs. Nothing on a desktop up to 1920px
 * reaches it (the page there is about 1800px less its padding); past that, on
 * a 2K or 4K window, it keeps the synopsis from running to lines of several
 * hundred characters. One cap on the whole hero, never one per block, so
 * every row in it ends at the same edge.
 */
const HERO_MAX_WIDTH = '112rem'

/** A value on a fact line: bold, in the reading colour. */
function plainFactValue(value: string): ReactNode {
  return (
    <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>
      {value}
    </Box>
  )
}

/**
 * One fact on the hero's credit and origin lines, all set alike: the label
 * quiet, the first `shown` values in full, the rest behind a "+N more" count.
 *
 * The count is a tooltip rather than an expander because the rest is a list to
 * glance at, not to act on, and an expander would reflow the hero. It opens on
 * hover or focus and on a click or tap, and a click only ever OPENS it: a toggle
 * shut the panel that hover had just opened under the pointer, and on a touch
 * held past the enter delay closed what the touch itself had opened. It closes
 * by leaving it, blurring it, Escape, or `leaveTouchDelay` after a tap.
 *
 * The button's accessible name carries the hidden values, since the tooltip
 * content reaches a screen reader only while it is open.
 */
function HeroFact({
  label,
  values,
  shown,
  renderValue = plainFactValue,
}: {
  label: string
  values: string[]
  shown: number
  renderValue?: (value: string) => ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const head = values.slice(0, shown)
  const rest = values.slice(shown)
  const list = (items: string[]) =>
    items.map((value, idx) => (
      <Fragment key={`${value}-${idx}`}>
        {idx > 0 && ', '}
        {renderValue(value)}
      </Fragment>
    ))
  const more = t('mediaDetail.hero.plusMore', { count: rest.length })
  return (
    <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      {label} {list(head)}
      {rest.length > 0 && (
        <>
          {' '}
          <Tooltip
            arrow
            open={open}
            onOpen={() => setOpen(true)}
            onClose={() => setOpen(false)}
            enterTouchDelay={0}
            leaveTouchDelay={6000}
            title={
              // Inherit the tooltip's own colour: a value's reading colour is
              // dark in light mode, on the tooltip's dark grey.
              <Box sx={{ py: 0.5, lineHeight: 1.7, '& *': { color: 'inherit' } }}>{list(rest)}</Box>
            }
          >
            <Box
              component="button"
              type="button"
              aria-label={`${more}: ${rest.join(', ')}`}
              onClick={() => setOpen(true)}
              sx={{
                font: 'inherit',
                color: 'inherit',
                background: 'none',
                border: 0,
                p: 0,
                cursor: 'pointer',
                textDecoration: 'underline dotted',
                textUnderlineOffset: '3px',
              }}
            >
              {more}
            </Box>
          </Tooltip>
        </>
      )}
    </Typography>
  )
}

/** A credited name, linked to that person's page. */
function personFactValue(name: string): ReactNode {
  return (
    <Box
      component={RouterLink}
      to={personPath(name)}
      sx={{
        color: 'text.primary',
        fontWeight: 600,
        textDecoration: 'none',
        '&:hover': { textDecoration: 'underline' },
      }}
    >
      {name}
    </Box>
  )
}

interface MediaHeroProps {
  media: Media
  mediaServer: MediaServerInfo | null
  userRating: number | null
  ratingLoading?: boolean
  onRatingChange: (rating: number | null) => void
  /**
   * The recommender's read on this title's genres, when it scored it. Used to
   * style the genre chips below — this is the only place that classification is
   * rendered, so the insights panel no longer repeats the same genres in its
   * own format.
   */
  genreAnalysis?: RecommendationInsights['genreAnalysis']
  /**
   * Community watch counts, rendered as a single line between the genres and
   * the action buttons. Used to be a card in the info card, a screen further
   * down the page.
   */
  watchStats?: MovieWatchStats | SeriesWatchStats | null
  /**
   * Season numbers this title has, so a report about a series can name the
   * season it is about. The page holds seasons as a record keyed by number;
   * only the numbers reach here, and only season 1 upwards (season 0 is
   * specials, which nobody reports against).
   */
  seasonNumbers?: number[]
  /**
   * Whether the request backend can accept a problem report against this
   * title. Decided by the page's one status call, not asked for here.
   */
  canReportIssue?: boolean
  // Series-specific
  isWatching?: boolean
  onWatchingToggle?: () => void
  // Movie-specific
  watchStatus?: WatchStatus | null
  canManageWatchHistory?: boolean
  userId?: string
  onMarkedUnwatched?: () => void
  onMarkedWatched?: () => void
  isFavorite?: boolean | null
  favoriteLoading?: boolean
  onFavoriteToggle?: () => Promise<boolean>
  /**
   * Opens the recommend-to-connections dialog. Set only for a viewer with
   * connections; the button is not drawn otherwise.
   */
  onRecommend?: () => void
  /** What to watch after this title, in Next from here. Unset draws no button. */
  nextPath?: string | null
}

export function MediaHero({
  media,
  mediaServer,
  userRating,
  ratingLoading = false,
  onRatingChange,
  genreAnalysis,
  watchStats,
  seasonNumbers,
  canReportIssue = false,
  isWatching,
  onWatchingToggle,
  watchStatus,
  canManageWatchHistory,
  userId,
  onMarkedUnwatched,
  onMarkedWatched,
  isFavorite,
  favoriteLoading = false,
  onFavoriteToggle,
  onRecommend,
  nextPath,
}: MediaHeroProps) {
  const { t } = useTranslation()
  const genreLabel = useGenreLabel()
  // The grid this page was opened from is still mounted behind it and reads the
  // same set, so telling it here is what stops a film coming back unticked.
  const { setMovieWatched, isWatched, getEpisodeProgress } = useWatchStatus()

  // The hero draws its own poster rather than using MoviePoster, so the tick the
  // grids get has to be repeated here — and this is the page someone opens to
  // ask "have I seen this?", so it is the last place that should be missing it.
  //
  // A movie reads the page's OWN watchStatus, not the shared set: this component
  // marks watched and unwatched, and that state has to change under the button
  // that was just pressed rather than on the next page load. A series has no
  // such button (neither provider defines markEpisodePlayed) so it reads the set.
  const heroWatched = isMovie(media)
    ? watchStatus?.isWatched === true
    : isWatched('series', media.id)
  const heroProgress = isMovie(media) ? undefined : getEpisodeProgress('series', media.id)
  const theme = useTheme()
  const serverName = useServerDisplayName()
  const [showFullPlot, setShowFullPlot] = useState(false)
  // Only worth offering when it actually adds something: OMDb answers plot=full
  // with the short blurb whenever IMDb has no long synopsis, and for a good
  // number of titles the two are the same string.
  const hasLongerPlot = Boolean(
    media.plot_full && (!media.overview || media.plot_full.length > media.overview.length)
  )
  // A machine translation of the synopsis into the language this page is shown
  // in, when the server has one (core translation/). Shown by default, labelled
  // as machine-translated, with the original one click away — a translation is
  // a reading of the text, and the reader gets to check it. Each field falls
  // back to the original on its own, and the caption only appears over text
  // that actually is translated.
  const localized = media.localized_synopsis ?? null
  const [showOriginal, setShowOriginal] = useState(false)
  const preferTranslated = !!localized && !showOriginal
  const shownShort = preferTranslated && localized?.overview ? localized.overview : media.overview
  const shownLong = preferTranslated && localized?.plot_full ? localized.plot_full : media.plot_full
  const shownIsTranslated =
    preferTranslated &&
    (showFullPlot && media.plot_full ? !!localized?.plot_full : !!localized?.overview)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [marking, setMarking] = useState(false)
  const [markingWatched, setMarkingWatched] = useState(false)
  const [posterOffRatio, setPosterOffRatio] = useState(false)
  const [snackbar, setSnackbar] = useState<{
    open: boolean
    message: string
    severity: 'success' | 'error'
  }>({ open: false, message: '', severity: 'success' })
  const [trailerLoading, setTrailerLoading] = useState(false)
  const [trailerModal, setTrailerModal] = useState<{
    open: boolean
    watchUrl: string | null
    title: string | null
  }>({ open: false, watchUrl: null, title: null })

  const handleOpenTrailer = useCallback(async () => {
    const tmdb = media.tmdb_id
    if (!tmdb) return
    const path =
      isMovie(media) ? `/api/movies/${media.id}/trailer` : `/api/series/${media.id}/trailer`
    setTrailerLoading(true)
    try {
      const res = await fetch(path, { credentials: 'include' })
      const data = (await res.json()) as {
        trailerUrl?: string | null
        name?: string | null
        error?: string
      }
      if (data.trailerUrl) {
        setTrailerModal({
          open: true,
          watchUrl: data.trailerUrl,
          title: data.name ?? media.title,
        })
      } else {
        setSnackbar({
          open: true,
          message: data.error || t('mediaDetail.hero.noTrailer'),
          severity: 'error',
        })
      }
    } catch {
      setSnackbar({ open: true, message: t('mediaDetail.hero.failedTrailer'), severity: 'error' })
    } finally {
      setTrailerLoading(false)
    }
  }, [media, t])

  const handlePlayOnMediaServer = () => {
    if (!mediaServer?.baseUrl || !media.provider_item_id) return

    const webClientUrl = mediaServer.webClientUrl || `${mediaServer.baseUrl}/web/index.html`
    const serverIdParam = mediaServer.serverId ? `&serverId=${mediaServer.serverId}` : ''
    const itemPath =
      mediaServer.type === 'jellyfin'
        ? `#!/details?id=${media.provider_item_id}${serverIdParam}`
        : `#!/item?id=${media.provider_item_id}${serverIdParam}`

    window.open(`${webClientUrl}${itemPath}`, '_blank')
  }

  const handleMarkUnwatched = async () => {
    if (!userId || !isMovie(media)) return

    setMarking(true)
    try {
      const response = await fetch(`/api/users/${userId}/watch-history/movies/${media.id}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      if (response.ok) {
        setSnackbar({ open: true, message: t('mediaDetail.hero.snackbarMarked'), severity: 'success' })
        setMovieWatched(media.id, false)
        onMarkedUnwatched?.()
      } else {
        const error = await response.json()
        setSnackbar({
          open: true,
          message: error.error || t('mediaDetail.hero.snackbarMarkFailed'),
          severity: 'error',
        })
      }
    } catch {
      setSnackbar({ open: true, message: t('mediaDetail.hero.snackbarMarkFailed'), severity: 'error' })
    } finally {
      setMarking(false)
      setConfirmOpen(false)
    }
  }

  const handleMarkWatched = async () => {
    if (!userId || !isMovie(media)) return

    setMarkingWatched(true)
    try {
      const response = await fetch(`/api/users/${userId}/watch-history/movies/${media.id}`, {
        method: 'POST',
        credentials: 'include',
      })

      if (response.ok) {
        setSnackbar({
          open: true,
          message: t('mediaDetail.hero.snackbarMarkedWatched'),
          severity: 'success',
        })
        setMovieWatched(media.id, true)
        onMarkedWatched?.()
      } else {
        const error = await response.json()
        setSnackbar({
          open: true,
          message: error.error || t('mediaDetail.hero.snackbarMarkWatchedFailed'),
          severity: 'error',
        })
      }
    } catch {
      setSnackbar({
        open: true,
        message: t('mediaDetail.hero.snackbarMarkWatchedFailed'),
        severity: 'error',
      })
    } finally {
      setMarkingWatched(false)
    }
  }

  const handleFavoriteToggle = async () => {
    if (!onFavoriteToggle) return

    const wasFavorite = isFavorite === true
    const ok = await onFavoriteToggle()
    setSnackbar({
      open: true,
      message: ok
        ? wasFavorite
          ? t('mediaDetail.hero.snackbarFavoriteRemoved')
          : t('mediaDetail.hero.snackbarFavoriteAdded')
        : t('mediaDetail.hero.snackbarFavoriteFailed'),
      severity: ok ? 'success' : 'error',
    })
  }

  // Build year display
  const getYearDisplay = () => {
    if (isSeries(media)) {
      return media.end_year
        ? `${media.year} – ${media.end_year}`
        : media.year
          ? `${media.year} – ${t('mediaDetail.hero.yearPresent')}`
          : null
    }
    return media.year
  }

  const yearDisplay = getYearDisplay()
  const serverBrandColor = mediaServer?.type === 'jellyfin' ? JELLYFIN_PURPLE : EMBY_GREEN

  // The credits worth naming at the top of a page. Rendered here rather than
  // in the info card several screens down, where the director of the film you
  // are looking at sat below the whole cast.
  const crewCredits: Array<{ id: string; label: string; names: string[] }> = []
  if (media.directors && media.directors.length > 0) {
    crewCredits.push({
      id: 'directors',
      label: isSeries(media)
        ? t('mediaDetail.infoCard.createdBy')
        : t('mediaDetail.infoCard.director'),
      names: media.directors,
    })
  }
  if (media.writers && media.writers.length > 0) {
    crewCredits.push({
      id: 'writers',
      label: t('mediaDetail.infoCard.writers'),
      names: media.writers,
    })
  }

  // Only the first of each is printed in full, so the order is the claim:
  // origin country first, as Browse files the title (originFacts.ts).
  const languages = titleLanguages(media.languages)
  const countries = titleCountries(media.origin_countries, media.production_countries)
  const originFacts: Array<{ id: string; label: string; values: string[] }> = []
  if (languages.length > 0) {
    originFacts.push({ id: 'languages', label: t('mediaDetail.infoCard.languages'), values: languages })
  }
  if (countries.length > 0) {
    originFacts.push({ id: 'countries', label: t('mediaDetail.infoCard.countries'), values: countries })
  }

  // Two sets rather than a lookup per chip: a title has a handful of genres and
  // this runs on every render, so building them is cheaper than memoising them.
  // Both are empty until the insights request lands, and stay empty for a title
  // no run has scored — in which case the chips keep their neutral styling.
  const enjoyedGenres = new Set(genreAnalysis?.matchingGenres ?? [])
  const unexploredGenres = new Set(genreAnalysis?.newGenres ?? [])

  // OMDb writes the summary for both media types; `awards` is the older
  // series-only column, kept as a fallback so a show enriched before OMDb was
  // configured still says something.
  const awardsLine = media.awards_summary ?? (isSeries(media) ? media.awards : null)
  // The headline is the unified rating recommendations score on (F-167),
  // decided by the server, with what it is made of; it replaced the media
  // server's own rating, which was an IMDb copy of uncertain age.
  const headline = headlineRating(media)
  const headlineCritics = headline
    ? headline.critics.map((s) => t(`mediaDetail.hero.rating.source.${s}`)).join(', ')
    : ''
  const headlineAudience = headline?.audience
    ? t(`mediaDetail.hero.rating.source.${headline.audience}`)
    : ''
  // A number whose sources this build cannot name ('unknown') gets no label
  // and a plain explanation, never a guess.
  const headlineLabel =
    !headline || headline.basis === 'unknown'
      ? ''
      : headline.basis === 'critics'
        ? t('mediaDetail.hero.rating.label.critics')
        : headline.basis === 'combined' && headline.audience
          ? t('mediaDetail.hero.rating.label.combined', {
              audience: t(`mediaDetail.hero.rating.label.${headline.audience}`),
            })
          : headline.audience
            ? t(`mediaDetail.hero.rating.label.${headline.audience}`)
            : ''
  // The blend shares come from the server (decided by core), never from this
  // bundle; an older API that sends none gets the sentence without them.
  const headlineExplain = !headline
    ? ''
    : headline.basis === 'combined'
      ? headline.shares
        ? t('mediaDetail.hero.rating.explain.combined', {
            audience: headlineAudience,
            critics: headlineCritics,
            audienceShare: headline.shares.audience,
            criticsShare: headline.shares.critics,
          })
        : t('mediaDetail.hero.rating.explain.combinedNoShares', { audience: headlineAudience, critics: headlineCritics })
      : headline.basis === 'critics'
        ? t('mediaDetail.hero.rating.explain.critics', { critics: headlineCritics })
        : headline.basis === 'unknown'
          ? t('mediaDetail.hero.rating.explain.unknown')
          : isSeries(media)
            ? t('mediaDetail.hero.rating.explain.audienceSeries', { audience: headlineAudience })
            : t('mediaDetail.hero.rating.explain.audience', { audience: headlineAudience })
  const showRatingLine =
    headline != null ||
    hasCriticRatings(media) ||
    (isSeries(media) && media.critic_rating != null)

  // The badge row is not always occupied. A movie used to carry a permanent
  // "Available" chip, so the row was never empty and nothing had to ask; with
  // that gone an unwatched film would leave 16px of margin above the title
  // holding nothing.
  const hasStatusBadges = isSeries(media)
    ? Boolean(media.status) || Boolean(media.content_rating)
    : Boolean(watchStatus?.isWatched)

  // Shared styling so every action reads as one consistent button group:
  // fixed height, no per-button text wrapping, no shrinking (they wrap the row instead).
  const actionBtnSx = {
    borderRadius: 2,
    textTransform: 'none' as const,
    fontWeight: 600,
    height: 42,
    px: 2.25,
    whiteSpace: 'nowrap' as const,
    flexShrink: 0,
    minWidth: 'auto',
  }

  return (
    <>
      {/* Every size in the hero is decided by the hero's own width, not the
          window's, since it also renders in the title dialog and in a pane
          narrowed by the assistant dock. A container cannot query itself, so
          this box only names the container and the box inside it carries the
          offset and padding. */}
      <Box
        data-tour="title-hero"
        sx={{
          containerType: 'inline-size',
          containerName: 'hero',
          position: 'relative',
          zIndex: 1,
        }}
      >
      <Box
        sx={{
          // The poster FLOATS rather than taking a column: what sits beside it
          // shortens to fit, and the synopsis wraps around it and then runs on
          // at full width underneath, so the space under the poster is used
          // however tall the info turns out (a column left it empty whenever
          // the info ended first). A row that is a flex box (or `flow-root`)
          // shrinks into the space beside the poster as a whole; a plain block
          // keeps its own width and only its lines are shortened, so a block
          // with a maxWidth must be made one or the other, or the poster eats
          // into it. `flow-root` here keeps the float inside the hero.
          display: 'flow-root',
          maxWidth: HERO_MAX_WIDTH,
          mt: -18,
          // The page already pads a phone by 16px; a second 24px here left the
          // hero 40px in from each edge.
          px: 0,
          [HERO_ROOMY]: { px: 3 },
          [HERO_SIDE_BY_SIDE]: { mt: -28 },
        }}
      >
        {/* Poster */}
        <Paper
          elevation={8}
          sx={{
            width: 200,
            height: 300,
            mx: 'auto',
            mb: 4,
            borderRadius: 2,
            overflow: 'hidden',
            position: 'relative',
            [HERO_SIDE_BY_SIDE]: {
              // Logical values, never left/right: the RTL stylis plugin does not
              // flip rules inside an @container block.
              float: 'inline-start',
              width: 280,
              height: 420,
              marginInlineStart: 0,
              marginInlineEnd: theme.spacing(4),
              mb: 2,
            },
          }}
        >
          {media.poster_url ? (
            <>
              {/* Library artwork isn't guaranteed 2:3 — objectFit: 'cover' would crop
                  off-ratio posters top/bottom. Off-ratio posters render with 'contain'
                  plus a blurred fill behind. */}
              {posterOffRatio && (
                <Box
                  component="img"
                  src={getProxiedImageUrl(media.poster_url)}
                  alt=""
                  aria-hidden
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    filter: 'blur(20px)',
                    transform: 'scale(1.15)',
                  }}
                />
              )}
              <Box
                component="img"
                src={getProxiedImageUrl(media.poster_url)}
                alt={media.title}
                onLoad={(e) => {
                  const { naturalWidth, naturalHeight } = e.currentTarget
                  if (naturalWidth > 0 && naturalHeight > 0) {
                    setPosterOffRatio(Math.abs(naturalWidth / naturalHeight - 2 / 3) > 0.02)
                  }
                }}
                onError={(e) => {
                  const target = e.target as HTMLImageElement
                  target.src = FALLBACK_POSTER_URL
                }}
                sx={{
                  position: 'relative',
                  width: '100%',
                  height: '100%',
                  objectFit: posterOffRatio ? 'contain' : 'cover',
                }}
              />
            </>
          ) : (
            <Box
              sx={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: 'surface.fill',
              }}
            >
              {isMovie(media) ? (
                <MovieIcon sx={{ fontSize: 64, color: 'grey.600' }} />
              ) : (
                <TvIcon sx={{ fontSize: 64, color: 'grey.600' }} />
              )}
            </Box>
          )}

          {heroWatched && <WatchedBadge size={28} sx={{ top: 12, insetInlineEnd: 12 }} />}
          {!heroWatched && heroProgress != null && heroProgress.total > 0 && (
            <EpisodeProgressBadge
              watched={heroProgress.watched}
              total={heroProgress.total}
              sx={{ top: 12, insetInlineEnd: 12, height: 26, fontSize: '0.8rem' }}
            />
          )}
        </Paper>

        {/* Info */}
        <Box>
          {/* Status badges. A movie carried an "Available" chip here, which
              said nothing: the detail page is reached from the library, so
              every film on it is available by construction. The equivalent
              chip for a series is its production status (Continuing, Ended),
              which is a real fact about the show, so that one stays. */}
          {hasStatusBadges && (
          <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
            {/* Series status */}
            {isSeries(media) && media.status && (
              <Chip
                label={media.status}
                size="small"
                color={media.status === 'Continuing' ? 'success' : 'default'}
                sx={{ fontWeight: 600 }}
              />
            )}
            {isSeries(media) && media.content_rating && (
              <Chip
                label={media.content_rating}
                size="small"
                variant="outlined"
                sx={{ fontWeight: 600 }}
              />
            )}
            {/* Movie watch status */}
            {isMovie(media) && watchStatus?.isWatched && (
              <Chip
                icon={<CheckCircleIcon sx={{ fontSize: 16 }} />}
                label={
                  watchStatus.playCount > 1
                    ? t('mediaDetail.hero.watchedCount', { count: watchStatus.playCount })
                    : t('mediaDetail.hero.watched')
                }
                size="small"
                sx={{ bgcolor: 'primary.main', color: 'surface.onBrand', fontWeight: 600 }}
              />
            )}
          </Box>
          )}

          {/* Title, with the viewer's own rating (indigo star, distinct from
              the red favorite heart) beside it.

              The rating used to sit on its own line below the genres, where it
              read as a fifth action button. Up here it reads as a property of
              the title.

              Beside means beside: the title takes its own width (`0 1 auto`)
              rather than growing, so the stars follow the last letter. Letting
              the title grow pushed them to the far edge of a 1400px hero,
              which paired them with nothing and made them look like a stray
              control in the backdrop.

              The wrap is driven by flex basis, not a breakpoint — the stars
              drop under the title once the two no longer fit the *container*,
              which is what a phone does, and also what MediaDetailModal and
              the assistant dock do at full window width. No `ml: 'auto'`: an
              auto margin would still be in force on the wrapped line and would
              strand the stars against the right edge there too. */}
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              columnGap: 2,
              rowGap: 1,
              mb: 1,
            }}
          >
            <Typography
              variant="h3"
              fontWeight={700}
              sx={{
                flex: '0 1 auto',
                minWidth: 0,
                textShadow: theme.palette.surface.heroTextShadow,
                // h3 is 3rem, which fits about eight characters a line on a
                // phone; one long word would push the page sideways.
                fontSize: '2rem',
                [HERO_ROOMY]: { fontSize: '3rem' },
                overflowWrap: 'anywhere',
                ...(theme.aperture.name === 'studio' &&
                  heroTitleInCondensedFace(media.title) && {
                    fontFamily: '"Barlow Condensed", sans-serif',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.015em',
                    fontSize: '2.25rem',
                    [HERO_ROOMY]: { fontSize: '3.5rem' },
                  }),
              }}
            >
              {media.title}
            </Typography>
            {/* Between the title and the stars, and in the same no-shrink box so
                the icon never wraps away from the stars it sits beside. */}
            <Box sx={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 1 }}>
              <FileInfoButton mediaType={isSeries(media) ? 'series' : 'movies'} id={media.id} />
              <StarRating
                value={userRating}
                onChange={onRatingChange}
                loading={ratingLoading}
                size="medium"
                showValue
              />
            </Box>
          </Box>

          {media.original_title && media.original_title !== media.title && (
            <Typography variant="h6" color="text.secondary" sx={{ mb: 2, fontStyle: 'italic' }}>
              {media.original_title}
            </Typography>
          )}

          {/* Tagline (series only) */}
          {isSeries(media) && media.tagline && (
            <Typography variant="body1" color="text.secondary" sx={{ mb: 2, fontStyle: 'italic' }}>
              "{media.tagline}"
            </Typography>
          )}

          {/* Meta row — tight against the credits line below it, which is part
              of the same "what is this" block rather than a new one. */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1.5, flexWrap: 'wrap' }}>
            {yearDisplay && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <CalendarTodayIcon fontSize="small" color="action" />
                <Typography variant="body1">{yearDisplay}</Typography>
              </Box>
            )}
            {/* Movie runtime */}
            {isMovie(media) && media.runtime_minutes && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <AccessTimeIcon fontSize="small" color="action" />
                <Typography variant="body1">{formatRuntime(media.runtime_minutes)}</Typography>
              </Box>
            )}
            {/* Series seasons/episodes */}
            {isSeries(media) && media.total_seasons && (
              <Typography variant="body1" color="text.secondary">
                {t('mediaDetail.hero.seasons', { count: media.total_seasons })}
              </Typography>
            )}
            {isSeries(media) && media.total_episodes && (
              <Typography variant="body1" color="text.secondary">
                {t('mediaDetail.hero.episodes', { count: media.total_episodes })}
              </Typography>
            )}
            {isSeries(media) && media.average_episode_runtime_minutes != null && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <AccessTimeIcon fontSize="small" color="action" />
                <Typography variant="body1" color="text.secondary">
                  {t('mediaDetail.hero.avgPerEpisode', {
                    runtime: formatRuntime(media.average_episode_runtime_minutes),
                  })}
                </Typography>
              </Box>
            )}
            {/* Series network: its logo where one is stored, the name
                otherwise, and either way a link to everything it aired. */}
            {isSeries(media) && media.network && (
              <Tooltip title={media.network}>
                <Box
                  component={RouterLink}
                  to={studioPath(media.network)}
                  aria-label={media.network}
                  sx={{ display: 'inline-flex', textDecoration: 'none', '&:hover': { opacity: 0.85 } }}
                >
                  <StudioLogo
                    logo={media.network_logo}
                    name={media.network}
                    height={20}
                    // Not `clickable`: the link around it is the control, and a
                    // button inside a link is two tab stops for one action.
                    fallback={<Chip label={media.network} size="small" variant="outlined" sx={{ cursor: 'pointer' }} />}
                  />
                </Box>
              </Tooltip>
            )}
          </Box>

          {/* Credits, then language and country on the line under them: both
              say what the work is (a Danish-language co-production is the kind
              of thing a reader wants before the genres, not at the bottom of
              the info card several screens down), so they share one block and
              its one margin. */}
          {(crewCredits.length > 0 || originFacts.length > 0) && (
            <Box sx={{ display: 'flex', flexDirection: 'column', rowGap: 0.5, mb: 3 }}>
              {crewCredits.length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3, rowGap: 0.5 }}>
                  {crewCredits.map(({ id, label, names }) => (
                    <HeroFact
                      key={id}
                      label={label}
                      values={names}
                      shown={CREW_NAMES_SHOWN}
                      renderValue={personFactValue}
                    />
                  ))}
                </Box>
              )}
              {originFacts.length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3, rowGap: 0.5 }}>
                  {/* The first entry carries almost all of the meaning ("this is
                      a Greek film"); the rest is co-production paperwork. */}
                  {originFacts.map(({ id, label, values }) => (
                    <HeroFact key={id} label={label} values={values} shown={1} />
                  ))}
                </Box>
              )}
            </Box>
          )}

          {/* Genres, carrying the recommender's read on them where there is one:
              a genre this viewer already watches, or one that would be new to
              them. The insights panel used to render exactly these genres a
              second time in its own colours — same fact, two formats, two
              places. */}
          {media.genres && media.genres.length > 0 && (
            <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
              {media.genres.map((genre) => {
                const enjoyed = enjoyedGenres.has(genre)
                const unexplored = unexploredGenres.has(genre)
                const chip = (
                  <Chip
                    label={genreLabel(genre)}
                    size="small"
                    variant={unexplored ? 'outlined' : 'filled'}
                    icon={
                      enjoyed ? (
                        <ThumbUpIcon sx={{ color: `${theme.palette.surface.onStatus} !important`, fontSize: 16 }} />
                      ) : unexplored ? (
                        <HubOutlinedIcon sx={{ color: 'info.main', fontSize: 16 }} />
                      ) : undefined
                    }
                    sx={
                      enjoyed
                        ? { bgcolor: 'success.main', color: 'surface.onStatus', fontWeight: 500 }
                        : unexplored
                          ? { borderColor: 'info.main', color: 'info.main' }
                          : {
                              bgcolor: alpha(theme.palette.text.primary, 0.1),
                              '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.15) },
                            }
                    }
                  />
                )

                // Colour alone doesn't say what it means, and there is no
                // legend now that the panel's chips are gone.
                return enjoyed || unexplored ? (
                  <Tooltip
                    key={genre}
                    title={
                      enjoyed
                        ? t('mediaDetail.hero.genreEnjoyedTooltip')
                        : t('mediaDetail.hero.genreNewTooltip')
                    }
                  >
                    {chip}
                  </Tooltip>
                ) : (
                  <Fragment key={genre}>{chip}</Fragment>
                )
              })}
            </Box>
          )}

          {/* What the rest of the household did with this title. One line
              between the genres and the actions, rather than a bordered card
              most of a page below. */}
          <CommunityStrip media={media} watchStats={watchStats} />

          {/* Action buttons — one consistent group; the primary "open" action leads,
              secondary actions follow. Wraps as a whole instead of squishing individual buttons. */}
          <Box
            data-tour="title-actions"
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 1.5,
              mb: 3,
              alignItems: 'center',
            }}
          >
            {/* Primary CTA: open in media server, colored like that server's own brand */}
            <Button
              variant="contained"
              startIcon={<PlayArrowIcon />}
              onClick={handlePlayOnMediaServer}
              disabled={!mediaServer?.baseUrl}
              sx={{
                ...actionBtnSx,
                color: 'white',
                backgroundColor: serverBrandColor,
                boxShadow: `0 4px 14px ${alpha(serverBrandColor, 0.35)}`,
                '&:hover': {
                  backgroundColor: darken(serverBrandColor, 0.1),
                  boxShadow: `0 6px 18px ${alpha(serverBrandColor, 0.45)}`,
                },
              }}
            >
              {mediaServer?.type === 'jellyfin'
                ? t('mediaDetail.hero.openJellyfin')
                : t('mediaDetail.hero.openEmby')}
            </Button>
            {/* Series watching toggle */}
            {isSeries(media) && onWatchingToggle && (
              <Tooltip
                title={
                  isWatching
                    ? t('mediaDetail.hero.removeFromWatchingList')
                    : t('mediaDetail.hero.addToWatchingList')
                }
              >
                <Button
                  variant={isWatching ? 'contained' : 'outlined'}
                  startIcon={isWatching ? <PlaylistAddCheckIcon /> : <AddToQueueIcon />}
                  onClick={onWatchingToggle}
                  sx={{
                    ...actionBtnSx,
                    ...(isWatching && {
                      color: 'surface.onBrand',
                      background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.9)} 0%, ${alpha(theme.palette.secondary.main, 0.9)} 100%)`,
                    }),
                  }}
                >
                  {isWatching ? t('mediaDetail.hero.watching') : t('mediaDetail.hero.addToWatching')}
                </Button>
              </Tooltip>
            )}
            {media.tmdb_id && (
              <Tooltip title={t('mediaDetail.hero.trailerTooltip')}>
                <span>
                  <Button
                    variant="outlined"
                    startIcon={
                      trailerLoading ? (
                        <CircularProgress size={18} color="inherit" />
                      ) : (
                        <OndemandVideoIcon />
                      )
                    }
                    onClick={handleOpenTrailer}
                    disabled={trailerLoading}
                    sx={actionBtnSx}
                  >
                    {t('mediaDetail.hero.trailer')}
                  </Button>
                </span>
              </Tooltip>
            )}
            {/* Movie favorite toggle (synced to the media server) */}
            {isMovie(media) && onFavoriteToggle && (
              <Tooltip
                title={
                  isFavorite
                    ? serverName
                      ? t('mediaDetail.hero.removeFavoriteTooltipNamed', { serverName })
                      : t('mediaDetail.hero.removeFavoriteTooltip')
                    : serverName
                      ? t('mediaDetail.hero.addFavoriteTooltipNamed', { serverName })
                      : t('mediaDetail.hero.addFavoriteTooltip')
                }
              >
                <span>
                  <Button
                    variant={isFavorite ? 'contained' : 'outlined'}
                    color={decorativeButtonColor(theme, 'error')}
                    startIcon={
                      favoriteLoading ? (
                        <CircularProgress size={18} color="inherit" />
                      ) : isFavorite ? (
                        <FavoriteIcon />
                      ) : (
                        <FavoriteBorderIcon />
                      )
                    }
                    onClick={handleFavoriteToggle}
                    disabled={isFavorite === null || favoriteLoading}
                    sx={actionBtnSx}
                  >
                    {isFavorite
                      ? t('mediaDetail.hero.favorited')
                      : t('mediaDetail.hero.favorite')}
                  </Button>
                </span>
              </Tooltip>
            )}
            {/* Recommend to connections — only for a viewer who has any */}
            {onRecommend && (
              <Tooltip title={t('mediaDetail.hero.recommendTooltip')}>
                <span>
                  <Button
                    variant="outlined"
                    startIcon={<RecommendIcon />}
                    onClick={onRecommend}
                    sx={actionBtnSx}
                  >
                    {t('mediaDetail.hero.recommend')}
                  </Button>
                </span>
              </Tooltip>
            )}
            {/* Into Next from here, starting from this title: what feels
                closest to it and the people behind it. */}
            {nextPath && (
              <Tooltip title={t('next.detail.whatNextTooltip')}>
                <Button
                  variant="outlined"
                  component={RouterLink}
                  to={nextPath}
                  startIcon={<SkipNextOutlinedIcon />}
                  sx={actionBtnSx}
                >
                  {t('next.detail.whatNext')}
                </Button>
              </Tooltip>
            )}
            {/* Movie mark watched */}
            {isMovie(media) && watchStatus && !watchStatus.isWatched && canManageWatchHistory && (
              <Tooltip
                title={
                  serverName
                    ? t('mediaDetail.hero.markWatchedTooltipNamed', { serverName })
                    : t('mediaDetail.hero.markWatchedTooltip')
                }
              >
                <span>
                  <Button
                    variant="outlined"
                    color={decorativeButtonColor(theme, 'success')}
                    startIcon={
                      markingWatched ? (
                        <CircularProgress size={18} color="inherit" />
                      ) : (
                        <VisibilityIcon />
                      )
                    }
                    onClick={handleMarkWatched}
                    disabled={markingWatched}
                    sx={actionBtnSx}
                  >
                    {t('mediaDetail.hero.markWatched')}
                  </Button>
                </span>
              </Tooltip>
            )}
            {/* Movie mark unwatched */}
            {isMovie(media) && watchStatus?.isWatched && canManageWatchHistory && (
              <Tooltip title={t('mediaDetail.hero.markUnwatchedTooltip')}>
                <Button
                  variant="outlined"
                  color={decorativeButtonColor(theme, 'warning')}
                  startIcon={<VisibilityOffIcon />}
                  onClick={() => setConfirmOpen(true)}
                  sx={actionBtnSx}
                >
                  {t('mediaDetail.hero.markUnwatched')}
                </Button>
              </Tooltip>
            )}
            {/* Last, and deliberately the quietest thing in the row: reporting
                a problem is what you do when everything above has failed you.
                Self-hiding when the request backend has no record of this
                title, so it costs nothing on an instance without one. */}
            {media.tmdb_id && (
              <ReportIssueButton
                title={media.title}
                tmdbId={Number(media.tmdb_id)}
                mediaType={isSeries(media) ? 'series' : 'movie'}
                seasons={seasonNumbers}
                canReport={canReportIssue}
                sx={actionBtnSx}
              />
            )}
          </Box>

          {/* Every score on one line: the community rating this page has always
              led with, then the external ones, which used to sit in their own
              panel in the sidebar. Guards are `!= null` because pg returns
              NUMERIC as a string — '0.0' is truthy, a numeric 0 is not. */}
          {showRatingLine && (
            <Box
              sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5, flexWrap: 'wrap' }}
            >
              {headline && (
                <Tooltip title={headlineExplain}>
                  <Box
                    tabIndex={0}
                    role="group"
                    aria-label={`${headline.value.toFixed(1)} ${t('mediaDetail.hero.outOfTen')}. ${headlineExplain}`}
                    sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 0.5, cursor: 'help' }}
                  >
                    <StarIcon sx={{ color: decorativeColor('warning') }} />
                    <Typography variant="h6" fontWeight={600}>
                      {headline.value.toFixed(1)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {t('mediaDetail.hero.outOfTen')}
                    </Typography>
                    {headlineLabel && (
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ borderBottom: 1, borderColor: 'divider', borderBottomStyle: 'dotted' }}
                      >
                        {headlineLabel}
                      </Typography>
                    )}
                  </Box>
                </Tooltip>
              )}
              {/* Series critic rating */}
              {isSeries(media) && media.critic_rating != null && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="body2" color="text.secondary">
                    {t('mediaDetail.hero.critic')}
                  </Typography>
                  <Typography variant="body1" fontWeight={600}>
                    {Number(media.critic_rating).toFixed(0)}%
                  </Typography>
                </Box>
              )}
              <RatingBadges media={media} />
            </Box>
          )}

          {/* The Rotten Tomatoes consensus, which is about the scores above it
              and travelled with them. */}
          {media.rt_consensus && (
            <Typography
              variant="caption"
              color="text.secondary"
              // No width of its own: it ends at the hero's edge like every
              // other row, and as a plain block it wraps around the poster.
              sx={{ display: 'block', mb: 1.5, fontStyle: 'italic' }}
            >
              "{media.rt_consensus}"
            </Typography>
          )}

          {/* Awards, on the line below the scores — one sentence, not a panel. */}
          {awardsLine && (
            <Box
              sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}
            >
              <EmojiEventsIcon sx={{ color: decorativeColor('warning'), fontSize: 20, flexShrink: 0 }} />
              <Typography variant="body2" color="text.secondary">
                {awardsLine}
              </Typography>
            </Box>
          )}
        </Box>

        {/* Overview, with IMDb's longer synopsis available on request.
            Collapsed by default and never swapped in silently: the long plot
            is a user-submitted synopsis that narrates the whole story, so for
            anything with a twist it gives it away. Only offered when it is
            actually longer — OMDb returns the short blurb when IMDb has no
            long one, and a "read more" that reveals nothing is worse than
            no button.

            No width of its own: it runs to the hero's edge (HERO_MAX_WIDTH
            bounds that on very wide windows), which a box capped at 920px
            left short. It stays a plain block so its lines wrap around the
            floated poster and then take the full width under it. */}
        {(media.overview || media.plot_full) && (
          <Box>
            <Typography variant="body1" color="text.secondary" sx={{ lineHeight: 1.7 }}>
              {showFullPlot && media.plot_full ? shownLong : shownShort}
            </Typography>
            <Box display="flex" alignItems="center" flexWrap="wrap" columnGap={1}>
              {hasLongerPlot && (
                <Button
                  size="small"
                  startIcon={showFullPlot ? <ExpandLessIcon /> : <NotesIcon />}
                  onClick={() => setShowFullPlot((shown) => !shown)}
                  sx={{ mt: 0.5, ml: -1, textTransform: 'none' }}
                >
                  {showFullPlot ? t('mediaDetail.hero.showShortPlot') : t('mediaDetail.hero.showFullPlot')}
                </Button>
              )}
              {localized && (
                <>
                  {shownIsTranslated && (
                    <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                      {t('mediaDetail.hero.machineTranslated')}
                    </Typography>
                  )}
                  <Button
                    size="small"
                    startIcon={<TranslateIcon />}
                    onClick={() => setShowOriginal((shown) => !shown)}
                    sx={{ mt: 0.5, textTransform: 'none' }}
                  >
                    {showOriginal
                      ? t('mediaDetail.hero.showTranslation')
                      : t('mediaDetail.hero.showOriginal')}
                  </Button>
                </>
              )}
            </Box>
          </Box>
        )}
      </Box>
      </Box>

      {/* Confirmation Dialog for Mark Unwatched */}
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('mediaDetail.hero.confirmUnwatchedTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('mediaDetail.hero.confirmUnwatchedBody', { title: media.title })}
          </DialogContentText>
          <DialogContentText sx={{ mt: 1, fontWeight: 500, color: 'warning.main' }}>
            {t('mediaDetail.hero.cannotUndo')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={marking}>
            {t('common.cancel')}
          </Button>
          <Button onClick={handleMarkUnwatched} color="error" variant="contained" disabled={marking}>
            {marking ? t('mediaDetail.hero.marking') : t('mediaDetail.hero.markUnwatched')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Snackbar */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
        message={snackbar.message}
      />

      <TrailerModal
        open={trailerModal.open}
        onClose={() => setTrailerModal({ open: false, watchUrl: null, title: null })}
        watchUrl={trailerModal.watchUrl}
        title={trailerModal.title}
      />
    </>
  )
}

