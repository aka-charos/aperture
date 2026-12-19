/**
 * The English strings a translation is owed: everything but the admin console's,
 * which exists in English only (src/i18n/audience.ts, the one copy of that list,
 * hence the tsx import every script here is run with). `audience.test.ts` fails
 * when another language holds an admin string, so every script that writes a
 * locale file from English starts from this.
 */
import fs from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { keyExistsIn } from '../../src/i18n/audience.ts'

const enPath = join(dirname(fileURLToPath(import.meta.url)), '../../src/i18n/locales/en/translation.json')

/** @returns {Record<string, unknown>} */
export function readViewerStrings(locale) {
  const en = JSON.parse(fs.readFileSync(enPath, 'utf8'))
  return Object.fromEntries(Object.entries(en).filter(([namespace]) => keyExistsIn(namespace, locale)))
}
