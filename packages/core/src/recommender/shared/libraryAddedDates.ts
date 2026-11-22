/**
 * Library sync: writes when the server added each title (and, for series,
 * when it last added an episode and the show's folder) after the batch's
 * main statements. The rows and the statement are `libraryAddedDateRows.ts`
 * (pure, pinned).
 *
 * A separate statement rather than more positional columns in each of the six
 * bulk writes: those are 31-wide unnest lists where one slip shifts every
 * column after it. Written by provider id after the inserts and both updates,
 * so it reaches every row the batch wrote, a taken-over row included (it
 * carries the new id by then).
 *
 * Never throws: a failure costs the dates, not the sync. It is reported in
 * the job's own log (once per job), not only the container's, so an admin
 * looking at blank dates can see why.
 */
import { query } from '../../lib/db.js'
import { createChildLogger } from '../../lib/logger.js'
import { addLog } from '../../jobs/progress.js'
import { planAddedDatesWrite, type AddedDateRow, type AddedDatesTable } from './libraryAddedDateRows.js'

export type { AddedDateRow } from './libraryAddedDateRows.js'

const logger = createChildLogger('sync-added-dates')

/** Jobs already told about a failure, so a failing table is one line, not one per batch. */
const reportedJobs = new Set<string>()
const REPORTED_JOBS_KEPT = 50

export async function writeAddedDates(
  table: AddedDatesTable,
  rows: AddedDateRow[],
  jobId: string
): Promise<void> {
  const plan = planAddedDatesWrite(table, rows)
  if (!plan) return

  try {
    await query(plan.sql, plan.params)
  } catch (err) {
    logger.warn({ err, table, count: rows.length }, 'Failed to write library added dates')
    if (!reportedJobs.has(jobId)) {
      if (reportedJobs.size >= REPORTED_JOBS_KEPT) reportedJobs.clear()
      reportedJobs.add(jobId)
      addLog(
        jobId,
        'warn',
        `⚠️ Could not save when the server added these ${table === 'movies' ? 'movies' : 'shows'}; the title pages will show no date for them until a sync succeeds (${err instanceof Error ? err.message : String(err)})`
      )
    }
  }
}
