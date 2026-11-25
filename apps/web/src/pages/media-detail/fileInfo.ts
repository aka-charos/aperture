/**
 * Wording for the title page's file popover (`components/FileInfoButton.tsx`):
 * sizes and subtitle language names in the viewer's language. Pure, pinned by
 * `fileInfo.test.ts`. The facts themselves are decided by the API
 * (`apps/api/src/lib/mediaFileInfo.ts`); this only spells them.
 */

/** Mirrors the API's `MediaFileInfo` (apps/api/src/lib/mediaFileInfo.ts) by hand. */
export interface SubtitleLanguage {
  language?: string
  label?: string
  forced: boolean
  files: number
  /** How many of those carry it as a separate file. */
  externalFiles: number
}

export interface MediaFileInfo {
  folder?: string
  fileName?: string
  unreachable?: true
  summary: {
    files: number
    totalSize?: number
    filesWithoutSize: number
    containers: Array<{ name: string; files: number }>
    subtitles: SubtitleLanguage[]
  }
  versions?: Array<{ name?: string; folder?: string; container?: string; size?: number }>
}

const UNITS = ['kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const

/**
 * A size the way a file manager shows it: steps of 1024, one decimal from
 * gigabytes up (a 4.2 GB file and a 4.7 GB one are different discs), whole
 * numbers below. Never in bytes: Intl spells that unit as a word ("500
 * byte"), so anything under a kilobyte is a fraction of one.
 */
export function formatFileSize(bytes: number, locale: string): string {
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }
  const options: Intl.NumberFormatOptions = {
    style: 'unit',
    unit: UNITS[unit],
    unitDisplay: 'short',
    maximumFractionDigits: unit >= 2 || value < 1 ? 1 : 0,
  }
  try {
    return new Intl.NumberFormat(locale, options).format(value)
  } catch {
    return new Intl.NumberFormat('en', options).format(value)
  }
}

/**
 * A subtitle language's name in the viewer's language: the browser's name for
 * the code (the API sends one code per language, core `media/languageCodes.ts`),
 * else the server's own words, else the code itself.
 * Null when the server named no language at all (the caller says so).
 */
export function subtitleLanguageName(
  entry: Pick<SubtitleLanguage, 'language' | 'label'>,
  locale: string
): string | null {
  const code = entry.language
  if (code) {
    try {
      const name = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(code)
      if (name) return name
    } catch {
      // An unparseable code: fall through to the server's words.
    }
  }
  return entry.label ?? (code ? code.toUpperCase() : null)
}
