import { useMemo, type ReactNode } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { CacheProvider } from '@emotion/react'
import { ThemeProvider, useTheme, type Theme } from '@mui/material/styles'
import { englishI18n } from '@/i18n/englishOnly'
import { useAppearance } from '@/lib/colorMode'
import { cacheLtr } from '@/lib/emotionCaches'
import { useAppTheme } from '@/lib/useAppTheme'

/**
 * What opens outside its own place in the page, at the end of `<body>`, where a
 * right-to-left document would lay it out right to left.
 */
const PORTAL_ROOTS = ['MuiDialog', 'MuiDrawer', 'MuiModal', 'MuiPopover', 'MuiPopper'] as const

/** None of these has a root override of its own in theme.ts, so setting one loses nothing. */
function withPortalsLeftToRight(theme: Theme): Theme {
  // Loosely typed: the real type is the union of every MUI component's overrides,
  // and indexing it by a name that varies runs the type checker out of memory.
  const components = { ...theme.components } as Record<string, { styleOverrides?: object } | undefined>
  for (const name of PORTAL_ROOTS) {
    const own = components[name]
    components[name] = { ...own, styleOverrides: { ...own?.styleOverrides, root: { direction: 'ltr' } } }
  }
  return { ...theme, components } as Theme
}

/**
 * Everything under this is in English, read left to right: the admin console,
 * the setup wizard, and the controls only an admin gets in the app around them.
 * The rest of the page keeps the person's language.
 *
 * The wrapper element draws no box (`display: contents`), so this can sit in a
 * toolbar without changing its layout. The tree keeps one shape in every
 * language: a shape that followed the language would remount the console on a
 * switch.
 */
export function EnglishOnly({ children }: { children: ReactNode }) {
  const outer = useTheme()
  const appearance = useAppearance()
  const { i18n } = useTranslation()
  // The theme follows the language as well as the direction (which face draws a
  // button label), so the page's own does only when the page is in English.
  const english = useAppTheme('ltr', i18n.language === 'en' ? null : appearance, 'en') ?? outer
  const rtl = outer.direction === 'rtl'
  const theme = useMemo(() => (rtl ? withPortalsLeftToRight(english) : english), [english, rtl])

  return (
    <I18nextProvider i18n={englishI18n}>
      <CacheProvider value={cacheLtr}>
        <ThemeProvider theme={theme}>
          <div lang="en" dir="ltr" style={{ display: 'contents' }}>
            {children}
          </div>
        </ThemeProvider>
      </CacheProvider>
    </I18nextProvider>
  )
}
