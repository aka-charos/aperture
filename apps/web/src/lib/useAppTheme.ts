import { useMemo } from 'react'
import type { Theme } from '@mui/material/styles'
import { createAppTheme, type Appearance, type ThemeColorOverrides } from '@/theme'
import { useThemeColorOverrides } from './branding'

/** Built themes, shared by every caller asking for the same one: an admin's page
 *  mounts several English islands (EnglishOnly), each needing the same theme. */
let built = new Map<string, Theme>()
/** The brand colours `built` was made with; theme.ts's palette is mutated to match them. */
let builtWith: ThemeColorOverrides | null = null

function sharedTheme(
  direction: 'ltr' | 'rtl',
  appearance: Appearance,
  language: string,
  colors: ThemeColorOverrides | null
): Theme {
  if (colors !== builtWith) {
    built = new Map()
    builtWith = colors
  }
  const key = `${direction}:${appearance}:${language}`
  const theme = built.get(key) ?? createAppTheme(direction, appearance, language)
  built.set(key, theme)
  return theme
}

/**
 * The app's MUI theme for a direction, an appearance and the UI language (which
 * picks Black's button face). The ONE place it is built, for the app root and for
 * a dark stage inside a light page alike, so a new input to the theme is added once.
 * Given no appearance it builds nothing, for a caller that only sometimes needs one.
 */
export function useAppTheme(direction: 'ltr' | 'rtl', appearance: Appearance, language: string): Theme
export function useAppTheme(direction: 'ltr' | 'rtl', appearance: Appearance | null, language: string): Theme | null
export function useAppTheme(direction: 'ltr' | 'rtl', appearance: Appearance | null, language: string): Theme | null {
  // theme.ts's palette is mutated in place by branding.ts as overrides load, so
  // createAppTheme rereads the same input either way. Subscribing here is what
  // turns the mutation into a re-render, and what tells `sharedTheme` to rebuild.
  const colors = useThemeColorOverrides()
  return useMemo(
    () => (appearance ? sharedTheme(direction, appearance, language, colors) : null),
    [direction, appearance, language, colors]
  )
}
