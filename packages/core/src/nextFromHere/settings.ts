/**
 * The two stored settings of Next from here, each one `system_settings` row:
 * the size of a title page's suggestion list (summarySize.ts holds the rule;
 * absent means the default), and whether the orders a language model made are
 * used, here and in every list that reads them (storedPicks.ts; absent means
 * yes, and off leaves them stored).
 *
 * Both are read on every title page, so a value is kept in memory for
 * `CACHE_MS`; a save here replaces it at once, and a change made any other way
 * (a restore, a hand edit) shows within that time.
 */

import { getSystemSetting, setSystemSetting } from '../settings/systemSettings.js'
import {
  SUMMARY_SIZE_DEFAULT,
  SUMMARY_SIZE_MAX,
  SUMMARY_SIZE_MIN,
  readSummarySize,
  summarySizeProblem,
  type SummarySizeLimits,
} from './summarySize.js'

const KEY = 'next_summary_size'
const MODEL_ORDER_KEY = 'next_model_order'
const CACHE_MS = 60_000

let cached: { value: number; readAt: number } | null = null

export async function getNextSummarySize(): Promise<number> {
  if (cached && Date.now() - cached.readAt < CACHE_MS) return cached.value
  const value = readSummarySize(await getSystemSetting(KEY))
  cached = { value, readAt: Date.now() }
  return value
}

export async function getNextSummarySizeLimits(): Promise<SummarySizeLimits> {
  return {
    value: await getNextSummarySize(),
    default: SUMMARY_SIZE_DEFAULT,
    min: SUMMARY_SIZE_MIN,
    max: SUMMARY_SIZE_MAX,
  }
}

/** Throws a RangeError naming the problem for a value `summarySizeProblem` refuses. */
export async function setNextSummarySize(value: number): Promise<void> {
  const problem = summarySizeProblem(value)
  if (problem) throw new RangeError(`Suggestions on a title page ${problem}`)
  await setSystemSetting(KEY, String(value), "Suggestions on a title's page (Next from here)")
  cached = { value, readAt: Date.now() }
}

let useModelOrder: { value: boolean; readAt: number } | null = null

export async function getUseModelOrder(): Promise<boolean> {
  if (useModelOrder && Date.now() - useModelOrder.readAt < CACHE_MS) return useModelOrder.value
  const value = (await getSystemSetting(MODEL_ORDER_KEY)) !== 'false'
  useModelOrder = { value, readAt: Date.now() }
  return value
}

export async function setUseModelOrder(value: boolean): Promise<void> {
  await setSystemSetting(MODEL_ORDER_KEY, String(value), 'Next from here: list titles in the order a model gave them')
  useModelOrder = { value, readAt: Date.now() }
}
