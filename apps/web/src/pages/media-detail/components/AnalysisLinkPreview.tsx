/**
 * The card over a name in a title analysis: the basics of a person or a title
 * without leaving the analysis, and a button to open it in full. What it shows
 * is decided by `../linkPreview.ts`; when it opens and closes, by
 * `./useLinkPreview.tsx`.
 */
import { useContext, useEffect, useState, type KeyboardEvent, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Avatar, Box, Button, Paper, Skeleton, Stack, Typography } from '@mui/material'
import {
  Movie as MovieIcon,
  Person as PersonIcon,
  Star as StarIcon,
  Tv as TvIcon,
} from '@mui/icons-material'
import { getProxiedImageUrl } from '@aperture/ui'
import { settledAnswer, settleRequest } from '../../../lib/personRefresh'
import { useMediaDetailModal } from '../../../hooks/useMediaDetailModal'
import { usePersonPortrait } from '../../../hooks/usePersonPortrait'
import { useGenreLabel } from '../../../lib/genreLabel'
import { formatRuntime } from '../hooks/useMediaDetail'
import { personPath } from '../helpers'
import type { LinkTarget } from '../analysisLinks'
import { previewFrom, previewRequests, type PersonPreview, type TitlePreview } from '../linkPreview'
import { AnalysisExternalContext, AnalysisPreviewCacheContext } from './analysis-external-context'

const CARD_WIDTH = 420

/**
 * The synopsis or biography: the one part of the card that gives way. The card
 * is a column no taller than the window, so on a short screen this scrolls
 * (without passing the wheel on to the page) and the header and button stay.
 */
const TEXT_SX = {
  mt: 0.75,
  flex: '0 1 auto',
  minHeight: '4.5em',
  maxHeight: 340,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
} as const

/** The header row and the footer never shrink. */
const FIXED_SX = { flexShrink: 0 } as const

async function readJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as Record<string, unknown>
}

/** One request through the panel's cache; a failure leaves the cache so the next card asks again. */
function cachedJson(cache: Map<string, Promise<Record<string, unknown>>> | null, url: string) {
  const held = cache?.get(url)
  if (held) return held
  const asked = readJson(url)
  cache?.set(url, asked)
  asked.catch(() => cache?.delete(url))
  return asked
}

type Answer = Record<string, unknown> | null | undefined

/** The card's answers as they arrive: undefined = still coming, null = failed. */
function usePreviewAnswers(target: LinkTarget): Answer[] {
  const { i18n } = useTranslation()
  const cache = useContext(AnalysisPreviewCacheContext)
  const lang = i18n.resolvedLanguage ?? i18n.language
  // Keyed by the addresses, not the target object: the panel builds a new
  // object for the same name on every render, which must not restart the card.
  const requestKey = previewRequests(target, lang).join('\n')
  const [answers, setAnswers] = useState<Answer[]>(() =>
    requestKey.split('\n').map(() => undefined)
  )

  useEffect(() => {
    let live = true
    const urls = requestKey.split('\n')
    setAnswers(urls.map(() => undefined))
    const show = (i: number, body: Answer) => {
      if (live) setAnswers((prev) => prev.map((a, j) => (j === i ? body : a)))
    }
    urls.forEach((url, i) => {
      cachedJson(cache, url).then(
        (body) => {
          show(i, body)
          // Drawn from the server's cache while TMDb is asked again behind
          // it: ask once more and draw what the check stored. The panel's
          // cache then keeps a settled answer (the newer one, else the one on
          // screen), so the next card on this name never asks again.
          const again = settleRequest(url, body)
          if (!again) return
          void readJson(again)
            .catch(() => null)
            .then((fresh) => {
              cache?.set(url, Promise.resolve(settledAnswer(fresh ?? body)))
              if (fresh) show(i, fresh)
            })
        },
        () => show(i, null)
      )
    })
    return () => {
      live = false
    }
  }, [cache, requestKey])

  return answers
}

/**
 * The button that opens the whole thing: the title's detail, the person's
 * page, or TMDb's dialog, handed the detail the card already loaded.
 */
