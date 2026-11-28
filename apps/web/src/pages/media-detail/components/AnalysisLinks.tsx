/**
 * How the Film Analysis panel draws what an analysis names (F-212, F-213): a
 * person opens their page, a library title opens in the detail dialog (or its
 * page where there is no dialog host), and a title the library lacks opens
 * TMDb's detail dialog, drawn with a dotted underline so it reads as "not
 * yours" before it is clicked. Where things link is decided by the server
 * (`../analysisLinks.ts` says how); this only draws it.
 */
import { useCallback, useContext, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Chip, Link, Tooltip, Typography } from '@mui/material'
import { Movie as MovieIcon, Tv as TvIcon } from '@mui/icons-material'
import { Link as RouterLink } from 'react-router-dom'
import {
  TmdbExternalDetailModal,
  type TmdbExternalDetailPayload,
} from '../../../components/TmdbExternalDetailModal'
import { useMediaDetailModal } from '../../../hooks/useMediaDetailModal'
import { withServerMessageDetail } from '../../../lib/withServerMessageDetail'
import { personPath } from '../helpers'
import { targetKey, type LinkTarget } from '../analysisLinks'
import { AnalysisExternalContext, type ExternalTitle } from './analysis-external-context'

const titlePath = (mediaType: 'movie' | 'series', id: string) =>
  `/${mediaType === 'movie' ? 'movies' : 'series'}/${id}`

/** A plain left click: anything else (new tab, new window) keeps the link's own behaviour. */
const plainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/** A library title's link opens the detail dialog where one is hosted; a real link otherwise. */
function useTitleClick(target: LinkTarget) {
  const openInDialog = useMediaDetailModal()
  return (event: MouseEvent) => {
    if (target.kind !== 'title' || !openInDialog || !plainClick(event)) return
    event.preventDefault()
    openInDialog(target.mediaType, target.id)
  }
}

/** One linked run of the analysis prose. */
export function AnalysisTargetLink({
  target,
  children,
}: {
  target: LinkTarget
  children: ReactNode
}) {
  const { t } = useTranslation()
  const openExternal = useContext(AnalysisExternalContext)
  const onTitleClick = useTitleClick(target)

  if (target.kind === 'person') {
    return (
      <Link component={RouterLink} to={personPath(target.name)} underline="hover">
        {children}
      </Link>
    )
  }
  if (target.kind === 'title') {
    return (
      <Link
        component={RouterLink}
        to={titlePath(target.mediaType, target.id)}
        onClick={onTitleClick}
        underline="hover"
      >
        {children}
      </Link>
    )
  }
  if (!openExternal) return <>{children}</>
  return (
    <Tooltip title={t('mediaDetail.analysis.notInLibrary')} describeChild>
      <Link
        component="button"
        type="button"
        onClick={() => openExternal(target)}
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
    </Tooltip>
  )
}

function StripChip({ target }: { target: LinkTarget }) {
  const { t } = useTranslation()
  const openExternal = useContext(AnalysisExternalContext)
  const onTitleClick = useTitleClick(target)

  if (target.kind === 'person') {
    return (
      <Chip
        label={target.name}
        size="small"
        variant="outlined"
        component={RouterLink}
        to={personPath(target.name)}
        clickable
      />
    )
  }
  const icon = target.mediaType === 'movie' ? <MovieIcon /> : <TvIcon />
  if (target.kind === 'title') {
    return (
      <Chip
        label={target.label}
        icon={icon}
        size="small"
        variant="outlined"
        component={RouterLink}
        to={titlePath(target.mediaType, target.id)}
        onClick={onTitleClick}
        clickable
      />
    )
  }
  const label = target.year != null ? `${target.label} (${target.year})` : target.label
  if (!openExternal) return <Chip label={label} icon={icon} size="small" variant="outlined" />
  return (
    <Tooltip title={t('mediaDetail.analysis.notInLibrary')} describeChild>
      <Chip
        label={label}
        icon={icon}
        size="small"
        variant="outlined"
        onClick={() => openExternal(target)}
        clickable
        sx={{ borderStyle: 'dashed' }}
      />
    </Tooltip>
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

/** Holds TMDb's detail dialog for the titles an analysis names that the library lacks. */
export function AnalysisExternalHost({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState<ExternalTitle | null>(null)
  const [data, setData] = useState<TmdbExternalDetailPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The answer for a title that is no longer open is dropped.
  const asked = useRef(0)

  const open = useCallback(
    (next: ExternalTitle) => {
      const request = ++asked.current
      setTitle(next)
      setData(null)
      setError(null)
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
      {children}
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
