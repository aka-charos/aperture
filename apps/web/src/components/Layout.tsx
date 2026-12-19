import React, { Suspense, useCallback, useState, useEffect, useRef } from 'react'
import { Outlet, useNavigate, useLocation } from 'react-router-dom'
import {
  AppBar,
  Badge,
  Box,
  Button,
  Drawer,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Toolbar,
  Typography,
  useTheme,
  useMediaQuery,
  Avatar,
  Menu,
  MenuItem,
  Divider,
  Tooltip,
} from '@mui/material'
import MenuIcon from '@mui/icons-material/Menu'
import HomeIcon from '@mui/icons-material/Home'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import HistoryIcon from '@mui/icons-material/History'
import PlaylistPlayIcon from '@mui/icons-material/PlaylistPlay'
import CollectionsBookmarkIcon from '@mui/icons-material/CollectionsBookmark'
import LogoutIcon from '@mui/icons-material/Logout'
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined'
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined'
import TuneIcon from '@mui/icons-material/Tune'
import HelpOutlineIcon from '@mui/icons-material/HelpOutline'
import MenuBookIcon from '@mui/icons-material/MenuBook'
import WhatshotIcon from '@mui/icons-material/Whatshot'
import InsightsIcon from '@mui/icons-material/Insights'
import AddToQueueIcon from '@mui/icons-material/AddToQueue'
import HubOutlinedIcon from '@mui/icons-material/HubOutlined'
import SkipNextOutlinedIcon from '@mui/icons-material/SkipNextOutlined'
import ExploreIcon from '@mui/icons-material/Explore'
import VideoLibraryIcon from '@mui/icons-material/VideoLibrary'
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck'
import MenuOpenIcon from '@mui/icons-material/MenuOpen'
import SmartToyIcon from '@mui/icons-material/SmartToy'
import RecommendIcon from '@mui/icons-material/Recommend'
import ExploreOutlinedIcon from '@mui/icons-material/ExploreOutlined'
import { useAuth } from '@/hooks/useAuth'
import { useConnections } from '@/hooks/useConnections'
import { useAssistantDock } from '@/hooks/useAssistantDock'
import { ExplorationConfigModal } from './ExplorationConfigModal'
import { RunningJobsWidget } from './RunningJobsWidget'
import { AdminMenuButton } from './AdminMenuButton'
import { InlineEditButton } from './inlineEdit/InlineEditButton'
import { InlineEditGate } from './inlineEdit/InlineEditGate'
import { ImpersonationBanner, IMPERSONATION_BANNER_HEIGHT } from './ImpersonationBanner'
import { AdminSearchProvider } from '@/hooks/AdminSearchProvider'
import { GlobalSearch } from './GlobalSearch'
import { UserHelpButton } from './UserHelpButton'
import { LanguageMenuButton } from './LanguageMenuButton'
import { ColorModeButton, ColorModeMenuItem } from './ColorModeButton'
import { AppBarPageHeading } from './PageHeading'
import { PageHeaderProvider } from '@/hooks/PageHeaderProvider'
import { UserHelpProvider } from '@/hooks/UserHelpProvider'
import { OnboardingProvider } from '@/hooks/OnboardingProvider'
import { useOnboarding } from '@/hooks/useOnboarding'
import { TourProvider } from '@/hooks/TourProvider'
import { TourOverlay } from './tour/TourOverlay'
import { WelcomeStarter } from './tour/WelcomeStarter'
import { useTour } from '@/hooks/useTour'
import { ScreenHint } from './ScreenHint'
import { USER_SETTINGS_TAB_KEYS } from '@/pages/UserSettings/tabHelpers'
import { useAppName, useLogoUrl } from '@/lib/branding'
import { useTranslation } from 'react-i18next'
import { applyEffectiveUiLanguage } from '@/i18n/syncUiLanguage'
import { EnglishOnly } from './EnglishOnly'
import { useAdminT } from '@/i18n/englishOnly'
import { PageErrorBoundary } from './PageErrorBoundary'
import { PageLoading } from './PageLoading'

const DRAWER_WIDTH = 260
const DRAWER_WIDTH_COLLAPSED = 72
/**
 * The app bar's own height, per breakpoint. Everything below it is positioned
 * off this, and the toolbar is pinned to the same numbers: MUI's default is
 * 56px on phones (48px in landscape) and 64px from `sm`, so a single 64 left an
 * 8px gap under the bar on every phone.
 */
