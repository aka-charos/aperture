import { createContext } from 'react'
import type { LinkTarget } from '../analysisLinks'

/** A title the analysis names that the library lacks: shown in TMDb's detail dialog. */
export type ExternalTitle = Extract<LinkTarget, { kind: 'external' }>

/**
 * Opens TMDb's detail dialog for a title, with the detail when a preview card
 * already loaded it (the dialog then asks nothing); null outside
 * `AnalysisExternalHost` (the link then draws as text).
 */
export const AnalysisExternalContext = createContext<
  ((title: ExternalTitle, loaded?: Record<string, unknown>) => void) | null
>(null)

/**
 * The preview cards' answers, by request address, for as long as the panel is
 * open: a card shown twice asks once. Null outside `AnalysisExternalHost` (each
 * card then asks for itself).
 */
export const AnalysisPreviewCacheContext = createContext<Map<string, Promise<Record<string, unknown>>> | null>(null)

/**
 * Where the preview cards are drawn: an element the host puts beside the
 * panel, so a card is never a block inside a paragraph and stays within the
 * title dialog's focus trap. Null outside the host (cards then go to the body).
 */
export const AnalysisPreviewLayerContext = createContext<HTMLElement | null>(null)
