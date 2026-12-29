import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { SuggestionCard } from './SuggestionCard'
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
    <SuggestionCard title={title} seen={seen} onOpen={onOpen} onStep={onStep}>
      <Typography variant="body2" dir="auto">
        {sentence}
      </Typography>
      {source === 'title' && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          {t('next.critics.fromTheirs')}
        </Typography>
      )}
    </SuggestionCard>
  )
}
