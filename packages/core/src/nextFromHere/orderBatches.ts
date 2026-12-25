/**
 * Orders made outside the app: the titles due, written as files an agent works
 * through, and its answers read back (apps/api/src/nextOrders.ts is the command
 * line for it). They are stored exactly as the job's own, so the two can take
 * turns: whatever one has done, the other finds no longer due. F-228.
 */

import type { LibraryScope } from '../lib/libraryScope.js'
import { createChildLogger } from '../lib/logger.js'
import { viewFor } from '../trails/index.js'
import { parseTitleRef } from '../trails/rules.js'
import { findNamedTitles, refsOf } from './namedTitles.js'
import {
  batchKey,
  batchText,
  isNamed,
  readBatchAnswers,
  type OrderBatchKey,
  type OrderQuestion,
} from './orderPrompt.js'
import { orderQuestion } from './orderQuestions.js'
import { dueOrders, noteOfferableTitles, storeModelOrder } from './orderStore.js'

const logger = createChildLogger('next-order-batches')

/** Lookups at once while a batch is built: each holds a pooled connection. */
const CONCURRENCY = 4

export interface ExportedBatch {
  /** 'batch-001'; the three files of a batch share it. */
  name: string
  text: string
  key: OrderBatchKey
}

export function picksFileName(batch: string): string {
  return `${batch}.picks.json`
}

/** Writes nothing: a title stays due until its answer is imported, so work one export through before the next. */
export async function exportOrderBatches(
  scope: LibraryScope,
  options: { titles: number; perBatch: number }
): Promise<{
  batches: ExportedBatch[]
  due: number
  /** Too little to compare them with, or gone. */
  skipped: number
  /** Their candidates could not be read; they stay due. */
  failed: number
}> {
  const askedAt = new Date()
  await noteOfferableTitles(scope, await viewFor(scope), askedAt)
  const due = await dueOrders(scope, options.titles)
  const questions = new Array<OrderQuestion | null>(due.refs.length).fill(null)
  let next = 0
  let failed = 0
  const worker = async () => {
    while (next < due.refs.length) {
      const at = next++
      try {
        const found = await orderQuestion(scope, due.refs[at])
        if (found.status === 'ok') questions[at] = found.question
      } catch (err) {
        failed += 1
        logger.warn({ err, ref: due.refs[at] }, 'Next from here: a title could not be looked up')
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.refs.length) }, worker))
  const ready = questions.filter((question): question is OrderQuestion => question !== null)

  const batches: ExportedBatch[] = []
  for (let from = 0; from < ready.length; from += options.perBatch) {
    const part = ready.slice(from, from + options.perBatch)
    const name = `batch-${String(batches.length + 1).padStart(3, '0')}`
    batches.push({
      name,
      text: batchText(part, from + 1, askedAt.getFullYear(), picksFileName(name)),
      key: batchKey(part, from + 1, askedAt.toISOString()),
    })
  }
  return { batches, due: due.total, skipped: due.refs.length - ready.length - failed, failed }
}

export interface ImportedBatch {
  stored: number
  /** Titles not stored, each with why. */
  left: Array<{ title: string; reason: 'unanswered' | 'tooFewPicks' | 'alreadyOrdered' }>
  /** Candidates whose number and title disagreed. */
  mismatched: number
  /** Titles the agent named itself, and how many of them the library holds. */
  own: { named: number; held: number }
}

export async function importOrderBatch(
  scope: LibraryScope,
  key: OrderBatchKey,
  answers: unknown,
  model: string
): Promise<ImportedBatch> {
  const askedAt = new Date(key.exportedAt)
  if (key.version !== 1 || Number.isNaN(askedAt.getTime())) throw new Error('This key file is not one this version wrote')
  const answered = new Map(readBatchAnswers(key, answers).map((answer) => [answer.number, answer]))
  const view = await viewFor(scope)
  const own = await findNamedTitles(view, [...answered.values()].flatMap(({ entries }) => entries.filter(isNamed)))
  const result: ImportedBatch = {
    stored: 0,
    left: [],
    mismatched: 0,
    own: { named: own.size, held: [...own.values()].filter((title) => title !== null).length },
  }
  for (const asked of key.titles) {
    const answer = answered.get(asked.number)
    const ref = parseTitleRef(asked.ref)
    if (!answer || !ref) {
      result.left.push({ title: asked.title, reason: 'unanswered' })
      continue
    }
    result.mismatched += answer.mismatched
    if (!answer.usable) {
      result.left.push({ title: asked.title, reason: 'tooFewPicks' })
      continue
    }
    const picks = refsOf(view, view.index.byRef.get(asked.ref), answer.entries, own)
    const kept = await storeModelOrder({ ref, picks, model, askedAt })
    if (kept) result.stored += 1
    else result.left.push({ title: asked.title, reason: 'alreadyOrdered' })
  }
  return result
}
