import React, { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  Box,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Switch,
  Chip,
  IconButton,
  Skeleton,
  Alert,
  Button,
  CircularProgress,
  Tooltip,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  Divider,
  Snackbar,
  Card,
  CardContent,
  Stack,
  useTheme,
  useMediaQuery,
  Avatar,
  Select,
  type SelectChangeEvent,
} from '@mui/material'
import SettingsIcon from '@mui/icons-material/Settings'
import PersonAddIcon from '@mui/icons-material/PersonAdd'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import BlockIcon from '@mui/icons-material/Block'
import RefreshIcon from '@mui/icons-material/Refresh'
import SyncIcon from '@mui/icons-material/Sync'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import HistoryIcon from '@mui/icons-material/History'
import RecommendIcon from '@mui/icons-material/Recommend'
import FolderIcon from '@mui/icons-material/Folder'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import AutoAwesomeMotionIcon from '@mui/icons-material/AutoAwesomeMotion'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import HubOutlinedIcon from '@mui/icons-material/HubOutlined'
import CollectionsBookmarkIcon from '@mui/icons-material/CollectionsBookmark'
import EmailIcon from '@mui/icons-material/Email'
import LoginIcon from '@mui/icons-material/Login'
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward'
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward'
import VisibilityIcon from '@mui/icons-material/Visibility'
import SmartToyIcon from '@mui/icons-material/SmartToy'
import GroupIcon from '@mui/icons-material/Group'
import { UserConnectionsDialog } from './UserConnectionsDialog'
import { GoneAccountsSection, type GoneAccount } from './users/GoneAccountsSection'
import { NotificationReachCell } from './users/NotificationReachCell'
import { useNotificationReach } from './users/useNotificationReach'
import PhoneAndroidIcon from '@mui/icons-material/PhoneAndroid'
import { usePageHeader } from '@/hooks/usePageHeader'
import { useAuth } from '@/hooks/useAuth'
import { useLegacyLibraryOutput } from '@/hooks/legacyLibraryOutput'
import { adminDateTime } from '@/lib/adminFormat'

interface ProviderUser {
  providerUserId: string
  name: string
  isAdmin: boolean
  isDisabled: boolean
  lastActivityDate?: string
  apertureUserId: string | null
  isImported: boolean
  isEnabled: boolean
  recommendationsEnabled: boolean
  /**
   * Which kinds of recommendation this account would get, decided by the server
   * from the libraries the media server lets it see. Null when not imported.
   */
  libraryKinds: { movies: boolean; series: boolean; unread: boolean } | null
  discoverEnabled: boolean
  discoverRequestEnabled: boolean
  collectionsEnabled: boolean
  assistantEnabled: boolean
  emailNotificationsAllowed: boolean
  aiOverrideAllowed: boolean
  /** From `users.email` — set via media server sync, LLDAP import, or manual entry. Only imported users have one. */
  email: string | null
  /** When this Aperture account last signed in to the web app (persisted, survives session cleanup). Only imported users have one. */
  lastLoginAt: string | null
}

/** A date and time as the rest of the console writes it, or null for none. */
function formatTimestamp(value?: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return adminDateTime(date)
}

/** 'default' is the existing enabled/imported/name grouping below — not a real ascending/descending field. */
type SortField = 'default' | 'email' | 'lastLogin' | 'lastActivity'
type SortDirection = 'asc' | 'desc'

/**
 * Nullable strings always sort to the end, regardless of direction — otherwise
 * flipping to descending would bury every user who's never logged in at the
 * top instead of the bottom, which reads as broken rather than "no data yet."
 * ISO date strings compare correctly as plain strings, so this one function
 * covers email (alphabetical) and both date fields (chronological).
 */
function compareNullable(a: string | null | undefined, b: string | null | undefined, direction: SortDirection): number {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  const cmp = a.localeCompare(b)
  return direction === 'asc' ? cmp : -cmp
}

interface GlobalAiConfig {
  enabled: boolean
  userOverrideAllowed: boolean
}

