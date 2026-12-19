import { useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Alert,
  Badge,
  Box,
  Divider,
  IconButton,
  Popover,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material'
import { useAuth } from '@/hooks/useAuth'
import { useAdminT } from '@/i18n/englishOnly'
import {
  applyEffectiveUiLanguage,
  saveLanguagePreferences,
  shownLanguage,
  type LanguagePreferencesResponse,
} from '@/i18n/syncUiLanguage'
import { AppLanguageList } from './AppLanguageList'
import { LocaleFlag } from './LocaleFlag'

/** Stored `aiLanguage` meaning "same as the app" (core `AI_LANGUAGE_FOLLOWS_APP`, a wire value). */
const FOLLOW_APP = 'app'

type LocaleRow = { code: string; label: string }

interface LanguageState {
  locales: LocaleRow[]
  enabledUi: string[]
  enabledAi: string[]
  defaultAi: string
  /** Whether recommendations follow the app language — decided by the API (absent counts as following). */
  aiFollows: boolean
  effectiveUi: string
  effectiveAi: string
  /** What recommendations would be written in under FOLLOW_APP — decided by the API. */
  aiFollowingApp: string
}

type PrefsResponse = LanguagePreferencesResponse

function applyPrefs(prev: LanguageState, prefs: PrefsResponse): LanguageState {
  return {
    ...prev,
    aiFollows: prefs.aiFollowsApp === true,
    effectiveUi: prefs.effectiveUiLanguage || prev.effectiveUi,
    effectiveAi: prefs.effectiveAiLanguage || prev.effectiveAi,
    aiFollowingApp: prefs.aiLanguageFollowingApp || prev.aiFollowingApp,
  }
}

/**
 * The language switcher in the app bar: the flag of the language the app is
 * in, opening onto the list of app languages and, under it, one two-way toggle
 * for the language recommendations are written in (and with them the Watcher
 * Identity, playlist text and the assistant). Someone can read the app in
 * Greek and have recommendations written in English.
 *
 * Recommendations follow the app language unless the viewer chose otherwise
 * (core `languagePreference.ts`), so the flag alone is enough for most people.
 * Changing the app language also keeps recommendations that MATCHED the app
 * matching it, even when that match was an explicit choice — only a deliberate
 * split (Greek app, English recommendations) stays put. The save route decides
 * that (core `aiLanguageAfterAppChange`), so the login page behaves the same.
 *
 * The toggle is deliberately two options, not a second language list: the
 * app's own language (stored as FOLLOW_APP, so it moves when the app language
 * does) and one other — the server default, or when that IS the app language,
 * the first other language enabled. On an instance with two languages that is
 * simply "this one or the other one". A third language is still storable
 * through the API; the toggle then shows neither option pressed rather than a
 * wrong one.
 *
 * When the two differ, the button carries a small second flag so the split is
 * visible without opening anything. Only languages the admin enabled are
 * offered, and the API refuses anything else. During an assumed session the
 * app language changes in this tab only (the session is read-only) and the
 * toggle is shown, not offered.
 */
export function LanguageMenuButton() {
  const { t, i18n } = useTranslation()
  const adminT = useAdminT()
  const inAdminConsole = /^\/admin(\/|$)/.test(useLocation().pathname)
  const theme = useTheme()
  const { user, impersonation } = useAuth()
  const [state, setState] = useState<LanguageState | null>(null)
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const readOnly = Boolean(impersonation)

  const load = useCallback(async () => {
    try {
      const [locRes, defRes, prefRes] = await Promise.all([
        fetch('/api/settings/locales', { credentials: 'include' }),
        fetch('/api/settings/language-defaults', { credentials: 'include' }),
        fetch('/api/auth/me/preferences', { credentials: 'include' }),
      ])
      if (!locRes.ok || !defRes.ok || !prefRes.ok) return
      const locales = ((await locRes.json()).locales ?? []) as LocaleRow[]
      const defaults = (await defRes.json()) as {
        defaultAiLanguage?: string
        enabledUiLanguages?: string[]
        enabledAiLanguages?: string[]
      }
      const prefs = (await prefRes.json()) as PrefsResponse
      const all = locales.map((l) => l.code)
      const base: LanguageState = {
        locales,
        enabledUi: Array.isArray(defaults.enabledUiLanguages) ? defaults.enabledUiLanguages : all,
        enabledAi: Array.isArray(defaults.enabledAiLanguages) ? defaults.enabledAiLanguages : all,
        defaultAi: defaults.defaultAiLanguage || 'en',
        aiFollows: true,
        effectiveUi: i18n.language,
        effectiveAi: defaults.defaultAiLanguage || 'en',
        aiFollowingApp: defaults.defaultAiLanguage || 'en',
      }
      setState(applyPrefs(base, prefs))
    } catch {
      // No switcher beats a broken one; the app still renders in its language.
    }
  }, [i18n])

  // Re-read when the person changes (sign-in, starting or leaving an assumption).
  const userId = user?.id
  useEffect(() => {
    if (userId) void load()
  }, [userId, readOnly, load])

  if (!user || !state) return null

  const label = (code: string) => state.locales.find((l) => l.code === code)?.label ?? code
  const uiOptions = state.locales.filter((l) => state.enabledUi.includes(l.code))

  // The toggle's two sides: the app's language, and one other.
  const sameLang = state.aiFollowingApp
  const otherLang =
    state.defaultAi !== sameLang
      ? state.defaultAi
      : state.enabledAi.find((code) => code !== sameLang && state.locales.some((l) => l.code === code))
  const toggleValue =
    state.aiFollows || state.effectiveAi === sameLang
      ? FOLLOW_APP
      : state.effectiveAi === otherLang
        ? otherLang
        : null

  const showUi = uiOptions.length > 1
  const showContent = Boolean(otherLang)
  if (!showUi && !showContent) return null

  // The flag shows what is on screen, which during an assumption may be a
  // tab-only choice the server does not know about.
  const appLang = shownLanguage() || state.effectiveUi
  const split = state.effectiveAi !== appLang
  const tooltip = split
    ? t('languageMenu.tooltipSplit', { app: label(appLang), content: label(state.effectiveAi) })
    : t('languageMenu.tooltip', { app: label(appLang) })

  const save = async (body: { uiLanguage?: string; aiLanguage?: string | null }) => {
    setSaving(true)
    setError(null)
    const prefs = await saveLanguagePreferences(body)
    if (prefs) setState((prev) => (prev ? applyPrefs(prev, prefs) : prev))
    else setError(t('languageMenu.saveFailed'))
    setSaving(false)
    return prefs
  }

  const chooseApp = async (code: string) => {
    if (code === appLang) return
    const previous = appLang
    setSaving(true)
    setError(null)
    // Apply first: the popover re-renders in the language just picked, which is
    // its own confirmation. That can take a moment while the strings arrive, so
    // the list is disabled meanwhile, and only a language that made it to the
    // screen is saved: the account must not end up on one the viewer isn't reading.
    const outcome = await applyEffectiveUiLanguage(code)
    setSaving(false)
    if (outcome === 'failed') setError(t('languageMenu.loadFailed'))
    if (outcome !== 'applied' || readOnly) return
    // Recommendations that matched the app follow it; the save route decides
    // that (core aiLanguageAfterAppChange), so the login page gets it too.
    const prefs = await save({ uiLanguage: code })
    if (!prefs) await applyEffectiveUiLanguage(previous)
  }

  const chooseContent = (value: string | null) => {
    // An exclusive group hands back null when the pressed option is clicked again.
    if (readOnly || value === null || value === toggleValue) return
    void save({ aiLanguage: value })
  }

  const side = theme.direction === 'rtl' ? ('left' as const) : ('right' as const)

  return (
    <>
      <Tooltip title={tooltip}>
        <IconButton
          onClick={(e) => {
            setError(null)
            setAnchorEl(e.currentTarget)
            // Re-read on every open: the language can change in another tab or
            // device, and a menu answering from page-load state shows the old
            // app language as the toggle's first option.
            void load()
          }}
          size="small"
          aria-label={tooltip}
          sx={{ mr: 0.5, width: 40, height: 40 }}
        >
          <Badge
            overlap="rectangular"
            invisible={!split}
            anchorOrigin={{ vertical: 'bottom', horizontal: side }}
            badgeContent={<LocaleFlag locale={state.effectiveAi} width={12} />}
            sx={{
              '& .MuiBadge-badge': {
                p: 0,
                minWidth: 0,
                height: 'auto',
                bottom: -3,
                [side]: -5,
                borderRadius: '3px',
                // A ring in the app bar's colour separates the two flags.
                boxShadow: `0 0 0 2px ${theme.palette.background.paper}`,
              },
            }}
          >
            <LocaleFlag locale={appLang} width={22} />
          </Badge>
        </IconButton>
      </Tooltip>

      <Popover
        open={Boolean(anchorEl)}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: side }}
        transformOrigin={{ vertical: 'top', horizontal: side }}
        slotProps={{ paper: { sx: { width: 300, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 96px)' } } }}
      >
        {error && (
          <Alert severity="error" sx={{ m: 1.5, mb: 0 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {readOnly && (
          <Alert severity="info" sx={{ m: 1.5, mb: 0 }}>
            {adminT('adminInline.language.readOnlyNote')}
          </Alert>
        )}

        {showUi && (
          <>
            <SectionHeading>{t('languageMenu.appHeading')}</SectionHeading>
            <AppLanguageList
              options={uiOptions}
              value={appLang}
              onSelect={(code) => void chooseApp(code)}
              disabled={saving}
            />
            {/* Otherwise a pick made here looks ignored: the page does not change. */}
            {inAdminConsole && (
              <Typography
                lang="en"
                dir="ltr"
                variant="caption"
                color="text.secondary"
                component="p"
                // `left` is the start edge: the RTL plugin mirrors it.
                sx={{ px: 2, pb: 1.5, textAlign: 'left' }}
              >
                {adminT('adminInline.language.consoleNote')}
              </Typography>
            )}
          </>
        )}

        {showUi && showContent && <Divider />}

        {showContent && otherLang && (
          <Box sx={{ px: 2, pb: 2 }}>
            <SectionHeading inset={false} secondary>{t('languageMenu.contentHeading')}</SectionHeading>
            <ToggleButtonGroup
              exclusive
              fullWidth
              size="small"
              value={toggleValue}
              onChange={(_e, value: string | null) => chooseContent(value)}
              disabled={readOnly || saving}
              aria-label={t('languageMenu.contentHeading')}
            >
              {[
                { value: FOLLOW_APP, code: sameLang },
                { value: otherLang, code: otherLang },
              ].map((option) => (
                <ToggleButton
                  key={option.value}
                  value={option.value}
                  lang={option.code}
                  sx={{ gap: 1, textTransform: 'none' }}
                >
                  <LocaleFlag locale={option.code} width={18} />
                  {label(option.code)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
              {t('languageMenu.contentHint')}
            </Typography>
          </Box>
        )}
      </Popover>
    </>
  )
}

/** `secondary` is the smaller heading for the recommendations toggle, which sits under the main choice. */
function SectionHeading({
  children,
  inset = true,
  secondary = false,
}: {
  children: string
  inset?: boolean
  secondary?: boolean
}) {
  return (
    <Typography
      variant="overline"
      color="text.secondary"
      component="p"
      sx={{
        lineHeight: 1.6,
        pt: 1.5,
        pb: 0.75,
        px: inset ? 2 : 0,
        ...(secondary && { fontSize: '0.65rem', letterSpacing: '0.07em' }),
      }}
    >
      {children}
    </Typography>
  )
}
