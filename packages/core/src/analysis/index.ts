/**
 * Per-title analysis: how a film or show was made, what its makers were
 * attempting, where it sits, what critics argue about.
 *
 * Title-scoped, never user-scoped — nothing in it depends on who is reading, so
 * it is generated once, cached forever, and shared by every user. That is what
 * separates it from a recommendation explanation, which is about (user x title)
 * and is rewritten whenever the recommender runs. The two must never be merged,
 * but they are fenced alike: both may use only the material handed to them, one
 * because it writes from pipeline output and this one because its sources are
 * retrieved and pasted into the prompt.
 *
 * Retrieval is a self-hosted fastCRW service (`lib/crw.ts`), and the writing
 * model is whatever the `titleAnalysis` role points at — typically a local one.
 * Neither half spends a metered quota, which is what makes walking a whole
 * library possible at all.
 */
export {
  ANALYSIS_BEGIN_MARKER,
  ANALYSIS_MAP_MARKER,
  ANALYSIS_PROMPT_VERSION,
  ANALYSIS_STALE_BELOW,
  BENCH_PROMPT_VARIANTS,
  BENCH_PROMPT_VERSIONS,
  DRAFT_PROMPT_VERSION,
  buildAnalysisPrompt,
  buildAnalysisQuery,
  RETRIEVAL_TERM,
  parseAnalysisResponse,
  libraryVariantFor,
  promptChoiceKey,
  promptChoiceLabel,
  questionIdsFor,
  resolveBenchPromptChoices,
  variantFor,
  type AnalysisQuestionId,
  type AnalysisSource,
  type AnalysisSubject,
  type ReceptionContext,
  type SourceGrade,
  type ParsedAnalysis,
  type PromptChoice,
  type PromptVariant,
} from './prompt.js'

export {
  parseParagraphMap,
  selectMappedParagraphs,
  splitAnalysisParagraphs,
  type ParagraphMap,
  type ParagraphMapContext,
  type ParagraphMapEntry,
} from './paragraphMap.js'

export {
  buildAnalysisSegments,
  type AnalysisSegment,
} from './segments.js'

// The people an analysis names, linked to their pages: decided in
// personLinks.ts (pure), read for one viewer in personLinksLoad.ts.
export {
  linkAnalysisPeople,
  linkSections,
  analysisPeople,
  type PersonLink,
  type PersonLinkContext,
  type SectionPeople,
  type LinkedSections,
} from './personLinks.js'
export {
  linkAnalysisSegments,
  loadAnalysisTitlePeople,
  analysisLinkedPeople,
  type AnalysisLinkedPeople,
  type AnalysisTitlePeople,
  type LinkedAnalysis,
  type LinkedAnalysisSegment,
} from './personLinksLoad.js'

// The works and people an analysis names, read once per analysis by a model
// (mentionsJob.ts, job `link-analysis-mentions`), resolved by code
// (workResolution.ts, pure) and laid as links per read (mentionLinks.ts, pure;
// mentionsLoad.ts applies the viewer's scope). F-213.
export {
  attachLinks,
  layMentionLinks,
  type AnalysisLink,
  type StripItem,
  type VisibleMention,
} from './mentionLinks.js'
export { loadAnalysisMentions } from './mentionsLoad.js'
export {
  linkAnalysisMentions,
  refreshStoredMentions,
  DEFAULT_MAX_MENTION_TITLES_PER_RUN,
  type MentionsJobOptions,
  type MentionsJobResult,
} from './mentionsJob.js'
export { mentionsRoleLabel, type MentionsRole } from './mentionsWriterRules.js'
export { EXTRACTION_PROMPT_VERSION } from './mentionExtraction.js'
export type { MentionTarget, ResolvedMention } from './workResolution.js'

export {
  startComparison,
  replayComparison,
  getComparisonRun,
  listComparisonRuns,
  deleteComparisonRun,
  cancelComparison,
  isComparisonRunning,
  MAX_COMPARISON_MODELS,
  startManualComparison,
  exportManualComparison,
  importManualComparison,
  MANUAL_PROVIDER,
  MANUAL_AWAITING,
  MAX_MANUAL_LABELS,
  type ComparisonModelRequest,
  type ComparisonRunSummary,
  type ComparisonRunView,
  type StartComparisonOptions,
  type StartManualComparisonOptions,
  type ManualImportSummary,
  type ManualExportLine,
} from './compare.js'