function useOpenTarget(target: LinkTarget, loaded: Answer, onDone: () => void) {
  const navigate = useNavigate()
  const openInDialog = useMediaDetailModal()
  const openExternal = useContext(AnalysisExternalContext)
  return () => {
    onDone()
    if (target.kind === 'person') navigate(personPath(target.name))
    else if (target.kind === 'title') {
      if (openInDialog) openInDialog(target.mediaType, target.id)
      else navigate(`/${target.mediaType === 'movie' ? 'movies' : 'series'}/${target.id}`)
    } else openExternal?.(target, loaded ?? undefined)
  }
}

function LoadingBody({ round }: { round: boolean }) {
  return (
    <>
      <Stack direction="row" spacing={1.5} sx={FIXED_SX}>
        <Skeleton
          variant={round ? 'circular' : 'rounded'}
          width={round ? 64 : 72}
          height={round ? 64 : 108}
          sx={{ flexShrink: 0 }}
        />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Skeleton width="80%" />
          <Skeleton width="50%" />
          <Skeleton width="65%" />
        </Box>
      </Stack>
      <Box sx={{ mt: 0.75 }}>
        <Skeleton />
        <Skeleton />
        <Skeleton />
        <Skeleton width="60%" />
      </Box>
    </>
  )
}

const clamp = (lines: number) => ({
  display: '-webkit-box',
  WebkitLineClamp: lines,
  WebkitBoxOrient: 'vertical' as const,
  overflow: 'hidden',
})

function TitleBody({ preview }: { preview: TitlePreview }) {
  const { t } = useTranslation()
  const genreLabel = useGenreLabel()
  const [posterFailed, setPosterFailed] = useState(false)
  const poster = preview.posterUrl
    ? preview.posterIsProxied
      ? getProxiedImageUrl(preview.posterUrl)
      : preview.posterUrl
    : null
  const facts = [
    preview.years,
    preview.runtimeMinutes ? formatRuntime(preview.runtimeMinutes) : null,
    preview.seasons ? t('mediaDetail.analysis.preview.seasons', { count: preview.seasons }) : null,
  ].filter(Boolean)
  const Icon = preview.mediaType === 'movie' ? MovieIcon : TvIcon

  return (
    <>
      <Stack direction="row" spacing={1.5} sx={FIXED_SX}>
        {poster && !posterFailed ? (
          <Box
            component="img"
            src={poster}
            alt=""
            loading="lazy"
            onError={() => setPosterFailed(true)}
            sx={{ width: 72, height: 108, objectFit: 'cover', borderRadius: 1, flexShrink: 0 }}
          />
        ) : (
          <Box
            sx={{
              width: 72,
              height: 108,
              borderRadius: 1,
              flexShrink: 0,
              bgcolor: 'action.hover',
              display: 'grid',
              placeItems: 'center',
              color: 'text.disabled',
            }}
          >
            <Icon />
          </Box>
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.3, ...clamp(2) }}>
            {preview.title}
          </Typography>
          {(facts.length > 0 || preview.rating != null) && (
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.75 }}
            >
              {facts.join(' · ')}
              {preview.rating != null && (
                <Box
                  component="span"
                  sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25 }}
                  aria-label={t('mediaDetail.analysis.preview.rating', {
                    rating: preview.rating.toFixed(1),
                  })}
                >
                  {facts.length > 0 && <span aria-hidden>·</span>}
                  <StarIcon sx={{ fontSize: '0.9rem', color: 'warning.main' }} aria-hidden />
                  <span aria-hidden>{preview.rating.toFixed(1)}</span>
                </Box>
              )}
            </Typography>
          )}
          {preview.genres.length > 0 && (
            <Typography variant="caption" color="text.secondary" component="div" sx={clamp(1)}>
              {preview.genres.slice(0, 3).map(genreLabel).join(', ')}
            </Typography>
          )}
          {preview.kind === 'external' && (
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={{ fontStyle: 'italic' }}
            >
              {t('mediaDetail.analysis.notInLibrary')}
            </Typography>
          )}
        </Box>
      </Stack>
      {preview.synopsis && (
        <Typography variant="body2" sx={TEXT_SX}>
          {preview.synopsis.text}
        </Typography>
      )}
    </>
  )
}

