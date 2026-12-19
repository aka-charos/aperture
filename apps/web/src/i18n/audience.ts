/**
 * Who each translation namespace is written for, and so which languages it has.
 *
 * **Admin strings exist in English only.** Whoever runs an instance reads
 * English, and keeping half the catalogue in 14 languages for one or two people
 * was not worth its upkeep. Viewer strings are translated. So this list decides
 * what a locale file holds, what the Translations editor offers per language, and
 * what `i18n:sync` copies.
 *
 * The question a namespace answers is **"can someone who is not an admin ever see
 * this string?"**, not "is it about administration". `admin` means nobody else
 * sees it; `user` is everything else, and does NOT mean "only viewers see it": the
 * console draws plenty of `user` strings (`common.save`, the section titles it
 * shares with the app). Those stay translated for viewers, and the console draws
 * them in English like the rest of itself, because it is mounted inside
 * `components/EnglishOnly.tsx`.
 *
 * Where an admin string may be drawn:
 *
 * - on an admin surface (below), mounted under `EnglishOnly`;
 * - one by one inside a page everybody opens, behind an admin check, through
 *   `useAdminT` (`englishOnly.ts`). Those live in `adminInline`.
 *
 * The split is declared here rather than read off the key prefix, because the
 * prefix does not carry it: thirty-odd `settings<Thing>` namespaces, `jobsUi`,
 * `topPicksAdmin`, `setup` and others are all admin-only.
 *
 * `audience.test.ts` re-derives all of it from the source tree, key by key, and
 * fails on drift in either direction, so this is a pinned measurement rather than
 * a list anyone has to maintain by hand.
 */

export type StringAudience = 'admin' | 'user'

/**
 * Source paths (relative to `apps/web/src`, POSIX separators) whose strings
 * only ever render for an admin. Prefix match, so a directory entry covers
 * everything under it.
 *
 * The four page directories are the admin routes. The rest are modules that
 * live outside them and are still admin-only:
 *
 * - `Users.tsx` / `UserDetail.tsx` are admin routes that never moved under
 *   `pages/admin/` — they are wired up in `pages/admin/nav/routes.tsx`.
 * - The `AI*` components and `WebSearchUsagePanel` are the provider-setup
 *   cards, rendered by the settings and setup wizards only.
 * - `ImageUpload` is reachable only from those same two places.
 * - `RunningJobsWidget`, `ExplorationConfigModal`, `ImpersonationBanner` and
 *   `RequestSeerrOptionsDialog` are mounted by pages every viewer renders, but
 *   return null for anyone but an admin, and `analysisProvenance` formats a
 *   field only admins are sent — so the file's location says nothing and the
 *   gate inside it decides. This is the one class of entry that cannot be
 *   derived from the tree, and the reason this list is written down.
 */
export const ADMIN_SURFACE_PATHS: readonly string[] = [
  'pages/admin/',
  'pages/settings/',
  'pages/jobs/',
  'pages/setup/',
  'pages/Users.tsx',
  'pages/UserDetail.tsx',
  // Opened only from the Users page's row menu; people never manage connections.
  'pages/UserConnectionsDialog.tsx',
  // Sections of the Users page split into their own files.
  'pages/users/',
  'components/Admin',
  'components/AIFallbackModels.tsx',
  'components/AIFunctionCard.tsx',
  'components/AISetupCardGrid.tsx',
  'components/ApiErrorAlert.tsx',
  // Drawn only on the Title Analysis card and the fastCRW card, both admin pages.
  'components/SourceWeedingNote.tsx',
  'components/aiProviderInfo.ts',
  'components/WebSearchUsagePanel.tsx',
  'components/ImageUpload.tsx',
  'components/ExplorationConfigModal.tsx',
  'components/ImpersonationBanner.tsx',
  'components/MediaServerTypeMismatchAlert.tsx',
  // Where a request is filed: a viewer's goes straight through, without it.
  'components/RequestSeerrOptionsDialog.tsx',
  'components/RunningJobsWidget.tsx',
  // Inline text editing: Layout renders its button and gate only for admins.
  'components/inlineEdit/',
  'hooks/AdminSearchProvider.tsx',
  'hooks/useAdminSearch.ts',
  // Job run times, and the admin line under a film analysis.
  'lib/formatDuration.ts',
  'pages/media-detail/analysisProvenance.ts',
]

/**
 * Namespaces only an admin ever sees, held in English alone. Sorted; keep it that
 * way so the diff when one moves is one line.
 */
export const ADMIN_ONLY_NAMESPACES: readonly string[] = [
  'admin',
  'adminAnalysisBench',
  'adminDocs',
  'adminInline',
  'adminNav',
  'aiFunctionCard',
  'apiError',
  'explorationConfig',
  'imageUpload',
  'impersonation',
  'inferenceDashboard',
  'inlineEdit',
  'jobsUi',
  'language',
  'legacyLibraryOutput',
  'mediaServerTypeMismatch',
  'offsiteAnalysis',
  'runningJobs',
  'seerrRequest',
  'settingsAccountDrift',
  'settingsAiExplanation',
  'settingsAiSetup',
  'settingsApiKeys',
  'settingsBackup',
  'settingsBitwarden',
  'settingsBranding',
  'settingsChannelsWebExpand',
  'settingsCostEstimator',
  'settingsCrw',
  'settingsDatabase',
  'settingsDecisionModel',
  'settingsDeployment',
  'settingsDiscovery',
  'settingsDiscoveryGenreStrips',
  'settingsEvaluation',
  'settingsFileLocations',
  'settingsHomeSections',
  'settingsLegacyEmbeddings',
  'settingsLibraryConfig',
  'settingsLibraryMatchPreview',
  'settingsLibraryTitles',
  'settingsLldap',
  'settingsMdblist',
  'settingsMdblistSelector',
  'settingsMediaServer',
  'settingsNextFromHere',
  'settingsOmdb',
  'settingsOutputFormat',
  'settingsPage',
  'settingsPosterDisplay',
  'settingsRatings',
  'settingsRecAlgo',
  'settingsSeerr',
  'settingsSmtp',
  'settingsStreamingDiscovery',
  'settingsSynopsisTranslation',
  'settingsTavily',
  'settingsThemeColors',
  'settingsTmdb',
  'settingsTrakt',
  'settingsWatching',
  'setup',
  'topPicksAdmin',
  'webSearchUsage',
]

const ADMIN_ONLY = new Set(ADMIN_ONLY_NAMESPACES)

/** Audience of a top-level namespace. Anything unlisted is viewer-reachable. */
export function namespaceAudience(namespace: string): StringAudience {
  return ADMIN_ONLY.has(namespace) ? 'admin' : 'user'
}

/** Audience of a full dotted key — the namespace is its first segment. */
export function keyAudience(key: string): StringAudience {
  return namespaceAudience(key.split('.')[0])
}

/** Whether a key has text in this language at all: an admin string has English only. */
export function keyExistsIn(key: string, locale: string): boolean {
  return locale === 'en' || keyAudience(key) === 'user'
}

/**
 * Does this source file only ever render for an admin? Takes a path relative
 * to `apps/web/src` with forward slashes. Used by the test that re-derives
 * the list above; nothing at runtime needs it.
 */
export function isAdminSurfacePath(srcRelativePath: string): boolean {
  return ADMIN_SURFACE_PATHS.some((prefix) => srcRelativePath.startsWith(prefix))
}
