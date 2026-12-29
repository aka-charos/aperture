import { useId, type MouseEvent, type ReactNode } from 'react'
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
 * The card takes the click itself and the title is a button beside it, for the
 * keyboard and a screen reader. Never lay a control over the card instead: the
 * text under it can then be neither selected nor edited in place (the inline
 * editor finds a string by the element clicked).
 */
export function SuggestionCard({ title, seen, mark, onOpen, onStep, children }: SuggestionCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const openFromCard = (event: MouseEvent<HTMLElement>) => {
    // Its buttons answer for themselves.
    if ((event.target as Element).closest('button')) return
    // The end of a drag across the text, to copy it, is a click too.
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
    onOpen(title)
  }
  return (
    <Paper
      variant="outlined"
      onClick={openFromCard}
      sx={{
        p: 1.5,
        display: 'flex',
        gap: 1.5,
        alignItems: 'flex-start',
        cursor: 'pointer',
        opacity: seen ? SEEN_OPACITY : 1,
        transition: 'border-color 0.2s ease',
        '&:hover': { borderColor: 'primary.main' },
      }}
    >
      <TitleTile title={title} width={92} caption={false} />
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
              borderRadius: 0.5,
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 3 },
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
          sx={{ alignSelf: 'flex-start', mt: 'auto', marginInlineStart: -0.5 }}
        >
          {t('next.actions.step')}
        </Button>
      </Box>
    </Paper>
  )
}
