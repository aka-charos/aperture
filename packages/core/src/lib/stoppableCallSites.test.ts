/**
 * Every model call a background job waits for must be one Stop can end
 * (`callUnlessStopped`, ./streamStall.ts). A call without a signal holds the
 * job's slot after a Stop until the model answers, however long that is, and
 * Run is refused meanwhile.
 *
 * So: each call that waits for a whole answer names an `abortSignal`, or its
 * file is listed below with why no job waits on it.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')

const NOT_IN_A_JOB: Record<string, string> = {
  'channels/ai.ts': 'a button in a dialog',
  'channels/reasons.ts': 'a playlist preview someone is waiting for',
  'channels/webExpand.ts': 'a playlist preview someone is waiting for',
  'lib/ai-playlist-generation.ts': 'a button in a dialog',
  'lib/ai-provider.ts': 'the Test buttons',
  'similarity/diverse.ts': 'the Explore graph, asked by a page',
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

/** The text of a call from its opening parenthesis to the matching one. */
function callText(source: string, open: number): string {
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth += 1
    else if (source[i] === ')' && --depth === 0) return source.slice(open, i + 1)
  }
  return source.slice(open)
}

const CALL = /(?<!function )\b(?:generateText|generateObject|generateShortText)\(/g

function callsWithoutSignal(): Map<string, number> {
  const found = new Map<string, number>()
  for (const path of sourceFiles(SRC)) {
    const source = readFileSync(path, 'utf8')
    for (const match of source.matchAll(CALL)) {
      // A mention in a comment is not a call.
      const line = source.slice(source.lastIndexOf('\n', match.index) + 1, match.index)
      if (/^\s*(\*|\/\/)/.test(line)) continue
      if (callText(source, match.index + match[0].length - 1).includes('abortSignal')) continue
      const file = relative(SRC, path).split('\\').join('/')
      found.set(file, (found.get(file) ?? 0) + 1)
    }
  }
  return found
}

test('a job can be stopped while it waits for a model', () => {
  const unlisted = [...callsWithoutSignal().keys()].filter((file) => !(file in NOT_IN_A_JOB))
  assert.deepEqual(unlisted, [], 'pass an abortSignal from callUnlessStopped, or say why no job waits here')
})

test('the exceptions are all still needed', () => {
  const found = callsWithoutSignal()
  assert.deepEqual(
    Object.keys(NOT_IN_A_JOB).filter((file) => !found.has(file)),
    []
  )
})
