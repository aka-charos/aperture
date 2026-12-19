import { test } from 'node:test'
import assert from 'node:assert/strict'
import i18n, { firstLanguageReady, mergeLoadedStrings } from './config'
import { englishI18n } from './englishOnly'

test('the English view stays English while the app changes language, and changes nothing itself', async () => {
  await firstLanguageReady()
  await i18n.changeLanguage('el')

  assert.equal(englishI18n.language, 'en')
  assert.equal(englishI18n.resolvedLanguage, 'en')
  assert.equal(englishI18n.t('common.save'), 'Save')
  // What `useTranslation` does with the instance it is handed.
  assert.equal(englishI18n.getFixedT(englishI18n.language)('common.save'), 'Save')
  assert.equal(englishI18n.t('adminInline.requests.approve'), 'Approve')

  assert.equal(i18n.language, 'el')
  assert.notEqual(i18n.t('common.save'), 'Save')
})

test('plurals under the English view follow English, whatever the app language', async () => {
  await i18n.changeLanguage('ru')
  // 5 is `_many` in Russian, a category English has no string for.
  assert.equal(englishI18n.t('adminInline.analysis.sourceCount', { count: 5 }), '5 sources')
  assert.equal(englishI18n.t('adminInline.analysis.sourceCount', { count: 1 }), '1 source')
})

test('a reworded string and a renamed app reach the English view', async () => {
  await i18n.changeLanguage('el')
  mergeLoadedStrings('en', { adminInline: { requests: { approve: 'Say yes' } } })
  assert.equal(englishI18n.t('adminInline.requests.approve'), 'Say yes')

  let redrawn = 0
  const listener = () => void redrawn++
  englishI18n.on('inlineEditRefresh', listener)
  mergeLoadedStrings('en', { adminInline: { requests: { approve: 'Approve' } } })
  englishI18n.off('inlineEditRefresh', listener)
  assert.equal(redrawn, 1, 'and whoever listens through the view is told')
})
