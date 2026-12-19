import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * Which saved wording is fetched, asked of the real start-up path: config.ts
 * requests it as a side effect of loading, so the stubs go in before the import.
 * Its own file because that happens once per process.
 */

const asked: string[] = []
const SAVED: Record<string, object> = {
  '/api/i18n/overrides/en': { admin: { title: 'Control room' }, common: { save: 'Keep' } },
  '/api/i18n/overrides/el': { common: { save: 'Κράτα το' } },
}

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input)
  asked.push(url)
  return new Response(JSON.stringify(SAVED[url] ?? {}), { status: 200 })
}) as typeof fetch
const stored = new Map([['i18nextLng', 'el']])
Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  },
})

const { default: i18n, firstLanguageReady } = await import('./config')
const { englishI18n } = await import('./englishOnly')

test('an app in Greek also loads the English wording an admin saved', async () => {
  await firstLanguageReady()
  for (let i = 0; i < 50 && englishI18n.t('admin.title') !== 'Control room'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  assert.equal(i18n.language, 'el')
  assert.equal(englishI18n.t('admin.title'), 'Control room', 'the console shows the reworded text')
  assert.equal(englishI18n.t('common.save'), 'Keep')
  assert.equal(i18n.t('common.save'), 'Κράτα το', 'and the Greek app keeps its own')
  assert.deepEqual([...asked].sort(), ['/api/i18n/overrides/el', '/api/i18n/overrides/en'], 'each asked for once')
})
