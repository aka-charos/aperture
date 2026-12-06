import { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useNavigate } from 'react-router-dom'
import {
  Box,
  Typography,
  Avatar,
  Button,
  Chip,
  CircularProgress,
  Alert,
  IconButton,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Skeleton,
} from '@mui/material'
import { alpha, useTheme } from '@mui/material/styles'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import PersonIcon from '@mui/icons-material/Person'
import MovieIcon from '@mui/icons-material/Movie'
import TvIcon from '@mui/icons-material/Tv'
import VideocamIcon from '@mui/icons-material/Videocam'
import TranslateIcon from '@mui/icons-material/Translate'
import {
  MoviePoster,
  BaseCarousel,
  CarouselItem,
  getProxiedImageUrl,
} from '@aperture/ui'
import { useUserRatings } from '../hooks/useUserRatings'
import { useWatchStatus } from '../hooks/useWatchStatus'
import { useWatching } from '../hooks/useWatching'
import { usePersonPortrait } from '../hooks/usePersonPortrait'
import { settleRequest } from '../lib/personRefresh'
import { RotatingBackdrop } from '../components/RotatingBackdrop'
import { MediaPosterCard } from '../components/MediaPosterCard'
import { SeasonSelectModal, type SeasonInfo } from './discovery/components/SeasonSelectModal'
import { useSeerrRequest } from './discovery/hooks/useSeerrRequest'
import { RequestSeerrOptionsDialog } from '../components/RequestSeerrOptionsDialog'
import type { SeerrRequestOptions } from '../types/seerrRequest'
import { groupLibraryCredits } from './person-detail/libraryCreditGroups'
import {
  TmdbExternalDetailModal,
  type TmdbExternalDetailPayload,
} from '../components/TmdbExternalDetailModal'
import { withServerMessageDetail } from '../lib/withServerMessageDetail'

interface ContentItem {
  id: string
  title: string
  year: number | null
  posterUrl: string | null
  backdropUrl: string | null
  genres: string[]
  communityRating: number | null
  role?: string
  tmdbId?: string | null
  credits?: string[]
}

/** Who the person is (`GET /api/discover/person/:name/profile`). */
interface PersonProfile {
  name: string
  imageUrl: string | null
  tmdbFallbackImageUrl?: string | null
  overview?: string | null
  /** `overview` in the page's language, when a translation of it is stored. */
  overviewTranslation?: {
    language: string
    sourceLanguage: string
    text: string
    /** Of an earlier version of `overview`: kept until the job translates the new one. */
    outdated?: boolean
  }
  birthDate?: string | null
  deathDate?: string | null
  birthPlace?: string | null
}

/** What the library holds of theirs (`GET /api/discover/person/:name`). */
interface PersonTitles {
  name: string
  movies: ContentItem[]
  series: ContentItem[]
  stats: {
    totalMovies: number
    totalSeries: number
    asActor: number
    asDirector: number
  }
}

interface CreditsGapRow {
  tmdbId: number
  mediaType: 'movie' | 'tv'
  groupKey: string
  roleKind: string
  title: string
  year: number | null
  posterUrl: string | null
}

interface CreditsGapGroup {
  groupKey: string
  label: string
  rows: CreditsGapRow[]
}

interface CreditsGapResponse {
  tmdbPersonId: number | null
  inLibrary: CreditsGapGroup[]
  missing: CreditsGapGroup[]
}

interface SeerrBatchStatus {
  exists: boolean
  status: string
  requested: boolean
  requestStatus?: string
}

const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p'

/** Bio length above which the biography section collapses behind a More toggle. */
const BIO_CLAMP_THRESHOLD = 400

// Person dates come from the media server at midnight UTC; format in UTC to avoid day shifts
function formatPersonDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

function calcAge(birthIso: string, untilIso?: string | null): number | null {
  const birth = new Date(birthIso)
  const until = untilIso ? new Date(untilIso) : new Date()
  if (Number.isNaN(birth.getTime()) || Number.isNaN(until.getTime())) return null
  let age = until.getUTCFullYear() - birth.getUTCFullYear()
  const monthDiff = until.getUTCMonth() - birth.getUTCMonth()
  if (monthDiff < 0 || (monthDiff === 0 && until.getUTCDate() < birth.getUTCDate())) {
    age--
  }
  return age >= 0 ? age : null
}

/** Read by screen readers, not drawn. */
const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const

function preloadImage(src: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve()
    img.onerror = () => resolve()
    img.src = src
  })
}

export function PersonDetailPage() {
  const { name } = useParams<{ name: string }>()
  // One mount per person: nothing of the previous person's page (answers,
  // filters, dialogs, the backdrop) is painted under this one's name.
  return <PersonDetailView key={name ?? ''} name={name ?? ''} />
}

