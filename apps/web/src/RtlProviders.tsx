import { useState, useEffect, type ReactNode } from 'react'
import { CacheProvider } from '@emotion/react'
import { ThemeProvider } from '@mui/material/styles'
import CssBaseline from '@mui/material/CssBaseline'
import { useTranslation } from 'react-i18next'
import { isRtlLocale } from './i18n/localeDirection'
import { useAppTheme } from './lib/useAppTheme'
import { useAppearance } from './lib/colorMode'
import { cacheLtr, cacheRtl } from './lib/emotionCaches'

export function RtlProviders({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const [language, setLanguage] = useState(i18n.language)
  const dir = isRtlLocale(language) ? 'rtl' : 'ltr'

  useEffect(() => {
    const handler = (lng: string) => {
      setLanguage(lng)
    }
    i18n.on('languageChanged', handler)
    return () => {
      i18n.off('languageChanged', handler)
    }
  }, [i18n])

  const theme = useAppTheme(dir, useAppearance(), language)
  const cache = dir === 'rtl' ? cacheRtl : cacheLtr

  return (
    <CacheProvider key={dir} value={cache}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </CacheProvider>
  )
}
