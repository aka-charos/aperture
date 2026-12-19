/**
 * The small info icon between the title and the star rating: a popover with
 * the title's files as the media server holds them now (size, container,
 * subtitles) and, for admins, the folder with a copy button. Read live when
 * it opens (`GET /api/{movies|series}/:id/files`); the API decides what is
 * shown and leaves the folder out for anyone but an admin
 * (apps/api/src/lib/mediaFileInfo.ts). Wording in `../fileInfo.ts`.
 */
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAdminT } from '@/i18n/englishOnly'
import {
  Box,
  Chip,
  CircularProgress,
  IconButton,
  Popover,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import CheckIcon from '@mui/icons-material/Check'
import { formatFileSize, subtitleLanguageName, type MediaFileInfo, type SubtitleLanguage } from '../fileInfo'

type LoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'loaded'; info: MediaFileInfo }

interface FileInfoButtonProps {
  mediaType: 'movies' | 'series'
  id: string
}

export function FileInfoButton({ mediaType, id }: FileInfoButtonProps) {
  const { t, i18n } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [state, setState] = useState<LoadState>({ status: 'idle' })
  // The answer belongs to the title it was asked for: the dialog swaps
  // titles in place, so a late answer for the previous one is dropped.
  const askedFor = useRef(id)

  useEffect(() => {
    askedFor.current = id
    setState({ status: 'idle' })
    setAnchor(null)
  }, [id, mediaType])

  const load = useCallback(async () => {
    const forId = id
    setState({ status: 'loading' })
    try {
      const res = await fetch(`/api/${mediaType}/${forId}/files`, { credentials: 'include' })
      if (!res.ok) throw new Error(String(res.status))
      const info = (await res.json()) as MediaFileInfo
      if (askedFor.current === forId) setState({ status: 'loaded', info })
    } catch {
      if (askedFor.current === forId) setState({ status: 'failed' })
    }
  }, [id, mediaType])

  const open = (event: MouseEvent<HTMLElement>) => {
    setAnchor(event.currentTarget)
    // Read once per title; a read that failed, or reached no server, is
    // asked again on the next open.
    const settled = state.status === 'loaded' && !state.info.unreachable
    if (state.status !== 'loading' && !settled) void load()
  }

  const title = t('mediaDetail.files.title')

  return (
    <>
      <Tooltip title={title}>
        <IconButton
          size="small"
          aria-label={title}
          aria-haspopup="dialog"
          onClick={open}
          sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}
        >
          <InfoOutlinedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Popover
        open={anchor != null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: { p: 2, width: 380, maxWidth: 'calc(100vw - 32px)' } } }}
      >
        <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
          {title}
        </Typography>

        {(state.status === 'loading' || state.status === 'idle') && (
          <Stack direction="row" spacing={1} alignItems="center">
            <CircularProgress size={16} />
            <Typography variant="body2" color="text.secondary">
              {t('mediaDetail.files.loading')}
            </Typography>
          </Stack>
        )}

        {state.status === 'failed' && <FailedLine />}

        {state.status === 'loaded' && (
          <FileFacts info={state.info} series={mediaType === 'series'} locale={i18n.language} />
        )}
      </Popover>
    </>
  )
}

function FailedLine() {
  const { t } = useTranslation()
  return (
    <Typography variant="body2" color="error">
      {t('mediaDetail.files.failed')}
    </Typography>
  )
}

