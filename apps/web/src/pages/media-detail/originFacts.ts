/**
 * The values the hero's language/country line shows, in the order it shows
 * them. Only the first is printed in full (the rest sit behind a count), so
 * the order decides what the line claims the title is.
 */

/** Trimmed, blank-free, first occurrence kept. */
function cleanList(values: ReadonlyArray<string | null | undefined> | null | undefined): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values ?? []) {
    const trimmed = value?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

/**
 * A title's languages. OMDb writes the literal string "None" into the Language
 * field when it holds no language for a title: a placeholder, not a language.
 */
export function titleLanguages(languages: ReadonlyArray<string | null | undefined> | null | undefined): string[] {
  return cleanList(languages).filter((language) => language !== 'None')
}

/**
 * A title's countries, ORIGIN first, then any other production country.
 *
 * TMDb's production-country list is in no meaningful order, so its first entry
 * is often a co-producer ("Germany" for an American film). The country a
 * title comes from is its origin (`origin_countries`), the same rule Browse
 * files it under; production countries fill in after it, and alone only when
 * no origin is stored.
 */
export function titleCountries(
  origin: ReadonlyArray<string | null | undefined> | null | undefined,
  production: ReadonlyArray<string | null | undefined> | null | undefined
): string[] {
  return cleanList([...(origin ?? []), ...(production ?? [])])
}
