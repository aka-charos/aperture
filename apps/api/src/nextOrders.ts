/**
 * Next from here's orders, made by an agent outside the app (core
 * nextFromHere/orderBatches.ts, F-228). Run inside the container:
 *
 *   node /app/apps/api/dist/nextOrders.js export <folder> [--titles 200] [--per-batch 20]
 *   node /app/apps/api/dist/nextOrders.js import <folder> --model <name>
 *   node /app/apps/api/dist/nextOrders.js status
 *
 * `export` writes, for each batch, `batch-001.txt` (what the agent reads, with
 * its instructions) and `batch-001.key.json` (what the import needs). The agent
 * writes `batch-001.picks.json` beside them. `import` stores every batch in the
 * folder that has one. A command line rather than a route: it needs no
 * credential, and the person at the container already has the database.
 */

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  exportOrderBatches,
  getHouseholdLibraryScope,
  importOrderBatch,
  modelOrderCoverage,
  picksFileName,
  type OrderBatchKey,
} from '@aperture/core'

const KEY_FILE = /^(batch-\d+)\.key\.json$/
const MAX_TITLES = 5000
const MAX_PER_BATCH = 50

function option(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : undefined
}

function count(args: readonly string[], name: string, fallback: number, max: number): number {
  const raw = option(args, name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`--${name} must be a whole number from 1 to ${max}`)
  return value
}

async function exportTo(folder: string, args: readonly string[]): Promise<void> {
  const titles = count(args, 'titles', 200, MAX_TITLES)
  const perBatch = count(args, 'per-batch', 20, MAX_PER_BATCH)
  await mkdir(folder, { recursive: true })
  // Writing over a batch would leave its old answers beside a new key.
  if ((await readdir(folder)).some((file) => KEY_FILE.test(file))) {
    throw new Error(`${folder} already holds batches; import them and use an empty folder`)
  }
  const { batches, due, skipped, failed } = await exportOrderBatches(await getHouseholdLibraryScope(), { titles, perBatch })
  for (const batch of batches) {
    await writeFile(path.join(folder, `${batch.name}.txt`), batch.text)
    await writeFile(path.join(folder, `${batch.name}.key.json`), JSON.stringify(batch.key))
  }
  const written = batches.reduce((sum, batch) => sum + batch.key.titles.length, 0)
  console.log(
    `${written} titles in ${batches.length} batches, of ${due} due; ${skipped} had too little to compare${failed ? `; ${failed} could not be read and stay due` : ''}`
  )
}

async function importFrom(folder: string, args: readonly string[]): Promise<void> {
  const model = option(args, 'model')?.trim()
  if (!model) throw new Error('--model is needed: the name shown for these lists, e.g. claude-sonnet-5-6')
  const files = new Set(await readdir(folder))
  const scope = await getHouseholdLibraryScope()
  let stored = 0
  let waiting = 0
  for (const file of [...files].sort()) {
    const name = KEY_FILE.exec(file)?.[1]
    if (!name) continue
    if (!files.has(picksFileName(name))) {
      waiting += 1
      continue
    }
    // One unreadable batch must not keep the others out.
    try {
      const key = JSON.parse(await readFile(path.join(folder, file), 'utf8')) as OrderBatchKey
      const answers: unknown = JSON.parse(await readFile(path.join(folder, picksFileName(name)), 'utf8'))
      const result = await importOrderBatch(scope, key, answers, model)
      stored += result.stored
      const left = result.left.map(({ title, reason }) => `${title} (${reason})`).join(', ')
      console.log(
        `${name}: ${result.stored} of ${key.titles.length} stored, ${result.mismatched} picks whose number and title disagreed, ${result.own.held} of ${result.own.named} titles the agent named itself are in the library${left ? `; left: ${left}` : ''}`
      )
    } catch (err) {
      process.exitCode = 1
      console.log(`${name}: not imported, ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  console.log(`${stored} titles stored; ${waiting} batches have no answers yet`)
}

async function status(): Promise<void> {
  const { total, ordered, byModel } = await modelOrderCoverage(await getHouseholdLibraryScope())
  console.log(`${ordered} of ${total} titles have a stored order`)
  for (const { model, titles } of byModel) console.log(`  ${model}: ${titles}`)
}

const [command, ...args] = process.argv.slice(2)
const folder = args[0] && !args[0].startsWith('--') ? args[0] : undefined

try {
  if (command === 'export' && folder) await exportTo(folder, args.slice(1))
  else if (command === 'import' && folder) await importFrom(folder, args.slice(1))
  else if (command === 'status') await status()
  else throw new Error('Usage: export <folder> [--titles N] [--per-batch N] | import <folder> --model <name> | status')
} catch (err) {
  process.exitCode = 1
  console.error(err instanceof Error ? err.message : err)
}
// The connection pool would keep the process alive.
process.exit()
