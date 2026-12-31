/**
 * The one place the admin console's shape is written down.
 *
 * This module is the single source for three things that were previously three
 * hand-maintained lists that could disagree: the nav tree, the route table, and
 * the settings search index. It is deliberately **pure data** — no JSX, no
 * React, no MUI — so `registry.test.ts` can load it under the repo's
 * `node --import tsx --test` without a DOM. The icons and the components live
 * beside it in `elements.tsx`, keyed by the same ids, and the test pins the two
 * halves together.
 *
 * Adding a section means adding an entry here and an element there. Omitting
 * the entry does not leave the section half-registered the way a missing
 * `JOB_CATEGORIES` key leaves a job — it produces no route at all, so the
 * section is unreachable rather than quietly missing its controls.
 *
 * Depth is capped at two levels, group then leaf, permanently. A group that
 * outgrows roughly a dozen leaves splits into two groups; it never grows a
 * third tier. That rule is what keeps the tab-strip failure this replaced from
 * returning in a different shape.
 */

/** Groups are ordered here, and the nav column renders them in this order. */
export const ADMIN_GROUP_IDS = [
  'overview',
  'library',
  'integrations',
  'ai',
  'recommendations',
  'appearance',
  'access',
  'communication',
  'ops',
  'help',
] as const

export type AdminGroupId = (typeof ADMIN_GROUP_IDS)[number]

export interface AdminGroup {
  id: AdminGroupId
  /**
   * The path segment under `/admin`. Empty for `overview`, whose single entry
   * is the index route — the console has to land somewhere, and that somewhere
   * should not be a group heading.
   */
  segment: string
  labelKey: string
}

export const ADMIN_GROUPS: readonly AdminGroup[] = [
  { id: 'overview', segment: '', labelKey: 'adminNav.groups.overview' },
  { id: 'library', segment: 'library', labelKey: 'adminNav.groups.library' },
  { id: 'integrations', segment: 'integrations', labelKey: 'adminNav.groups.integrations' },
  { id: 'ai', segment: 'ai', labelKey: 'adminNav.groups.ai' },
  { id: 'recommendations', segment: 'recommendations', labelKey: 'adminNav.groups.recommendations' },
  { id: 'appearance', segment: 'appearance', labelKey: 'adminNav.groups.appearance' },
  { id: 'access', segment: 'access', labelKey: 'adminNav.groups.access' },
  { id: 'communication', segment: 'communication', labelKey: 'adminNav.groups.communication' },
  { id: 'ops', segment: 'ops', labelKey: 'adminNav.groups.ops' },
  // No segment, like overview: its one entry is `/admin/help`, and a group
  // segment would make that `/admin/help/help` for no reader's benefit.
  { id: 'help', segment: '', labelKey: 'adminDocs.navGroup' },
]

/**
 * A precondition the console can check before offering a destination. Genre
 * strips are meaningless without TMDB, which the old page expressed as a
 * `disabled` prop on one `<Tab>` plus a redirect effect; here it is a property
 * of the entry, so the nav, the search index and the route all agree.
 *
 * `legacyLibraryOutput` passes while STRM/symlink library output is switched
 * on. The sections it gates stay reachable and greyed rather than hidden: the
 * settings are kept for switching back, and the switch itself lives on
 * Output format, which is therefore deliberately NOT gated.
 */
export type AdminGate = 'tmdbConfigured' | 'legacyLibraryOutput'

/**
 * A control worth reaching by name. Optional and deliberately partial: every
 * entry is searchable by its own title for free, and fields are added for the
 * ~40 controls of 127 that people actually hunt for. `anchor` is the DOM id the
 * section must carry, and search navigates to `path#anchor`.
 */
export interface AdminField {
  anchor: string
  labelKey: string
  /** Untranslated technical terms, same rationale as `AdminEntry.aliases`. */
  aliases?: readonly string[]
}

export interface AdminEntry {
  /** Stable, unique, and the last segment of the URL. */
  id: string
  group: AdminGroupId
  /**
   * Path segment under the group. Empty only for the overview index.
   * Kept separate from `id` so an id can be renamed without breaking a
   * bookmark, and so a URL can read better than a variable name.
   */
  segment: string
  titleKey: string
  blurbKey: string
  /**
   * Search aliases, written here rather than in `translation.json` on purpose.
   * These are technical identifiers ("omdb", "pgvector", "cron"), not UI copy —
   * keeping them out of i18n means they cannot be translated away, so they keep
   * working for an operator running the console in any of the 15 locales.
   */
  aliases: readonly string[]
  gate?: AdminGate
  fields?: readonly AdminField[]
  /**
   * True for the five destinations that were full pages before they were leaves
   * and already announce themselves to the app bar. The shell publishes a title
   * for everything else — the 36 section components are cards, not pages, and
   * none of them has ever had a heading of its own.
   *
   * The flag exists so there is exactly one publisher per route. Two would not
   * error; they would race, and the loser is decided by effect ordering rather
   * than by anything a reader of either file could see.
   */
  ownsHeading?: boolean
  /**
   * The admin guide pages that describe this section, as file names in
   * `docs/admin/` without the `.md`. The first is the one the section's help
   * button opens on; the rest are offered beside it.
   *
   * Kept here, as data, so the shell can decide whether to offer help without
   * loading a single page of it, and so `pages/admin/help/help.test.ts` can check
   * every name against the folder.
   */
  docs?: readonly string[]
}

