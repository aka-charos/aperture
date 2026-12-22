import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button, Typography } from '@mui/material'
import SlideshowIcon from '@mui/icons-material/Slideshow'
import VisibilityIcon from '@mui/icons-material/Visibility'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import { TrailerModal } from '@aperture/ui'
import type { SeasonRecap } from '../hooks/useSeasonRecaps'

/**
 * One season's YouTube recap inside the Episodes card. A season the viewer
 * has no record of watching shows it covered: no channel, no thumbnail, just
 * that one exists and a way to lift the cover ("I've seen it"), because they
 * may well have watched it somewhere else. The video's own title is never
 * shown (it can carry spoilers); the heading is ours.
 */
export function SeasonRecapRow({
  recap,
  onReveal,
  onReport,
}: {
  recap: SeasonRecap
  onReveal: (season: number) => void
  onReport: (season: number, videoId: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [playing, setPlaying] = useState(false)
  const [reported, setReported] = useState<'yes' | 'failed' | null>(null)

  const heading =
    recap.covers.from === recap.covers.to
      ? t('mediaDetail.seasons.recap.title', { n: recap.season })
      : t('mediaDetail.seasons.recap.titleRange', { from: recap.covers.from, to: recap.covers.to })
  const captions = t(`mediaDetail.seasons.recap.captions.${recap.englishCaptions}`)
  const minutes = Math.max(1, Math.round(recap.lengthSeconds / 60))

  const report = async () => {
    setReported((await onReport(recap.season, recap.videoId)) ? 'yes' : 'failed')
  }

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
        <SlideshowIcon sx={{ color: 'primary.main' }} />
        <Box sx={{ flex: 1, minWidth: 180 }}>
          <Typography variant="body2" fontWeight={600}>
            {heading}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {reported === 'yes'
              ? t('mediaDetail.seasons.recap.reported')
              : reported === 'failed'
                ? t('mediaDetail.seasons.recap.reportFailed')
                : recap.covered
                  ? t('mediaDetail.seasons.recap.coveredBody')
                  : `${t('mediaDetail.seasons.recap.meta', { minutes, channel: recap.channelName })} · ${captions}`}
          </Typography>
        </Box>
        {reported === 'yes' ? null : recap.covered ? (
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
            <Button size="small" color="inherit" onClick={report} sx={{ textTransform: 'none', opacity: 0.7 }}>
              {t('mediaDetail.seasons.recap.report')}
            </Button>
          </Box>
        )}
      </Box>
      <TrailerModal
        open={playing}
        onClose={() => setPlaying(false)}
        watchUrl={`https://www.youtube.com/watch?v=${recap.videoId}`}
        title={heading}
      />
    </>
  )
}
