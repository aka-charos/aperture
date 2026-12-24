import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Link,
  Stack,
  Typography,
} from '@mui/material'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import CheckIcon from '@mui/icons-material/Check'
import CloseIcon from '@mui/icons-material/Close'
import { TrailerModal } from '@aperture/ui'
import { adminDateTime } from '@/lib/adminFormat'
import { refreshRecapReportCount } from '@/hooks/recapReportCount'

/** One reported recap as `GET /api/recap-reports` sends it (core recaps/reports.ts `ReportedRecap`). */
interface ReportedRecap {
  tmdbId: number
  season: number
  videoId: string
  title: string
  channelName: string
  lengthSeconds: number
  covers: { from: number; to: number }
  showTitle: string | null
  seriesId: string | null
  reports: Array<{
    id: string
    userName: string | null
    reason: string | null
    note: string | null
    createdAt: string
  }>
}

const keyOf = (r: ReportedRecap) => `${r.tmdbId}:${r.season}`

/**
 * Season recaps viewers reported as the wrong video. Until an admin rules,
 * each stays on its show page under a cover saying it was reported, and the
 * recap job leaves the season alone. Confirm rejects the video for that season
 * and the next run looks for another; Dismiss shows it again as before.
 */
export default function RecapReportsRoute() {
  const { t } = useTranslation()
  const [recaps, setRecaps] = useState<ReportedRecap[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ severity: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [playing, setPlaying] = useState<ReportedRecap | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/recap-reports', { credentials: 'include' })
      if (!r.ok) throw new Error(String(r.status))
      const body = (await r.json()) as { recaps?: ReportedRecap[] }
      setRecaps(body.recaps ?? [])
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
      setRecaps((current) => current ?? [])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const resolve = async (recap: ReportedRecap, decision: 'confirm' | 'dismiss') => {
    setBusy(keyOf(recap))
    setMessage(null)
    try {
      const r = await fetch('/api/recap-reports/resolve', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tmdbId: recap.tmdbId, season: recap.season, videoId: recap.videoId, decision }),
      })
      if (r.status === 409) {
        setMessage({ severity: 'info', text: t('admin.recapReports.closedMeanwhile') })
      } else if (!r.ok) {
        setMessage({ severity: 'error', text: t('admin.recapReports.resolveFailed') })
        return
      } else {
        setMessage({
          severity: 'success',
          text: t(decision === 'confirm' ? 'admin.recapReports.confirmed' : 'admin.recapReports.dismissed', {
            show: recap.showTitle ?? `TMDb #${recap.tmdbId}`,
            season: recap.season,
          }),
        })
      }
      setRecaps((current) => (current ?? []).filter((x) => keyOf(x) !== keyOf(recap)))
      refreshRecapReportCount()
    } catch {
      setMessage({ severity: 'error', text: t('admin.recapReports.resolveFailed') })
    } finally {
      setBusy(null)
    }
  }

  const seasonLabel = (r: ReportedRecap) =>
    r.covers.from === r.covers.to
      ? t('admin.recapReports.season', { n: r.season })
      : t('admin.recapReports.seasonRange', { n: r.season, from: r.covers.from, to: r.covers.to })

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: 760 }}>
        {t('admin.recapReports.intro')}
      </Typography>
      {message && (
        <Alert severity={message.severity} onClose={() => setMessage(null)} sx={{ mb: 2 }}>
          {message.text}
        </Alert>
      )}
      {loadFailed && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {t('admin.recapReports.loadFailed')}
        </Alert>
      )}
      {recaps === null ? (
        <CircularProgress size={24} />
      ) : recaps.length === 0 && !loadFailed ? (
        <Typography color="text.secondary">{t('admin.recapReports.empty')}</Typography>
      ) : (
        <Stack spacing={2}>
          {recaps.map((recap) => {
            const key = keyOf(recap)
            const minutes = Math.max(1, Math.round(recap.lengthSeconds / 60))
            return (
              <Card key={key} variant="outlined">
                <CardContent>
                  <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                    <Box sx={{ flex: 1, minWidth: 240 }}>
                      <Typography variant="subtitle1" fontWeight={600}>
                        {recap.seriesId ? (
                          <Link component={RouterLink} to={`/series/${recap.seriesId}`} underline="hover" color="inherit">
                            {recap.showTitle ?? `TMDb #${recap.tmdbId}`}
                          </Link>
                        ) : (
                          (recap.showTitle ?? `TMDb #${recap.tmdbId}`)
                        )}{' '}
                        · {seasonLabel(recap)}
                      </Typography>
                      <Typography variant="body2" sx={{ mt: 0.5 }}>
                        {recap.title}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t('admin.recapReports.videoMeta', { minutes, channel: recap.channelName })}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
                      <Button size="small" variant="outlined" startIcon={<PlayArrowIcon />} onClick={() => setPlaying(recap)}>
                        {t('admin.recapReports.watch')}
                      </Button>
                      <Button
                        size="small"
                        variant="contained"
                        color="error"
                        startIcon={<CheckIcon />}
                        disabled={busy === key}
                        onClick={() => void resolve(recap, 'confirm')}
                      >
                        {t('admin.recapReports.confirm')}
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<CloseIcon />}
                        disabled={busy === key}
                        onClick={() => void resolve(recap, 'dismiss')}
                      >
                        {t('admin.recapReports.dismiss')}
                      </Button>
                    </Stack>
                  </Box>
                  <Stack spacing={1} sx={{ mt: 2 }}>
                    {recap.reports.map((report) => (
                      <Box key={report.id} sx={{ display: 'flex', gap: 1, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <Chip
                          size="small"
                          label={t(`admin.recapReports.reasons.${report.reason ?? 'unknown'}`)}
                          color={report.reason === 'other' || !report.reason ? 'default' : 'warning'}
                          variant="outlined"
                        />
                        <Typography variant="body2">
                          {t('admin.recapReports.reportedBy', {
                            name: report.userName ?? t('admin.recapReports.formerUser'),
                            when: adminDateTime(report.createdAt),
                          })}
                        </Typography>
                        {report.note && (
                          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic', flexBasis: '100%' }}>
                            “{report.note}”
                          </Typography>
                        )}
                      </Box>
                    ))}
                  </Stack>
                </CardContent>
              </Card>
            )
          })}
        </Stack>
      )}
      <TrailerModal
        open={playing !== null}
        onClose={() => setPlaying(null)}
        watchUrl={playing ? `https://www.youtube.com/watch?v=${playing.videoId}` : ''}
        title={playing?.title ?? ''}
      />
    </Box>
  )
}