function FileFacts({ info, series, locale }: { info: MediaFileInfo; series: boolean; locale: string }) {
  const { t } = useTranslation()
  const adminT = useAdminT()
  const { summary, folder, fileName, versions } = info
  const total = summary.files
  // Counts are worth showing only where files can disagree.
  const showCounts = total > 1

  return (
    <Stack spacing={1.5}>
      {(folder || fileName) && (
        <Fact label={adminT('adminInline.files.folder')}>
          {folder && <CopyablePath path={folder} />}
          {fileName && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', fontFamily: 'monospace', wordBreak: 'break-all', mt: 0.25 }}
            >
              {fileName}
            </Typography>
          )}
        </Fact>
      )}

      {info.unreachable ? (
        <FailedLine />
      ) : total === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t('mediaDetail.files.noFiles')}
        </Typography>
      ) : (
        <>
          {(summary.totalSize != null || series) && (
            <Fact label={t('mediaDetail.files.size')}>
              <Typography variant="body2">
                {[
                  summary.totalSize != null ? formatFileSize(summary.totalSize, locale) : null,
                  series ? t('mediaDetail.files.episodeFiles', { count: total }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
              {summary.filesWithoutSize > 0 && summary.totalSize != null && (
                <Typography variant="caption" color="text.secondary">
                  {t('mediaDetail.files.sizeMissing', { count: summary.filesWithoutSize })}
                </Typography>
              )}
            </Fact>
          )}

          {versions ? (
            <Fact label={t('mediaDetail.files.versions')}>
              <Stack spacing={0.75}>
                {versions.map((v, i) => (
                  <Box key={i}>
                    <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>
                      {[
                        v.name,
                        v.container?.toUpperCase(),
                        v.size != null ? formatFileSize(v.size, locale) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Typography>
                    {/* Sent only when the versions sit in different folders. */}
                    {v.folder && <CopyablePath path={v.folder} />}
                  </Box>
                ))}
              </Stack>
            </Fact>
          ) : (
            summary.containers.length > 0 && (
              <Fact label={t('mediaDetail.files.container')}>
                <Typography variant="body2">
                  {summary.containers
                    .map((c) => (showCounts ? `${c.name.toUpperCase()} (${c.files})` : c.name.toUpperCase()))
                    .join(' · ')}
                </Typography>
              </Fact>
            )
          )}

          <Fact label={t('mediaDetail.files.subtitles')}>
            {summary.subtitles.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t('mediaDetail.files.noSubtitles')}
              </Typography>
            ) : (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {summary.subtitles.map((s, i) => (
                  <Chip
                    key={`${s.language ?? s.label ?? '?'}-${s.forced}-${i}`}
                    size="small"
                    variant="outlined"
                    label={subtitleChipLabel(s, total, locale, t)}
                  />
                ))}
              </Box>
            )}
          </Fact>
        </>
      )}
    </Stack>
  )
}

function subtitleChipLabel(
  s: SubtitleLanguage,
  total: number,
  locale: string,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const name = subtitleLanguageName(s, locale) ?? t('mediaDetail.files.unknownLanguage')
  const notes = [
    s.forced ? t('mediaDetail.files.forced') : null,
    // "Separate file" only when every copy is one; a mix says how many.
    s.externalFiles === s.files
      ? t('mediaDetail.files.external')
      : s.externalFiles > 0
        ? t('mediaDetail.files.externalIn', { count: s.externalFiles })
        : null,
    total > 1 && s.files < total ? t('mediaDetail.files.inFiles', { count: s.files, total }) : null,
  ].filter(Boolean)
  return notes.length > 0 ? `${name} (${notes.join(', ')})` : name
}

/** A folder in monospace with a button that copies it, and says it did for two seconds. Admins only: nobody else is sent a path. */
function CopyablePath({ path }: { path: string }) {
  const adminT = useAdminT()
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const reset = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(reset.current), [])

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(path)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
    window.clearTimeout(reset.current)
    reset.current = window.setTimeout(() => setCopy('idle'), 2000)
  }

  const copyLabel =
    copy === 'copied'
      ? adminT('adminInline.files.copied')
      : copy === 'failed'
        ? adminT('adminInline.files.copyFailed')
        : adminT('adminInline.files.copyFolder')

  return (
    <Stack direction="row" spacing={0.5} alignItems="flex-start">
      <Typography
        variant="body2"
        sx={{ fontFamily: 'monospace', fontSize: '0.8rem', wordBreak: 'break-all', flex: 1, pt: 0.5 }}
      >
        {path}
      </Typography>
      <Tooltip title={copyLabel}>
        <IconButton size="small" aria-label={adminT('adminInline.files.copyFolder')} onClick={onCopy}>
          {copy === 'copied' ? <CheckIcon fontSize="small" color="success" /> : <ContentCopyIcon fontSize="small" />}
        </IconButton>
      </Tooltip>
    </Stack>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.25 }}>
        {label}
      </Typography>
      {children}
    </Box>
  )
}
