/**
 * Widths the title page lays itself out by. Every size on the page follows its
 * own width, not the window's, because the page also renders in the title
 * dialog and in a pane narrowed by the assistant dock.
 */

/**
 * The page's own width at which the hero and the columns below it take their
 * side padding: roughly the 600px window breakpoint (`sm`) it replaces, less
 * the page's own padding. One number for both, so their edges line up.
 */
const ROOMY_MIN_WIDTH_PX = 560

/** The container query for "roomy", against a named container. */
export function roomyQuery(container: string): string {
  return `@container ${container} (min-width: ${ROOMY_MIN_WIDTH_PX}px)`
}

/** The container the whole title page names, for the parts outside the hero. */
export const TITLE_PAGE_CONTAINER = 'titlePage'