function PersonBody({
  preview,
  titlesPending,
}: {
  preview: PersonPreview
  titlesPending: boolean
}) {
  const { t } = useTranslation()
  const { displaySrc, onImageError } = usePersonPortrait({
    personName: preview.name,
    mediaImageUrl: preview.imageUrl,
    tmdbImageUrl: preview.tmdbImageUrl,
  })
  const life = [
    preview.lifespan ??
      (preview.born != null
        ? t('mediaDetail.analysis.preview.born', { year: preview.born })
        : null),
    preview.birthPlace,
  ].filter(Boolean)
  const counts =
    preview.movies != null && preview.series != null && preview.movies + preview.series > 0
      ? [
          preview.movies > 0
            ? t('mediaDetail.analysis.preview.films', { count: preview.movies })
            : null,
          preview.series > 0
            ? t('mediaDetail.analysis.preview.series', { count: preview.series })
            : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null

  return (
    <>
      <Stack direction="row" spacing={1.5} sx={FIXED_SX}>
        <Avatar
          src={displaySrc}
          alt=""
          slotProps={{ img: { onError: onImageError, loading: 'lazy' } }}
          sx={{ width: 64, height: 64, flexShrink: 0 }}
        >
          <PersonIcon />
        </Avatar>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
            {preview.name}
          </Typography>
          {life.length > 0 && (
            <Typography variant="caption" color="text.secondary" component="div" sx={clamp(2)}>
              {life.join(' · ')}
            </Typography>
          )}
          {counts ? (
            <Typography variant="caption" color="text.secondary" component="div">
              {t('mediaDetail.analysis.preview.inLibrary', { counts })}
            </Typography>
          ) : (
            titlesPending && <Skeleton width="70%" sx={{ fontSize: '0.75rem' }} />
          )}
        </Box>
      </Stack>
      {preview.biography && (
        <Typography variant="body2" sx={TEXT_SX}>
          {preview.biography.text}
        </Typography>
      )}
      {preview.biography && preview.biographyOutdated && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ ...FIXED_SX, mt: 0.5 }}>
          {t('mediaDetail.analysis.preview.bioOutdated')}
        </Typography>
      )}
    </>
  )
}

/** The card itself, drawn in the popper `useLinkPreview` places. */
export function LinkPreviewCard({
  target,
  onClose,
  buttonRef,
  onMouseEnter,
  onMouseLeave,
  onKeyDown,
}: {
  target: LinkTarget
  onClose: () => void
  /** Focused when the card was opened from the keyboard. */
  buttonRef?: Ref<HTMLButtonElement>
  onMouseEnter?: () => void
  onKeyDown?: (event: KeyboardEvent) => void
  onMouseLeave?: () => void
}) {
  const { t } = useTranslation()
  const answers = usePreviewAnswers(target)
  const main = answers[0]
  const open = useOpenTarget(target, main, onClose)
  const preview = main ? previewFrom(target, answers) : null
  const shortened =
    preview?.kind === 'person' ? preview.biography?.cut === true : preview?.synopsis?.cut === true
  const label =
    target.kind === 'person'
      ? target.name
      : (preview && preview.kind !== 'person' && preview.title) || target.label

  return (
    <Paper
      role="dialog"
      aria-label={label}
      elevation={8}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onKeyDown={onKeyDown}
      sx={{
        width: `min(${CARD_WIDTH}px, calc(100vw - 32px))`,
        maxHeight: 'calc(100dvh - 32px)',
        p: 1.5,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {main === undefined && <LoadingBody round={target.kind === 'person'} />}
      {main === null && (
        <Typography variant="body2" color="text.secondary">
          {t('mediaDetail.analysis.preview.failed')}
        </Typography>
      )}
      {preview?.kind === 'person' && (
        <PersonBody preview={preview} titlesPending={answers[1] === undefined} />
      )}
      {preview && preview.kind !== 'person' && <TitleBody preview={preview} />}
      <Box sx={{ ...FIXED_SX, display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
        {shortened && (
          <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>
            {t('mediaDetail.analysis.preview.continues')}
          </Typography>
        )}
        <Button size="small" onClick={open} ref={buttonRef} sx={{ ml: 'auto' }}>
          {t(
            target.kind === 'person'
              ? 'mediaDetail.analysis.preview.openPerson'
              : target.kind === 'title'
                ? 'mediaDetail.analysis.preview.openTitle'
                : 'mediaDetail.analysis.preview.openExternal'
          )}
        </Button>
      </Box>
    </Paper>
  )
}
