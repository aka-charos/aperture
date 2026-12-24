/**
 * The job that asks a language model to order each title's nearest neighbours
 * (`order-next-from-here`, F-228): one call a title on the Text Generation
 * role, most watched titles first, stored for every viewer (orderStore.ts).
 *
 * Measured on DeepSeek V4.1 Flash with reasoning `low`: about 5,500 tokens in,
 * a tenth of a cent to a sixth of one a title. A title is asked once, and
 * again only when enough newer titles picked it.
 */

import type { LibraryScope } from '../lib/libraryScope.js'
import { createChildLogger } from '../lib/logger.js'
import { generateShortText, getShortTextWriter } from '../lib/shortText.js'
import type { TitleRef } from '../trails/rules.js'
import { enoughPicks, orderPrompt, orderSystemPrompt, picksWanted, readNumbers } from './orderPrompt.js'
import { orderQuestion } from './orderQuestions.js'
import { dueOrders, removeOrphanedOrders, storeModelOrder, storeOrderFailure } from './orderStore.js'

const logger = createChildLogger('next-order-job')

export const DEFAULT_MAX_NEXT_ORDERS_PER_RUN = 500
/** Calls in flight at once. */
const CONCURRENCY = 6
/** Asked again once when an answer cannot be used. */
const ATTEMPTS = 2
/** This many titles failing in a row is a provider problem, not theirs: the run stops. */
const CONSECUTIVE_FAILURE_LIMIT = 5

export interface NextOrdersOptions {
  /** The enabled libraries, whoever they are open to. */
  scope: LibraryScope
  maxTitles?: number
  onLog?: (level: 'info' | 'warn' | 'error', message: string) => void
  onProgress?: (progress: { processed: number; total: number; current?: string }) => void
  shouldCancel?: () => boolean
}

export interface NextOrdersResult {
  ordered: number
  failed: number
  /** No embedding, too small a library, or gone since the list was read. */
  skipped: number
  /** Titles still due after this run. */
  remaining: number
  cancelled: boolean
  stopped: boolean
}

export async function orderNextFromHere(options: NextOrdersOptions): Promise<NextOrdersResult> {
  const { scope } = options
  const log = options.onLog ?? (() => undefined)
  const shouldCancel = options.shouldCancel ?? (() => false)
  const result: NextOrdersResult = { ordered: 0, failed: 0, skipped: 0, remaining: 0, cancelled: false, stopped: false }

  const writer = await getShortTextWriter()
  const model = `${writer.provider}:${writer.modelId}`
  const orphans = await removeOrphanedOrders()
  if (orphans > 0) log('info', `Removed the stored lists of ${orphans} titles no longer in the library`)
  const due = await dueOrders(scope, Math.max(1, options.maxTitles ?? DEFAULT_MAX_NEXT_ORDERS_PER_RUN))
  log(
    'info',
    `${due.refs.length} of ${due.total} titles due, asked of ${model}${writer.effort ? ` (reasoning ${writer.effort})` : ''}`
  )

  const askOnce = async (system: string, prompt: string, candidates: number): Promise<number[]> => {
    const text = await generateShortText({
      purpose: 'next from here order',
      system,
      prompt,
      temperature: 0,
      maxRetries: 2,
      writer,
    })
    const numbers = readNumbers(text, candidates)
    if (!enoughPicks(numbers.length, candidates)) {
      throw new Error(`The answer held ${numbers.length} usable picks of ${picksWanted(candidates)}`)
    }
    return numbers.slice(0, picksWanted(candidates))
  }

  const order = async (ref: TitleRef): Promise<{ title?: string; status: 'ordered' | 'skipped' }> => {
    const askedAt = new Date()
    const found = await orderQuestion(scope, ref)
    if (found.status === 'missing') return { status: 'skipped' }
    if (found.status === 'tooFew') {
      await storeOrderFailure(ref, `Only ${found.candidates} titles to compare it with`)
      return { status: 'skipped', title: found.title }
    }
    const { subject, candidates } = found.question
    const system = orderSystemPrompt(picksWanted(candidates.length))
    const prompt = orderPrompt(found.question)
    for (let attempt = 1; ; attempt += 1) {
      try {
        const numbers = await askOnce(system, prompt, candidates.length)
        await storeModelOrder({ ref, picks: numbers.map((n) => candidates[n - 1].ref), model, askedAt })
        return { status: 'ordered', title: subject.title }
      } catch (err) {
        if (attempt >= ATTEMPTS || shouldCancel()) {
          throw new Error(`${subject.title}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    }
  }

  let next = 0
  let done = 0
  let failedInARow = 0
  const worker = async () => {
    while (next < due.refs.length && !result.stopped) {
      if (shouldCancel()) {
        result.cancelled = true
        return
      }
      const ref = due.refs[next++]
      let current: string | undefined
      try {
        const { status, title } = await order(ref)
        result[status] += 1
        current = title
        if (status === 'ordered') failedInARow = 0
      } catch (err) {
        // A stopped job's calls end early; that says nothing about the title.
        if (shouldCancel()) continue
        const message = err instanceof Error ? err.message : String(err)
        result.failed += 1
        failedInARow += 1
        log('warn', `Could not order ${message.slice(0, 200)}`)
        await storeOrderFailure(ref, message).catch((storeErr) =>
          logger.warn({ err: storeErr, ref }, 'Could not record a failed order')
        )
        if (failedInARow >= CONSECUTIVE_FAILURE_LIMIT && !result.stopped) {
          result.stopped = true
          log('error', `${CONSECUTIVE_FAILURE_LIMIT} titles failed in a row; stopping`)
        }
      } finally {
        done += 1
        options.onProgress?.({ processed: done, total: due.refs.length, current })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.refs.length) }, worker))
  result.remaining = Math.max(0, due.total - result.ordered - result.failed - result.skipped)
  return result
}
