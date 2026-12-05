/**
 * When an analysis link's preview card opens and closes. A pointer that can
 * hover opens it by resting on the link and closes it by leaving link and card
 * alike; a plain click or tap opens it and keeps it open until a click
 * elsewhere or Escape. Either way the reader stays in the analysis: the card's
 * button is what opens the person or title. A click with a modifier (new tab,
 * new window) keeps the link's own behaviour.
 *
 * The popper is drawn in the host's layer (inside the title dialog's focus
 * trap, never inside a paragraph) and positioned `fixed` so the panel's
 * scrolling box cannot clip it.
 */
import { useCallback, useContext, useEffect, useRef, useState, type MouseEvent } from 'react'
import { ClickAwayListener, Popper, useMediaQuery } from '@mui/material'
import type { LinkTarget } from '../analysisLinks'
import { PREVIEW_CLOSE_DELAY_MS, PREVIEW_OPEN_DELAY_MS } from '../linkPreview'
import { LinkPreviewCard } from './AnalysisLinkPreview'
import { AnalysisPreviewLayerContext } from './analysis-external-context'

/** A plain left click: anything else (new tab, new window) keeps the link's own behaviour. */
export const plainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

export function useLinkPreview(target: LinkTarget) {
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)')
  const layer = useContext(AnalysisPreviewLayerContext)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [pinned, setPinned] = useState(false)
  const [fromKeyboard, setFromKeyboard] = useState(false)
  const openTimer = useRef<number>()
  const closeTimer = useRef<number>()
  const buttonRef = useRef<HTMLButtonElement>(null)

  const clearTimers = () => {
    window.clearTimeout(openTimer.current)
    window.clearTimeout(closeTimer.current)
  }
  useEffect(() => clearTimers, [])

  const close = useCallback(() => {
    clearTimers()
    setAnchor(null)
    setPinned(false)
    setFromKeyboard(false)
  }, [])

  const scheduleClose = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(close, PREVIEW_CLOSE_DELAY_MS)
  }
  const keepOpen = () => window.clearTimeout(closeTimer.current)

  const onMouseEnter = (event: MouseEvent<HTMLElement>) => {
    if (!canHover) return
    keepOpen()
    if (anchor) return
    const el = event.currentTarget
    window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => setAnchor(el), PREVIEW_OPEN_DELAY_MS)
  }

  const onMouseLeave = () => {
    window.clearTimeout(openTimer.current)
    if (!pinned) scheduleClose()
  }

  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (!plainClick(event)) return
    event.preventDefault()
    if (pinned) {
      close()
      return
    }
    clearTimers()
    setAnchor(event.currentTarget)
    setPinned(true)
    // A keyboard press of a link or button arrives as a click with no pointer detail.
    setFromKeyboard(event.detail === 0)
  }

  const open = anchor != null

  // Escape closes it and hands focus back to the link.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      const el = anchor
      close()
      el?.focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open, anchor, close])

  useEffect(() => {
    if (open && fromKeyboard) buttonRef.current?.focus()
  }, [open, fromKeyboard])

  const card = open ? (
    <Popper
      open
      anchorEl={anchor}
      placement="bottom-start"
      container={layer ?? undefined}
      popperOptions={{ strategy: 'fixed' }}
      modifiers={[
        { name: 'offset', options: { offset: [0, 6] } },
        { name: 'flip', options: { fallbackPlacements: ['top-start', 'bottom-end', 'top-end'] } },
        { name: 'preventOverflow', options: { padding: 16 } },
      ]}
      sx={{ zIndex: (theme) => theme.zIndex.modal + 1 }}
    >
      <ClickAwayListener
        onClickAway={(event) => {
          // A click on the link itself is the link's own toggle.
          if (anchor && event.target instanceof Node && anchor.contains(event.target)) return
          close()
        }}
      >
        <div>
          <LinkPreviewCard
            target={target}
            onClose={close}
            buttonRef={buttonRef}
            onMouseEnter={keepOpen}
            onMouseLeave={pinned ? undefined : scheduleClose}
          />
        </div>
      </ClickAwayListener>
    </Popper>
  ) : null

  return {
    triggerProps: {
      onMouseEnter,
      onMouseLeave,
      onClick,
      'aria-haspopup': 'dialog' as const,
      'aria-expanded': open,
    },
    card,
  }
}
