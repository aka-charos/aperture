import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type * as TS from 'typescript'
import { ADMIN_ONLY_NAMESPACES, ADMIN_SURFACE_PATHS, isAdminSurfacePath, keyAudience } from './audience'
import { flattenTranslation, type TranslationTree } from './flatten'
import { LAZY_LOCALES } from './localeLoaders'

/**
 * The audience split is a measurement, not a list to keep by hand.
 *
 * `audience.ts` says who ever sees a string, and an admin string exists in
 * English only, so a string on the wrong side is either a viewer left with
 * English or thirteen translations nobody reads. This parses the app source,
 * works out which screens can draw each key, and fails when the declaration and
 * the tree disagree, in either direction and key by key.
 *
 * When it fails because a genuinely admin-only file lives outside the admin page
 * directories, the fix is a line in `ADMIN_SURFACE_PATHS`. When one string inside
 * a viewer's page is for admins only, the fix is `useAdminT` and a key under
 * `adminInline`.
 */

const ts = createRequire(import.meta.url)('typescript') as typeof TS
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const label = (file: string) => relative(SRC, file).replace(/\\/g, '/')

const localeFile = (code: string) => resolve(SRC, `i18n/locales/${code}/translation.json`)
const readLocale = (code: string) => JSON.parse(readFileSync(localeFile(code), 'utf8')) as TranslationTree

const english = readLocale('en')
const namespaces = new Set(Object.keys(english))
const keys = Object.keys(flattenTranslation(english))
const PLURAL = /_(zero|one|two|few|many|other)$/
/** What a call names (`x.count`) to the keys it may draw (`x.count_one`, `x.count_other`). */
const keysByName = new Map<string, string[]>()
for (const key of keys) {
  for (const name of new Set([key, key.replace(PLURAL, '')])) {
    keysByName.set(name, [...(keysByName.get(name) ?? []), key])
  }
}

/**
 * Who sees the string at one mention of its key, judged by the code around it.
 * `adminT`: through `useAdminT`. `gated`: behind an `isAdmin` check with the
 * ordinary `t`. `open`: neither.
 */
type Via = 'adminT' | 'gated' | 'open'

interface Mention {
  keys: string[]
  via: Via
}

interface SourceFile {
  imports: Set<string>
  mentions: Mention[]
  /** Components this file draws that come from an admin surface, and whether it wraps them. */
  mounts: { name: string; from: string; wrapped: boolean }[]
  wrapsItself: boolean
}

function sourcePaths(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'locales' ? [] : sourcePaths(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function resolveModule(specifier: string, from: string): string | null {
  let base: string
  if (specifier.startsWith('@/')) base = resolve(SRC, specifier.slice(2))
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier)
  else return null
  const candidates = [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')]
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The keys one literal or template can name, or none if it is not about a key. */
function keysNamed(node: TS.Node): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const text = node.text
    const exact = keysByName.get(text)
    if (exact) return exact
    // A branch: a key prefix passed on for someone else to finish.
    if (!namespaces.has(text.split('.')[0]) || !text.includes('.')) return []
    const prefix = text.endsWith('.') ? text : `${text}.`
    return keys.filter((key) => key.startsWith(prefix))
  }
  if (ts.isTemplateExpression(node)) {
    const head = node.head.text
    if (!head.includes('.') || !namespaces.has(head.split('.')[0])) return []
    const pattern = [head, ...node.templateSpans.map((span) => span.literal.text)].map(escape).join('.+')
    const matcher = new RegExp(`^${pattern}(_(zero|one|two|few|many|other))?$`)
    return keys.filter((key) => matcher.test(key))
  }
  return []
}

const ASKS_ADMIN = /(?<!!)(?<!!user\??\.)\bisAdmin\b/

function viaOf(node: TS.Node): Via {
  let via: Via = 'open'
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isCallExpression(parent) && parent.expression.getText() === 'adminT') return 'adminT'
    if (
      (ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        parent.right === child &&
        ASKS_ADMIN.test(parent.left.getText())) ||
      (ts.isConditionalExpression(parent) &&
        parent.whenTrue === child &&
        ASKS_ADMIN.test(parent.condition.getText()))
    ) {
      via = 'gated'
    }
  }
  return via
}

