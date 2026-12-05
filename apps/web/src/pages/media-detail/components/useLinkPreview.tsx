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
 * scrolling box cannot clip it. It is placed again whenever the card changes
 * size (it opens as a placeholder and grows when its answer lands; Popper
 * itself only re-places on scroll and resize), and may slide along the
 * link's axis to stay inside the window when neither side has room.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react'
import { ClickAwayListener, Popper, useMediaQuery, type PopperProps } from '@mui/material'
import type { LinkTarget } from '../analysisLinks'
import { PREVIEW_CLOSE_DELAY_MS, PREVIEW_OPEN_DELAY_MS, plainClick } from '../linkPreview'
import { LinkPreviewCard } from './AnalysisLinkPreview'
import { AnalysisPreviewLayerContext } from './analysis-external-context'

export function useLinkPreview(target: LinkTarget) {
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)')
  const layer = useContext(AnalysisPreviewLayerContext)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [pinned, setPinned] = useState(false)
  const [fromKeyboard, setFromKeyboard] = useState(false)
  const openTimer = useRef<number>()
  const closeTimer = useRef<number>()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popperRef: PopperProps['popperRef'] = useRef(null)
  const [cardEl, setCardEl] = useState<HTMLDivElement | null>(null)

  // Place the card again whenever it changes size.
  useEffect(() => {
    if (!cardEl || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const instance = popperRef && 'current' in popperRef ? popperRef.current : null
      void instance?.update()
    })
    observer.observe(cardEl)
    return () => observer.disconnect()
  }, [cardEl, popperRef])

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

  const onClick = (event: MouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => {
    if (!plainClick(event)) return
    event.preventDefault()
    if (pinned) {
      close()
      return
    }
    clearTimers()
    setAnchor(event.currentTarget)
    setPinned(true)
    // A key press arrives as a KeyboardEvent, or as a click with no pointer detail.
    setFromKeyboard(!('button' in event) || event.detail === 0)
  }

  const open = anchor != null

  /** Close and put focus back on the link, without scrolling to it. */
  const closeToLink = useCallback(() => {
    const el = anchor
    close()
    el?.focus({ preventScroll: true })
  }, [anchor, close])

  // Escape closes a card the reader opened. A card a resting pointer opened
  // leaves Escape alone, so it still closes the title dialog behind it.
  useEffect(() => {
    if (!open || !pinned) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closeToLink()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open, pinned, closeToLink])

  useEffect(() => {
    if (open && fromKeyboard) buttonRef.current?.focus({ preventScroll: true })
  }, [open, fromKeyboard])

  // The card is drawn apart from the prose, so Tab out of it would leave the
  // analysis: it goes back to the link instead, and the next Tab carries on
  // through the text.
  const onCardKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key !== 'Tab') return
    event.preventDefault()
    closeToLink()
  }

  const card = open ? (
    <Popper
      open
      anchorEl={anchor}
      placement="bottom-start"
      container={layer ?? undefined}
      popperOptions={{ strategy: 'fixed' }}
      popperRef={popperRef}
      modifiers={[
        { name: 'offset', options: { offset: [0, 6] } },
        { name: 'flip', options: { fallbackPlacements: ['top-start', 'bottom-end', 'top-end'] } },
        // altAxis: with no room on either side, slide along the link rather than run off the window.
        { name: 'preventOverflow', options: { padding: 16, altAxis: true, tether: false } },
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
        <div ref={setCardEl}>
          <LinkPreviewCard
            target={target}
            onClose={close}
            buttonRef={buttonRef}
            onKeyDown={onCardKeyDown}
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