export function UsersPage() {
  const { t } = useTranslation()
  // Update STRM writes a legacy library, so it greys with that output. Run all
  // still runs: the API skips its library step and does the rest.
  const { off: legacyOff } = useLegacyLibraryOutput()
  usePageHeader(t('admin.users'))
  const { user: currentUser, impersonation, impersonate } = useAuth()
  const navigate = useNavigate()
  const theme = useTheme()
  const isMobile = useMediaQuery(theme.breakpoints.down('md'))
  const [providerUsers, setProviderUsers] = useState<ProviderUser[]>([])
  // Accounts the media server no longer lists, which the table cannot show.
  const [goneAccounts, setGoneAccounts] = useState<GoneAccount[] | null>(null)
  const [provider, setProvider] = useState<string>('emby')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [updating, setUpdating] = useState<string | null>(null)
  const [importing, setImporting] = useState<string | null>(null)
  // Track running jobs per user (userId -> job type)
  const [runningJobs, setRunningJobs] = useState<Map<string, string>>(new Map())
  const [syncingUsers, setSyncingUsers] = useState(false)
  const [snackbar, setSnackbar] = useState<{ open: boolean; message: string; severity: 'success' | 'error' }>({
    open: false,
    message: '',
    severity: 'success',
  })

  // Menu state
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null)
  const [menuUser, setMenuUser] = useState<ProviderUser | null>(null)
  // Its own pair rather than menuUser: closing the menu clears menuUser, and the
  // dialog outlives the menu it was opened from.
  const [connectionsUser, setConnectionsUser] = useState<ProviderUser | null>(null)
  
  // Global AI config (to know if per-user overrides are enabled globally)
  const [globalAiConfig, setGlobalAiConfig] = useState<GlobalAiConfig | null>(null)

  // Sort control for the email / web login / streaming activity columns
  const [sortField, setSortField] = useState<SortField>('default')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  // Hidden until a phone has ever checked in, so an instance without the app never sees it.
  const notificationReach = useNotificationReach()
  const showAppColumn = notificationReach?.anyDevices === true

  const fetchGlobalAiConfig = useCallback(async () => {
    try {
      const response = await fetch('/api/settings/ai-explanation', { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setGlobalAiConfig(data)
      }
    } catch {
      // Silently fail
    }
  }, [])

  const fetchProviderUsers = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/users/provider', { credentials: 'include' })
      if (response.ok) {
        const data = await response.json()
        setProviderUsers(data.users)
        setGoneAccounts(data.goneAccounts ?? null)
        setProvider(data.provider)
        setError(null)
      } else {
        const errData = await response.json().catch(() => ({}))
        setError(errData.error || t('admin.usersPage.errorLoadUsers'))
      }
    } catch {
      setError(t('admin.usersPage.errorConnect'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    fetchProviderUsers()
    fetchGlobalAiConfig()
  }, [fetchProviderUsers, fetchGlobalAiConfig])

  const handleSyncUsers = async () => {
    setSyncingUsers(true)
    try {
      const response = await fetch('/api/jobs/sync-users/run', {
        method: 'POST',
        credentials: 'include',
      })

      if (response.ok) {
        const data = await response.json()
        const result = data.result || {}
        const message = t('admin.usersPage.syncComplete', {
          imported: result.imported || 0,
          updated: result.updated || 0,
        })
        setSnackbar({ open: true, message, severity: 'success' })
        // Refresh the user list after sync
        await fetchProviderUsers()
      } else {
        const errData = await response.json().catch(() => ({}))
        setSnackbar({ 
          open: true, 
          message: errData.error || t('admin.usersPage.syncFailed'), 
          severity: 'error' 
        })
      }
    } catch {
      setSnackbar({ open: true, message: t('admin.usersPage.syncFailed'), severity: 'error' })
    } finally {
      setSyncingUsers(false)
    }
  }

  const handleImportUser = async (providerUserId: string, enableAfterImport: boolean = false) => {
    setImporting(providerUserId)
    try {
      const response = await fetch('/api/users/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ providerUserId, isEnabled: enableAfterImport }),
      })

      if (response.ok) {
        const data = await response.json()
        // The whole saved row, as for a toggle: the import decides Movies and
        // access together, and setting one of them here left the other stale.
        setProviderUsers((prev) =>
          prev.map((user) =>
            user.providerUserId === providerUserId
              ? applySavedRow({ ...user, isImported: true, apertureUserId: data.user.id }, data.user)
              : user
          )
        )
        setSnackbar({ open: true, message: t('admin.usersPage.userImported'), severity: 'success' })
      }
    } finally {
      setImporting(null)
    }
  }

  /**
   * The switches `PUT /api/users/:id` writes.
   *
   * Six near-identical handlers stood here, each with its own optimistic
   * update, and they had already drifted: two derived `isEnabled` from the
   * response and two did not, and the Discover one re-applied the
   * "clear requests with Discover" rule by hand — a copy of a rule the server
   * owns. The AI-explanation toggle is deliberately NOT in this table: it is a
   * different endpoint, and folding it in would hide that.
   *
   * Access is a switch like the others, and deliberately independent of them:
   * turning it off keeps every feature as it was set, so turning it back on
   * restores the account exactly (F-135).
   */
  const PERMISSION_SWITCHES = {
    access: {
      field: 'isEnabled',
      body: 'isEnabled',
      messages: { on: 'accessOn', off: 'accessOff' },
    },
    recommendations: {
      field: 'recommendationsEnabled',
      body: 'recommendationsEnabled',
      messages: { on: 'recommendationsOn', off: 'recommendationsOff' },
    },
    discover: {
      field: 'discoverEnabled',
      body: 'discoverEnabled',
      messages: { on: 'discoverOn', off: 'discoverOff' },
    },
    discoverRequest: {
      field: 'discoverRequestEnabled',
      body: 'discoverRequestEnabled',
      messages: { on: 'discoverReqOn', off: 'discoverReqOff' },
    },
    collections: {
      field: 'collectionsEnabled',
      body: 'collectionsEnabled',
      messages: { on: 'collectionsOn', off: 'collectionsOff' },
    },
    assistant: {
      field: 'assistantEnabled',
      body: 'assistantEnabled',
      messages: { on: 'assistantOn', off: 'assistantOff' },
    },
    email: {
      field: 'emailNotificationsAllowed',
      body: 'emailNotificationsAllowed',
      messages: { on: 'emailOn', off: 'emailOff' },
    },
  } as const satisfies Record<
    string,
    {
      field: keyof ProviderUser
      body: string
      messages?: { on: string; off: string }
    }
  >

  type PermissionSwitch = keyof typeof PERMISSION_SWITCHES

  /** The saved row, in the shape the API returns it. */
  interface SavedUserRow {
    is_enabled?: boolean
    recommendations_enabled?: boolean
    discover_enabled?: boolean
    discover_request_enabled?: boolean
    collections_enabled?: boolean
    assistant_enabled?: boolean
    email_notifications_allowed?: boolean
  }

  /**
   * Take the whole row from the server, never a guess.
   *
   * `discover_request_enabled` is DERIVED from Discover, so a page that
   * applies the value it sent is right about the switch it touched and wrong
   * about the one that moved with it, until a reload. `is_enabled` was
   * derived too until F-135, and that is exactly how this page and the
   * database came to disagree about who could sign in.
   */
  const applySavedRow = (user: ProviderUser, saved: SavedUserRow): ProviderUser => ({
    ...user,
    isEnabled: saved.is_enabled ?? user.isEnabled,
    recommendationsEnabled: saved.recommendations_enabled ?? user.recommendationsEnabled,
    discoverEnabled: saved.discover_enabled ?? user.discoverEnabled,
    discoverRequestEnabled: saved.discover_request_enabled ?? user.discoverRequestEnabled,
    collectionsEnabled: saved.collections_enabled ?? user.collectionsEnabled,
    assistantEnabled: saved.assistant_enabled ?? user.assistantEnabled,
    emailNotificationsAllowed:
      saved.email_notifications_allowed ?? user.emailNotificationsAllowed,
  })

  const togglePermission = async (user: ProviderUser, key: PermissionSwitch) => {
    if (!user.apertureUserId) return

    const spec = PERMISSION_SWITCHES[key]
    const newValue = !user[spec.field]

    setUpdating(user.providerUserId)
    try {
      const response = await fetch(`/api/users/${user.apertureUserId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ [spec.body]: newValue }),
      })

      if (!response.ok) {
        // A refusal says why (turning off your own access, say); a switch that
        // silently springs back reads as a broken page.
        const err = await response.json().catch(() => ({}))
        setSnackbar({
          open: true,
          message: err.error || t('admin.usersPage.permissionSaveFailed'),
          severity: 'error',
        })
        return
      }

      const saved = (await response.json()) as SavedUserRow
      setProviderUsers((prev) =>
        prev.map((u) =>
          u.providerUserId === user.providerUserId ? applySavedRow(u, saved) : u
        )
      )

      const messages = "messages" in spec ? spec.messages : undefined
      if (messages) {
        setSnackbar({
          open: true,
          message: t(`admin.usersPage.${newValue ? messages.on : messages.off}`, {
            name: user.name,
          }),
          severity: 'success',
        })
      }
    } finally {
      setUpdating(null)
    }
  }

  const handleToggleAiOverride = async (user: ProviderUser) => {
    if (!user.apertureUserId) return

    setUpdating(user.providerUserId)
    try {
      const newValue = !user.aiOverrideAllowed
      const response = await fetch(`/api/settings/ai-explanation/user/${user.apertureUserId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ overrideAllowed: newValue }),
      })

      if (response.ok) {
        setProviderUsers((prev) =>
          prev.map((u) =>
            u.providerUserId === user.providerUserId
              ? { ...u, aiOverrideAllowed: newValue }
              : u
          )
        )
        setSnackbar({ 
          open: true, 
          message: newValue 
            ? t('admin.usersPage.aiOverrideOn', { name: user.name })
            : t('admin.usersPage.aiOverrideOff', { name: user.name }),
          severity: 'success' 
        })
      }
    } finally {
      setUpdating(null)
    }
  }

  const handleSortFieldChange = (event: SelectChangeEvent) => {
    const field = event.target.value as SortField
    setSortField(field)
    // A fresh field picks the direction that reads naturally on first click —
    // most-recent-first for dates, A-Z for email — rather than always resetting
    // to ascending, which would show "never logged in" users before anyone else.
    if (field === 'lastLogin' || field === 'lastActivity') {
      setSortDirection('desc')
    } else if (field === 'email') {
      setSortDirection('asc')
    }
  }

  /**
   * Step into this user's view of the app.
   *
   * Succeeding ends in a full page load, so nothing here resets on success —
   * only a failure returns to this component, and that is the only case the
   * snackbar has to describe.
   */
  const handleViewAsUser = async (user: ProviderUser) => {
    handleMenuClose()
    if (!user.apertureUserId) return

    try {
      await impersonate(user.apertureUserId)
    } catch (err) {
      setSnackbar({
        open: true,
        message: t('admin.usersPage.viewAsError', {
          name: user.name,
          error: err instanceof Error ? err.message : t('admin.usersPage.jobFailed'),
        }),
        severity: 'error',
      })
    }
  }

  /**
   * Why "view as" is unavailable for this row, or null when it is available.
   *
   * Returned as a reason rather than a boolean because a control that is
   * simply greyed out with no explanation is the thing an admin files a ticket
   * about — the same reasoning as the admin nav's dimmed-with-a-reason gates.
   */
  const viewAsBlockedReason = (user: ProviderUser | null): string | null => {
    if (!user?.apertureUserId) return t('admin.usersPage.viewAsNotImported')
    if (!user.isEnabled) return t('admin.usersPage.viewAsNoAccess')
    if (user.apertureUserId === currentUser?.id) return t('admin.usersPage.viewAsSelf')
    // Assumptions do not stack: there has to be exactly one account to return
    // to, so the server refuses a second one and the menu says so first.
    if (impersonation) return t('admin.usersPage.viewAsAlreadyActive')
    return null
  }

  /**
   * One definition, rendered into both action menus — the mobile card list and
   * the desktop table each own a copy of the menu, and a second hand-written
   * item is a second thing to keep in step.
   */
  const renderViewAsMenuItem = () => {
    const blocked = viewAsBlockedReason(menuUser)
    return (
      <MenuItem
        onClick={() => menuUser && handleViewAsUser(menuUser)}
        disabled={blocked !== null}
      >
        <ListItemIcon>
          <VisibilityIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText
          primary={t('admin.usersPage.menuViewAs')}
          secondary={blocked ?? t('admin.usersPage.menuViewAsSecondary')}
        />
      </MenuItem>
    )
  }

  /**
   * Connections… — who this person shares their viewing with. Admin-only, like
   * everything on this page; people never manage their own connections. Needs
   * an imported account, since a connection is between two Aperture users.
   */
  const renderConnectionsMenuItem = () => (
    <MenuItem
      onClick={() => {
        if (!menuUser?.apertureUserId) return
        setConnectionsUser(menuUser)
        handleMenuClose()
      }}
      disabled={!menuUser?.apertureUserId}
    >
      <ListItemIcon>
        <GroupIcon fontSize="small" />
      </ListItemIcon>
      <ListItemText
        primary={t('admin.usersPage.menuConnections')}
        secondary={t('admin.usersPage.menuConnectionsSecondary')}
      />
    </MenuItem>
  )

  const connectionsDialog = (
    <UserConnectionsDialog
      open={connectionsUser !== null}
      user={connectionsUser}
      users={providerUsers}
      onClose={() => setConnectionsUser(null)}
    />
  )

  const handleMenuOpen = (event: React.MouseEvent<HTMLElement>, user: ProviderUser) => {
    setMenuAnchor(event.currentTarget)
    setMenuUser(user)
  }

  const handleMenuClose = () => {
    setMenuAnchor(null)
    setMenuUser(null)
  }

  const runUserJob = async (userId: string, jobType: 'sync-history' | 'generate-recommendations' | 'update-strm' | 'run-all', userName: string) => {
    handleMenuClose()
    
    // Add this user to running jobs
    setRunningJobs(prev => new Map(prev).set(userId, jobType))
    
    try {
      const response = await fetch(`/api/users/${userId}/${jobType}`, {
        method: 'POST',
        credentials: 'include',
      })

      if (response.ok) {
        const jobNames: Record<string, string> = {
          'sync-history': t('admin.usersPage.jobSyncHistory'),
          'generate-recommendations': t('admin.usersPage.jobGenRecs'),
          'update-strm': t('admin.usersPage.jobStrm'),
          'run-all': t('admin.usersPage.jobRunAll'),
        }
        setSnackbar({
          open: true,
          message: t('admin.usersPage.jobSnackOk', { name: userName, result: jobNames[jobType] }),
          severity: 'success',
        })
      } else {
        const errData = await response.json().catch(() => ({}))
        setSnackbar({
          open: true,
          message: t('admin.usersPage.jobSnackErr', {
            name: userName,
            error: errData.error || t('admin.usersPage.jobFailed'),
          }),
          severity: 'error',
        })
      }
    } catch {
      setSnackbar({ open: true, message: t('admin.usersPage.jobSnackRunErr', { name: userName }), severity: 'error' })
    } finally {
      // Remove this user from running jobs
      setRunningJobs(prev => {
        const next = new Map(prev)
        next.delete(userId)
        return next
      })
    }
  }

  if (loading) {
    return (
      <Box>
        <Skeleton variant="rectangular" height={400} />
      </Box>
    )
  }

  if (error) {
    return (
      <Box>
        <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>
        <Button variant="outlined" onClick={fetchProviderUsers} startIcon={<RefreshIcon />}>
          {t('admin.usersPage.retry')}
        </Button>
      </Box>
    )
  }

  // Default sort: imported & enabled first, then imported, then non-imported —
  // unchanged from before the sort control existed, and still what loads by
  // default. Picking a field below replaces this with a straight sort on that
  // field (nulls last), name as the tiebreaker.
  const sortFieldGetters: Record<'email' | 'lastLogin' | 'lastActivity', (u: ProviderUser) => string | null | undefined> = {
    email: (u) => u.email,
    lastLogin: (u) => u.lastLoginAt,
    lastActivity: (u) => u.lastActivityDate,
  }
  const sortedUsers = [...providerUsers].sort((a, b) => {
    if (sortField === 'default') {
      if (a.isEnabled && !b.isEnabled) return -1
      if (!a.isEnabled && b.isEnabled) return 1
      if (a.isImported && !b.isImported) return -1
      if (!a.isImported && b.isImported) return 1
      return a.name.localeCompare(b.name)
    }
    const getField = sortFieldGetters[sortField]
    const cmp = compareNullable(getField(a), getField(b), sortDirection)
    return cmp !== 0 ? cmp : a.name.localeCompare(b.name)
  })

  const isJobRunning = (userId: string) => runningJobs.has(userId)
  const providerLabel = provider.charAt(0).toUpperCase() + provider.slice(1)

  const goneAccountsSection = (
    <GoneAccountsSection
      accounts={goneAccounts}
      provider={providerLabel}
      onRemoved={(account) => {
        setGoneAccounts((current) => current?.filter((a) => a.id !== account.id) ?? null)
        setSnackbar({ open: true, message: t('admin.usersPage.gone.removed', { name: account.username }), severity: 'success' })
      }}
    />
  )

  // Whether the account can sign in to this app: users.is_enabled, an admin
  // decision of its own (F-135). It used to be derived from the feature switches,
  // and before that it showed only as a faint green row tint, beside a "Status:
  // Active" chip that describes the media-server account instead. A server-disabled
  // account cannot sign in whatever the flag says.
  const renderAccessChip = (user: ProviderUser, compact = false) => {
    const canSignIn = user.isEnabled && !user.isDisabled
    const tooltip = canSignIn
      ? t('admin.usersPage.accessCanSignInTooltip', { provider: providerLabel })
      : user.isDisabled
        ? t('admin.usersPage.accessNoneServerTooltip', { provider: providerLabel })
        : !user.isImported
          ? t('admin.usersPage.notImportedTooltip')
          : t('admin.usersPage.accessNoneHelp')
    return (
      <Tooltip title={tooltip}>
        <Chip
          icon={canSignIn ? <LoginIcon sx={compact ? { fontSize: 14 } : undefined} /> : undefined}
          label={canSignIn ? t('admin.usersPage.accessCanSignIn') : t('admin.usersPage.accessNone')}
          size="small"
          color={canSignIn ? 'primary' : 'default'}
          variant="outlined"
          sx={compact ? { height: 20, fontSize: '0.7rem' } : undefined}
        />
      </Tooltip>
    )
  }

  /** You cannot switch off your own access; the server refuses it too. */
  const isOwnAccess = (user: ProviderUser) =>
    !!user.apertureUserId && user.apertureUserId === currentUser?.id && user.isEnabled

  const accessSwitchTooltip = (user: ProviderUser) => {
    if (isOwnAccess(user)) return t('admin.usersPage.accessOwnTooltip')
    if (user.isDisabled) return t('admin.usersPage.accessNoneServerTooltip', { provider: providerLabel })
    return user.isEnabled ? t('admin.usersPage.accessToggleOn') : t('admin.usersPage.accessToggleOff')
  }

  /** The Access switch for an imported account. */
  const renderAccessSwitch = (user: ProviderUser) => (
    <Tooltip title={accessSwitchTooltip(user)}>
      <span>
        <Switch
          checked={user.isEnabled}
          onChange={() => togglePermission(user, 'access')}
          disabled={updating === user.providerUserId || user.isDisabled || isOwnAccess(user)}
          color="primary"
          size="small"
          inputProps={{ 'aria-label': t('admin.usersPage.colAccess') }}
        />
      </span>
    </Tooltip>
  )

  /**
   * Feature switches on an account without access stay editable — setting an
   * account up before letting it in is the point of keeping them apart — but
   * read as dormant, so nobody mistakes a ticked switch for a working feature.
   */
  const dormantSx = (user: ProviderUser) => (user.isEnabled ? undefined : { opacity: 0.45 })

  /**
   * Which kinds of recommendation the account gets — movies, series, both or
   * neither — follows from the libraries the media server lets it see, so the
   * one switch says what it actually buys.
   */
  const libraryKindsLabel = (user: ProviderUser): string | null => {
    const kinds = user.libraryKinds
    if (!kinds) return null
    if (kinds.movies && kinds.series) return t('admin.usersPage.recsKindsBoth')
    if (kinds.movies) return t('admin.usersPage.recsKindsMovies')
    if (kinds.series) return t('admin.usersPage.recsKindsSeries')
    return t('admin.usersPage.recsKindsNone')
  }

  const renderRecommendationsSwitch = (user: ProviderUser) => (
    <Tooltip
      title={
        user.libraryKinds?.unread
          ? t('admin.usersPage.recsKindsUnreadTooltip', { provider: providerLabel })
          : t('admin.usersPage.recsKindsTooltip', { provider: providerLabel })
      }
    >
      <Box sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center' }}>
        <Switch
          checked={user.recommendationsEnabled}
          onChange={() => togglePermission(user, 'recommendations')}
          sx={dormantSx(user)}
          disabled={updating === user.providerUserId || user.isDisabled}
          color="primary"
          size="small"
          inputProps={{ 'aria-label': t('admin.usersPage.colRecommendations') }}
        />
        {user.recommendationsEnabled && libraryKindsLabel(user) && (
          <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2, whiteSpace: 'nowrap' }}>
            {libraryKindsLabel(user)}
          </Typography>
        )}
      </Box>
    </Tooltip>
  )

  const sortControl = (
    <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap">
      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
        {t('admin.usersPage.sortByLabel')}
      </Typography>
      <Select size="small" value={sortField} onChange={handleSortFieldChange} sx={{ minWidth: 160 }}>
        <MenuItem value="default">{t('admin.usersPage.sortDefault')}</MenuItem>
        <MenuItem value="email">{t('admin.usersPage.sortEmail')}</MenuItem>
        <MenuItem value="lastLogin">{t('admin.usersPage.sortLastLogin')}</MenuItem>
        <MenuItem value="lastActivity">{t('admin.usersPage.sortLastActivity', { provider: providerLabel })}</MenuItem>
      </Select>
      {sortField !== 'default' && (
        <Tooltip title={sortDirection === 'asc' ? t('admin.usersPage.sortAscending') : t('admin.usersPage.sortDescending')}>
          <IconButton size="small" onClick={() => setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'))}>
            {sortDirection === 'asc' ? <ArrowUpwardIcon fontSize="small" /> : <ArrowDownwardIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}
    </Stack>
  )

  // Mobile card view
  if (isMobile) {
    return (
      <Box>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t('admin.usersPage.subtitleMobile', { provider: providerLabel })}
          </Typography>
          <Stack direction="row" spacing={1}>
            <Tooltip title={t('admin.usersPage.syncTooltipShort')}>
              <Button
                variant="contained"
                size="small"
                onClick={handleSyncUsers}
                disabled={syncingUsers}
                startIcon={syncingUsers ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
              >
                {syncingUsers ? t('admin.usersPage.syncing') : t('admin.usersPage.syncUsers')}
              </Button>
            </Tooltip>
            <Button
              variant="outlined"
              size="small"
              onClick={fetchProviderUsers}
              startIcon={<RefreshIcon />}
            >
              {t('admin.usersPage.refresh')}
            </Button>
          </Stack>
        </Box>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2 }}>{sortControl}</Box>

        <Stack spacing={2}>
          {sortedUsers.length === 0 ? (
            <Paper sx={{ p: 4, textAlign: 'center', backgroundColor: 'background.paper', borderRadius: 2 }}>
              <Typography variant="body2" color="text.secondary">
                {t('admin.usersPage.noUsers', { provider: providerLabel })}
              </Typography>
            </Paper>
          ) : (
            sortedUsers.map((user) => (
              <Card
                key={user.providerUserId}
                sx={{
                  backgroundColor: 'background.paper',
                  borderRadius: 2,
                  opacity: user.isDisabled ? 0.5 : 1,
                }}
              >
                <CardContent>
                  {/* User header with name and status */}
                  <Stack direction="row" alignItems="flex-start" justifyContent="space-between" mb={2}>
                    <Stack direction="row" spacing={1.5} alignItems="center" flex={1}>
                      <Avatar
                        sx={{
                          width: 40,
                          height: 40,
                          bgcolor: 'primary.main',
                          fontSize: '1rem',
                        }}
                      >
                        {user.name[0].toUpperCase()}
                      </Avatar>
                      <Box flex={1}>
                        <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                          <Typography variant="subtitle2" fontWeight={600}>
                            {user.name}
                          </Typography>
                          {user.isAdmin && (
                            <Chip label={t('admin.usersPage.adminChip')} size="small" color="primary" sx={{ height: 20 }} />
                          )}
                        </Stack>
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                          <Tooltip title={t('admin.usersPage.serverAccountColTooltip', { provider: providerLabel })}>
                            {user.isDisabled ? (
                              <Chip
                                icon={<BlockIcon sx={{ fontSize: 14 }} />}
                                label={t('admin.usersPage.providerDisabled', { provider: providerLabel })}
                                size="small"
                                color="error"
                                variant="outlined"
                                sx={{ height: 20, fontSize: '0.7rem' }}
                              />
                            ) : (
                              <Chip
                                label={t('admin.usersPage.providerActive', { provider: providerLabel })}
                                size="small"
                                color="success"
                                variant="outlined"
                                sx={{ height: 20, fontSize: '0.7rem' }}
                              />
                            )}
                          </Tooltip>
                          {renderAccessChip(user, true)}
                        </Stack>
                      </Box>
                    </Stack>
                    {user.isImported && user.recommendationsEnabled ? (
                      <Tooltip title={t('admin.usersPage.recsEnabledTooltip')}>
                        <CheckCircleIcon color="success" />
                      </Tooltip>
                    ) : null}
                  </Stack>

                  {/* Email + last login / last streaming activity */}
                  {(user.isImported || user.lastActivityDate) && (
                    <Stack spacing={0.25} mb={1.5}>
                      {user.isImported && user.email && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <EmailIcon sx={{ fontSize: 14 }} color="action" />
                          <Typography variant="caption" color="text.secondary">
                            {user.email}
                          </Typography>
                        </Box>
                      )}
                      {user.isImported && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <LoginIcon sx={{ fontSize: 14 }} color="action" />
                          <Typography variant="caption" color="text.secondary">
                            {t('admin.usersPage.lastWebLoginLabel')}{' '}
                            {formatTimestamp(user.lastLoginAt) || t('admin.usersPage.never')}
                          </Typography>
                        </Box>
                      )}
                      {user.lastActivityDate && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <PlayArrowIcon sx={{ fontSize: 14 }} color="action" />
                          <Typography variant="caption" color="text.secondary">
                            {t('admin.usersPage.lastStreamingLabel', { provider: providerLabel })}{' '}
                            {formatTimestamp(user.lastActivityDate)}
                          </Typography>
                        </Box>
                      )}
                    </Stack>
                  )}

                  {/* Import button for non-imported users */}
                  {!user.isImported && (
                    <Button
                      fullWidth
                      variant="contained"
                      color="primary"
                      disabled={importing === user.providerUserId || user.isDisabled}
                      onClick={() => handleImportUser(user.providerUserId, true)}
                      startIcon={
                        importing === user.providerUserId ? (
                          <CircularProgress size={16} color="inherit" />
                        ) : (
                          <PersonAddIcon />
                        )
                      }
                      sx={{ mb: 2 }}
                    >
                      {t('admin.usersPage.enableAiRecs')}
                    </Button>
                  )}

                  {/* Settings for imported users */}
                  {user.isImported && (
                    <>
                      {/* Access, apart from the features it gates */}
                      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
                        <LoginIcon fontSize="small" color="action" />
                        <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>
                          {t('admin.usersPage.colAccess')}
                        </Typography>
                        {renderAccessSwitch(user)}
                      </Stack>

                      {/* Recommendations: one switch; the kinds follow the libraries */}
                      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
                        <AutoAwesomeMotionIcon fontSize="small" color="action" />
                        <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>
                          {t('admin.usersPage.colRecommendations')}
                        </Typography>
                        {renderRecommendationsSwitch(user)}
                      </Stack>

                      {/* Discovery toggles in a compact row */}
                      <Stack direction="row" alignItems="center" spacing={2} mb={1.5}>
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <HubOutlinedIcon fontSize="small" color="action" />
                          <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>{t('admin.usersPage.discover')}</Typography>
                          <Switch
                            checked={user.discoverEnabled}
                            onChange={() => togglePermission(user, 'discover')}
                            sx={dormantSx(user)}
                            disabled={updating === user.providerUserId || user.isDisabled}
                            color="primary"
                            size="small"
                          />
                        </Stack>
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <HubOutlinedIcon fontSize="small" color="action" />
                          <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>{t('admin.usersPage.request')}</Typography>
                          <Switch
                            checked={user.discoverRequestEnabled}
                            onChange={() => togglePermission(user, 'discoverRequest')}
                            sx={dormantSx(user)}
                            disabled={updating === user.providerUserId || user.isDisabled || !user.discoverEnabled}
                            color="primary"
                            size="small"
                          />
                        </Stack>
                      </Stack>

                      {/* Collections permission toggle */}
                      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
                        <CollectionsBookmarkIcon fontSize="small" color="action" />
                        <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>{t('admin.usersPage.collections')}</Typography>
                        <Switch
                          checked={user.collectionsEnabled}
                          onChange={() => togglePermission(user, 'collections')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Stack>

                      {/* Assistant permission toggle */}
                      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
                        <Tooltip title={t('admin.usersPage.assistantColTooltip')}>
                          <SmartToyIcon fontSize="small" color="action" />
                        </Tooltip>
                        <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>{t('admin.usersPage.colAssistant')}</Typography>
                        <Switch
                          checked={user.assistantEnabled}
                          onChange={() => togglePermission(user, 'assistant')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Stack>

                      {/* Email notifications permission toggle */}
                      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
                        <Tooltip title={t('admin.usersPage.emailColTooltip')}>
                          <EmailIcon fontSize="small" color="action" />
                        </Tooltip>
                        <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>{t('admin.usersPage.colEmail')}</Typography>
                        <Switch
                          checked={user.emailNotificationsAllowed}
                          onChange={() => togglePermission(user, 'email')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Stack>

                      {/* AI Override toggle (if enabled globally) */}
                      {globalAiConfig?.userOverrideAllowed && (
                        <Stack direction="row" alignItems="center" spacing={1} mb={2}>
                          <AutoAwesomeIcon fontSize="small" color="action" />
                          <Typography variant="body2" sx={{ fontSize: '0.875rem' }}>{t('admin.usersPage.aiOverride')}</Typography>
                          <Switch
                            checked={user.aiOverrideAllowed}
                            onChange={() => handleToggleAiOverride(user)}
                            sx={dormantSx(user)}
                            disabled={updating === user.providerUserId || user.isDisabled}
                            color="secondary"
                            size="small"
                          />
                        </Stack>
                      )}

                      {/* Action buttons */}
                      <Stack direction="row" spacing={1} justifyContent="flex-end">
                        {isJobRunning(user.apertureUserId!) && (
                          <CircularProgress size={20} sx={{ mr: 1 }} />
                        )}
                        <Tooltip title={t('admin.usersPage.moreSettingsTooltip')}>
                          <IconButton
                            size="small"
                            onClick={() => navigate(`/admin/users/${user.apertureUserId}?tab=settings`)}
                            sx={{
                              bgcolor: 'action.hover',
                              '&:hover': { bgcolor: 'action.selected' },
                            }}
                          >
                            <SettingsIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {user.isEnabled && (
                          <Tooltip title={t('admin.usersPage.userActionsTooltip')}>
                            <IconButton
                              size="small"
                              onClick={(e) => handleMenuOpen(e, user)}
                              disabled={isJobRunning(user.apertureUserId!)}
                              sx={{
                                bgcolor: 'action.hover',
                                '&:hover': { bgcolor: 'action.selected' },
                              }}
                            >
                              <MoreVertIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                    </>
                  )}
                </CardContent>
              </Card>
            ))
          )}
        </Stack>

        {/* Actions Menu */}
        <Menu
          anchorEl={menuAnchor}
          open={Boolean(menuAnchor)}
          onClose={handleMenuClose}
          anchorOrigin={{
            vertical: 'bottom',
            horizontal: theme.direction === 'rtl' ? 'left' : 'right',
          }}
          transformOrigin={{
            vertical: 'top',
            horizontal: theme.direction === 'rtl' ? 'left' : 'right',
          }}
        >
          <MenuItem 
            onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'run-all', menuUser.name)}
            sx={{ color: 'primary.main' }}
          >
            <ListItemIcon>
              <PlayArrowIcon fontSize="small" color="primary" />
            </ListItemIcon>
            <ListItemText
              primary={t('admin.usersPage.menuRunAll')}
              secondary={t('admin.usersPage.menuRunAllSecondary')}
            />
          </MenuItem>
          <Divider />
          <MenuItem onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'sync-history', menuUser.name)}>
            <ListItemIcon>
              <HistoryIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary={t('admin.usersPage.menuSyncHistory')} />
          </MenuItem>
          <MenuItem onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'generate-recommendations', menuUser.name)}>
            <ListItemIcon>
              <RecommendIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary={t('admin.usersPage.menuGenRecs')} />
          </MenuItem>
          <MenuItem
            onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'update-strm', menuUser.name)}
            disabled={legacyOff}
          >
            <ListItemIcon>
              <FolderIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary={t('admin.usersPage.menuUpdateStrm')}
              secondary={legacyOff ? t('legacyLibraryOutput.usersMenuDisabled') : undefined}
            />
          </MenuItem>
          <Divider />
          {renderViewAsMenuItem()}
          {renderConnectionsMenuItem()}
        </Menu>

        {goneAccountsSection}

        {connectionsDialog}

        {/* Snackbar for notifications */}
        <Snackbar
          open={snackbar.open}
          autoHideDuration={4000}
          onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        >
          <Alert 
            onClose={() => setSnackbar((s) => ({ ...s, open: false }))} 
            severity={snackbar.severity}
            variant="filled"
          >
            {snackbar.message}
          </Alert>
        </Snackbar>
      </Box>
    )
  }

  // Desktop table view
  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3, flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="body1" color="text.secondary">
          {t('admin.usersPage.subtitleDesktop', { provider: providerLabel })}
        </Typography>
        <Stack direction="row" spacing={1}>
          <Tooltip title={t('admin.usersPage.syncTooltip')}>
            <Button
              variant="contained"
              size="small"
              onClick={handleSyncUsers}
              disabled={syncingUsers}
              startIcon={syncingUsers ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
            >
              {syncingUsers ? t('admin.usersPage.syncing') : t('admin.usersPage.syncUsers')}
            </Button>
          </Tooltip>
          <Button
            variant="outlined"
            size="small"
            onClick={fetchProviderUsers}
            startIcon={<RefreshIcon />}
          >
            {t('admin.usersPage.refresh')}
          </Button>
        </Stack>
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 2 }}>{sortControl}</Box>

      <TableContainer
        component={Paper}
        sx={{ backgroundColor: 'background.paper', borderRadius: 2 }}
      >
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>{t('admin.usersPage.colUser')}</TableCell>
              <TableCell>
                <Tooltip title={t('admin.usersPage.serverAccountColTooltip', { provider: providerLabel })}>
                  <span>{t('admin.usersPage.colServerAccount', { provider: providerLabel })}</span>
                </Tooltip>
              </TableCell>
              <TableCell>
                <Tooltip title={t('admin.usersPage.accessColHelp')}>
                  <span>{t('admin.usersPage.colAccess')}</span>
                </Tooltip>
              </TableCell>
              <TableCell align="center">{t('admin.usersPage.colImported')}</TableCell>
              <TableCell align="center">
                <Tooltip title={t('admin.usersPage.recommendationsColTooltip', { provider: providerLabel })}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                    <AutoAwesomeMotionIcon fontSize="small" />
                    {t('admin.usersPage.colRecommendations')}
                  </Box>
                </Tooltip>
              </TableCell>
              <TableCell align="center">
                <Tooltip title={t('admin.usersPage.discoverColTooltip')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                    <HubOutlinedIcon fontSize="small" />
                    {t('admin.usersPage.colDiscover')}
                  </Box>
                </Tooltip>
              </TableCell>
              <TableCell align="center">
                <Tooltip title={t('admin.usersPage.requestColTooltip')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                    <HubOutlinedIcon fontSize="small" />
                    {t('admin.usersPage.colRequest')}
                  </Box>
                </Tooltip>
              </TableCell>
              <TableCell align="center">
                <Tooltip title={t('admin.usersPage.collectionsColTooltip')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                    <CollectionsBookmarkIcon fontSize="small" />
                    {t('admin.usersPage.colCollections')}
                  </Box>
                </Tooltip>
              </TableCell>
              <TableCell align="center">
                <Tooltip title={t('admin.usersPage.assistantColTooltip')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                    <SmartToyIcon fontSize="small" />
                    {t('admin.usersPage.colAssistant')}
                  </Box>
                </Tooltip>
              </TableCell>
              <TableCell align="center">
                <Tooltip title={t('admin.usersPage.emailColTooltip')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                    <EmailIcon fontSize="small" />
                    {t('admin.usersPage.colEmail')}
                  </Box>
                </Tooltip>
              </TableCell>
              {showAppColumn && (
                <TableCell align="center">
                  <Tooltip title={t('admin.usersPage.appColTooltip')}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                      <PhoneAndroidIcon fontSize="small" />
                      {t('admin.usersPage.colApp')}
                    </Box>
                  </Tooltip>
                </TableCell>
              )}
              {globalAiConfig?.userOverrideAllowed && (
                <TableCell align="center">
                  <Tooltip title={t('admin.usersPage.aiOverrideColTooltip')}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                      <AutoAwesomeIcon fontSize="small" />
                      {t('admin.usersPage.colAiOverride')}
                    </Box>
                  </Tooltip>
                </TableCell>
              )}
              <TableCell align="right">{t('admin.usersPage.colActions')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {sortedUsers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={11 + (globalAiConfig?.userOverrideAllowed ? 1 : 0) + (showAppColumn ? 1 : 0)} align="center">
                  <Typography variant="body2" color="text.secondary" py={4}>
                    {t('admin.usersPage.noUsers', { provider: providerLabel })}
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              sortedUsers.map((user) => (
                <TableRow 
                  key={user.providerUserId} 
                  hover
                  sx={{ 
                    opacity: user.isDisabled ? 0.5 : 1,
                  }}
                >
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Typography variant="body2" fontWeight={500}>
                        {user.name}
                      </Typography>
                      {user.isAdmin && (
                        <Chip label={t('admin.usersPage.adminChip')} size="small" color="primary" />
                      )}
                    </Box>
                    <Stack spacing={0.25} sx={{ mt: (user.isImported || user.lastActivityDate) ? 0.5 : 0 }}>
                      {user.isImported && user.email && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <EmailIcon sx={{ fontSize: 14 }} color="action" />
                          <Typography variant="caption" color="text.secondary">
                            {user.email}
                          </Typography>
                        </Box>
                      )}
                      {user.isImported && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <LoginIcon sx={{ fontSize: 14 }} color="action" />
                          <Typography variant="caption" color="text.secondary">
                            {t('admin.usersPage.lastWebLoginLabel')}{' '}
                            {formatTimestamp(user.lastLoginAt) || t('admin.usersPage.never')}
                          </Typography>
                        </Box>
                      )}
                      {user.lastActivityDate && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <PlayArrowIcon sx={{ fontSize: 14 }} color="action" />
                          <Typography variant="caption" color="text.secondary">
                            {t('admin.usersPage.lastStreamingLabel', { provider: providerLabel })}{' '}
                            {formatTimestamp(user.lastActivityDate)}
                          </Typography>
                        </Box>
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Tooltip title={t('admin.usersPage.serverAccountColTooltip', { provider: providerLabel })}>
                      {user.isDisabled ? (
                        <Chip
                          icon={<BlockIcon />}
                          label={t('admin.usersPage.serverAccountDisabled', { provider: providerLabel })}
                          size="small"
                          color="error"
                          variant="outlined"
                        />
                      ) : (
                        <Chip
                          label={t('admin.usersPage.serverAccountActive')}
                          size="small"
                          color="success"
                          variant="outlined"
                        />
                      )}
                    </Tooltip>
                  </TableCell>
                  <TableCell>{user.isImported ? renderAccessSwitch(user) : renderAccessChip(user)}</TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      <Tooltip title={t('admin.usersPage.importedTooltip')}>
                        <CheckCircleIcon color="success" />
                      </Tooltip>
                    ) : (
                      <Tooltip title={t('admin.usersPage.notImportedTooltip')}>
                        <Typography variant="body2" color="text.secondary">—</Typography>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      renderRecommendationsSwitch(user)
                    ) : (
                      <Typography variant="body2" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      <Tooltip title={user.discoverEnabled ? t('admin.usersPage.discoverToggleOn') : t('admin.usersPage.discoverToggleOff')}>
                        <Switch
                          checked={user.discoverEnabled}
                          onChange={() => togglePermission(user, 'discover')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      <Tooltip title={user.discoverRequestEnabled ? t('admin.usersPage.requestToggleOn') : t('admin.usersPage.requestToggleOff')}>
                        <Switch
                          checked={user.discoverRequestEnabled}
                          onChange={() => togglePermission(user, 'discoverRequest')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled || !user.discoverEnabled}
                          color="primary"
                          size="small"
                        />
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      <Tooltip title={user.collectionsEnabled ? t('admin.usersPage.collectionsToggleOn') : t('admin.usersPage.collectionsToggleOff')}>
                        <Switch
                          checked={user.collectionsEnabled}
                          onChange={() => togglePermission(user, 'collections')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      <Tooltip title={user.assistantEnabled ? t('admin.usersPage.assistantToggleOn') : t('admin.usersPage.assistantToggleOff')}>
                        <Switch
                          checked={user.assistantEnabled}
                          onChange={() => togglePermission(user, 'assistant')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {user.isImported ? (
                      <Tooltip title={user.emailNotificationsAllowed ? t('admin.usersPage.emailToggleOn') : t('admin.usersPage.emailToggleOff')}>
                        <Switch
                          checked={user.emailNotificationsAllowed}
                          onChange={() => togglePermission(user, 'email')}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="primary"
                          size="small"
                        />
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.secondary">—</Typography>
                    )}
                  </TableCell>
                  {showAppColumn && (
                    <TableCell align="center">
                      <NotificationReachCell
                        reach={user.apertureUserId ? notificationReach?.byUser.get(user.apertureUserId) : undefined}
                      />
                    </TableCell>
                  )}
                  {globalAiConfig?.userOverrideAllowed && (
                    <TableCell align="center">
                      {user.isImported ? (
                        <Switch
                          checked={user.aiOverrideAllowed}
                          onChange={() => handleToggleAiOverride(user)}
                          sx={dormantSx(user)}
                          disabled={updating === user.providerUserId || user.isDisabled}
                          color="secondary"
                          size="small"
                        />
                      ) : (
                        <Typography variant="body2" color="text.secondary">—</Typography>
                      )}
                    </TableCell>
                  )}
                  <TableCell align="right">
                    <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
                      {!user.isImported && (
                        <Tooltip title={t('admin.usersPage.enableImportTooltip')}>
                          <span>
                            <Button
                              size="small"
                              variant="contained"
                              color="primary"
                              disabled={importing === user.providerUserId || user.isDisabled}
                              onClick={() => handleImportUser(user.providerUserId, true)}
                              startIcon={
                                importing === user.providerUserId ? (
                                  <CircularProgress size={16} color="inherit" />
                                ) : (
                                  <PersonAddIcon />
                                )
                              }
                            >
                              {t('admin.usersPage.enable')}
                            </Button>
                          </span>
                        </Tooltip>
                      )}
                      {user.isImported && user.apertureUserId && (
                        <>
                          {isJobRunning(user.apertureUserId) && (
                            <CircularProgress size={20} sx={{ mr: 1 }} />
                          )}
                          <Tooltip title={t('admin.usersPage.moreSettingsTooltip')}>
                            <IconButton
                              size="small"
                              onClick={() => navigate(`/admin/users/${user.apertureUserId}?tab=settings`)}
                            >
                              <SettingsIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          {user.isEnabled && (
                            <Tooltip title={t('admin.usersPage.userActionsTooltip')}>
                              <IconButton
                                size="small"
                                onClick={(e) => handleMenuOpen(e, user)}
                                disabled={isJobRunning(user.apertureUserId)}
                              >
                                <MoreVertIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                        </>
                      )}
                    </Box>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>

      {/* Actions Menu */}
      <Menu
        anchorEl={menuAnchor}
        open={Boolean(menuAnchor)}
        onClose={handleMenuClose}
        anchorOrigin={{
          vertical: 'bottom',
          horizontal: theme.direction === 'rtl' ? 'left' : 'right',
        }}
        transformOrigin={{
          vertical: 'top',
          horizontal: theme.direction === 'rtl' ? 'left' : 'right',
        }}
      >
        <MenuItem 
          onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'run-all', menuUser.name)}
          sx={{ color: 'primary.main' }}
        >
          <ListItemIcon>
            <PlayArrowIcon fontSize="small" color="primary" />
          </ListItemIcon>
          <ListItemText
            primary={t('admin.usersPage.menuRunAll')}
            secondary={t('admin.usersPage.menuRunAllSecondary')}
          />
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'sync-history', menuUser.name)}>
          <ListItemIcon>
            <HistoryIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t('admin.usersPage.menuSyncHistory')} />
        </MenuItem>
        <MenuItem onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'generate-recommendations', menuUser.name)}>
          <ListItemIcon>
            <RecommendIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t('admin.usersPage.menuGenRecs')} />
        </MenuItem>
        <MenuItem
          onClick={() => menuUser?.apertureUserId && runUserJob(menuUser.apertureUserId, 'update-strm', menuUser.name)}
          disabled={legacyOff}
        >
          <ListItemIcon>
            <FolderIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText
            primary={t('admin.usersPage.menuUpdateStrm')}
            secondary={legacyOff ? t('legacyLibraryOutput.usersMenuDisabled') : undefined}
          />
        </MenuItem>
        <Divider />
        {renderViewAsMenuItem()}
        {renderConnectionsMenuItem()}
      </Menu>

      {goneAccountsSection}

      {connectionsDialog}

      {/* Snackbar for notifications */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={4000}
        onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert 
          onClose={() => setSnackbar((s) => ({ ...s, open: false }))} 
          severity={snackbar.severity}
          variant="filled"
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  )
}