function insideEnglishOnly(node: TS.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText() === 'EnglishOnly') return true
  }
  return false
}

function readSource(path: string): SourceFile {
  const kind = path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, kind)
  const file: SourceFile = { imports: new Set(), mentions: [], mounts: [], wrapsItself: false }
  /** Local name → the admin surface it was imported from, lazily or not. */
  const adminNames = new Map<string, string>()

  const noteImport = (specifier: string, names: string[]) => {
    const target = resolveModule(specifier, path)
    if (!target) return
    file.imports.add(target)
    if (isAdminSurfacePath(label(target))) for (const name of names) adminNames.set(name, target)
  }

  const collectImports = (node: TS.Node) => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      const bindings = node.importClause?.namedBindings
      const named = bindings && ts.isNamedImports(bindings) ? bindings.elements.filter((e) => !e.isTypeOnly) : []
      const onlyTypes = bindings && ts.isNamedImports(bindings) && !node.importClause?.name && named.length === 0
      if (!onlyTypes) {
        const names = [...named.map((e) => e.name.text), ...(node.importClause?.name ? [node.importClause.name.text] : [])]
        noteImport((node.moduleSpecifier as TS.StringLiteral).text, names)
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
      noteImport((node.moduleSpecifier as TS.StringLiteral).text, [])
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      let holder: TS.Node = node
      while (holder.parent && !ts.isVariableDeclaration(holder)) holder = holder.parent
      noteImport(node.arguments[0].text, ts.isVariableDeclaration(holder) ? [holder.name.getText()] : [])
    }
    ts.forEachChild(node, collectImports)
  }
  collectImports(source)

  const visit = (node: TS.Node) => {
    const named = keysNamed(node)
    if (named.length > 0) file.mentions.push({ keys: named, via: viaOf(node) })
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText()
      if (name === 'EnglishOnly') file.wrapsItself = true
      const from = adminNames.get(name)
      if (from) file.mounts.push({ name, from, wrapped: insideEnglishOnly(node) })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return file
}

/** These describe the strings rather than draw them. */
const NOT_A_READER = new Set(['i18n/audience.ts'])
const files = new Map(sourcePaths().map((path) => [path, readSource(path)]))

function reachableFrom(entry: string, stopAt: (path: string) => boolean): Set<string> {
  const seen = new Set<string>()
  const stack = [entry]
  while (stack.length > 0) {
    const path = stack.pop()!
    const file = files.get(path)
    if (!file || seen.has(path) || stopAt(path)) continue
    seen.add(path)
    stack.push(...file.imports)
  }
  return seen
}

const entry = resolve(SRC, 'main.tsx')
const inApp = reachableFrom(entry, () => false)
/** What a person who is not an admin can have on screen: everything short of an admin surface. */
const viewerFiles = reachableFrom(entry, (path) => isAdminSurfacePath(label(path)))

const fail = (problems: string[]) => assert.deepEqual(problems, [], `\n${problems.join('\n')}\n`)

test('the walk really does cover the app', () => {
  for (const expected of ['components/Layout.tsx', 'pages/MyRequests.tsx', 'components/LanguageMenuButton.tsx']) {
    assert.ok(viewerFiles.has(resolve(SRC, expected)), `${expected} is a viewer's`)
  }
  for (const expected of ['pages/settings/components/SmtpConfigSection.tsx', 'pages/setup/SetupPage.tsx']) {
    assert.ok(inApp.has(resolve(SRC, expected)), `${expected} is in the app`)
    assert.ok(!viewerFiles.has(resolve(SRC, expected)), `${expected} is not a viewer's`)
  }
  const mentioned = new Set([...files.values()].flatMap((file) => file.mentions.flatMap((m) => m.keys)))
  assert.ok(mentioned.size > keys.length * 0.8, `only ${mentioned.size} of ${keys.length} keys found in the source`)
})

