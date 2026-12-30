/**
 * Job Definitions
 * Central registry of all background jobs
 */

import {
  DEFAULT_MAX_ANALYSIS_TRANSLATIONS_PER_RUN,
  DEFAULT_MAX_BIOGRAPHY_TRANSLATIONS_PER_RUN,
  DEFAULT_MAX_MENTION_TITLES_PER_RUN,
  DEFAULT_MAX_NEXT_ORDERS_PER_RUN,
  DEFAULT_MAX_RECAP_SEASONS_PER_RUN,
  DEFAULT_MAX_TITLES_PER_RUN,
  DEFAULT_MAX_TRANSLATIONS_PER_RUN,
} from '@aperture/core'
import type { JobDefinition } from './types.js'

export const jobDefinitions: JobDefinition[] = [
  // === User Sync Job ===
  {
    name: 'sync-users',
    description: 'Sync users from media server (imports new users, updates email/admin status)',
    cron: '*/30 * * * *', // Every 30 minutes
  },
  // === Movie Jobs ===
  {
    name: 'sync-movies',
    description: 'Sync movies from media server',
    cron: process.env.SYNC_CRON || '0 3 * * *',
  },
  {
    name: 'generate-movie-embeddings',
    description: 'Generate AI embeddings for movies',
    cron: null,
  },
  {
    name: 'sync-movie-watch-history',
    description: 'Sync watched movies from media server for all users',
    cron: process.env.SYNC_CRON || '0 3 * * *',
  },
  {
    name: 'generate-movie-recommendations',
    description: 'Generate AI movie recommendations for users',
    cron: process.env.RECS_CRON || '0 4 * * *',
  },
  {
    name: 'full-reset-movie-recommendations',
    description:
      'Deletes ALL movie recommendations, then rebuilds from scratch. Use after major algorithm or embedding model changes. An explanation whose inputs are unchanged is kept rather than written again; to rewrite them all, run Refresh Recommendation Explanations.',
    cron: null,
    manualOnly: true,
  },
  {
    name: 'sync-movie-libraries',
    description:
      'Build the per-viewer AI Picks movie libraries (STRM or symlinks). Legacy output: while it is switched off in Output format (Emby home rows replace it) this writes nothing, and only removes a library whose owner may no longer open everything it holds.',
    cron: process.env.PERMS_CRON || '0 5 * * *',
  },
  // === Series Jobs ===
  {
    name: 'sync-series',
    description: 'Sync TV series and episodes from media server',
    cron: process.env.SYNC_CRON || '0 3 * * *',
  },
  {
    name: 'generate-series-embeddings',
    description: 'Generate AI embeddings for TV series and episodes',
    cron: null,
  },
  {
    name: 'sync-series-watch-history',
    description: 'Sync watched episodes from media server for all users',
    cron: process.env.SYNC_CRON || '0 3 * * *',
  },
  {
    name: 'generate-series-recommendations',
    description: 'Generate AI TV series recommendations for users',
    cron: process.env.RECS_CRON || '0 4 * * *',
  },
  {
    name: 'full-reset-series-recommendations',
    description:
      'Deletes ALL series recommendations, then rebuilds from scratch. Use after major algorithm or embedding model changes. An explanation whose inputs are unchanged is kept rather than written again; to rewrite them all, run Refresh Recommendation Explanations.',
    cron: null,
    manualOnly: true,
  },
  {
    name: 'sync-series-libraries',
    description:
      'Build the per-viewer AI Picks series libraries (STRM or symlinks). Legacy output: while it is switched off in Output format (Emby home rows replace it) this writes nothing, and only removes a library whose owner may no longer open everything it holds.',
    cron: process.env.PERMS_CRON || '0 5 * * *',
  },
  // === Explanations only (both media types) ===
  {
    name: 'refresh-recommendation-explanations',
    description:
      "Rewrites the AI explanation on everyone's current recommendations without re-scoring anything. Use after changing the Text Generation model, to repair explanations that fell back to generic text, or to rewrite ones a regeneration kept because nothing they were written from had changed.",
    cron: null,
    manualOnly: true,
  },
  // A measurement, not a step in the pipeline: nothing a viewer sees reads
  // its results. Manual because each explanation is one paid decision-model
  // call, and the point is to check, label, and only then decide anything.
  {
    name: 'check-recommendation-explanations',
    description:
      'Asks the decision model four questions about each written explanation on the current recommendations: does it present a context-only title as the reason, claim a link the data does not support, state a fact it was not given, or give the ending away. Stores the answers for the Decision model card and changes nothing viewers see. Skips explanations already checked with the same model.',
    cron: null,
    manualOnly: true,
  },
  // === Title analysis (per title, from retrieved sources, shared by all users) ===
  // Schedulable, with an operator-chosen cap per run so a cadence can be sized
  // to the hardware: a title takes one to three minutes, and a run still in
  // flight when the next firing arrives has that firing skipped. Seeded manual
  // in core's JOB_SCHEDULE_DEFAULTS, so nobody inherits a cadence.
  {
    name: 'generate-title-analysis',
    description:
      'Writes a critic-informed analysis for titles that have none, current recommendations first, up to the per-run limit set in this job\'s schedule. Each title costs a web search, a few page fetches and one model call — all self-hosted, so there is no quota, only time. With source weeding on (Admin > AI models > Decision model), a title with pages to spare also makes one call to the decision model to choose which to keep, and the run log says so at the start. Needs the retrieval service configured in Settings > Integrations and the Title Analysis role in Settings > AI.',
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_TITLES_PER_RUN,
      min: 1,
      // Several days of work at the slowest measured rate. Past that one run is
      // the whole library, which a schedule reaches anyway by running again.
      max: 5000,
      unit: 'titles',
    },
  },
  // Reads each stored analysis once for the films, series and people it names,
  // so the panel can link them (core analysis/mentionsJob.ts, F-213). Seeded
  // manual like the writer; the unit is an analysis, one short model call each.
  {
    name: 'link-analysis-mentions',
    description:
      'Reads each stored analysis once for the films, series and people it names. That fills What critics connect on Next from here, and turns those names into links in the analysis itself: to the title or person page when the library holds them, to TMDb\'s page for a film or series it does not. An analysis no run has read yet adds nothing to either. A link is made only when the title and its director or creator agree. One short call per analysis to the Analysis links model (the Text Generation model while that role is unset), with reasoning at the lowest level the model offers unless the role sets one; an analysis is read again only after it is rewritten, or when an update changes how they are read. Each run also asks TMDb again about names it could not look up last time.',
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_MENTION_TITLES_PER_RUN,
      min: 1,
      max: 5000,
      unit: 'analyses',
    },
  },
  // Keeps the TMDb data of the people the analyses link stored, so the hover
  // card answers from the cache (routes/discover/refreshAnalysisPeople.ts).
  // Seeded daily: a run with nobody due asks TMDb nothing.
  {
    name: 'refresh-analysis-people',
    description:
      'Looks up on TMDb every person the film and series analyses link who has never been looked up, and anyone whose stored TMDb data is older than 90 days, so the card shown on hovering a name opens at once. A run where nobody is due asks TMDb nothing. People someone views are also checked again in the background at most once a week, without waiting.',
    cron: null,
  },
  // === Next from here (core nextFromHere/orderJob.ts, F-228) ===
  // Schedulable with a cap, seeded manual: a first pass is one paid call for
  // every title in the library, which is the operator's to start.
  {
    name: 'order-next-from-here',
    description:
      "Asks the Text Generation model to order the titles nearest to each film and show, and to add titles of its own that the similarity search missed, so Next from here, the assistant's \"something like\" answers and the Media Graph list what really feels alike rather than what only shares a word, a place or a number. Its own titles count only when the library holds them. One short call per title, the most watched titles first, up to the per-run limit; the list is stored for everyone and nobody's viewing is sent. A title without a list keeps the similarity order. Once the library is done, a run asks only about titles added since, and about the few that many newer titles now sit close to.",
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_NEXT_ORDERS_PER_RUN,
      min: 1,
      max: 20000,
      unit: 'nextOrders',
    },
  },
  // === Season recaps (YouTube, through fastCRW; core recaps/) ===
  // Seeded daily with a small cap: no model calls, but every season is a
  // fastCRW search and a few page reads, and fastCRW serves one at a time.
  {
    name: 'find-season-recaps',
    description:
      "Finds one YouTube recap for each season of the shows people watch here that has a next season, so the show's page can offer it. Candidates come from TMDb's listing and fastCRW's YouTube search; a video is kept only when its title names the show and exactly that season (or a run of seasons ending at it), it was uploaded after the season finished, it is 2.5 to 45 minutes long, has at least 5,000 views (TMDb's own listings excepted), plays and may be embedded. Anything the job cannot confirm is left out. A recap found is checked again every 30 days; a season with none is asked again weekly around a new season, otherwise every 60 days. Needs fastCRW (Admin > Integrations > fastCRW).",
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_RECAP_SEASONS_PER_RUN,
      min: 1,
      max: 1000,
      unit: 'seasons',
    },
  },
  // === Synopsis translation (per title and language, shared by all users) ===
  // Same shape as title analysis: schedulable, seeded manual, an operator cap
  // per run. The unit is a title × language PAIR, up to two calls each (plot
  // and full synopsis), which is what "translations" means in the dialog.
  {
    name: 'translate-title-synopses',
    description:
      'Machine-translates each title\'s plot and full synopsis into the enabled interface languages, current recommendations first, up to the per-run limit set in this job\'s schedule. Only text that has changed since it was last translated is sent again. Needs the endpoint switched on in Admin > AI > Synopsis translation; the default is the free public Index-Translate API.',
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_TRANSLATIONS_PER_RUN,
      min: 1,
      max: 20000,
      unit: 'translations',
    },
  },
  // Film analyses: the same endpoint and languages, its own switch, schedule
  // and cap. An analysis is one streamed request (several when it falls back
  // to section by section), so the unit is a title × language pair here too.
  {
    name: 'translate-title-analyses',
    description:
      'Machine-translates each stored film analysis into the enabled interface languages, current recommendations first, up to the per-run limit set in this job\'s schedule. The whole analysis goes as one request so pronouns and names stay consistent, and the translation keeps the paragraph structure the section headings are drawn from. Only analyses that have changed since they were last translated are sent again. Needs Film analyses switched on in Admin > AI > Synopsis translation.',
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_ANALYSIS_TRANSLATIONS_PER_RUN,
      min: 1,
      max: 5000,
      unit: 'translations',
    },
  },
  // People's biographies: the people the analyses link, the same endpoint and
  // languages, its own switch and cap. One request per person × language.
  {
    name: 'translate-person-biographies',
    description:
      "Machine-translates the biography of every person the film and series analyses link into the enabled interface languages, up to the per-run limit set in this job's schedule, so the card shown on hovering a name and the person's page read in the viewer's language. The biography translated is the one the page shows (the media server's, else TMDb's); only biographies that have changed since they were last translated are sent again. Run it after Refresh analysis people, which fetches the biographies. Needs People's biographies switched on in Admin > AI > Synopsis translation.",
    cron: null,
    runLimit: {
      default: DEFAULT_MAX_BIOGRAPHY_TRANSLATIONS_PER_RUN,
      min: 1,
      max: 20000,
      unit: 'translations',
    },
  },
  // === Evaluation (both media types) ===
  {
    name: 'evaluate-recommender',
    description:
      "Measures the retrieval half of the recommender against a held-out slice of each viewer's history, and prints what a handful of well-known titles are actually nearest to, raw and mean-centred. Reads only; changes nothing. The neighbour dump is the part to judge a change on -- the numbers are a floor check against a random and a rating-only baseline, and tuning anything to maximise them would make the recommender worse.",
    cron: null,
    manualOnly: true,
  },
  // === Embedding centering (both media types) ===
  {
    name: 'refresh-embedding-centering',
    description:
      "Recomputes the library mean and rewrites every title's mean-centred vector. Subtracting the mean removes the direction every canonical text shares (they all describe a film, in one template), which on the measured library lifts ndcg@100 from 20.5% to 31.9%. You do not normally need this: both embedding jobs centre automatically when they generate anything, when the column is left half-filled, and when rows have gone since the last pass. Reach for it to repair a column that is populated but wrong -- the automatic check cannot tell a bad mean from a good one -- or to force the work now rather than at the next embedding run. It moves every item vector, so profiles built against the old mean stay slightly out of step until they age out or rebuild-taste-profiles is run; nothing refuses in the meantime.",
    cron: null,
    manualOnly: true,
  },
  // === Taste Profiles (both media types) ===
  {
    name: 'rebuild-taste-profiles',
    description:
      "Rebuilds every user's taste profile, clusters and detected preferences from their current watch history. Use after changes to how taste is calculated — profiles otherwise only refresh when they age past their own interval.",
    cron: null,
    manualOnly: true,
  },
  // === Top Picks Jobs ===
  {
    name: 'refresh-top-picks',
    description:
      'Write the shared Top Picks libraries, and the collections and playlists built from them. Legacy output: while it is switched off in Output format this writes nothing — the Top Picks pages and home rows compute their lists live — and only takes the Top Picks libraries away from accounts that may no longer open what they hold.',
    cron: '0 6 * * *',
  },
  {
    name: 'auto-request-top-picks',
    description: 'Automatically request missing Top Picks content via Seerr',
    cron: '0 0 * * 0', // Weekly on Sunday at midnight (configurable via settings)
  },
  // === Legacy library output removal ===
  // Manual only, and refused while the output is still on: switching the
  // output off freezes what exists, and deleting every viewer's library is a
  // separate decision made by running this.
  {
    name: 'remove-legacy-libraries',
    description:
      'Remove every library legacy output made — the AI Picks and Top Picks libraries in the media server, their STRM/symlink folders and their records. Only runs once legacy library output is switched off in Output format. A library the media server refuses to delete is kept and can be retried.',
    cron: null,
    manualOnly: true,
  },
  // === Emby Home Screen Rows ===
  {
    name: 'sync-home-sections',
    description: 'Sync Top Picks and per-viewer recommendation rows onto Emby home screens',
    cron: '45 5 * * *', // Daily at 5:45 AM, after refresh-top-picks
  },
  // === Trakt Sync Job ===
  {
    name: 'sync-trakt-ratings',
    description: 'Sync ratings from Trakt for all connected users',
    cron: '0 */6 * * *', // Every 6 hours
  },
  // === LLDAP Email Sync Job ===
  {
    name: 'sync-lldap-emails',
    description: 'Import user emails from LLDAP by matching usernames (optional, admin-configured)',
    cron: '15 3 * * *', // Daily at 3:15 AM
  },
  // === Notification emails ===
  {
    name: 'send-notification-emails',
    description:
      'Email each person who switched email notifications on what is new for them (Watch This, requests, issue replies, recommendations)',
    cron: '*/15 * * * *', // Every 15 minutes
  },
  // === Shows You Watch (favorites sync) ===
  {
    name: 'sync-watching-favorites',
    description:
      'Reconcile Shows You Watch with media server series favorites (Emby/Jellyfin) for all users',
    cron: '0 */4 * * *', // Every 4 hours (stagger from STRM job in Admin → Jobs)
  },
  // === Assistant Suggestions Job ===
  {
    name: 'refresh-assistant-suggestions',
    description: 'Refresh personalized assistant suggestions for all users',
    // Weekly, Sunday midnight — must match ENV_DEFAULTS in @aperture/core
    // jobConfig.ts, which is what the runtime scheduler actually uses.
    cron: '0 0 * * 0',
  },
  // === Metadata Enrichment Job ===
  {
    name: 'enrich-metadata',
    description:
      'Enrich with TMDb (keywords, collections, crew) and OMDb (RT/Metacritic scores, awards, languages, countries)',
    cron: null, // Manual by default
  },
  // === Studio Logo Enrichment Job ===
  {
    name: 'enrich-studio-logos',
    description: 'Read studio and network images from the media server, fetch TMDb logos for the rest',
    cron: '0 5 * * *', // Daily at 5 AM
  },
  // === Ratings Refresh Job ===
  // Deliberately NOT part of enrich-metadata. Enrichment selects a row that has
  // never been enriched or whose schema version is behind, with no TTL at all,
  // which is correct for a plot or a cast list and wrong for a number that moves
  // every week. Measured live, that froze one film's IMDb vote count 28% below
  // the truth, and the error is biased: a new release's rating decays from an
  // enthusiastic start, so stale copies systematically overrate recent films.
  //
  // Every source inside it is opt-in, so a scheduled run on an instance that has
  // enabled none does nothing and says so, rather than failing.
  {
    name: 'refresh-ratings',
    description:
      'Refresh ratings that change over time, from sources that publish current numbers. IMDb ships its own daily dataset — one 8 MB download covers the whole library with no API key and no quota. Sources are opt-in in Settings > Integrations > Ratings Refresh.',
    cron: '30 2 * * *', // Daily, ahead of the recommendation run
  },
  // === MDBList Enrichment Job ===
  {
    name: 'enrich-mdblist',
    description:
      'Enrich with MDBList (Letterboxd scores, MDBList scores, streaming providers, keywords)',
    cron: '0 7 * * *', // Daily at 7 AM
  },
  // === Database Backup Job ===
  {
    name: 'backup-database',
    description: 'Create a full database backup',
    cron: '0 2 * * *', // Daily at 2 AM
  },
  // === Auth Cleanup Job ===
  {
    name: 'cleanup-auth-state',
    description: 'Delete expired/idle sessions and stale failed-login counters',
    cron: '30 3 * * *', // Daily at 3:30 AM
  },
  // === AI Pricing Cache Job ===
  {
    name: 'refresh-ai-pricing',
    description: 'Refresh LLM pricing data from Helicone API',
    cron: '0 0 * * 0', // Weekly on Sunday at midnight
  },
  // === Discovery Suggestions Job ===
  {
    name: 'generate-discovery-suggestions',
    description: 'Generate AI-powered suggestions for content not in your library',
    cron: '0 6 * * *', // Daily at 6 AM
  },
  {
    name: 'reconcile-discovery-requests',
    description:
      'Update Discovery request statuses from Seerr, so declined titles can be suggested again',
    cron: '30 4 * * *', // Daily at 4:30 AM, ahead of the suggestions run
  },
  // === Library gap analysis (TMDB collections vs movies table) ===
  {
    name: 'refresh-library-gaps',
    description:
      'Compare TMDB movie collections to your library and store missing titles (does not request via Seerr)',
    cron: null,
  },
  {
    name: 'refresh-series-gaps',
    description:
      'Compare the seasons TMDb says have aired to the episodes in your library and store the gaps (does not request via Seerr)',
    cron: null,
  },
]