export const ADMIN_ENTRIES: readonly AdminEntry[] = [
  // ---------------------------------------------------------------- overview
  {
    id: 'overview',
    group: 'overview',
    segment: '',
    titleKey: 'adminNav.overview.title',
    blurbKey: 'adminNav.overview.blurb',
    docs: ['overview'],
    aliases: ['dashboard', 'home', 'status', 'health'],
    ownsHeading: true,
  },

  // ----------------------------------------------------------------- library
  {
    id: 'media-server',
    group: 'library',
    segment: 'server',
    titleKey: 'adminNav.mediaServer.title',
    blurbKey: 'adminNav.mediaServer.blurb',
    docs: ['media-server'],
    aliases: ['emby', 'jellyfin', 'media server', 'url', 'connection', 'api key'],
  },
  {
    id: 'libraries',
    group: 'library',
    segment: 'libraries',
    titleKey: 'adminNav.libraries.title',
    blurbKey: 'adminNav.libraries.blurb',
    docs: ['libraries'],
    aliases: ['libraries', 'collections', 'sync', 'enabled', 'excluded'],
  },
  {
    id: 'file-locations',
    group: 'library',
    segment: 'paths',
    titleKey: 'adminNav.fileLocations.title',
    blurbKey: 'adminNav.fileLocations.blurb',
    docs: ['file-locations'],
    aliases: ['paths', 'strm', 'output', 'directory', 'folder', 'mount', 'symlink', 'legacy'],
    gate: 'legacyLibraryOutput',
  },
  {
    id: 'gap-analysis',
    group: 'library',
    segment: 'gaps',
    titleKey: 'adminNav.gapAnalysis.title',
    blurbKey: 'adminNav.gapAnalysis.blurb',
    docs: ['gap-analysis'],
    aliases: ['gaps', 'missing', 'collections', 'franchise', 'tmdb collection', 'seasons', 'tv', 'series', 'network'],
    ownsHeading: true,
  },
  {
    id: 'recap-reports',
    group: 'library',
    segment: 'recap-reports',
    titleKey: 'adminNav.recapReports.title',
    blurbKey: 'adminNav.recapReports.blurb',
    docs: ['recap-reports', 'series-jobs'],
    aliases: ['recap', 'recaps', 'youtube', 'wrong video', 'reported', 'reports', 'season recap'],
  },

  // ------------------------------------------------------------ integrations
  {
    id: 'tmdb',
    group: 'integrations',
    segment: 'tmdb',
    titleKey: 'adminNav.tmdb.title',
    blurbKey: 'adminNav.tmdb.blurb',
    docs: ['tmdb'],
    aliases: ['tmdb', 'themoviedb', 'api key', 'metadata', 'posters'],
    fields: [
      { anchor: 'tmdb-api-key', labelKey: 'settingsTmdb.apiKey', aliases: ['tmdb key'] },
      { anchor: 'tmdb-enabled', labelKey: 'settingsTmdb.enableEnrichment' },
    ],
  },
  {
    id: 'omdb',
    group: 'integrations',
    segment: 'omdb',
    titleKey: 'adminNav.omdb.title',
    blurbKey: 'adminNav.omdb.blurb',
    docs: ['omdb'],
    aliases: ['omdb', 'imdb', 'api key', 'plot', 'awards', 'rotten tomatoes'],
    fields: [
      { anchor: 'omdb-api-key', labelKey: 'settingsOmdb.apiKey', aliases: ['omdb key'] },
      { anchor: 'omdb-enabled', labelKey: 'settingsOmdb.enableEnrichment' },
      { anchor: 'omdb-paid-tier', labelKey: 'settingsOmdb.paidTitle', aliases: ['patron', 'rate limit', 'quota'] },
    ],
  },
  {
    id: 'mdblist',
    group: 'integrations',
    segment: 'mdblist',
    titleKey: 'adminNav.mdblist.title',
    blurbKey: 'adminNav.mdblist.blurb',
    docs: ['mdblist'],
    aliases: ['mdblist', 'lists', 'api key', 'ratings'],
    fields: [
      { anchor: 'mdblist-api-key', labelKey: 'settingsMdblist.apiKey' },
      { anchor: 'mdblist-enabled', labelKey: 'settingsMdblist.enableIntegration' },
      { anchor: 'mdblist-supporter', labelKey: 'settingsMdblist.supporterTitle', aliases: ['supporter', 'tier'] },
    ],
  },
  {
    id: 'trakt',
    group: 'integrations',
    segment: 'trakt',
    titleKey: 'adminNav.trakt.title',
    blurbKey: 'adminNav.trakt.blurb',
    docs: ['trakt'],
    aliases: ['trakt', 'scrobble', 'ratings sync', 'oauth', 'client id'],
    fields: [
      { anchor: 'trakt-client-id', labelKey: 'settingsTrakt.clientId' },
      { anchor: 'trakt-client-secret', labelKey: 'settingsTrakt.clientSecret' },
      { anchor: 'trakt-redirect-uri', labelKey: 'settingsTrakt.redirectUri', aliases: ['callback', 'oauth'] },
    ],
  },
  {
    id: 'seerr',
    group: 'integrations',
    segment: 'seerr',
    titleKey: 'adminNav.seerr.title',
    blurbKey: 'adminNav.seerr.blurb',
    docs: ['seerr'],
    aliases: ['seerr', 'jellyseerr', 'overseerr', 'requests', 'api key'],
    fields: [
      { anchor: 'seerr-url', labelKey: 'settingsSeerr.seerrUrl', aliases: ['url', 'host'] },
      { anchor: 'seerr-api-key', labelKey: 'settingsSeerr.apiKey' },
    ],
  },
  {
    id: 'lldap',
    group: 'integrations',
    segment: 'lldap',
    titleKey: 'adminNav.lldap.title',
    blurbKey: 'adminNav.lldap.blurb',
    docs: ['lldap'],
    aliases: ['lldap', 'ldap', 'email', 'import', 'directory'],
  },
  {
    id: 'smtp',
    group: 'integrations',
    segment: 'smtp',
    titleKey: 'adminNav.smtp.title',
    blurbKey: 'adminNav.smtp.blurb',
    docs: ['smtp'],
    aliases: ['smtp', 'email', 'mail', 'outgoing', 'notifications', 'starttls', 'gmail', 'postfix'],
    fields: [
      {
        anchor: 'smtp-account-drift',
        labelKey: 'settingsAccountDrift.title',
        aliases: ['lldap', 'drift', 'deleted users', 'missing accounts', 'orphan accounts', 'directory'],
      },
    ],
  },
  {
    id: 'n8n',
    group: 'integrations',
    segment: 'n8n',
    titleKey: 'adminNav.n8n.title',
    blurbKey: 'adminNav.n8n.blurb',
    docs: ['n8n'],
    aliases: ['n8n', 'webhook', 'automation', 'workflow'],
  },
  {
    id: 'tavily',
    group: 'integrations',
    segment: 'tavily',
    titleKey: 'adminNav.tavily.title',
    blurbKey: 'adminNav.tavily.blurb',
    docs: ['tavily'],
    aliases: ['tavily', 'web search', 'grounding', 'api key'],
    fields: [
      { anchor: 'tavily-api-key', labelKey: 'settingsTavily.apiKey' },
      { anchor: 'tavily-max-results', labelKey: 'settingsTavily.maxResults' },
      { anchor: 'tavily-max-content', labelKey: 'settingsTavily.maxContentChars', aliases: ['budget', 'chars'] },
      { anchor: 'tavily-search-depth', labelKey: 'settingsTavily.searchDepth' },
    ],
  },
  {
    id: 'crw',
    group: 'integrations',
    segment: 'crw',
    titleKey: 'adminNav.crw.title',
    blurbKey: 'adminNav.crw.blurb',
    docs: ['crw'],
    aliases: ['crw', 'fastcrw', 'scrape', 'retrieval', 'search engines', 'title analysis'],
    fields: [
      { anchor: 'crw-enabled', labelKey: 'settingsCrw.enabledLabel' },
      { anchor: 'crw-base-url', labelKey: 'settingsCrw.baseUrlLabel', aliases: ['url', 'host'] },
      { anchor: 'crw-api-key', labelKey: 'settingsCrw.apiKeyLabel' },
      { anchor: 'crw-source-budget', labelKey: 'settingsCrw.sourceBudgetLabel', aliases: ['sources', 'floor'] },
      { anchor: 'crw-analysis-output', labelKey: 'settingsCrw.analysisOutputLabel', aliases: ['max tokens', 'output tokens'] },
    ],
  },
  {
    id: 'streaming',
    group: 'integrations',
    segment: 'streaming',
    titleKey: 'adminNav.streaming.title',
    blurbKey: 'adminNav.streaming.blurb',
    docs: ['streaming'],
    aliases: ['justwatch', 'streaming', 'providers', 'region', 'charts'],
  },
  {
    id: 'ratings-refresh',
    group: 'integrations',
    segment: 'ratings',
    titleKey: 'adminNav.ratingsRefresh.title',
    blurbKey: 'adminNav.ratingsRefresh.blurb',
    docs: ['ratings-refresh'],
    aliases: ['ratings', 'imdb dataset', 'refresh', 'vote count', 'tsv'],
  },
  {
    id: 'bitwarden',
    group: 'integrations',
    segment: 'bitwarden',
    titleKey: 'adminNav.bitwarden.title',
    blurbKey: 'adminNav.bitwarden.blurb',
    docs: ['bitwarden'],
    aliases: ['bitwarden', 'bws', 'secrets manager', 'secret', 'vault', 'api key', 'credentials', 'access token'],
    fields: [
      { anchor: 'bitwarden-connection', labelKey: 'settingsBitwarden.connectionTitle', aliases: ['project', 'server', 'access token'] },
      { anchor: 'bitwarden-credentials', labelKey: 'settingsBitwarden.credentialsTitle', aliases: ['link', 'unlink'] },
    ],
  },

  // ---------------------------------------------------------------- ai models
  {
    id: 'ai-roles',
    group: 'ai',
    segment: 'roles',
    titleKey: 'adminNav.aiRoles.title',
    blurbKey: 'adminNav.aiRoles.blurb',
    docs: ['ai-providers', 'text-models', 'chat-models', 'embedding-models'],
    aliases: [
      'openrouter',
      'gemini',
      'google',
      'groq',
      'ollama',
      'lm studio',
      'lmstudio',
      'unsloth',
      'local model',
      'model',
      'provider',
      'api key',
      'free tier',
      'fallback',
      'embeddings model',
      'chat',
      // The retrieval-mode control lives on the embeddings role's card here,
      // not on the Embeddings section — searching for it reached fastCRW.
      'retrieval mode',
      'input type',
      'semantic similarity',
      'task type',
      // The Analysis links card (the model link-analysis-mentions reads with).
      'analysis links',
      'mentions',
    ],
  },
  {
    id: 'ai-spend',
    group: 'ai',
    segment: 'spend',
    titleKey: 'adminNav.aiSpend.title',
    blurbKey: 'adminNav.aiSpend.blurb',
    docs: ['ai-spend'],
    aliases: ['spend', 'cost', 'usage', 'tokens', 'openrouter', 'inference'],
  },
  {
    id: 'ai-estimate',
    group: 'ai',
    segment: 'estimate',
    titleKey: 'adminNav.aiEstimate.title',
    blurbKey: 'adminNav.aiEstimate.blurb',
    docs: ['cost-estimate'],
    aliases: ['estimate', 'projection', 'pricing', 'budget'],
  },
  {
    id: 'embeddings',
    group: 'ai',
    segment: 'embeddings',
    titleKey: 'adminNav.embeddings.title',
    blurbKey: 'adminNav.embeddings.blurb',
    docs: ['embedding-models', 'maintenance'],
    aliases: ['embeddings', 'pgvector', 'dimensions', 'vectors', 'centering', 'sets'],
  },
  {
    // Optional, and in the AI group rather than Integrations because it is a
    // model choice — and Integrations is the group already due to split.
    id: 'decision-model',
    group: 'ai',
    segment: 'decision-model',
    titleKey: 'adminNav.decisionModel.title',
    blurbKey: 'adminNav.decisionModel.blurb',
    docs: ['decision-model'],
    aliases: [
      'decision model',
      'system one',
      'systemone',
      'jev',
      'kev',
      'typesafe',
      'ollaya',
      'evidence',
      'why we picked',
      'noul',
    ],
    fields: [
      { anchor: 'decision-enabled', labelKey: 'settingsDecisionModel.enabledLabel' },
      { anchor: 'decision-model-id', labelKey: 'settingsDecisionModel.modelLabel' },
      { anchor: 'decision-benchmark', labelKey: 'settingsDecisionModel.benchmark', aliases: ['evaluate', 'evaluation', 'labelled pairs'] },
      { anchor: 'decision-labelling', labelKey: 'settingsDecisionModel.labellingTitle', aliases: ['label', 'labels', 'disagreements'] },
      { anchor: 'decision-explanations', labelKey: 'settingsDecisionModel.explanationsTitle', aliases: ['explanations', 'verify', 'hallucination', 'spoiler'] },
      { anchor: 'decision-base-url', labelKey: 'settingsDecisionModel.baseUrlLabel', aliases: ['self-hosted', 'local'] },
    ],
  },
  {
    // A model choice, so the AI group. Deliberately NOT named "translations":
    // Appearance → Translations edits the interface's own strings, and this
    // translates library metadata (plot and full synopsis).
    id: 'synopsis-translation',
    group: 'ai',
    segment: 'synopsis-translation',
    titleKey: 'adminNav.synopsisTranslation.title',
    blurbKey: 'adminNav.synopsisTranslation.blurb',
    docs: ['synopsis-translation'],
    aliases: [
      'translate',
      'translation',
      'localize',
      'localization',
      'plot',
      'synopsis',
      'overview',
      'index-translate',
      'bilibili',
      'openai compatible',
    ],
    fields: [
      { anchor: 'synopsis-translation-enabled', labelKey: 'settingsSynopsisTranslation.enabledLabel' },
      { anchor: 'synopsis-translation-base-url', labelKey: 'settingsSynopsisTranslation.baseUrlLabel', aliases: ['endpoint', 'api url'] },
      { anchor: 'synopsis-translation-model', labelKey: 'settingsSynopsisTranslation.modelLabel' },
      { anchor: 'synopsis-translation-targets', labelKey: 'settingsSynopsisTranslation.targetsLabel', aliases: ['languages', 'greek'] },
    ],
  },

  // --------------------------------------------------------- recommendations
  {
    id: 'algorithm',
    group: 'recommendations',
    segment: 'algorithm',
    titleKey: 'adminNav.algorithm.title',
    blurbKey: 'adminNav.algorithm.blurb',
    docs: ['algorithm-tuning'],
    aliases: [
      'weights',
      'similarity',
      'novelty',
      'rating',
      'diversity',
      'twin',
      'interest',
      'acclaimed',
      'slots',
      'max candidates',
      'selected count',
      'preference strength',
    ],
    fields: [
      { anchor: 'rec-movie-max-candidates', labelKey: 'settingsRecAlgo.maxCandidatesLabel', aliases: ['pool', 'ann', 'retrieval'] },
      { anchor: 'rec-movie-similarity-weight', labelKey: 'settingsRecAlgo.weightSimilarity', aliases: ['taste match'] },
      { anchor: 'rec-movie-novelty-weight', labelKey: 'settingsRecAlgo.weightDiscovery', aliases: ['novelty', 'discovery'] },
      { anchor: 'rec-movie-rating-weight', labelKey: 'settingsRecAlgo.weightRating', aliases: ['quality', 'imdb'] },
      { anchor: 'rec-movie-diversity-weight', labelKey: 'settingsRecAlgo.weightDiversity', aliases: ['variety', 'mmr'] },
      { anchor: 'rec-movie-interest-slots', labelKey: 'settingsRecAlgo.interestMaxSlots', aliases: ['reserved slots'] },
      { anchor: 'rec-movie-twin-slots', labelKey: 'settingsRecAlgo.twinMaxSlots', aliases: ['taste twin'] },
      { anchor: 'rec-movie-acclaimed-slots', labelKey: 'settingsRecAlgo.acclaimedMaxSlots', aliases: ['acclaimed'] },
      { anchor: 'rec-movie-preference-strength', labelKey: 'settingsRecAlgo.preferenceStrength', aliases: ['nudge', 'boost'] },
      { anchor: 'rec-movie-author-weight', labelKey: 'settingsRecAlgo.authorWeight', aliases: ['director', 'creator', 'auteur'] },
      { anchor: 'rec-movie-liked-weight', labelKey: 'settingsRecAlgo.likedWeight', aliases: ['because you liked', 'similar to liked', 'neighbours'] },
      { anchor: 'rec-movie-twin-threshold', labelKey: 'settingsRecAlgo.twinThresholdK', aliases: ['mad', 'threshold'] },
    ],
  },
  {
    // The bench sits with the AI settings rather than with the recommender's
    // evaluation: it answers "which model should hold this role", which is a
    // question about the AI configuration a few rows above it.
    id: 'analysis-bench',
    group: 'ai',
    segment: 'analysis-bench',
    titleKey: 'adminNav.analysisBench.title',
    blurbKey: 'adminNav.analysisBench.blurb',
    docs: ['analysis-bench'],
    aliases: [
      'compare',
      'comparison',
      'bench',
      'benchmark',
      'model comparison',
      'title analysis',
      'lm studio',
      'side by side',
      'prompt',
    ],
  },
  {
    // Beside the bench because it is built from the same idea: retrieve and
    // build the prompt here, run the model somewhere else.
    id: 'offsite-analysis',
    group: 'ai',
    segment: 'offsite-analysis',
    titleKey: 'adminNav.offsiteAnalysis.title',
    blurbKey: 'adminNav.offsiteAnalysis.blurb',
    docs: ['offsite-analysis'],
    aliases: [
      'offsite',
      'export',
      'import',
      'batch',
      'lm studio',
      'macbook',
      'title analysis',
      'film analysis',
      'jsonl',
      'runner',
    ],
  },
  {
    id: 'evaluation',
    group: 'recommendations',
    segment: 'evaluation',
    titleKey: 'adminNav.evaluation.title',
    blurbKey: 'adminNav.evaluation.blurb',
    docs: ['evaluation'],
    aliases: ['evaluation', 'evaluate', 'benchmark', 'seeds', 'neighbours', 'neighbors', 'ndcg', 'holdout', 'ab test'],
    fields: [
      {
        anchor: 'evaluation-seed-titles',
        labelKey: 'settingsEvaluation.seedsLabel',
        aliases: ['seed titles', 'neighbour dump', 'sample titles'],
      },
    ],
  },
  {
    id: 'explanations',
    group: 'recommendations',
    segment: 'explanations',
    titleKey: 'adminNav.explanations.title',
    blurbKey: 'adminNav.explanations.blurb',
    docs: ['ai-explanations'],
    aliases: ['explanation', 'why', 'ai text', 'reasons'],
  },
  {
    id: 'output-format',
    group: 'recommendations',
    segment: 'output',
    titleKey: 'adminNav.outputFormat.title',
    blurbKey: 'adminNav.outputFormat.blurb',
    docs: ['output-format'],
    aliases: [
      'strm',
      'nfo',
      'output',
      'format',
      'poster overlay',
      'symlink',
      'legacy',
      'virtual library',
      'ai picks library',
      'phase out',
      'remove libraries',
    ],
    fields: [
      {
        anchor: 'legacy-library-output-enabled',
        labelKey: 'legacyLibraryOutput.card.switchLabel',
        aliases: ['legacy library output', 'disable strm', 'disable symlinks', 'turn off libraries'],
      },
    ],
  },
  {
    id: 'library-naming',
    group: 'recommendations',
    segment: 'naming',
    titleKey: 'adminNav.libraryNaming.title',
    blurbKey: 'adminNav.libraryNaming.blurb',
    docs: ['library-titles'],
    aliases: ['naming', 'prefix', 'library name', 'ai picks', 'legacy'],
    gate: 'legacyLibraryOutput',
  },
  {
    id: 'top-picks',
    group: 'recommendations',
    segment: 'top-picks',
    titleKey: 'adminNav.topPicks.title',
    blurbKey: 'adminNav.topPicks.blurb',
    docs: ['top-picks'],
    aliases: ['top picks', 'trending', 'auto request', 'mdblist'],
  },
  {
    id: 'home-sections',
    group: 'recommendations',
    segment: 'home-sections',
    titleKey: 'adminNav.homeSections.title',
    blurbKey: 'adminNav.homeSections.blurb',
    docs: ['home-rows'],
    aliases: ['emby', 'home screen', 'home rows', 'sections', 'tags', 'top picks row'],
    fields: [
      { anchor: 'home-sections-enabled', labelKey: 'settingsHomeSections.enabled' },
      { anchor: 'home-sections-sort', labelKey: 'settingsHomeSections.sortBy', aliases: ['order', 'sort'] },
    ],
  },
  {
    id: 'watching',
    group: 'recommendations',
    segment: 'watching',
    titleKey: 'adminNav.watching.title',
    blurbKey: 'adminNav.watching.blurb',
    docs: ['shows-you-watch'],
    aliases: ['watching', 'shows you watch', 'upcoming episodes', 'continue'],
  },
  {
    id: 'next-from-here',
    group: 'recommendations',
    segment: 'next-from-here',
    titleKey: 'adminNav.nextFromHere.title',
    blurbKey: 'adminNav.nextFromHere.blurb',
    docs: ['next-from-here'],
    aliases: ['next from here', 'related', 'similar', 'more like this', 'title page', 'suggestions'],
    fields: [
      {
        anchor: 'next-summary-size',
        labelKey: 'settingsNextFromHere.sizeLabel',
        aliases: ['count', 'how many', 'related items', 'limit'],
      },
      {
        anchor: 'next-model-order',
        labelKey: 'settingsNextFromHere.orderTitle',
        aliases: ['ai order', 'rerank', 're-order', 'llm', 'deepseek'],
      },
    ],
  },
  {
    id: 'discovery-tuning',
    group: 'recommendations',
    segment: 'discovery',
    titleKey: 'adminNav.discoveryTuning.title',
    blurbKey: 'adminNav.discoveryTuning.blurb',
    docs: ['discovery-tuning'],
    aliases: ['discovery', 'discover', 'seerr', 'candidates', 'pool', 'trakt', 'tmdb', 'tuning'],
    gate: 'tmdbConfigured',
    fields: [
      {
        anchor: 'discovery-max-per-source',
        labelKey: 'settingsDiscovery.maxCandidatesPerSource',
        aliases: ['pages', 'fetch', 'source'],
      },
      {
        anchor: 'discovery-max-enriched',
        labelKey: 'settingsDiscovery.maxEnrichedCandidates',
        aliases: ['enrich', 'cast', 'credits', 'api calls'],
      },
      {
        anchor: 'discovery-max-pool',
        labelKey: 'settingsDiscovery.maxPoolCandidates',
        aliases: ['pool', 'shared', 'ceiling'],
      },
      {
        anchor: 'discovery-pool-age',
        labelKey: 'settingsDiscovery.poolMaxAgeDays',
        aliases: ['prune', 'stale', 'age'],
      },
      {
        anchor: 'discovery-min-vote-count',
        labelKey: 'settingsDiscovery.minVoteCount',
        aliases: ['votes', 'quality', 'floor'],
      },
      {
        anchor: 'discovery-weight-popularity',
        labelKey: 'settingsDiscovery.popularityWeight',
        aliases: ['weight', 'popularity', 'ranking'],
      },
      {
        anchor: 'discovery-weight-measured',
        labelKey: 'settingsDiscovery.measuredTitle',
        aliases: ['measured', 'influence', 'realised', 'realized', 'spread', 'shares'],
      },
    ],
  },
  {
    id: 'genre-strips',
    group: 'recommendations',
    segment: 'genre-strips',
    titleKey: 'adminNav.genreStrips.title',
    blurbKey: 'adminNav.genreStrips.blurb',
    docs: ['genre-strips'],
    aliases: ['genre', 'strips', 'discover', 'rows', 'tmdb'],
    gate: 'tmdbConfigured',
  },
  {
    id: 'channels-web-expand',
    group: 'recommendations',
    segment: 'channels',
    titleKey: 'adminNav.channelsWebExpand.title',
    blurbKey: 'adminNav.channelsWebExpand.blurb',
    docs: ['channels-web-expand'],
    aliases: ['channels', 'playlists', 'web expansion', 'collections'],
  },

  // -------------------------------------------------------------- appearance
  {
    id: 'branding',
    group: 'appearance',
    segment: 'branding',
    titleKey: 'adminNav.branding.title',
    blurbKey: 'adminNav.branding.blurb',
    docs: ['branding'],
    aliases: ['name', 'logo', 'brand', 'instance name', 'title', 'rename'],
    fields: [
      { anchor: 'branding-name', labelKey: 'settingsBranding.label', aliases: ['app name', 'rename'] },
    ],
  },
  {
    id: 'theme-colors',
    group: 'appearance',
    segment: 'colors',
    titleKey: 'adminNav.themeColors.title',
    blurbKey: 'adminNav.themeColors.blurb',
    docs: ['theme-colors'],
    aliases: ['colour', 'color', 'theme', 'primary', 'secondary', 'accent'],
  },
  {
    id: 'poster-display',
    group: 'appearance',
    segment: 'posters',
    titleKey: 'adminNav.posterDisplay.title',
    blurbKey: 'adminNav.posterDisplay.blurb',
    docs: ['poster-display'],
    aliases: ['poster', 'badge', 'rating badge', 'artwork'],
  },
  {
    id: 'language-defaults',
    group: 'appearance',
    segment: 'language',
    titleKey: 'adminNav.languageDefaults.title',
    blurbKey: 'adminNav.languageDefaults.blurb',
    docs: ['language-defaults'],
    aliases: ['language', 'locale', 'ui language', 'default'],
  },
  {
    id: 'translations',
    group: 'appearance',
    segment: 'translations',
    titleKey: 'adminNav.translations.title',
    blurbKey: 'adminNav.translations.blurb',
    docs: ['translations'],
    aliases: ['translation', 'i18n', 'strings', 'override', 'locale'],
    ownsHeading: true,
  },

  // ------------------------------------------------------------------ access
  {
    id: 'users',
    group: 'access',
    segment: 'users',
    titleKey: 'adminNav.users.title',
    blurbKey: 'adminNav.users.blurb',
    docs: ['user-management', 'user-permissions'],
    aliases: ['users', 'accounts', 'admin', 'enable', 'disable', 'permissions', 'connections', 'social'],
    ownsHeading: true,
  },
  {
    id: 'api-keys',
    group: 'access',
    segment: 'api-keys',
    titleKey: 'adminNav.apiKeys.title',
    blurbKey: 'adminNav.apiKeys.blurb',
    docs: ['api-keys'],
    aliases: ['api key', 'token', 'x-api-key', 'integration key'],
  },
  {
    id: 'deployment',
    group: 'access',
    segment: 'deployment',
    titleKey: 'adminNav.deployment.title',
    blurbKey: 'adminNav.deployment.blurb',
    docs: ['deployment', 'external-database'],
    aliases: [
      'proxy',
      'trusted proxies',
      'reverse proxy',
      'cloudflare',
      'tunnel',
      'cookie',
      'https',
      'passwordless',
      'security',
    ],
  },

  // ----------------------------------------------------------- communication
  {
    id: 'newsletters',
    group: 'communication',
    segment: 'newsletters',
    titleKey: 'adminNav.newsletters.title',
    blurbKey: 'adminNav.newsletters.blurb',
    docs: ['newsletters'],
    aliases: ['newsletter', 'email', 'mailing', 'announcement', 'campaign', 'wysiwyg', 'unsubscribe'],
  },
  {
    id: 'newsletter-groups',
    group: 'communication',
    segment: 'groups',
    titleKey: 'adminNav.newsletterGroups.title',
    blurbKey: 'adminNav.newsletterGroups.blurb',
    docs: ['newsletters'],
    aliases: ['send group', 'mailing list', 'audience', 'recipients', 'segment', 'language'],
  },

  // -------------------------------------------------------------- operations
  {
    id: 'jobs',
    group: 'ops',
    segment: 'jobs',
    titleKey: 'adminNav.jobs.title',
    blurbKey: 'adminNav.jobs.blurb',
    docs: ['jobs-overview', 'job-scheduling', 'job-chains', 'global-jobs', 'movie-jobs', 'series-jobs'],
    aliases: ['jobs', 'schedule', 'cron', 'sync', 'run', 'enrichment', 'background', 'chain', 'chains', 'sequence', 'pipeline'],
    ownsHeading: true,
  },
  {
    id: 'backup',
    group: 'ops',
    segment: 'backup',
    titleKey: 'adminNav.backup.title',
    blurbKey: 'adminNav.backup.blurb',
    docs: ['backup-restore'],
    aliases: ['backup', 'restore', 'dump', 'pg_dump', 'snapshot'],
  },
  {
    id: 'poster-repair',
    group: 'ops',
    segment: 'poster-repair',
    titleKey: 'adminNav.posterRepair.title',
    blurbKey: 'adminNav.posterRepair.blurb',
    docs: ['maintenance'],
    aliases: ['poster', 'repair', 'broken images', 'artwork', 'maintenance'],
  },
  {
    id: 'logs',
    group: 'ops',
    segment: 'logs',
    titleKey: 'adminNav.logs.title',
    blurbKey: 'adminNav.logs.blurb',
    docs: ['logs'],
    aliases: ['logs', 'logging', 'verbosity', 'debug', 'level'],
  },
  {
    id: 'database',
    group: 'ops',
    segment: 'database',
    titleKey: 'adminNav.database.title',
    blurbKey: 'adminNav.database.blurb',
    docs: ['database-management'],
    aliases: ['database', 'purge', 'wipe', 'danger', 'reset', 'postgres'],
  },

  // -------------------------------------------------------------------- help
  {
    id: 'guide',
    group: 'help',
    segment: 'help',
    titleKey: 'adminDocs.guide.title',
    blurbKey: 'adminDocs.guide.blurb',
    aliases: ['help', 'docs', 'documentation', 'guide', 'manual', 'how to', 'readme'],
    // One title per page it shows, so the page publishes its own.
    ownsHeading: true,
  },
]