const APP_BAR_HEIGHT = { xs: 56, sm: 64 } as const
/** Shown in the sidebar footer, and in the rail's tooltip where there's no room for it. */
const APP_VERSION = 'v0.7.8'
/** Pointer intent: brushing past the rail on the way somewhere else must not open it. */
const FLYOUT_OPEN_DELAY_MS = 160
/** Longer than the open delay, so a moment outside the panel doesn't snap it shut. */
const FLYOUT_CLOSE_DELAY_MS = 240

/**
 * A sidebar entry.
 *
 * `capability` is the server’s answer about this viewer, from
 * `/api/auth/check`; `feature` is an instance-wide switch this component
 * fetches for itself. They are different questions — "may I" and "is it on"
 * — and an entry can carry either, or neither.
 */
type NavItem = {
  textKey: string
  icon: React.ReactElement
  path: string
  feature: string | null
  capability?: string
  /**
   * A live count drawn on the icon. `socialInbox`: titles waiting under Watch
   * This — and that entry is listed only while something was received or sent.
   */
  badge?: 'socialInbox'
  /** What a tour step names to point at this entry (components/tour/tours.ts). */
  tourAnchor?: string
  /** Studio heads the sidebar's groups; this entry opens one. Always listed, so its heading always shows. */
  opensGroup?: 'forYou' | 'yourLibrary' | 'activity'
}

// Base user-facing navigation items (some may be conditionally hidden)
const baseUserMenuItems: NavItem[] = [
  { textKey: 'nav.dashboard', icon: <HomeIcon />, path: '/', feature: null, tourAnchor: 'nav-home', opensGroup: 'forYou' },
  { textKey: 'nav.assistant', icon: <SmartToyIcon />, path: '/assistant', feature: null, capability: 'assistant', tourAnchor: 'nav-assistant' },
  { textKey: 'nav.recommendations', icon: <AutoAwesomeIcon />, path: '/recommendations', feature: null, tourAnchor: 'nav-recommendations' },
  // `social` is decided data (has at least one visible connection), not a
  // permission; the filter below treats it like any other capability.
  { textKey: 'nav.watchThis', icon: <RecommendIcon />, path: '/watch-this', feature: null, capability: 'social', badge: 'socialInbox' },
  { textKey: 'nav.showsYouWatch', icon: <AddToQueueIcon />, path: '/watching', feature: 'watching' },
  { textKey: 'nav.topPicks', icon: <WhatshotIcon />, path: '/top-picks', feature: null, opensGroup: 'yourLibrary' },
  { textKey: 'nav.playlists', icon: <PlaylistPlayIcon />, path: '/playlists', feature: null },
  { textKey: 'nav.collections', icon: <CollectionsBookmarkIcon />, path: '/collections', feature: null, capability: 'collections' },
  { textKey: 'nav.explore', icon: <HubOutlinedIcon />, path: '/explore', feature: null },
  { textKey: 'nav.nextFromHere', icon: <SkipNextOutlinedIcon />, path: '/next', feature: null },
  { textKey: 'nav.discover', icon: <ExploreIcon />, path: '/discovery', feature: null, capability: 'discover' },
  { textKey: 'nav.myRequests', icon: <PlaylistAddCheckIcon />, path: '/my-requests', feature: null },
  { textKey: 'nav.browse', icon: <VideoLibraryIcon />, path: '/browse', feature: null },
  { textKey: 'nav.watchHistory', icon: <HistoryIcon />, path: '/history', feature: null, opensGroup: 'activity' },
  { textKey: 'nav.watchStats', icon: <InsightsIcon />, path: '/stats', feature: null },
]

// Administration is no longer in the sidebar: it lives in the app bar beside
// the avatar (see AdminMenuButton). The sidebar is the user's content
// navigation, and "Administration" in the same list as "Browse" was a category
// error that also cost two permanent slots at the bottom of it.

// The user-settings tabs (see UserSettings/tabHelpers), surfaced directly in
// the user menu instead of behind an intermediate "Settings" item — one click
// to any section instead of two. Icons and labels mirror UserSettingsPage's
// own tabs so the destination is recognizable on arrival.
const userSettingsMenuItems: {
  textKey: string
  icon: React.ReactElement
  tab: (typeof USER_SETTINGS_TAB_KEYS)[number]
  /** Listed only for Emby accounts: the page it opens manages Emby home rows. */
  embyOnly?: boolean
}[] = [
  { textKey: 'userSettings.tabs.recommendations', icon: <TuneIcon fontSize="small" />, tab: 'recommendations' },
  { textKey: 'userSettings.tabs.display', icon: <PaletteOutlinedIcon fontSize="small" />, tab: 'display' },
  { textKey: 'userSettings.tabs.account', icon: <ManageAccountsOutlinedIcon fontSize="small" />, tab: 'account' },
  { textKey: 'userSettings.tabs.home', icon: <HomeIcon fontSize="small" />, tab: 'home', embyOnly: true },
]

