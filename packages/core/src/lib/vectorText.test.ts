import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseVectorText } from './vectorText.js'
import { similarityFromEmbeddings } from '../recommender/shared/mmr.js'

test('pgvector text parses to every number, first and last included', () => {
  // The exact shape `embedding::text` returns for a halfvec.
  assert.deepEqual(parseVectorText('[0.0123,-0.5,3e-05,1]'), [0.0123, -0.5, 3e-5, 1])
  assert.deepEqual(parseVectorText('[0.25]'), [0.25])
  assert.deepEqual(parseVectorText(' [1,2] '), [1, 2])
})

test('text that is not a usable vector is null, never NaN', () => {
  for (const text of ['', '[]', '  ', '[0.1,,0.2]', '[0.1,abc]', '[NaN,1]', '[[0.1,0.2]]', '[0.1,Infinity]']) {
    assert.equal(parseVectorText(text), null, JSON.stringify(text))
  }
})

test('parsed vectors give the MMR similarity a real signal', () => {
  // The failure F-207 records: a NaN at either end made similarityFromEmbeddings
  // drop the vector, so every redundancy read 0 and diversity did nothing.
  const similarity = similarityFromEmbeddings(
    new Map([
      ['a', parseVectorText('[0.6,0.8,0]')!],
      ['b', parseVectorText('[0.8,0.6,0]')!],
    ])
  )
  assert.ok(Math.abs(similarity('a', 'b') - 0.96) < 1e-12)
})

// --------------------------------------------------------------------------
// The one parser, everywhere. Covers core and the API.
// --------------------------------------------------------------------------

const CORE = fileURLToPath(new URL('..', import.meta.url))
const API = join(CORE, '..', '..', '..', 'apps', 'api', 'src')
const SELF = 'core/lib/vectorText.ts'

/**
 * Hand-written vector parses, in any spelling: a comma list mapped to numbers
 * (what every hand parser ends in), a strip-then-split, the bracket strips seen
 * in this codebase, and JSON.parse of an embedding.
 */
const HAND_PARSES = [
  /\.split\(\s*['"],['"]\s*\)\s*\.map\(\s*(Number|parseFloat|\(?\s*\w+\s*\)?\s*=>\s*(Number|parseFloat|\+))/,
  /\.replace\(\/[^/\n]*\/g?,\s*['"]['"]\)\s*\.split\(\s*['"],['"]/,
  /\.replace\(\/(\[\[\\?\]\]|\^\\\[|\[\\\[\\\]\]|\\\[\|\\\])/,
  /JSON\.parse\([^)\n]*mbedding/,
]

function sources(root: string, label: string): Array<{ path: string; source: string }> {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'dist' ? [] : walk(path)
      return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : []
    })
  return walk(root).map((path) => ({
    path: `${label}/${relative(root, path).split(sep).join('/')}`,
    source: readFileSync(path, 'utf8'),
  }))
}

test('the scan recognises every hand parse it is meant to catch', () => {
  for (const line of [
    "row.embedding.replace(/[[]]/g, '').split(',').map(Number)",
    "text.replace(/[[\\]]/g, '')",
    "raw.replace(/^\\[|\\]$/g, '')",
    "x.replace(/[\\[\\]]/g, '')",
    "v.replace(/\\[|\\]/g, '')",
    "vectorStr.split(',').map(Number)",
    "cleaned.split(',').map((n) => parseFloat(n.trim()))",
    'JSON.parse(row.embedding)',
  ]) {
    assert.ok(HAND_PARSES.some((pattern) => pattern.test(line)), line)
  }
})

test('no source file parses vector text by hand', () => {
  const offenders = [...sources(CORE, 'core'), ...sources(API, 'api')]
    .filter(({ path }) => path !== SELF)
    .filter(({ source }) => HAND_PARSES.some((pattern) => pattern.test(source)))
    .map(({ path }) => path)
  assert.deepEqual(offenders, [], 'use parseVectorText (core lib/vectorText.ts)')
})