test('every declared admin namespace exists, and every admin surface path matches a file', () => {
  const paths = [...files.keys()].map(label)
  fail([
    ...ADMIN_ONLY_NAMESPACES.filter((ns) => !namespaces.has(ns)).map((ns) => `'${ns}' is gone from en/translation.json`),
    ...ADMIN_SURFACE_PATHS.filter((prefix) => !paths.some((path) => path.startsWith(prefix))).map(
      (prefix) => `'${prefix}' matches no file — renamed or deleted`
    ),
  ])
})

test('a file that only the admin console uses is declared an admin surface', () => {
  fail(
    [...inApp]
      .filter((path) => !viewerFiles.has(path) && !isAdminSurfacePath(label(path)))
      .filter((path) => !NOT_A_READER.has(label(path)) && files.get(path)!.mentions.length > 0)
      .map((path) => `${label(path)} draws strings and only admin screens import it — add it to ADMIN_SURFACE_PATHS`)
  )
})

test('every string is filed under the people who can see it', () => {
  const seenBy = new Map(keys.map((key) => [key, { admin: new Set<string>(), viewer: new Set<string>() }]))
  for (const path of inApp) {
    if (NOT_A_READER.has(label(path))) continue
    for (const mention of files.get(path)!.mentions) {
      const side = viewerFiles.has(path) && mention.via === 'open' ? 'viewer' : 'admin'
      for (const key of mention.keys) seenBy.get(key)![side].add(label(path))
    }
  }

  const problems: string[] = []
  const readNamespaces = new Set<string>()
  for (const [key, { admin, viewer }] of seenBy) {
    if (admin.size + viewer.size > 0) readNamespaces.add(key.split('.')[0])
    if (keyAudience(key) === 'admin' && viewer.size > 0) {
      problems.push(
        `'${key}' is an admin string (English only) that ${[...viewer].join(', ')} draws for everyone — use useAdminT if only admins see it there, else move it to a viewer namespace and translate it`
      )
    }
    if (keyAudience(key) === 'user' && viewer.size === 0 && admin.size > 0) {
      problems.push(
        `'${key}' is filed as a viewer string but only an admin ever sees it (${[...admin].slice(0, 3).join(', ')}) — move it to an admin namespace, \`adminInline\` for one inside a viewer's page`
      )
    }
  }
  for (const ns of ADMIN_ONLY_NAMESPACES) {
    if (!readNamespaces.has(ns)) problems.push(`'${ns}' is declared admin-only but nothing reads it any more`)
  }
  fail(problems)
})

test('a viewer page draws an admin string through useAdminT, never the ordinary t', () => {
  fail(
    [...viewerFiles].flatMap((path) =>
      files
        .get(path)!
        .mentions.filter((m) => m.via !== 'adminT' && m.keys.some((key) => keyAudience(key) === 'admin'))
        .map((m) => `${label(path)}: '${m.keys[0]}' must go through adminT(…)`)
    )
  )
})

test('admin screens and controls are mounted in English', () => {
  fail(
    [...viewerFiles].flatMap((path) =>
      files
        .get(path)!
        .mounts.filter((mount) => !mount.wrapped && !files.get(mount.from)?.wrapsItself)
        .map((mount) => `${label(path)} draws <${mount.name}> outside <EnglishOnly>`)
    )
  )
})

test('no language but English holds an admin string', () => {
  fail(
    LAZY_LOCALES.flatMap((code) => {
      const extra = Object.keys(readLocale(code)).filter((ns) => keyAudience(ns) === 'admin')
      return extra.length > 0 ? [`${code}/translation.json has ${extra.join(', ')}: admin strings are English only`] : []
    })
  )
})
