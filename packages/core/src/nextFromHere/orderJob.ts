/**
 * The job that asks a language model to order each title's nearest neighbours
 * (`order-next-from-here`, F-228): one call a title on the Text Generation
 * role, most watched titles first, stored for every viewer (orderStore.ts).
 *
 * Measured on DeepSeek V4.1 Flash with reasoning `low`: about 5,500 tokens in,
 * a tenth of a cent to a sixth of one a title. A title is asked once, and
 * again only when enough newer titles picked it.
 */

import { thinkingIsUnknown } from '../analysis/mentionsWriterRules.js'
import { isLocalModelProvider } from '../lib/ai-capabilities/customModels.js'
import type { LibraryScope } from '../lib/libraryScope.js'
import { createChildLogger } from '../lib/logger.js'
import { getOpenRouterModelInfo, isOpenRouterCatalogReadable } from '../lib/openrouter-capabilities.js'
import { generateShortText, getShortTextWriter, type ShortTextWriter } from '../lib/shortText.js'
import { UnusableAnswerError } from '../lib/shortTextPolicy.js'
import { CallAbandonedError, callUnlessStopped } from '../lib/streamStall.js'
import { viewFor } from '../trails/index.js'
import { formatTitleRef, type TitleRef } from '../trails/rules.js'
import { CONSECUTIVE_FAILURE_LIMIT, FailureLedger, type OrderFailure, type OrderFault } from './orderFailures.js'
import {
  MIN_CONTEXT_TOKENS,
  enoughPicks,
  isNamed,
  orderPrompt,
  orderSystemPrompt,
  picksWanted,
  readPicks,
  withinAsked,
  type OrderEntry,
  type OrderQuestion,
} from './orderPrompt.js'
import { findNamedTitles, refsOf } from './namedTitles.js'
import { orderQuestion } from './orderQuestions.js'
import { dueOrders, noteOfferableTitles, removeOrphanedOrders, storeModelOrder, storeOrderFailure } from './orderStore.js'

const logger = createChildLogger('next-order-job')

export const DEFAULT_MAX_NEXT_ORDERS_PER_RUN = 500
/**
 * Calls in flight at once, to a hosted model. A server on the operator's own
 * machine gets one: it usually answers one at a time, the calls do not stream,
 * and Node drops a request that has had no reply for five minutes, so the last
 * of six would time out in the queue the job itself made.
 */
const CONCURRENCY = 6
/** Asked again once when an answer cannot be used. */
const ATTEMPTS = 2
/** The longest one question may take, retries included. */
const ASK_DEADLINE_MS = 10 * 60_000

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

/**
 * Refuses a model this run should not start on. The model is chosen once for
 * the whole run, so what is wrong with it is wrong for every paid call.
 */
async function checkWriter(writer: ShortTextWriter): Promise<void> {
  if (writer.provider !== 'openrouter') return
  const { provider, effort } = writer
  if (thinkingIsUnknown({ provider, effort, catalogReadable: await isOpenRouterCatalogReadable() })) {
    throw new Error(
      "OpenRouter's model list could not be read, so this run cannot tell how to keep the model's thinking short. No title was asked about; run the job again in a few minutes."
    )
  }
  const window = (await getOpenRouterModelInfo(writer.modelId))?.contextLength
  if (window != null && window < MIN_CONTEXT_TOKENS) {
    throw new Error(
      `${writer.modelId} reads at most ${window} tokens at a time and this job needs ${MIN_CONTEXT_TOKENS}. Choose another model for the Text Generation role in Admin > AI.`
    )
  }
}

