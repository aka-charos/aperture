import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button, Paper, Typography } from '@mui/material'
import AltRouteIcon from '@mui/icons-material/AltRoute'
import { TitleTile } from './TitleTile'
import { SEEN_OPACITY } from './trail'
import type { TrailTitle } from './types'

interface SuggestionCardProps {
  title: TrailTitle
  /** Already seen: faded, there only to show what stands at its place. */
  seen: boolean
  /** Printed at the end of the title's line. */
  mark?: string | null
  onOpen: (title: TrailTitle) => void
  /** Make this title the new start, keeping the trail. */
  onStep: (title: TrailTitle) => void
  /** Why it is here. */
  children: ReactNode
}

/**
 * One suggestion: a click anywhere opens its details, and one labelled button
 * steps on from it.
 *
 * The title is the button, stretched over the card by its `::after`, so the
 * card is one stop for the keyboard and a screen reader, and "Next from here"
 * is not a button inside a button. The poster and that button sit above the
 * stretched area: the poster for its hover, the button for its own click.
 */
export function SuggestionCard({ title, seen, mark, onOpen, onStep, children }: SuggestionCardProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Paper
      variant="outlined"
      sx={{
        position: 'relative',
        isolation: 'isolate',
        p: 1.5,
        display: 'flex',
        gap: 1.5,
        alignItems: 'flex-start',
        opacity: seen ? SEEN_OPACITY : 1,
        transition: 'border-color 0.2s ease',
        '&:hover': { borderColor: 'primary.main' },
      }}
    >
      <Box sx={{ position: 'relative', zIndex: 1, flexShrink: 0 }}>
        <TitleTile title={title} onOpen={onOpen} width={92} caption={false} focusable={false} />
      </Box>
      <Box sx={{ minWidth: 0, flex: 1, alignSelf: 'stretch', display: 'flex', flexDirection: 'column' }}>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline', justifyContent: 'space-between' }}>
          <Typography
            id={`${id}-title`}
            component="button"
            type="button"
            variant="subtitle2"
            onClick={() => onOpen(title)}
            sx={{
              lineHeight: 1.3,
              minWidth: 0,
              p: 0,
              border: 0,
              background: 'none',
              color: 'text.primary',
              textAlign: 'start',
              overflowWrap: 'anywhere',
              cursor: 'pointer',
              '&::after': { content: '""', position: 'absolute', inset: 0, borderRadius: 1 },
              '&:focus-visible': { outline: 'none' },
              '&:focus-visible::after': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }}
          >
            {title.title}
            {title.year ? (
              <Typography component="span" variant="body2" color="text.secondary">
                {` (${title.year})`}
              </Typography>
            ) : null}
          </Typography>
          {mark && (
            <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, fontWeight: 600 }}>
              {mark}
            </Typography>
          )}
        </Box>
        <Box sx={{ mt: 0.75, mb: 1 }}>{children}</Box>
        <Button
          id={`${id}-step`}
          aria-labelledby={`${id}-step ${id}-title`}
          size="small"
          startIcon={<AltRouteIcon />}
          onClick={() => onStep(title)}
          sx={{ position: 'relative', zIndex: 1, alignSelf: 'flex-start', mt: 'auto', marginInlineStart: -0.5 }}
        >
          {t('next.actions.step')}
        </Button>
      </Box>
    </Paper>
  )
}
