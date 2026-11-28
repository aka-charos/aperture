import { createContext } from 'react'
import type { LinkTarget } from '../analysisLinks'

/** A title the analysis names that the library lacks: shown in TMDb's detail dialog. */
export type ExternalTitle = Extract<LinkTarget, { kind: 'external' }>

/** Opens TMDb's detail dialog for a title; null outside `AnalysisExternalHost` (the link then draws as text). */
export const AnalysisExternalContext = createContext<((title: ExternalTitle) => void) | null>(null)
