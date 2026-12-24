import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button, Typography } from '@mui/material'
import SlideshowIcon from '@mui/icons-material/Slideshow'
import VisibilityIcon from '@mui/icons-material/Visibility'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined'
import { TrailerModal } from '@aperture/ui'
import type { RecapReportReason, SeasonRecap } from '../hooks/useSeasonRecaps'
import { RecapReportDialog } from './RecapReportDialog'

/**
 * One season's YouTube recap inside the Episodes card. A season the viewer
 * has no record of watching shows it covered: no channel, no thumbnail, just
 * that one exists and a way to lift the cover ("I've seen it"), because they
 * may well have watched it somewhere else. The video's own title is never
 * shown (it can carry spoilers); the heading is ours.
 *
 * A recap someone reported as the wrong video stays, covered for everyone
 * with a label saying so, until an admin rules; "Watch anyway" plays it, and
 * the reporter may undo the report.
 */
export function SeasonRecapRow({
  recap,
  onReveal,
  onReport,
  onWithdraw,
}: {
  recap: SeasonRecap
  onReveal: (season: number) => void
  onReport: (season: number, videoId: string, reason: RecapReportReason, note: string) => Promise<boolean>
  onWithdraw: (season: number, videoId: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [playing, setPlaying] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [failure, setFailure] = useState<'report' | 'withdraw' | null>(null)

  const heading =
    recap.covers.from === recap.covers.to
      ? t('mediaDetail.seasons.recap.title', { n: recap.season })
      : t('mediaDetail.seasons.recap.titleRange', { from: recap.covers.from, to: recap.covers.to })
  const captions = t(`mediaDetail.seasons.recap.captions.${recap.englishCaptions}`)
  const minutes = Math.max(1, Math.round(recap.lengthSeconds / 60))

  const send = async (reason: RecapReportReason, note: string) => {
    const ok = await onReport(recap.season, recap.videoId, reason, note)
    setFailure(ok ? null : 'report')
    return ok
  }
  const withdraw = async () => {
    setFailure((await onWithdraw(recap.season, recap.videoId)) ? null : 'withdraw')
  }

  const body =
    failure === 'report'
      ? t('mediaDetail.seasons.recap.reportFailed')
      : failure === 'withdraw'
        ? t('mediaDetail.seasons.recap.withdrawFailed')
        : recap.reported
          ? recap.reportedByYou
            ? t('mediaDetail.seasons.recap.reportedByYouBody')
            : t('mediaDetail.seasons.recap.reportedBody')
          : recap.covered
            ? t('mediaDetail.seasons.recap.coveredBody')
            : `${t('mediaDetail.seasons.recap.meta', { minutes, channel: recap.channelName })} · ${captions}`

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          p: 1.5,
          mb: 1.5,
          borderRadius: 1,
          bgcolor: 'background.default',
          flexWrap: 'wrap',
        }}
      >
        {recap.reported ? (
          <FlagOutlinedIcon sx={{ color: 'warning.main' }} />
        ) : (
          <SlideshowIcon sx={{ color: 'primary.main' }} />
        )}
        <Box sx={{ flex: 1, minWidth: 180 }}>
          <Typography variant="body2" fontWeight={600}>
            {heading}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {body}
          </Typography>
        </Box>
        {recap.reported ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<PlayArrowIcon />}
              onClick={() => setPlaying(true)}
              sx={{ textTransform: 'none' }}
            >
              {t('mediaDetail.seasons.recap.watchAnyway')}
            </Button>
            {recap.reportedByYou && (
              <Button size="small" color="inherit" onClick={withdraw} sx={{ textTransform: 'none', opacity: 0.7 }}>
                {t('mediaDetail.seasons.recap.withdraw')}
              </Button>
            )}
          </Box>
        ) : recap.covered ? (
          <Button
            size="small"
            variant="outlined"
            startIcon={<VisibilityIcon />}
            onClick={() => onReveal(recap.season)}
            sx={{ textTransform: 'none' }}
          >
            {t('mediaDetail.seasons.recap.reveal')}
          </Button>
        ) : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button
              size="small"
              variant="contained"
              startIcon={<PlayArrowIcon />}
              onClick={() => setPlaying(true)}
              sx={{ textTransform: 'none' }}
            >
              {t('mediaDetail.seasons.recap.play')}
            </Button>
            <Button
              size="small"
              color="inherit"
              onClick={() => setReporting(true)}
              sx={{ textTransform: 'none', opacity: 0.7 }}
            >
              {t('mediaDetail.seasons.recap.report')}
            </Button>
          </Box>
        )}
      </Box>
      <RecapReportDialog open={reporting} onClose={() => setReporting(false)} onSend={send} />
      <TrailerModal
        open={playing}
        onClose={() => setPlaying(false)}
        watchUrl={`https://www.youtube.com/watch?v=${recap.videoId}`}
        title={heading}
      />
    </>
  )
}