function PersonDetailView({ name }: { name: string }) {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const navigate = useNavigate()
  const { getRating, setRating } = useUserRatings()
  const { isWatched, getEpisodeProgress } = useWatchStatus()
  const { isWatching, toggleWatching } = useWatching()
  // The header draws at once from the name in the address. The media server's
  // record of the person (the quick profile), the full profile (TMDb filling
  // what that record leaves empty) and the library's titles arrive separately,
  // each filling its own part.
  const [profile, setProfile] = useState<PersonProfile | null>(null)
  const [quickPending, setQuickPending] = useState(true)
  const [fullPending, setFullPending] = useState(true)
  const [titles, setTitles] = useState<PersonTitles | null>(null)
  const [titlesLoading, setTitlesLoading] = useState(true)
  const [titlesError, setTitlesError] = useState<string | null>(null)
  const [creditsGap, setCreditsGap] = useState<CreditsGapResponse | null>(null)
  const [creditsGapLoading, setCreditsGapLoading] = useState(false)
  const [seerrStatuses, setSeerrStatuses] = useState<
    Record<number, SeerrBatchStatus>
  >({})
  const [canRequestSeerr, setCanRequestSeerr] = useState(false)
  const [avatarImgVisible, setAvatarImgVisible] = useState(false)
  const [bioExpanded, setBioExpanded] = useState(false)
  // The language the page is displayed in: the biography's translation is asked for in it.
  const lang = i18n.resolvedLanguage ?? i18n.language
  // "Show original" is a choice about one language's translation: it is kept
  // per language, so switching language shows the new language's translation.
  const [bioOriginalLang, setBioOriginalLang] = useState<string | null>(null)
  const bioShowOriginal = bioOriginalLang === lang
  const toggleBioOriginal = () => setBioOriginalLang(bioShowOriginal ? null : lang)
  const [optionsDialogOpen, setOptionsDialogOpen] = useState(false)
  const [optionsTargetRow, setOptionsTargetRow] = useState<CreditsGapRow | null>(null)
  const [pendingSeerrOpts, setPendingSeerrOpts] = useState<SeerrRequestOptions | null>(null)
  const [seasonModalOpen, setSeasonModalOpen] = useState(false)
  const [seasonModalRow, setSeasonModalRow] = useState<CreditsGapRow | null>(null)
  const [seasonModalData, setSeasonModalData] = useState<{
    seasons: SeasonInfo[]
    title: string
    posterPath?: string
  } | null>(null)
  const [seasonModalLoading, setSeasonModalLoading] = useState(false)
  const [tmdbDetailOpen, setTmdbDetailOpen] = useState(false)
  const [tmdbDetailLoading, setTmdbDetailLoading] = useState(false)
  const [tmdbDetailError, setTmdbDetailError] = useState<string | null>(null)
  const [tmdbDetailData, setTmdbDetailData] = useState<TmdbExternalDetailPayload | null>(null)
  const [tmdbDetailCreditsRow, setTmdbDetailCreditsRow] = useState<CreditsGapRow | null>(null)
  const [creditsMediaFilter, setCreditsMediaFilter] = useState<'all' | 'movie' | 'tv'>('all')
  const [creditsRoleFilter, setCreditsRoleFilter] = useState<string>('actor')

  const { submitRequest, fetchTVDetails, isRequesting } = useSeerrRequest()

  useEffect(() => {
    if (!name) return
    const controller = new AbortController()
    const { signal } = controller
    const base = `/api/discover/person/${encodeURIComponent(name)}`

    // Without a profile the header keeps the name and the initial. The full
    // answer holds everything the quick one does, so a quick answer arriving
    // after it is dropped.
    let fullArrived = false
    const profileUrl = `${base}/profile?lang=${encodeURIComponent(lang)}`
    const readProfile = (quick: boolean) =>
      fetch(`${profileUrl}${quick ? '&quick=true' : ''}`, { credentials: 'include', signal })
        .then((r) => (r.ok ? (r.json() as Promise<PersonProfile>) : null))
        .catch(() => null)
    void readProfile(true).then((result) => {
      if (signal.aborted) return
      if (result && !fullArrived) setProfile(result)
      setQuickPending(false)
    })
    void readProfile(false).then((result) => {
      if (signal.aborted) return
      if (result) {
        fullArrived = true
        setProfile(result)
      }
      setFullPending(false)
      // Drawn from the server's cache while TMDb is asked again behind it:
      // ask once more and draw what the check stored (lib/personRefresh.ts).
      const again = settleRequest(profileUrl, result)
      if (!again) return
      void fetch(again, { credentials: 'include', signal })
        .then((r) => (r.ok ? (r.json() as Promise<PersonProfile>) : null))
        .then((fresh) => {
          if (fresh && !signal.aborted) setProfile(fresh)
        })
        .catch(() => undefined)
    })

    return () => controller.abort()
  }, [name, lang])

  // The titles are the same in every language: not asked again when it changes.
  useEffect(() => {
    if (!name) return
    const controller = new AbortController()
    const { signal } = controller
    const base = `/api/discover/person/${encodeURIComponent(name)}`
    void fetch(`${base}/titles`, { credentials: 'include', signal })
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => null)) as { message?: string; error?: string } | null
          throw new Error(body?.message || body?.error || `HTTP ${r.status}`)
        }
        return r.json() as Promise<PersonTitles>
      })
      .then((result) => {
        if (signal.aborted) return
        setTitles(result)
        const again = settleRequest(`${base}/titles`, result)
        if (!again) return
        void fetch(again, { credentials: 'include', signal })
          .then((r) => (r.ok ? (r.json() as Promise<PersonTitles>) : null))
          .then((fresh) => {
            if (fresh && !signal.aborted) setTitles(fresh)
          })
          .catch(() => undefined)
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setTitlesError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!signal.aborted) setTitlesLoading(false)
      })

    return () => controller.abort()
  }, [name])

  useEffect(() => {
    if (!name) return
    const controller = new AbortController()
    const { signal } = controller
    setCreditsGapLoading(true)
    const gapUrl = `/api/discover/person/${encodeURIComponent(name)}/credits-gap`
    const readGap = (url: string) =>
      fetch(url, { credentials: 'include', signal }).then((r) =>
        r.ok ? (r.json() as Promise<CreditsGapResponse>) : null
      )
    const showGap = (g: CreditsGapResponse | null) => {
      if (signal.aborted) return
      setCreditsGap(g)
      const flatMissing = g?.missing.flatMap((gr) => gr.rows) ?? []
      if (g?.tmdbPersonId != null && flatMissing.length > 0) {
        const items = flatMissing.map((m) => ({
          tmdbId: m.tmdbId,
          mediaType: (m.mediaType === 'movie' ? 'movie' : 'series') as 'movie' | 'series',
        }))
        void fetch('/api/seerr/status/batch', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
          signal,
        })
          .then((r) => r.json())
          .then((d: { statuses?: Record<number, SeerrBatchStatus> }) => {
            if (d?.statuses && !signal.aborted) setSeerrStatuses(d.statuses)
          })
          .catch(() => {})

        const probe = flatMissing[0]
        const mt = probe.mediaType === 'movie' ? 'movie' : 'tv'
        void fetch(`/api/seerr/status/${mt}/${probe.tmdbId}`, { credentials: 'include', signal })
          .then((r) => r.json())
          .then((d: { canRequest?: boolean }) => {
            if (!signal.aborted) setCanRequestSeerr(d.canRequest === true)
          })
          .catch(() => {
            if (!signal.aborted) setCanRequestSeerr(false)
          })
      }
    }
    void readGap(gapUrl)
      .then((g) => {
        showGap(g)
        // Drawn from the server's cache while TMDb is asked again behind it:
        // ask once more and draw what the check stored (lib/personRefresh.ts).
        const again = signal.aborted ? null : settleRequest(gapUrl, g)
        if (!again) return
        void readGap(again)
          .then((fresh) => {
            if (fresh) showGap(fresh)
          })
          .catch(() => undefined)
      })
      .catch(() => {})
      .finally(() => {
        if (!signal.aborted) setCreditsGapLoading(false)
      })
    return () => controller.abort()
  }, [name])

  const decodedName = useMemo(() => decodeURIComponent(name || ''), [name])

  const { displaySrc: avatarSrc, onImageError: handleAvatarError } = usePersonPortrait({
    personName: decodedName,
    mediaImageUrl: profile?.imageUrl,
    tmdbImageUrl: profile?.tmdbFallbackImageUrl,
  })

  useEffect(() => {
    setAvatarImgVisible(false)
  }, [avatarSrc])

  // Collect backdrop URLs from movies and series (must be before early returns)
  const backdropUrls = useMemo(() => {
    if (!titles) return []
    const movieBackdrops = titles.movies.map(m => m.backdropUrl)
    const seriesBackdrops = titles.series.map(s => s.backdropUrl)
    return [...movieBackdrops, ...seriesBackdrops]
  }, [titles])

  // Library titles by medium and role, like the TMDb section below. TMDb's
  // roles join once the credits lookup lands; until then the media server's.
  const libraryCreditGroups = useMemo(() => {
    if (!titles) return []
    const tmdbInLibrary = (creditsGap?.inLibrary ?? []).flatMap((group) => group.rows)
    return groupLibraryCredits(titles.movies, titles.series, tmdbInLibrary)
  }, [titles, creditsGap?.inLibrary])

  const creditsMissingGroupsFiltered = useMemo(() => {
    if (!creditsGap?.missing) return []
    return creditsGap.missing
      .map((group) => {
        if (group.rows.length === 0) return null
        const [media, role] = group.groupKey.split(':')
        if (creditsMediaFilter !== 'all' && media !== creditsMediaFilter) return null
        if (creditsRoleFilter !== 'all' && role !== creditsRoleFilter) return null
        return group
      })
      .filter((g): g is CreditsGapGroup => g != null)
  }, [creditsGap?.missing, creditsMediaFilter, creditsRoleFilter])

  const birthDate = profile?.birthDate ?? null
  const deathDate = profile?.deathDate ?? null
  const birthPlace = profile?.birthPlace ?? null
  const bioTranslation = profile?.overviewTranslation ?? null
  const overview = (bioTranslation && !bioShowOriginal ? bioTranslation.text : null) ?? profile?.overview ?? null
  const birthDateText = birthDate ? formatPersonDate(birthDate, i18n.language) : null
  const deathDateText = deathDate ? formatPersonDate(deathDate, i18n.language) : null
  const currentAge = birthDate && !deathDate ? calcAge(birthDate) : null
  const ageAtDeath = birthDate && deathDate ? calcAge(birthDate, deathDate) : null
  const bioNeedsClamp = (overview?.length ?? 0) > BIO_CLAMP_THRESHOLD

  // A part holds its placeholder until no answer still on its way could fill
  // it: the quick profile shows what the media server holds, and the full one
  // may add what it lacks. The library rows wait for the biography above them,
  // so nothing lands above a row once it is drawn.
  const profileKnown = !quickPending || !fullPending
  const datesPending = !profileKnown || (fullPending && !birthDate && !birthPlace)
  const bioPending = !profileKnown || (fullPending && !overview)
  const rowsReady = !titlesLoading && !bioPending

  const markCreditsRowRequested = (tmdbId: number) => {
    setSeerrStatuses((prev) => ({
      ...prev,
      [tmdbId]: {
        ...(prev[tmdbId] ?? {
          exists: false,
          status: 'unknown',
          requested: false,
        }),
        requested: true,
        requestStatus: 'pending',
      },
    }))
  }

  const handleCreditsRequest = (row: CreditsGapRow) => {
    setOptionsTargetRow(row)
    setOptionsDialogOpen(true)
  }

  const handleSeerrOptionsConfirm = async (opts: SeerrRequestOptions) => {
    const row = optionsTargetRow
    setOptionsDialogOpen(false)
    setOptionsTargetRow(null)
    if (!row) return
    if (row.mediaType === 'tv') {
      setPendingSeerrOpts(opts)
      setSeasonModalLoading(true)
      setSeasonModalRow(row)
      setSeasonModalOpen(true)
      const details = await fetchTVDetails(row.tmdbId)
      setSeasonModalData(details)
      setSeasonModalLoading(false)
    } else {
      const result = await submitRequest(row.tmdbId, 'movie', row.title, undefined, undefined, opts)
      if (result.success) markCreditsRowRequested(row.tmdbId)
    }
  }

  const handleCreditsSeasonSubmit = async (seasons: number[]) => {
    if (!seasonModalRow) return
    const result = await submitRequest(
      seasonModalRow.tmdbId,
      'series',
      seasonModalRow.title,
      undefined,
      seasons,
      pendingSeerrOpts ?? undefined
    )
    if (result.success) markCreditsRowRequested(seasonModalRow.tmdbId)
    setSeasonModalOpen(false)
    setSeasonModalRow(null)
    setSeasonModalData(null)
    setPendingSeerrOpts(null)
  }

  const openTmdbDetailModal = (row: CreditsGapRow) => {
    if (seasonModalOpen) return
    setTmdbDetailCreditsRow(row)
    setTmdbDetailOpen(true)
    setTmdbDetailLoading(true)
    setTmdbDetailError(null)
    setTmdbDetailData(null)
    const path = row.mediaType === 'movie' ? 'movie' : 'tv'
    void fetch(`/api/discover/tmdb/${path}/${row.tmdbId}`, { credentials: 'include' })
      .then(async (r) => {
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as { error?: string }
          throw new Error(j.error || t('personDetail.failedLoadDetails'))
        }
        return r.json() as Promise<TmdbExternalDetailPayload>
      })
      .then(async (payload) => {
        const backdropUrl = payload.backdropPath
          ? `${TMDB_IMG_BASE}/w1280${payload.backdropPath}`
          : null
        const posterUrl = payload.posterPath
          ? `${TMDB_IMG_BASE}/w780${payload.posterPath}`
          : null
        if (backdropUrl) {
          await preloadImage(backdropUrl)
        } else if (posterUrl) {
          await preloadImage(posterUrl)
        }
        setTmdbDetailData(payload)
      })
      .catch((e: unknown) => {
        setTmdbDetailError(e instanceof Error ? e.message : t('personDetail.failedLoadDetails'))
      })
      .finally(() => {
        setTmdbDetailLoading(false)
      })
  }

  const closeTmdbDetailModal = () => {
    setTmdbDetailOpen(false)
    setTmdbDetailError(null)
    setTmdbDetailData(null)
    setTmdbDetailCreditsRow(null)
  }

  const renderCreditsMissingItem = (row: CreditsGapRow) => {
    const st = seerrStatuses[row.tmdbId]
    const available = st?.status === 'available' || st?.exists === true
    const pending = st?.requested === true || st?.requestStatus === 'pending'
    const showRequest = canRequestSeerr && !available && !pending
    const posterUrl = row.posterUrl ? getProxiedImageUrl(row.posterUrl, '') : null

    return (
      <CarouselItem key={`${row.groupKey}-${row.mediaType}-${row.tmdbId}`}>
        {/* Full width of the slot the carousel sized (fitItems). */}
        <Box sx={{ width: '100%', position: 'relative' }}>
          <MediaPosterCard
            tmdbId={row.tmdbId}
            title={row.title}
            year={row.year}
            posterUrl={posterUrl}
            mediaType={row.mediaType === 'movie' ? 'movie' : 'series'}
            inLibrary={false}
            seerrStatus={
              st
                ? {
                    requested: st.requested,
                    requestStatus: st.requestStatus as
                      | 'pending'
                      | 'approved'
                      | 'declined'
                      | 'unknown'
                      | undefined,
                  }
                : undefined
            }
            canRequest={showRequest}
            isRequesting={isRequesting(row.tmdbId)}
            onRequest={() => void handleCreditsRequest(row)}
            sourceLabel="Credits"
            sourceColor="#01b4e4"
            onClick={() => {
              if (!seasonModalOpen) openTmdbDetailModal(row)
            }}
            compactMeta
          />
        </Box>
      </CarouselItem>
    )
  }

  const tmdbDetailSt = tmdbDetailCreditsRow
    ? seerrStatuses[tmdbDetailCreditsRow.tmdbId]
    : undefined
  const tmdbDetailSeerrAvailable =
    tmdbDetailSt?.status === 'available' || tmdbDetailSt?.exists === true
  const tmdbDetailSeerrPending =
    tmdbDetailSt?.requested === true || tmdbDetailSt?.requestStatus === 'pending'
  const tmdbDetailCanRequest =
    !!tmdbDetailCreditsRow &&
    canRequestSeerr &&
    !tmdbDetailSeerrAvailable &&
    !tmdbDetailSeerrPending

  return (
    <Box>
      {/* Header with rotating backdrop */}
      <Box
        sx={{
          position: 'relative',
          mx: { xs: -2, sm: -3 },
          mt: { xs: -2, sm: -3 },
          px: { xs: 2, sm: 3 },
          pt: 3,
          pb: 4,
          minHeight: 200,
        }}
      >
        {/* Rotating fanart backdrop: mounted once the titles are in, since it
            reads its list once. */}
        {titles && <RotatingBackdrop backdropUrls={backdropUrls} />}

        {/* Content overlay */}
        <Box sx={{ position: 'relative', zIndex: 2 }}>
          {/* Back button */}
          <IconButton
            onClick={() => navigate(-1)}
            sx={{
              mb: 2,
              bgcolor: 'rgba(0,0,0,0.4)',
              color: 'white',
              '&:hover': { bgcolor: 'rgba(0,0,0,0.6)' },
            }}
          >
            <ArrowBackIcon />
          </IconButton>

          <Box display="flex" alignItems="center" gap={{ xs: 2, sm: 3 }}>
            {/* Person Avatar */}
            <Avatar
              src={avatarSrc ?? undefined}
              onError={handleAvatarError}
              slotProps={{
                img: {
                  onLoad: () => setAvatarImgVisible(true),
                  style: {
                    opacity: avatarSrc ? (avatarImgVisible ? 1 : 0) : 1,
                    transition: 'opacity 0.2s ease',
                  },
                },
              }}
              sx={{
                width: { xs: 80, sm: 120 },
                height: { xs: 80, sm: 120 },
                bgcolor: 'primary.dark',
                fontSize: '2.5rem',
                border: '4px solid',
                borderColor: 'primary.main',
                boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
              }}
            >
              {decodedName.charAt(0)}
            </Avatar>

            {/* Person Info */}
            <Box flex={1} minWidth={0}>
              <Typography 
                variant="h4" 
                fontWeight={700} 
                mb={1}
                sx={{
                  textShadow: (t) => t.palette.surface.heroTextShadow,
                  fontSize: { xs: '1.6rem', sm: '2.125rem' },
                  overflowWrap: 'anywhere',
                }}
              >
                {decodedName}
              </Typography>

              {datesPending && (
                <Skeleton variant="text" width={240} sx={{ fontSize: '0.875rem' }} />
              )}
              {birthDateText && (
                <Typography
                  variant="body2"
                  sx={{ textShadow: (t) => t.palette.surface.heroTextShadow, opacity: 0.9 }}
                >
                  {currentAge != null
                    ? t('personDetail.bornAge', { date: birthDateText, age: currentAge })
                    : t('personDetail.born', { date: birthDateText })}
                  {birthPlace ? ` · ${birthPlace}` : ''}
                </Typography>
              )}
              {!birthDateText && birthPlace && (
                <Typography
                  variant="body2"
                  sx={{ textShadow: (t) => t.palette.surface.heroTextShadow, opacity: 0.9 }}
                >
                  {birthPlace}
                </Typography>
              )}
              {deathDateText && (
                <Typography
                  variant="body2"
                  sx={{ textShadow: (t) => t.palette.surface.heroTextShadow, opacity: 0.9 }}
                >
                  {ageAtDeath != null
                    ? t('personDetail.diedAge', { date: deathDateText, age: ageAtDeath })
                    : t('personDetail.died', { date: deathDateText })}
                </Typography>
              )}

              <Box
                display="flex"
                flexWrap="wrap"
                gap={1}
                mt={datesPending || birthDateText || birthPlace || deathDateText ? 1 : 0}
              >
                {titlesLoading &&
                  [0, 1, 2].map((i) => (
                    <Skeleton key={i} variant="rounded" width={88} height={24} sx={{ borderRadius: 4 }} />
                  ))}
                {titles && titles.stats.asActor > 0 && (
                  <Chip
                    icon={<PersonIcon />}
                    label={`${titles.stats.asActor} as Actor`}
                    size="small"
                    sx={{ bgcolor: alpha(theme.palette.primary.main, 0.6), backdropFilter: 'blur(4px)' }}
                  />
                )}
                {titles && titles.stats.asDirector > 0 && (
                  <Chip
                    icon={<VideocamIcon />}
                    label={`${titles.stats.asDirector} as Director`}
                    size="small"
                    sx={{ bgcolor: alpha(theme.palette.secondary.main, 0.6), backdropFilter: 'blur(4px)' }}
                  />
                )}
                {titles && (
                  <>
                    <Chip
                      icon={<MovieIcon />}
                      label={`${titles.stats.totalMovies} Movies`}
                      size="small"
                      sx={{ bgcolor: (t) => alpha(t.palette.background.paper, 0.6), backdropFilter: 'blur(4px)' }}
                    />
                    <Chip
                      icon={<TvIcon />}
                      label={`${titles.stats.totalSeries} Series`}
                      size="small"
                      sx={{ bgcolor: (t) => alpha(t.palette.background.paper, 0.6), backdropFilter: 'blur(4px)' }}
                    />
                  </>
                )}
              </Box>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Content */}
      <Box sx={{ px: { xs: 0, sm: 3 }, py: 4 }}>
        {/* Biography */}
        {bioPending && (
          <Box mb={4} maxWidth="120ch">
            <Skeleton variant="text" width={140} sx={{ fontSize: '1.25rem', mb: 0.5 }} />
            <Skeleton variant="text" />
            <Skeleton variant="text" />
            <Skeleton variant="text" width="60%" />
          </Box>
        )}
        {overview && (
          <Box mb={4} maxWidth="120ch">
            <Typography variant="h6" fontWeight={600} gutterBottom>
              {t('personDetail.biography')}
            </Typography>
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{
                whiteSpace: 'pre-line',
                ...(bioNeedsClamp && !bioExpanded
                  ? {
                      display: '-webkit-box',
                      WebkitLineClamp: 4,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }
                  : {}),
              }}
            >
              {overview}
            </Typography>
            {bioNeedsClamp && (
              <Button
                size="small"
                onClick={() => setBioExpanded((prev) => !prev)}
                sx={{ mt: 0.5, minWidth: 0, px: 0 }}
              >
                {bioExpanded ? t('personDetail.bioLess') : t('personDetail.bioMore')}
              </Button>
            )}
            {bioTranslation?.outdated === true && !bioShowOriginal ? (
              // A translation of an earlier biography: kept in the reader's
              // language until the job translates the new one, said so, with
              // the updated original a click away. With the original on screen
              // the notice gives way to the plain row's "Show translation".
              <Alert
                severity="info"
                icon={<TranslateIcon fontSize="inherit" />}
                sx={{ mt: 1 }}
                action={
                  <Button
                    color="inherit"
                    size="small"
                    onClick={toggleBioOriginal}
                    sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}
                  >
                    {t('personDetail.bioShowUpdated')}
                  </Button>
                }
              >
                {t('personDetail.bioOutdated')}
              </Alert>
            ) : bioTranslation && (
              <Box display="flex" alignItems="center" gap={1} flexWrap="wrap" sx={{ mt: 0.5 }}>
                {!bioShowOriginal && (
                  <Typography variant="caption" color="text.secondary">
                    {t('mediaDetail.hero.machineTranslated')}
                  </Typography>
                )}
                <Button
                  size="small"
                  startIcon={<TranslateIcon />}
                  onClick={toggleBioOriginal}
                  sx={{ textTransform: 'none' }}
                >
                  {bioShowOriginal ? t('mediaDetail.hero.showTranslation') : t('mediaDetail.hero.showOriginal')}
                </Button>
              </Box>
            )}
          </Box>
        )}

        {/* In the library, by medium and role */}
        {!rowsReady && (
          <Box mb={4}>
            <BaseCarousel
              title={
                <>
                  <Box component="span" sx={visuallyHidden}>
                    {t('common.loading')}
                  </Box>
                  <Skeleton variant="text" width={220} aria-hidden />
                </>
              }
              loading
              fitItems
            >
              {null}
            </BaseCarousel>
          </Box>
        )}
        {rowsReady && titlesError && (
          <Alert severity="error" sx={{ mb: 4 }}>
            {t('personDetail.errorLoad')}
            <Typography variant="body2" component="div" sx={{ mt: 0.5 }}>
              {withServerMessageDetail(t, titlesError)}
            </Typography>
          </Alert>
        )}
        {rowsReady && libraryCreditGroups.map((group) => (
          <Box key={group.groupKey} mb={4}>
            <BaseCarousel
              title={t('personDetail.creditGroup.title', {
                media: t(group.media === 'movie' ? 'personDetail.moviesCarousel' : 'personDetail.seriesCarousel'),
                role: t(`personDetail.creditGroup.role.${group.role}`),
              })}
              subtitle={t('personDetail.creditGroup.inLibrary', { count: group.items.length })}
              hasItems={group.items.length > 0}
              fitItems
            >
              {group.media === 'movie'
                ? group.items.map((movie) => (
                <CarouselItem key={movie.id}>
                  <MoviePoster
                    title={movie.title}
                    year={movie.year}
                    posterUrl={movie.posterUrl}
                    rating={movie.communityRating}
                    genres={movie.genres}
                    userRating={getRating('movie', movie.id)}
                    watched={isWatched('movie', movie.id)}
                    onRate={(rating) => setRating('movie', movie.id, rating)}
                    onClick={() => navigate(`/movies/${movie.id}`)}
                    size="medium"
                    responsive
                  />
                </CarouselItem>
                  ))
                : group.items.map((series) => (
                <CarouselItem key={series.id}>
                  <MoviePoster
                    title={series.title}
                    year={series.year}
                    posterUrl={series.posterUrl}
                    rating={series.communityRating}
                    genres={series.genres}
                    userRating={getRating('series', series.id)}
                    watched={isWatched('series', series.id)}
                    episodeProgress={getEpisodeProgress('series', series.id)}
                    onRate={(rating) => setRating('series', series.id, rating)}
                    isWatching={isWatching(series.id)}
                    onWatchingToggle={() => toggleWatching(series.id)}
                    onClick={() => navigate(`/series/${series.id}`)}
                    size="medium"
                    responsive
                  />
                </CarouselItem>
                  ))}
            </BaseCarousel>
          </Box>
        ))}

        {creditsGapLoading && rowsReady && (
          <Box display="flex" justifyContent="center" py={2}>
            <CircularProgress size={28} />
          </Box>
        )}

        {!creditsGapLoading &&
          rowsReady &&
          creditsGap?.tmdbPersonId != null &&
          creditsGap.missing.some((g) => g.rows.length > 0) && (
            <Box mb={4}>
              <Typography variant="h6" fontWeight={600} gutterBottom>
                Not in your library
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                TMDb credits not matched to your visible library (up to 80 titles). Grouped by
                medium and role; the same title can appear more than once if credits differ (e.g.
                actor and producer).
              </Typography>

              <Box display="flex" flexWrap="wrap" gap={2} alignItems="center" sx={{ mb: 2 }}>
                <FormControl size="small" sx={{ minWidth: 140 }}>
                  <InputLabel id="credits-media-filter-label">
                    {t('personDetail.creditsFilterMedia')}
                  </InputLabel>
                  <Select
                    labelId="credits-media-filter-label"
                    label={t('personDetail.creditsFilterMedia')}
                    value={creditsMediaFilter}
                    onChange={(e) =>
                      setCreditsMediaFilter(e.target.value as 'all' | 'movie' | 'tv')
                    }
                  >
                    <MenuItem value="all">All</MenuItem>
                    <MenuItem value="movie">Movies</MenuItem>
                    <MenuItem value="tv">TV</MenuItem>
                  </Select>
                </FormControl>
                <FormControl size="small" sx={{ minWidth: 180 }}>
                  <InputLabel id="credits-role-filter-label">
                    {t('personDetail.creditsFilterRole')}
                  </InputLabel>
                  <Select
                    labelId="credits-role-filter-label"
                    label={t('personDetail.creditsFilterRole')}
                    value={creditsRoleFilter}
                    onChange={(e) => setCreditsRoleFilter(e.target.value)}
                  >
                    <MenuItem value="all">All roles</MenuItem>
                    <MenuItem value="actor">Acting</MenuItem>
                    <MenuItem value="director">Director</MenuItem>
                    <MenuItem value="producer">Producer</MenuItem>
                    <MenuItem value="writer">Writer</MenuItem>
                    <MenuItem value="creator">Creator</MenuItem>
                    <MenuItem value="other">Other crew</MenuItem>
                  </Select>
                </FormControl>
              </Box>

              {creditsMissingGroupsFiltered.length === 0 && (
                <Alert severity="info" sx={{ mb: 2 }}>
                  No credits match the current filters.
                </Alert>
              )}

              {creditsMissingGroupsFiltered.map((group) => (
                <Box key={group.groupKey} mb={4}>
                  <BaseCarousel
                    title={group.label}
                    subtitle={`${group.rows.length} not in your library`}
                    hasItems={group.rows.length > 0}
                    fitItems
                  >
                    {group.rows.map(renderCreditsMissingItem)}
                  </BaseCarousel>
                </Box>
              ))}

              <RequestSeerrOptionsDialog
                open={optionsDialogOpen}
                mediaType={optionsTargetRow?.mediaType === 'tv' ? 'series' : 'movie'}
                title={optionsTargetRow?.title ?? ''}
                onClose={() => {
                  setOptionsDialogOpen(false)
                  setOptionsTargetRow(null)
                }}
                onConfirm={handleSeerrOptionsConfirm}
              />

              <SeasonSelectModal
                open={seasonModalOpen}
                onClose={() => {
                  setSeasonModalOpen(false)
                  setSeasonModalRow(null)
                  setSeasonModalData(null)
                  setPendingSeerrOpts(null)
                }}
                onSubmit={handleCreditsSeasonSubmit}
                title={seasonModalData?.title || seasonModalRow?.title || ''}
                posterPath={seasonModalData?.posterPath}
                seasons={seasonModalData?.seasons || []}
                loading={seasonModalLoading}
              />
            </Box>
          )}

        {/* Empty state */}
        {rowsReady && titles && titles.movies.length === 0 && titles.series.length === 0 && (
          <Alert severity="info">
            No content found for {decodedName} in your library.
          </Alert>
        )}

        <TmdbExternalDetailModal
          open={tmdbDetailOpen}
          onClose={closeTmdbDetailModal}
          loading={tmdbDetailLoading}
          error={tmdbDetailError}
          data={tmdbDetailData}
          sourceLabel="TMDb credits"
          canRequest={tmdbDetailCanRequest}
          isRequesting={
            tmdbDetailCreditsRow ? isRequesting(tmdbDetailCreditsRow.tmdbId) : false
          }
          seerrAvailable={tmdbDetailSeerrAvailable}
          seerrPending={tmdbDetailSeerrPending}
          onRequest={
            tmdbDetailCreditsRow
              ? () => void handleCreditsRequest(tmdbDetailCreditsRow)
              : undefined
          }
        />
      </Box>
    </Box>
  )
}

