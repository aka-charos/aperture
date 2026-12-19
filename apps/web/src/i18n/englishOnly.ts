/**
 * The admin side speaks English, whatever language the app is in.
 *
 * Two ways in. A whole admin screen or control is mounted inside
 * `components/EnglishOnly.tsx`, which hands `englishI18n` to every
 * `useTranslation` and `Trans` under it, shared components included. One
 * admin-only string inside a page everybody opens is drawn with `useAdminT`.
 * `audience.test.ts` fails on an admin string that goes through neither.
 */
import type { i18n as I18n, TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import i18n from './config'

/**
 * The one i18next instance, seen as if its language were English: same strings
 * and overrides, same app name, same events, so a rename or an inline edit
 * reaches both sides at once. Deliberately not `cloneInstance`: a clone shares
 * the language detector, whose `cacheUserLanguage` would save English as the
 * person's own choice for this browser.
 */
export const englishI18n: I18n = Object.create(i18n, {
  language: { value: 'en', enumerable: true },
  resolvedLanguage: { value: 'en', enumerable: true },
  languages: { value: ['en'], enumerable: true },
  t: { value: i18n.getFixedT('en'), enumerable: true },
}) as I18n

/** `t` for text only an admin sees, inside a page that everybody opens. Always English. */
export function useAdminT(): TFunction {
  return useTranslation(undefined, { i18n: englishI18n }).t
}
