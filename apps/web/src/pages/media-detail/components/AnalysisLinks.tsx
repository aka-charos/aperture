/**
 * How the Film Analysis panel draws what an analysis names (F-212, F-213). A
 * name opens a preview card (`./useLinkPreview.tsx`): hovering it with a mouse
 * or clicking or tapping it shows the person's or title's basics without
 * leaving the analysis, and the card's button opens the person's page, the
 * library title's detail, or TMDb's dialog for a title the library lacks. A
 * library link keeps its address, so a click with a modifier still opens it in
 * a new tab. A title the library lacks is drawn with a dotted underline so it
 * reads as "not yours" before it is opened. Where things link is decided by
 * the server (`../analysisLinks.ts` says how); this only draws it.
 */
import { useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Chip, Link, Typography } from '@mui/material'
import { Movie as MovieIcon, Tv as TvIcon } from '@mui/icons-material'
import { Link as RouterLink } from 'react-router-dom'
import {
  TmdbExternalDetailModal,
  type TmdbExternalDetailPayload,
} from '../../../components/TmdbExternalDetailModal'
import { withServerMessageDetail } from '../../../lib/withServerMessageDetail'
import { personPath } from '../helpers'
import { targetKey, type LinkTarget } from '../analysisLinks'
import {
  AnalysisExternalContext,
  AnalysisPreviewCacheContext,
  AnalysisPreviewLayerContext,
  type ExternalTitle,
} from './analysis-external-context'
import { useLinkPreview } from './useLinkPreview'

const titlePath = (mediaType: 'movie' | 'series', id: string) =>
  `/${mediaType === 'movie' ? 'movies' : 'series'}/${id}`

/** One linked run of the analysis prose. */
export function AnalysisTargetLink({
  target,
  children,
}: {
  target: LinkTarget
  children: ReactNode
}) {
  const openExternal = useContext(AnalysisExternalContext)
  const { triggerProps, card } = useLinkPreview(target)

  if (target.kind === 'external' && !openExternal) return <>{children}</>
  const link =
    target.kind === 'external' ? (
      <Link
        component="button"
        type="button"
        {...triggerProps}
        underline="always"
        sx={{
          font: 'inherit',
          verticalAlign: 'baseline',
          textAlign: 'start',
          textDecorationStyle: 'dotted',
          textUnderlineOffset: '0.2em',
        }}
      >
        {children}
      </Link>
    ) : (
      <Link
        component={RouterLink}
        to={target.kind === 'person' ? personPath(target.name) : titlePath(target.mediaType, target.id)}
        {...triggerProps}
        underline="hover"
      >
        {children}
      </Link>
    )
  return (
    <>
      {link}
      {card}
    </>
  )
}

function StripChip({ target }: { target: LinkTarget }) {
  const openExternal = useContext(AnalysisExternalContext)
  const { triggerProps, card } = useLinkPreview(target)

  const icon = target.kind === 'person' ? undefined : target.mediaType === 'movie' ? <MovieIcon /> : <TvIcon />
  const label =
    target.kind === 'person'
      ? target.name
      : target.kind === 'external' && target.year != null
        ? `${target.label} (${target.year})`
        : target.label
  if (target.kind === 'external' && !openExternal) {
    return <Chip label={label} icon={icon} size="small" variant="outlined" />
  }
  const chip =
    target.kind === 'external' ? (
      <Chip
        label={label}
        icon={icon}
        size="small"
        variant="outlined"
        {...triggerProps}
        clickable
        sx={{ borderStyle: 'dashed' }}
      />
    ) : (
      <Chip
        label={label}
        icon={icon}
        size="small"
        variant="outlined"
        component={RouterLink}
        to={target.kind === 'person' ? personPath(target.name) : titlePath(target.mediaType, target.id)}
        {...triggerProps}
        clickable
      />
    )
  return (
    <>
      {chip}
      {card}
    </>
  )
}

/**
 * What a section names, under a TRANSLATION: one chip each, in the order the
 * original names them, since the translated prose mostly respells names and
 * translates titles and so cannot be linked where they stand.
 */
export function AnalysisStrip({
  items,
  headingKey,
}: {
  items: readonly LinkTarget[]
  headingKey: string
}) {
  const { t } = useTranslation()
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.75 }}>
        {t(headingKey)}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
        {items.map((target) => (
          <StripChip key={targetKey(target)} target={target} />
        ))}
      </Box>
    </Box>
  )
}

/**
 * Holds what the panel's links share: TMDb's detail dialog for the titles an
 * analysis names that the library lacks, the preview cards' answers, and the
 * layer the cards are drawn in.
 */
export function AnalysisExternalHost({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [previewCache] = useState(() => new Map<string, Promise<Record<string, unknown>>>())
  const [layer, setLayer] = useState<HTMLElement | null>(null)
  const [title, setTitle] = useState<ExternalTitle | null>(null)
  const [data, setData] = useState<TmdbExternalDetailPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The answer for a title that is no longer open is dropped.
  const asked = useRef(0)

  const open = useCallback(
    (next: ExternalTitle, loaded?: Record<string, unknown>) => {
      const request = ++asked.current
      setTitle(next)
      setError(null)
      // Its preview card already holds the detail: shown as it is, asked again never.
      if (loaded) {
        setData(loaded as unknown as TmdbExternalDetailPayload)
        setLoading(false)
        return
      }
      setData(null)
      setLoading(true)
      const path = next.mediaType === 'movie' ? 'movie' : 'tv'
      const failed = t('mediaDetail.analysis.externalFailed')
      // The reader's own words, with the server's reason after them when it gave one.
      let shown = failed
      fetch(`/api/discover/tmdb/${path}/${next.tmdbId}`, { credentials: 'include' })
        .then(async (res) => {
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string }
            if (body.error) shown = `${failed} ${withServerMessageDetail(t, body.error)}`
            throw new Error(shown)
          }
          return (await res.json()) as TmdbExternalDetailPayload
        })
        .then((payload) => {
          if (asked.current === request) setData(payload)
        })
        .catch(() => {
          if (asked.current === request) setError(shown)
        })
        .finally(() => {
          if (asked.current === request) setLoading(false)
        })
    },
    [t]
  )

  const close = () => {
    asked.current += 1
    setTitle(null)
    setData(null)
    setError(null)
    setLoading(false)
  }

  return (
    <AnalysisExternalContext.Provider value={open}>
      <AnalysisPreviewCacheContext.Provider value={previewCache}>
        <AnalysisPreviewLayerContext.Provider value={layer}>{children}</AnalysisPreviewLayerContext.Provider>
      </AnalysisPreviewCacheContext.Provider>
      <div ref={setLayer} />
      <TmdbExternalDetailModal
        open={title != null}
        onClose={close}
        loading={loading}
        error={error}
        data={data}
        sourceLabel={t('mediaDetail.analysis.externalSource')}
      />
    </AnalysisExternalContext.Provider>
  )
}
