/**
 * What a Stop may do to a viewer's run while its explanations are written.
 *
 * The page serves the newest COMPLETED run, and the activity gate never looks
 * at whether that run's picks have their text. So a run completed without it
 * would put unexplained picks in front of the viewer until something else
 * changed. Two ways out, by what the viewer has to fall back on:
 *
 *  - an earlier list: Stop takes effect at once, and the run it cut short is
 *    stored as failed, so the earlier list stays;
 *  - none (a first run, or a full reset that cleared it): this viewer's
 *    explanations are finished first, and the job stops before the next viewer.
 *
 * Pure; both pipelines use it.
 */

/** Stored on a run that Stop cut short. */
export const STOPPED_RUN_REASON = 'Stopped before its explanations were written; the earlier list stays'

export interface ExplanationStop {
  /** What the explanation writer polls; undefined = nothing ends it early. */
  shouldCancel: (() => boolean) | undefined
  /** Whether the run must not replace the viewer's earlier list. */
  cutShort(written: number, picks: number): boolean
}

export function explanationStop(
  hasEarlierList: boolean,
  shouldCancel: (() => boolean) | undefined
): ExplanationStop {
  const stop = hasEarlierList ? shouldCancel : undefined
  return {
    shouldCancel: stop,
    // The writer returns one text per pick, a template where the model failed:
    // fewer means it was stopped.
    cutShort: (written, picks) => stop?.() === true && written < picks,
  }
}
