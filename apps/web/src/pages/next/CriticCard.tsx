import { useTranslation } from 'react-i18next'
import { Box, Paper, Typography } from '@mui/material'
import { TitleTile } from './TitleTile'
import { SEEN_OPACITY } from './trail'
import type { NextCriticItem, TrailTitle } from './types'

interface CriticCardProps {
  item: NextCriticItem
  onOpen: (title: TrailTitle) => void
  onStep: (title: TrailTitle) => void
}

/**
 * A title critics tie to the start, and the sentence that ties them. When the
 * sentence is from this title's own analysis it speaks of this title ("It
 * borrows from…"), so the card says whose analysis it is.
 */
export function CriticCard({ item, onOpen, onStep }: CriticCardProps) {
  const { t } = useTranslation()
  const { title, sentence, source, seen } = item
  return (
    <Paper
      variant="outlined"
      sx={{ p: 1.5, display: 'flex', gap: 1.5, alignItems: 'flex-start', opacity: seen ? SEEN_OPACITY : 1 }}
    >
      <TitleTile title={title} onOpen={onOpen} onFollow={onStep} width={92} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="subtitle2" sx={{ lineHeight: 1.3 }}>
          {title.title}
          {title.year ? (
            <Typography component="span" variant="body2" color="text.secondary">
              {` (${title.year})`}
            </Typography>
          ) : null}
        </Typography>
        <Typography variant="body2" dir="auto" sx={{ mt: 0.75 }}>
          {sentence}
        </Typography>
        {source === 'title' && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            {t('next.critics.fromTheirs', { title: title.title })}
          </Typography>
        )}
      </Box>
    </Paper>
  )
}