/** A title that could not be ordered, with whose fault it looks like. */
class OrderError extends Error {
  constructor(
    message: string,
    readonly fault: OrderFault
  ) {
    super(message)
  }
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

export async function orderNextFromHere(options: NextOrdersOptions): Promise<NextOrdersResult> {
  const { scope } = options
  const log = options.onLog ?? (() => undefined)
  const shouldCancel = options.shouldCancel ?? (() => false)
  const result: NextOrdersResult = { ordered: 0, failed: 0, skipped: 0, remaining: 0, cancelled: false, stopped: false }

  const writer = await getShortTextWriter()
  await checkWriter(writer)
  const model = `${writer.provider}:${writer.modelId}`
  const local = isLocalModelProvider(writer.provider)
  const orphans = await removeOrphanedOrders()
  if (orphans > 0) log('info', `Removed the stored lists of ${orphans} titles no longer in the library`)
  await noteOfferableTitles(scope, await viewFor(scope), new Date())
  const due = await dueOrders(scope, Math.max(1, options.maxTitles ?? DEFAULT_MAX_NEXT_ORDERS_PER_RUN))
  log(
    'info',
    `${due.refs.length} of ${due.total} titles due, asked of ${model}${writer.effort ? ` (reasoning ${writer.effort})` : ''}${local ? ', one at a time, without synopses and from the nearest titles only' : ''}`
  )

  const own = { named: 0, held: 0 }
  const askOnce = async (system: string, prompt: string, question: OrderQuestion): Promise<OrderEntry[]> => {
    const { candidates } = question
    const text = await callUnlessStopped({ deadlineMs: ASK_DEADLINE_MS, shouldCancel }, (abortSignal) =>
      generateShortText({
        purpose: 'next from here order',
        system,
        prompt,
        temperature: 0,
        maxRetries: 2,
        writer,
        abortSignal,
      })
    )
    const picks = readPicks(text, candidates.length)
    const offered = picks.filter((pick) => !isNamed(pick)).length
    if (!enoughPicks(offered, candidates.length)) {
      throw new UnusableAnswerError(`The answer held ${offered} usable picks of ${picksWanted(candidates.length)}`)
    }
    return withinAsked(picks, isNamed, picksWanted(candidates.length)).map((pick) => (isNamed(pick) ? pick : candidates[pick - 1].ref))
  }

  const ask = async (question: OrderQuestion): Promise<OrderEntry[]> => {
    const system = orderSystemPrompt(picksWanted(question.candidates.length), { own: !local })
    const prompt = orderPrompt(question, { synopses: !local })
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await askOnce(system, prompt, question)
      } catch (err) {
        // A model that never answered is not asked the same thing again.
        if (attempt < ATTEMPTS && !(err instanceof CallAbandonedError) && !shouldCancel()) continue
        throw new OrderError(
          `${question.subject.title}: ${messageOf(err)}`,
          err instanceof UnusableAnswerError ? 'answer' : 'provider'
        )
      }
    }
  }

  const order = async (ref: TitleRef): Promise<{ title?: string; status: 'ordered' | 'skipped' }> => {
    const askedAt = new Date()
    const found = await orderQuestion(scope, ref)
    if (found.status === 'missing') return { status: 'skipped' }
    if (found.status === 'tooFew') {
      await storeOrderFailure(ref, `Only ${found.candidates} titles to compare it with`)
      return { status: 'skipped', title: found.title }
    }
    const entries = await ask(found.question)
    const view = await viewFor(scope)
    const named = await findNamedTitles(view, entries.filter(isNamed))
    own.named += named.size
    own.held += [...named.values()].filter((title) => title !== null).length
    const picks = refsOf(view, view.index.byRef.get(formatTitleRef(ref)), entries, named)
    await storeModelOrder({ ref, picks, model, askedAt })
    return { status: 'ordered', title: found.question.subject.title }
  }

  const ledger = new FailureLedger<TitleRef>()
  let putAside = 0
  const keep = async (failures: readonly OrderFailure<TitleRef>[]) => {
    putAside += failures.length
    for (const { title, message } of failures) {
      await storeOrderFailure(title, message).catch((err) =>
        logger.warn({ err, ref: title }, 'Could not record a failed order')
      )
    }
  }

  let next = 0
  let done = 0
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
        if (status === 'ordered') await keep(ledger.ordered())
      } catch (err) {
        // A stopped job's calls end early; that says nothing about the title.
        if (shouldCancel()) continue
        const message = messageOf(err)
        const fault = err instanceof OrderError ? err.fault : 'lookup'
        result.failed += 1
        if (fault === 'lookup') logger.warn({ err, ref }, 'Next from here: a title could not be looked up')
        const what = fault === 'lookup' ? `look up what stands near ${ref.type} ${ref.id}:` : 'order'
        log('warn', `Could not ${what} ${message.slice(0, 200)}`)
        if (ledger.failed({ title: ref, message, fault })) {
          result.stopped = true
          log('error', `${CONSECUTIVE_FAILURE_LIMIT} titles failed in a row; stopping. They stay due.`)
        }
      } finally {
        done += 1
        options.onProgress?.({ processed: done, total: due.refs.length, current })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(local ? 1 : CONCURRENCY, due.refs.length) }, worker))
  await keep(ledger.finish())
  if (own.named > 0) log('info', `The model named ${own.named} titles beyond the nearest ones; ${own.held} are in the library`)
  result.remaining = Math.max(0, due.total - result.ordered - result.skipped - putAside)
  return result
}