export type AdminEntryId = (typeof ADMIN_ENTRIES)[number]['id']

const GROUP_BY_ID = new Map<AdminGroupId, AdminGroup>(ADMIN_GROUPS.map((g) => [g.id, g]))

/** The full address of an entry, e.g. `/admin/integrations/omdb`. */
export function adminEntryPath(entry: AdminEntry): string {
  const group = GROUP_BY_ID.get(entry.group)
  const segments = [group?.segment, entry.segment].filter(Boolean)
  return segments.length ? `/admin/${segments.join('/')}` : '/admin'
}

/**
 * The console address of an entry, by id, for the handful of links that come
 * from outside the console and would otherwise hardcode a path the registry is
 * free to change. Falls back to the console root rather than throwing — a
 * broken link is a worse answer than a general one.
 */
export function adminPathFor(id: string): string {
  const entry = ADMIN_ENTRIES.find((e) => e.id === id)
  return entry ? adminEntryPath(entry) : '/admin'
}

/**
 * The same address relative to the `/admin` route, which is what `<Route path>`
 * takes. An empty string marks the index route.
 */
export function adminEntryRoutePath(entry: AdminEntry): string {
  return adminEntryPath(entry).replace(/^\/admin\/?/, '')
}

export function adminEntriesInGroup(group: AdminGroupId): AdminEntry[] {
  return ADMIN_ENTRIES.filter((e) => e.group === group)
}

/**
 * Which entry a path is showing. Longest match wins so that a detail route
 * (`/admin/access/users/42`) still highlights its parent entry rather than
 * falling through to the overview.
 */
export function adminEntryForPath(pathname: string): AdminEntry | undefined {
  let best: AdminEntry | undefined
  let bestLength = -1
  for (const entry of ADMIN_ENTRIES) {
    const path = adminEntryPath(entry)
    const matches = pathname === path || pathname.startsWith(`${path}/`)
    if (matches && path.length > bestLength) {
      best = entry
      bestLength = path.length
    }
  }
  return best
}