/**
 * The app shell. Wrapped rather than wrapping inline so the provider sits above
 * the bar and the outlet both — the bar reads what the page under it publishes.
 */
export function Layout() {
  // Onboarding outermost: the tour records how it ended there. The help
  // drawer inside the tour, so its "Show me around" can start one; the tour's
  // overlay is drawn by the shell, inside the drawer's provider, so a step's
  // "Read more" can open the guide.
  return (
    <OnboardingProvider>
      <TourProvider>
        <UserHelpProvider>
          <PageHeaderProvider>
            <AdminSearchGate>
              <AppShell />
            </AdminSearchGate>
          </PageHeaderProvider>
        </UserHelpProvider>
      </TourProvider>
    </OnboardingProvider>
  )
}

/**
 * The settings palette and its shortcut are admin-only, so the provider is
 * mounted here rather than at the top of the tree — a non-admin pressing
 * ⌘⇧K should get their browser's behaviour, not a list of pages they cannot
 * open.
 */
function AdminSearchGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  if (!user?.isAdmin) return <>{children}</>
  return <AdminSearchProvider>{children}</AdminSearchProvider>
}

function AppShell() {
  const { t, i18n } = useTranslation()
  const adminT = useAdminT()
  // Alt text can't go through a translation the way the visible wordmark does.
  const appName = useAppName()
  const logoUrl = useLogoUrl()
  const theme = useTheme()
  const navigate = useNavigate()
  const location = useLocation()
  const isMobile = useMediaQuery(theme.breakpoints.down('md'))
  /**
   * Below this, 260px of navigation against a ~1000px window leaves the content
   * column cramped, so the icon rail is the better opening position. Above it,
   * labelled navigation costs nothing worth having.
   */
  const isWideEnoughForLabels = useMediaQuery(theme.breakpoints.up('lg'))
  /**
   * A touch screen has no hover — there, "hovering" the rail is a tap that
   * should navigate. The flyout is for mice and trackpads only.
   */
  const pointerCanHover = useMediaQuery('(hover: hover) and (pointer: fine)')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(!isWideEnoughForLabels)
  /** Once the user takes a side, their choice holds at every width. */
  const [hasSidebarPreference, setHasSidebarPreference] = useState(false)
  /** The rail is temporarily showing its labels over the page. */
  const [flyout, setFlyout] = useState(false)
  const flyoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [anchorEl, setAnchorEl] = useState<null | HTMLElement>(null)
  const [watchingEnabled, setWatchingEnabled] = useState(true) // Default to true until we know
  const { user, capabilities, logout, impersonation } = useAuth()
  const { pendingCount, sentCount } = useConnections()
  const { showRecommenderExplainer } = useOnboarding()
  const { startTour } = useTour()
  // Space reserved on the inline-end side for the docked AI assistant;
  // while its resize handle is dragged, transitions are dropped so the
  // content tracks the pointer instead of easing behind it.
  const { dockWidth, dockResizing } = useAssistantDock()

  /**
   * The rail's own width. The AppBar and the page are laid out against this and
   * not against the flyout, which is the point: revealing the labels never
   * moves the content under the pointer.
   */
  const studio = theme.aperture.name === 'studio'
  const drawerWidth = collapsed ? DRAWER_WIDTH_COLLAPSED : DRAWER_WIDTH
  const wordmarkFont = studio ? theme.typography.fontFamily : '"Open Sans", sans-serif'
  const showLabels = !collapsed || flyout

  /**
   * What this viewer actually sees.
   *
   * A capability is asked of the server (`capabilities`, decided by
   * `lib/permissions.ts`) rather than worked out from the user’s flags here.
   * The Collections entry used to read `isAdmin || collectionsEnabled`, which
   * is the admin-override half of a rule whose other half lives in core — two
   * copies, and only one of them gets updated. Discover carried no gate at
   * all, so every viewer got a link to a page that answers 403.
   *
   * My Requests is deliberately NOT gated on `discover:request`: its Issues
   * tab is reachable by anyone who can report a problem with a title, and
   * hiding the list would strand the issues they already filed.
   */
  const userMenuItems = baseUserMenuItems.filter((item) => {
    if (item.feature === 'watching' && !watchingEnabled) return false
    if (item.capability && capabilities[item.capability] !== true) return false
    // Watch This with nothing received and nothing sent is noise in the sidebar. It
    // stays while the viewer is on the page, so dismissing the last title does
    // not pull the selected entry out from under them.
    if (
      item.badge === 'socialInbox' &&
      pendingCount === 0 &&
      sentCount === 0 &&
      location.pathname !== item.path
    ) {
      return false
    }
    return true
  })

  // Fetch user's sidebar preference on mount; align i18n with effective UI language (single request)
  useEffect(() => {
    const fetchPreferences = async () => {
      try {
        const response = await fetch('/api/auth/me/preferences', { credentials: 'include' })
        if (response.ok) {
          const prefs = await response.json()
          // Absent until the user has actually toggled the sidebar, which is
          // what lets the window width decide for everyone else.
          if (prefs.sidebarCollapsed !== undefined) {
            setCollapsed(prefs.sidebarCollapsed)
            setHasSidebarPreference(true)
          }
          if (prefs.effectiveUiLanguage && typeof prefs.effectiveUiLanguage === 'string') {
            await applyEffectiveUiLanguage(prefs.effectiveUiLanguage)
          }
        }
      } catch {
        // Ignore errors, use default
      }
    }
    void fetchPreferences()
  }, [])

  // Fetch watching library config to check if feature is enabled
  useEffect(() => {
    const fetchWatchingConfig = async () => {
      try {
        const response = await fetch('/api/settings/watching', { credentials: 'include' })
        if (response.ok) {
          const config = await response.json()
          setWatchingEnabled(config.enabled ?? true)
        }
      } catch {
        // Ignore errors, default to showing the menu item
      }
    }
    fetchWatchingConfig()
  }, [])

  // Until the user has a preference of their own, the window decides — and
  // keeps deciding, so dragging a window narrow folds the sidebar down with it.
  useEffect(() => {
    if (hasSidebarPreference) return
    setCollapsed(!isWideEnoughForLabels)
  }, [isWideEnoughForLabels, hasSidebarPreference])

  // An expanded sidebar has nothing to fly out, and a pending timer would
  // otherwise open one over it.
  useEffect(() => {
    if (collapsed) return
    if (flyoutTimer.current) clearTimeout(flyoutTimer.current)
    setFlyout(false)
  }, [collapsed])

  useEffect(
    () => () => {
      if (flyoutTimer.current) clearTimeout(flyoutTimer.current)
    },
    []
  )

  const scheduleFlyout = useCallback((next: boolean, delay: number) => {
    if (flyoutTimer.current) clearTimeout(flyoutTimer.current)
    flyoutTimer.current = setTimeout(() => setFlyout(next), delay)
  }, [])

  const handleDrawerToggle = () => {
    setMobileOpen(!mobileOpen)
  }

  const handleCollapseToggle = async () => {
    const newCollapsed = !collapsed
    setCollapsed(newCollapsed)
    setHasSidebarPreference(true)
    setFlyout(false)

    // Persist preference to server
    try {
      await fetch('/api/auth/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ sidebarCollapsed: newCollapsed }),
      })
    } catch {
      // Ignore errors, state is already updated locally
    }
  }

  const handleNavClick = (path: string) => {
    navigate(path)
    if (isMobile) {
      setMobileOpen(false)
    }
  }

  // Hovering the rail reveals its labels; tabbing into it does the same without
  // a delay, or a keyboard user would be navigating by icon alone.
  const railRevealProps =
    isMobile || !collapsed
      ? {}
      : {
          ...(pointerCanHover
            ? {
                onMouseEnter: () => scheduleFlyout(true, FLYOUT_OPEN_DELAY_MS),
                onMouseLeave: () => scheduleFlyout(false, FLYOUT_CLOSE_DELAY_MS),
              }
            : {}),
          onFocus: () => scheduleFlyout(true, 0),
          onBlur: (event: React.FocusEvent<HTMLDivElement>) => {
            // Fires on every move between items; only a departure counts.
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
            scheduleFlyout(false, 0)
          },
        }

  const handleUserMenuOpen = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget)
  }

  const handleUserMenuClose = () => {
    setAnchorEl(null)
  }

  const handleLogout = async () => {
    handleUserMenuClose()
    await logout()
    navigate('/login')
  }

  // Check if current path matches or starts with the menu item path
  const isPathActive = (itemPath: string) => {
    if (itemPath === '/') {
      return location.pathname === '/'
    }
    return location.pathname === itemPath || location.pathname.startsWith(itemPath + '/')
  }

  /**
   * `labels` is not the same question as "is the sidebar collapsed": the rail
   * shows its labels while flying out, and the mobile drawer is an overlay you
   * dismiss, so it always shows them and has nothing to collapse.
   */
  const renderDrawer = ({ labels, collapsible }: { labels: boolean; collapsible: boolean }) => (
    <Box sx={{ overflow: 'auto', mt: 2, display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Logo */}
      <Box
        px={labels ? 3 : 2}
        mb={3}
        sx={{
          display: 'flex',
          justifyContent: labels ? 'flex-start' : 'center',
          cursor: collapsible ? 'pointer' : 'default',
          ...(collapsible && { '&:hover': { opacity: 0.8 } }),
          transition: 'opacity 0.2s',
        }}
        onClick={collapsible ? handleCollapseToggle : undefined}
      >
        {!labels ? (
          <Tooltip title={t('nav.expandSidebar')} placement="right">
            <Box
              component="img"
              src={logoUrl}
              alt={appName}
              sx={{ width: 40, height: 40 }}
            />
          </Tooltip>
        ) : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <Box
              component="img"
              src={logoUrl}
              alt={appName}
              sx={{ width: 40, height: 40 }}
            />
            <Typography
              sx={{
                fontFamily: wordmarkFont,
                fontWeight: studio ? 800 : 600,
                fontSize: '1.5rem',
                color: 'text.primary',
                letterSpacing: '-0.01em',
              }}
            >
              {t('common.appName')}
            </Typography>
          </Box>
        )}
      </Box>

      {/* User Navigation */}
      <List>
        {userMenuItems.map((item) => (
          <React.Fragment key={item.path}>
          {/* On the rail too, wordless: appearing only with the labels, the
              headings pushed every row down under the pointer as the flyout opened. */}
          {studio && item.opensGroup && (
            <ListSubheader
              disableSticky
              aria-hidden={!labels}
              sx={{
                bgcolor: 'transparent',
                typography: 'overline',
                lineHeight: 2.5,
                height: 30,
                px: 3,
                mt: item.opensGroup === 'forYou' ? 0 : 1.5,
              }}
            >
              {labels && t(`nav.group.${item.opensGroup}`)}
            </ListSubheader>
          )}
          <ListItem disablePadding>
            <Tooltip title={labels ? '' : t(item.textKey)} placement="right" arrow>
              <ListItemButton
                data-tour={item.tourAnchor}
                selected={isPathActive(item.path)}
                onClick={() => handleNavClick(item.path)}
                // A badge's number is not announced on its own, so the button
                // carries the label and the count together.
                aria-label={
                  item.badge === 'socialInbox' && pendingCount > 0
                    ? `${t(item.textKey)}, ${t('nav.sharedWithMeBadge', { count: pendingCount })}`
                    : undefined
                }
                sx={{
                  justifyContent: labels ? 'flex-start' : 'center',
                  px: labels && !studio ? 3 : 2,
                  // The same with and without a label, so opening the rail's
                  // flyout leaves each row under the pointer.
                  minHeight: studio ? 41 : 44,
                  ...(studio && { py: 0.75 }),
                  '&.Mui-selected': {
                    bgcolor: 'nav.selectedBg',
                    color: 'nav.selectedText',
                    '&:hover': { bgcolor: 'nav.selectedHoverBg' },
                    // MUI's own selected+focused rule carries one more class
                    // than the line above and would paint a pale tint under
                    // the light mode's white label.
                    '&.Mui-focusVisible': { bgcolor: 'nav.selectedHoverBg' },
                  },
                }}
              >
                <ListItemIcon
                  sx={{
                    color: isPathActive(item.path) ? 'nav.selectedIcon' : 'text.secondary',
                    minWidth: labels ? (studio ? 28 : 40) : 0,
                    mr: labels ? (studio ? 0.5 : 1) : 0,
                  }}
                >
                  {/* On the icon, so the count shows on the collapsed rail too. */}
                  {item.badge === 'socialInbox' ? (
                    <Badge
                      badgeContent={pendingCount}
                      color="primary"
                      invisible={pendingCount === 0}
                      max={99}
                    >
                      {item.icon}
                    </Badge>
                  ) : (
                    item.icon
                  )}
                </ListItemIcon>
                {labels && (
                  <ListItemText
                    primary={t(item.textKey)}
                    primaryTypographyProps={{
                      fontSize: '0.8125rem',
                      fontWeight: studio || isPathActive(item.path) ? 600 : 400,
                    }}
                  />
                )}
              </ListItemButton>
            </Tooltip>
          </ListItem>
          </React.Fragment>
        ))}
      </List>

      {/* Spacer */}
      <Box flex={1} />


      {/* Collapse toggle and version at bottom */}
      <Box
        px={labels ? 2 : 1}
        py={1.5}
        sx={{
          borderTop: 1,
          borderColor: 'divider',
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          justifyContent: labels ? 'space-between' : 'center',
        }}
      >
        {collapsible &&
          // Named rather than an icon you have to hover to understand. While
          // the rail is flying out it offers to make that permanent, which is
          // the only thing a click there could sensibly mean.
          (labels ? (
            <Button
              onClick={handleCollapseToggle}
              size="small"
              color="inherit"
              startIcon={
                <MenuOpenIcon
                  fontSize="small"
                  sx={{
                    transform: collapsed ? 'rotate(180deg)' : 'none',
                    transition: 'transform 0.2s',
                  }}
                />
              }
              sx={{
                color: 'text.secondary',
                textTransform: 'none',
                minWidth: 0,
                whiteSpace: 'nowrap',
              }}
            >
              {collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
            </Button>
          ) : (
            <Tooltip title={`${t('nav.expandSidebar')} · ${APP_VERSION}`} placement="right">
              <IconButton
                onClick={handleCollapseToggle}
                size="small"
                aria-label={t('nav.expandSidebar')}
                sx={{
                  color: 'text.secondary',
                  transform: 'rotate(180deg)',
                  transition: 'transform 0.2s',
                }}
              >
                <MenuOpenIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          ))}
        {/* Keeps the version on the far side when there is no toggle beside it */}
        {!collapsible && <Box />}
        {labels && (
          <Typography
            variant="caption"
            sx={{
              color: 'text.secondary',
              opacity: 0.6,
              fontFamily: 'monospace',
              fontSize: '0.7rem',
            }}
          >
            {APP_VERSION}
          </Typography>
        )}
      </Box>
    </Box>
  )

  // How much fixed chrome sits above the page. Published as a CSS variable
  // rather than passed down, because the two full-viewport pages (/assistant,
  // /explore) size themselves against it from inside the outlet and would
  // otherwise each need a copy of this arithmetic — and would each be a place
  // for it to go stale.
  const bannerHeight = impersonation ? IMPERSONATION_BANNER_HEIGHT : 0
  // An assumed session is read-only (every override save would be refused),
  // so inline text editing is offered only to an admin as themselves.
  const canEditText = !!user?.isAdmin && !impersonation

  return (
    <Box
      sx={{
        display: 'flex',
        // dvh, not vh: on a phone 100vh is the height with the browser's
        // toolbars hidden, so a vh-sized page runs under them.
        minHeight: '100dvh',
        '--aperture-chrome-top': {
          xs: `${APP_BAR_HEIGHT.xs + bannerHeight}px`,
          sm: `${APP_BAR_HEIGHT.sm + bannerHeight}px`,
        },
      }}
    >
      {/* App Bar */}
      <AppBar
        position="fixed"
        sx={{
          width: { md: `calc(100% - ${drawerWidth + dockWidth}px)` },
          ml: { md: `${drawerWidth}px` },
          transition: dockResizing
            ? 'none'
            : theme.transitions.create(['width', 'margin'], {
                easing: theme.transitions.easing.sharp,
                duration: theme.transitions.duration.leavingScreen,
              }),
        }}
        elevation={0}
      >
        {/* The exit from an assumed session. It rides in the app bar because
            that is the one piece of chrome every authenticated page renders, so
            the way out cannot be missing from a page that forgot to add it.
            Above the toolbar rather than inside it: the toolbar's contents are
            about the page, and this is about who you currently are. */}
        <EnglishOnly>
          <ImpersonationBanner />
        </EnglishOnly>

        <Toolbar sx={{ minHeight: { xs: APP_BAR_HEIGHT.xs, sm: APP_BAR_HEIGHT.sm }, gap: { xs: 0.5, sm: 0 } }}>
          {/* Mobile: Hamburger on left */}
          <IconButton
            color="inherit"
            edge="start"
            onClick={handleDrawerToggle}
            data-tour="app-menu"
            aria-label={t('nav.openMenu')}
            sx={{ display: { md: 'none' } }}
          >
            <MenuIcon />
          </IconButton>

          {/* Mobile: logo and name beside the menu button. In the flow rather
              than centred over the bar: a centred name sat under the search and
              help buttons on a phone, since nothing kept the right-hand
              controls out of the middle. Here the name gives way instead. */}
          <Box
            sx={{
              display: { xs: 'flex', md: 'none' },
              alignItems: 'center',
              gap: 1,
              minWidth: 0,
            }}
          >
            <Box
              component="img"
              src={logoUrl}
              alt={appName}
              sx={{ width: 28, height: 28, flexShrink: 0 }}
            />
            <Typography
              noWrap
              sx={{
                // An admin's bar carries two more controls on the right, which
                // leave the name no room on a phone; the logo alone still says
                // where you are.
                display: { xs: user?.isAdmin ? 'none' : 'block', sm: 'block' },
                minWidth: 0,
                fontFamily: wordmarkFont,
                fontWeight: studio ? 800 : 600,
                fontSize: '1.1rem',
                color: 'text.primary',
                letterSpacing: '-0.01em',
              }}
            >
              {t('common.appName')}
            </Typography>
          </Box>

          {/* The page's own title, at md+. It claims the flex space that used to
              be an empty spacer — the bar was 64px of chrome for three
              right-aligned controls while every page repeated the same words
              below it. */}
          <AppBarPageHeading />
          <Box sx={{ flexGrow: 1 }} />

          {/* An admin's own controls, in English like the console they open. */}
          <EnglishOnly>
            {/* Running Jobs Widget (admin only). Deliberately not folded into
                the admin button: it is a live progress bar, and a badge showing a
                count cannot say the same thing. It renders nothing at rest, so
                there is one control here unless work is actually running. */}
            <RunningJobsWidget />

            {/* Administration */}
            {user?.isAdmin && <AdminMenuButton />}

            {/* Inline text editing: click any string on screen to reword it, in
                English and one other language, without the Translations page.
                Not on a phone, where the bar has no room for it. */}
            {canEditText && (
              <Box sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>
                <InlineEditButton />
              </Box>
            )}
          </EnglishOnly>

          {/* Global Search */}
          <GlobalSearch />

          {/* Help for the screen you are on: its user guide pages in a drawer. */}
          <UserHelpButton />

          {/* Light, Black or Dark, for this browser. Not on a phone, where the bar
              has no room for it; the user menu carries it there instead. */}
          <Box sx={{ display: { xs: 'none', sm: 'inline-flex' } }}>
            <ColorModeButton />
          </Box>

          {/* Language: the app's, and the one AI writes in. Beside the avatar
              because it is a choice about the person, not the library. */}
          <LanguageMenuButton />

          {/* User menu */}
          {user && (
            <>
              <IconButton onClick={handleUserMenuOpen} size="small" data-tour="app-user-menu" aria-label={t('nav.userMenu')}>
                <Avatar
                  src={user.avatarUrl || undefined}
                  sx={{
                    width: 36,
                    height: 36,
                    bgcolor: 'primary.main',
                  }}
                >
                  {user.username[0].toUpperCase()}
                </Avatar>
              </IconButton>

              <Menu
                anchorEl={anchorEl}
                open={Boolean(anchorEl)}
                onClose={handleUserMenuClose}
                transformOrigin={{
                  horizontal: theme.direction === 'rtl' ? 'left' : 'right',
                  vertical: 'top',
                }}
                anchorOrigin={{
                  horizontal: theme.direction === 'rtl' ? 'left' : 'right',
                  vertical: 'bottom',
                }}
              >
                <Box px={2} py={1}>
                  <Typography variant="subtitle2" fontWeight={600}>
                    {user.displayName || user.username}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {user.isAdmin ? adminT('adminInline.accountRole') : t('nav.roleLabelUser')}
                  </Typography>
                </Box>
                <Divider />
                {userSettingsMenuItems
                  .filter((item) => !item.embyOnly || user.provider === 'emby')
                  .map((item) => (
                    <MenuItem
                      key={item.tab}
                      onClick={() => {
                        handleUserMenuClose()
                        navigate(`/settings?tab=${item.tab}`)
                      }}
                    >
                      <ListItemIcon>{item.icon}</ListItemIcon>
                      {t(item.textKey)}
                    </MenuItem>
                  ))}
                {/* The app bar's light/dark button is hidden on a phone. */}
                <ColorModeMenuItem
                  onDone={handleUserMenuClose}
                  sx={{ display: { xs: 'flex', sm: 'none' } }}
                />
                <Divider />
                {/* No My Watch History here: it is a sidebar destination
                    (nav.watchHistory, /history), and this menu is for the
                    things that have no other entry point. */}
                <MenuItem onClick={() => { handleUserMenuClose(); navigate('/help'); }}>
                  <ListItemIcon>
                    <MenuBookIcon fontSize="small" />
                  </ListItemIcon>
                  {t('userGuide.menu')}
                </MenuItem>
                <MenuItem onClick={() => { handleUserMenuClose(); startTour('welcome'); }}>
                  <ListItemIcon>
                    <ExploreOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  {t('onboarding.menu.takeTour')}
                </MenuItem>
                <MenuItem onClick={() => { handleUserMenuClose(); showRecommenderExplainer(); }}>
                  <ListItemIcon>
                    <HelpOutlineIcon fontSize="small" />
                  </ListItemIcon>
                  {t('nav.howItWorks')}
                </MenuItem>
                <Divider />
                <MenuItem onClick={handleLogout}>
                  <ListItemIcon>
                    <LogoutIcon fontSize="small" />
                  </ListItemIcon>
                  {t('nav.logout')}
                </MenuItem>
              </Menu>
            </>
          )}
        </Toolbar>
      </AppBar>

      {/* Drawer */}
      <Box
        component="nav"
        sx={{
          width: { md: drawerWidth },
          flexShrink: { md: 0 },
          transition: theme.transitions.create('width', {
            easing: theme.transitions.easing.sharp,
            duration: theme.transitions.duration.leavingScreen,
          }),
        }}
      >
        {/* Mobile drawer — an overlay you dismiss, so it is always full width
            and labelled; the desktop rail preference has no say over it */}
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={handleDrawerToggle}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: 'block', md: 'none' },
            '& .MuiDrawer-paper': {
              boxSizing: 'border-box',
              width: DRAWER_WIDTH,
              overflowX: 'hidden',
            },
          }}
        >
          {renderDrawer({ labels: true, collapsible: false })}
        </Drawer>

        {/* Desktop drawer */}
        <Drawer
          variant="permanent"
          PaperProps={railRevealProps}
          sx={{
            display: { xs: 'none', md: 'block' },
            '& .MuiDrawer-paper': {
              boxSizing: 'border-box',
              width: flyout ? DRAWER_WIDTH : drawerWidth,
              transition: theme.transitions.create('width', {
                easing: theme.transitions.easing.sharp,
                duration: theme.transitions.duration.leavingScreen,
              }),
              overflowX: 'hidden',
              // The paper is position:fixed, so the flyout floats over the page
              // rather than pushing it. The shadow is what says "this is a
              // layer that will go away", not a sidebar that just resized.
              ...(flyout && {
                boxShadow: theme.shadows[8],
                zIndex: theme.zIndex.drawer + 2,
              }),
            },
          }}
          open
        >
          {renderDrawer({ labels: showLabels, collapsible: true })}
        </Drawer>
      </Box>

      {/* Main content */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          p: { xs: 2, sm: 3 },
          width: { md: `calc(100% - ${drawerWidth}px)` },
          marginInlineEnd: { md: `${dockWidth}px` },
          maxWidth: '100%',
          // clip, not hidden: `hidden` makes <main> a scroll container that
          // never scrolls, and every position:sticky descendant then sticks to
          // it instead of the viewport — i.e. never sticks at all.
          overflowX: 'clip',
          mt: 'var(--aperture-chrome-top, 64px)',
          backgroundColor: 'background.default',
          minHeight: 'calc(100dvh - var(--aperture-chrome-top, 64px))',
          transition: dockResizing
            ? 'none'
            : theme.transitions.create(['width', 'margin'], {
                easing: theme.transitions.easing.sharp,
                duration: theme.transitions.duration.leavingScreen,
              }),
        }}
      >
        {/* The first-visit tip for this screen, above the page it describes. */}
        <ScreenHint />
        {/* The shell stays on screen while a page's chunk loads, and if it fails. */}
        <PageErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={<PageLoading />}>
            <Outlet key={i18n.language} />
          </Suspense>
        </PageErrorBoundary>
      </Box>

      {/* The welcome tour: started by itself for a new account, offered once
          to an existing one, and drawn over everything while it runs. */}
      <WelcomeStarter />
      <TourOverlay />

      <EnglishOnly>
        {/* Exploration Config Modal - prompts admins to configure new AI provider */}
        <ExplorationConfigModal />

        <InlineEditGate canEdit={canEditText} />
      </EnglishOnly>
    </Box>
  )
}