export {
  startOffsiteBatch,
  stopOffsiteBatch,
  listOffsiteBatches,
  getOffsiteBatch,
  exportOffsiteBatch,
  closeOffsiteBatch,
  deleteOffsiteBatch,
  importOffsiteResults,
  OFFSITE_BATCH_DEFAULT_SIZE,
  OFFSITE_BATCH_MAX_SIZE,
  OFFSITE_RESERVATION_DAYS,
  type OffsiteBatchSummary,
  type OffsiteBatchView,
  type OffsiteBatchItem,
  type OffsiteImportSummary,
} from './offsite.js'

export { OFFSITE_FORMAT, type OffsiteImportOutcome } from './offsiteFormat.js'

export { OFFSITE_RUNNER_FILE_NAME, OFFSITE_RUNNER_SCRIPT } from './offsiteRunner.js'

export {
  renderComparisonReport,
  type ComparisonEntry,
  type ComparisonReport,
  type ComparisonSource,
} from './comparisonReport.js'


export {
  decideAnalysisFloor,
  sourcesTooThin,
  isListingDomain,
  MIN_ANALYSIS_CHARS,
  MIN_GROUNDING_CHUNKS,
  MIN_SUBSTANTIVE_SOURCES,
  MIN_SUBSTANTIVE_SOURCE_CHARS,
  type DeclineReason,
  type FloorDecision,
  type FloorInput,
  type RetrievalEvidence,
  type RetrievedSource,
} from './sourceFloor.js'

export {
  getRetrievalMode,
  setRetrievalMode,
  isRetrievalMode,
  checkModeReadiness,
  DEFAULT_RETRIEVAL_MODE,
  type RetrievalMode,
  type ModeReadiness,
} from './mode.js'

export { budgetSources, type BudgetOptions } from './budget.js'

// The optional decision-model weeding of retrieval. The two constants are
// exported for the settings route, which ships them to the card as DECIDED
// values (`SOURCE_FILTER_FACTS`) so its copy can state what the filter
// guarantees without the bundle importing core. They were exported here before
// anything read them, under a comment claiming the card stated both — which it
// did not; an export with no consumer and a comment describing one is how a
// constant drifts out of the copy that quotes it.
export type { JudgedSourceReport } from './comparisonReport.js'

export { readJudgedSourceReport } from './comparisonReport.js'

export {
  MIN_SOURCES_AFTER_JUDGMENT,
  MIN_SUBSTANTIVE_AFTER_JUDGMENT,
  SOURCE_DROP_AT_OR_BELOW,
  type SourceJudgmentOutcome,
} from './sourceJudgment.js'
export {
  filterSourcesByJudgment,
  getSourceWeedingStatus,
  testSourceFilter,
  type SourceFilterResult,
  type SourceFilterTestResult,
} from './judgeSources.js'

export {
  GROUNDING_QUESTIONS,
  GROUNDING_SEGMENT_CHARS,
  formatAnalysisGrounding,
  loadAnalysisGrounding,
  selectAnalysisGrounding,
  type AnalysisGroundingPart,
} from './grounding.js'

export {
  analysisJoinSql,
  analysisPriorityOrderSql,
  isAnalysisStale,
  needsAnalysisSql,
  pendingAnalysisFromSql,
  type AnalysisSqlAliases,
} from './pending.js'

export { getAnalysisPromptVariant } from './promptSetting.js'

export {
  analyseTitle,
  getStoredAnalysis,
  AnalysisCancelledError,
  NamesakeSourcesError,
  type StoredAnalysis,
  type AnalyseTitleOptions,
} from './generate.js'

export {
  countPendingAnalysis,
  loadAnalysisSubject,
  selectPendingTitles,
  type PendingTitle,
} from './titles.js'

export {
  generateTitleAnalyses,
  getAnalysisStatus,
  DEFAULT_MAX_TITLES_PER_RUN,
  type AnalysisJobOptions,
  type AnalysisJobResult,
} from './job.js'

export {
  DEFAULT_CURATED_SITES,
  MAX_CURATED_SITES,
  sanitizeCuratedSites,
} from './curatedSearch.js'
