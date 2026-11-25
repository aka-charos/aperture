/**
 * One code per language for subtitle tracks. Media files tag the same
 * language as `en`, `eng` or `English`, and Greek also as the bibliographic
 * `gre` beside the standard `ell`, so a show whose episodes were muxed by
 * different tools would list one language several times. Pure, pinned by
 * `mediaFiles.test.ts`.
 *
 * Covers the languages subtitles commonly come in; anything else keeps the
 * server's own tag (a three-letter code the browser can still name).
 */

/** [two-letter code, other codes and the English name it is tagged with]. */
const LANGUAGES: Array<[string, string[]]> = [
  ['en', ['eng', 'english']],
  ['el', ['ell', 'gre', 'greek']],
  ['fr', ['fra', 'fre', 'french']],
  ['de', ['deu', 'ger', 'german']],
  ['es', ['spa', 'spanish']],
  ['it', ['ita', 'italian']],
  ['pt', ['por', 'portuguese']],
  ['nl', ['nld', 'dut', 'dutch']],
  ['sv', ['swe', 'swedish']],
  ['no', ['nor', 'norwegian']],
  ['nb', ['nob']],
  ['nn', ['nno']],
  ['da', ['dan', 'danish']],
  ['fi', ['fin', 'finnish']],
  ['is', ['isl', 'ice', 'icelandic']],
  ['pl', ['pol', 'polish']],
  ['cs', ['ces', 'cze', 'czech']],
  ['sk', ['slk', 'slo', 'slovak']],
  ['hu', ['hun', 'hungarian']],
  ['ro', ['ron', 'rum', 'romanian']],
  ['bg', ['bul', 'bulgarian']],
  ['hr', ['hrv', 'croatian']],
  ['sr', ['srp', 'serbian']],
  ['sl', ['slv', 'slovenian']],
  ['mk', ['mkd', 'mac', 'macedonian']],
  ['sq', ['sqi', 'alb', 'albanian']],
  ['ru', ['rus', 'russian']],
  ['uk', ['ukr', 'ukrainian']],
  ['tr', ['tur', 'turkish']],
  ['ar', ['ara', 'arabic']],
  ['he', ['heb', 'hebrew']],
  ['fa', ['fas', 'per', 'persian']],
  ['hi', ['hin', 'hindi']],
  ['zh', ['zho', 'chi', 'chinese']],
  ['ja', ['jpn', 'japanese']],
  ['ko', ['kor', 'korean']],
  ['th', ['tha', 'thai']],
  ['vi', ['vie', 'vietnamese']],
  ['id', ['ind', 'indonesian']],
  ['ms', ['msa', 'may', 'malay']],
  ['et', ['est', 'estonian']],
  ['lv', ['lav', 'latvian']],
  ['lt', ['lit', 'lithuanian']],
  ['ca', ['cat', 'catalan']],
  ['eu', ['eus', 'baq', 'basque']],
  ['gl', ['glg', 'galician']],
  ['cy', ['cym', 'wel', 'welsh']],
  ['ga', ['gle', 'irish']],
  ['ka', ['kat', 'geo', 'georgian']],
  ['hy', ['hye', 'arm', 'armenian']],
  ['ta', ['tam', 'tamil']],
  ['te', ['tel', 'telugu']],
  ['bn', ['ben', 'bengali']],
  ['ur', ['urd', 'urdu']],
  ['tl', ['tgl', 'tagalog']],
]

const CANONICAL = new Map<string, string>(
  LANGUAGES.flatMap(([two, others]) => [[two, two] as const, ...others.map((o) => [o, two] as const)])
)

/**
 * The one code a tag stands for, or null when it names no language this can
 * vouch for: a known code or English name → its two-letter code; any other
 * two- or three-letter code as sent; anything else (a free-text tag) → null,
 * left to the track's label. A region or script (`en-US`, `pt_BR`,
 * `zh-Hans`) is dropped: the list names languages, and `en-US` beside `en`
 * would list English twice.
 */
export function canonicalLanguage(tag: string): string | null {
  const key = tag.trim().toLowerCase()
  const known = CANONICAL.get(key)
  if (known) return known
  const primary = /^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/.exec(key)?.[1]
  if (!primary) return null
  return CANONICAL.get(primary) ?? primary
}
