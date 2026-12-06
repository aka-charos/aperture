import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  biographyFallbackLanguage,
  biographyHash,
  biographyLookup,
  biographyTranslationUse,
  biographyPairKey,
  pendingBiographies,
  shownBiography,
  type BiographySource,
  type StoredBiographyState,
} from './biographyRules.js'
import { normalizePersonNameKey } from '../tmdb/personCachePolicy.js'
import { buildBiographySystemPrompt, buildChatCompletionBody, DEFAULT_TRANSLATION_CONFIG, sanitizeTranslationConfig } from './rules.js'

const source = (nameKey: string, text: string, sourceLanguage: BiographySource['sourceLanguage'] = 'en'): BiographySource => ({
  nameKey,
  name: nameKey,
  text,
  hash: biographyHash(text),
  sourceLanguage,
})

describe('shownBiography', () => {
  it("takes the media server's biography first, trimmed", () => {
    assert.equal(shownBiography('  Born in Lyon.  ', 'TMDb text'), 'Born in Lyon.')
  })

  it("falls back to TMDb's when the media server has none or only blanks", () => {
    assert.equal(shownBiography(null, 'TMDb text'), 'TMDb text')
    assert.equal(shownBiography('   ', ' TMDb text\n'), 'TMDb text')
  })

  it('is null when neither has one', () => {
    assert.equal(shownBiography(null, null), null)
    assert.equal(shownBiography('', '  '), null)
  })
})

describe('biographyHash', () => {
  it("matches Postgres' md5() of the text", () => {
    // Values read from Postgres: SELECT md5('Born in Lyon.'), md5(U&'\00E9'), …
    assert.equal(biographyHash('Born in Lyon.'), '990dbd151566d28a14fde6f882be9f4e')
    // UTF-8, as Postgres hashes a text in a UTF-8 database.
    assert.equal(biographyHash('é'), '66ddcd97cfdeabb2f6fb8a999b4bc76f')
    assert.equal(biographyHash('Νίκος'), 'fd2eac285e0873d2a26632d68abbaf32')
  })
})

describe('biographyLookup', () => {
  it('keys a name exactly as the person caches do', () => {
    assert.equal(biographyLookup(' Ann LEE ', 'Text.')?.nameKey, normalizePersonNameKey(' Ann LEE '))
  })

  it('finds a translation by the shown text, trimmed, under the cache key', () => {
    assert.deepEqual(biographyLookup('  Agnès Varda ', ' Born in Brussels. '), {
      nameKey: 'agnès varda',
      hash: biographyHash('Born in Brussels.'),
    })
  })

  it('asks nothing for a missing biography or name', () => {
    assert.equal(biographyLookup('Ann Lee', null), null)
    assert.equal(biographyLookup('Ann Lee', '   '), null)
    assert.equal(biographyLookup(' ', 'Text.'), null)
  })

  it('a changed biography is looked up under another hash', () => {
    assert.notEqual(biographyLookup('Ann Lee', 'Old.')?.hash, biographyLookup('Ann Lee', 'New.')?.hash)
  })
})

describe('biographyTranslationUse', () => {
  it('serves a translation of the text shown as current', () => {
    assert.equal(biographyTranslationUse(true, null, 'el'), 'current')
    assert.equal(biographyTranslationUse(true, 'el', 'el'), 'current')
  })

  it('keeps a translation of an earlier biography, marked outdated', () => {
    assert.equal(biographyTranslationUse(false, 'ru', 'el'), 'outdated')
  })

  it('withholds it when the new biography is written in the reader’s language', () => {
    assert.equal(biographyTranslationUse(false, 'el', 'el'), 'withheld')
  })

  it('keeps it when the alphabet cannot tell (Latin script), whatever the reader reads', () => {
    assert.equal(biographyTranslationUse(false, null, 'en'), 'outdated')
    assert.equal(biographyTranslationUse(false, null, 'el'), 'outdated')
  })
})

describe('biographyFallbackLanguage', () => {
  it("assumes English for TMDb's, which is asked for in English, and the configured language otherwise", () => {
    assert.equal(biographyFallbackLanguage('tmdb', 'el'), 'en')
    assert.equal(biographyFallbackLanguage('server', 'el'), 'el')
  })
})

describe('pendingBiographies', () => {
  const ann = source('ann lee', 'Ann Lee is a director.')
  const kim = source('kim park', 'Kim Park is an actor.')

  it('owes every language but the one the biography is written in', () => {
    const pending = pendingBiographies([ann, source('nikos', 'Ο Νίκος είναι ηθοποιός.', 'el')], ['en', 'el'], new Map())
    assert.deepEqual(
      pending.map((p) => `${p.nameKey}→${p.language}`),
      ['ann lee→el', 'nikos→en']
    )
  })

  it('skips a pair whose stored translation is of exactly this text', () => {
    const stored = new Map<string, StoredBiographyState>([[biographyPairKey('ann lee', 'el'), { translatedHash: ann.hash }]])
    assert.deepEqual(pendingBiographies([ann], ['el'], stored), [])
  })

  it('owes a pair again once the biography changed', () => {
    const stored = new Map<string, StoredBiographyState>([
      [biographyPairKey('ann lee', 'el'), { translatedHash: biographyHash('An older text.') }],
    ])
    assert.equal(pendingBiographies([ann], ['el'], stored).length, 1)
  })

  it('puts pairs that failed on this text last, oldest failure first, and marks them', () => {
    const stored = new Map<string, StoredBiographyState>([
      [biographyPairKey('ann lee', 'el'), { failedHash: ann.hash, failedAt: new Date('2026-12-02') }],
      [biographyPairKey('kim park', 'el'), { failedHash: kim.hash, failedAt: new Date('2026-12-01') }],
    ])
    const pending = pendingBiographies([ann, kim, source('zoe', 'Zoe is a composer.')], ['el'], stored)
    assert.deepEqual(
      pending.map((p) => [p.nameKey, p.retry]),
      [
        ['zoe', false],
        ['kim park', true],
        ['ann lee', true],
      ]
    )
  })

  it('treats a failure of an older text as never tried', () => {
    const stored = new Map<string, StoredBiographyState>([
      [biographyPairKey('ann lee', 'el'), { failedHash: biographyHash('Old.'), failedAt: new Date() }],
    ])
    assert.deepEqual(
      pendingBiographies([ann], ['el'], stored).map((p) => p.retry),
      [false]
    )
  })
})

describe('the biography prompt', () => {
  it('is its own system prompt for a chat model, carrying the synopsis instruction', () => {
    const config = sanitizeTranslationConfig({ promptStyle: 'instruction', instruction: 'Keep names in Latin.' })
    const body = buildChatCompletionBody(config, 'Ann Lee is a director.', 'el', 'en', {
      kind: 'biography',
      instruction: config.instruction,
    })
    assert.equal(body.messages[0].content, buildBiographySystemPrompt('el', 'en', 'Keep names in Latin.'))
    assert.match(body.messages[0].content, /biographies/)
    assert.match(body.messages[0].content, /Keep names in Latin\.$/)
  })

  it('is off unless switched on, absent included', () => {
    assert.equal(DEFAULT_TRANSLATION_CONFIG.biographyEnabled, false)
    assert.equal(sanitizeTranslationConfig({}).biographyEnabled, false)
    assert.equal(sanitizeTranslationConfig({ biographyEnabled: true }).biographyEnabled, true)
  })
})
