// Re-export types
export type {
  Channel,
  ChannelRecommendation,
  ChannelMediaType,
  ChannelUpdateOptions,
} from './types.js'

// Re-export the shared item builder (what a channel would write, without writing it)
export {
  buildChannelItems,
  buildChannelPlan,
  type ChannelBuild,
  type ChannelWebSearchOutcome,
} from './build.js'

// List size range (pure) and which web sources a generate can use
export {
  DEFAULT_MIN_ITEMS,
  DEFAULT_MAX_ITEMS,
  MAX_LIST_ITEMS,
  resolveListSize,
  listSizeProblem,
  assembleChannelList,
  type ListSize,
  type ListSizeProblem,
} from './listSize.js'
export {
  getChannelWebSearchSources,
  CHANNEL_CRW_BUDGET_MS,
  type ChannelWebSearchSources,
} from './webExpand.js'
export { CHANNEL_WEB_QUERIES, parseSearchQueries, fallbackSearchQueries } from './webQueries.js'
export { sharedThemeKeywords } from './theme.js'

// Re-export utilities
export { weightedRandomSample } from './utils.js'

// Re-export recommendation functions
export { generateChannelRecommendations, parseChannelMediaTypes } from './recommendations.js'

// Re-export playlist functions
export {
  updateChannelPlaylist,
  createSharedPlaylist,
  processAllChannels,
} from './playlists.js'

// Re-export collection functions
export { updateChannelCollection, deleteChannelCollection } from './collections.js'

// Re-export the metadata-only description push (edit + save, without a regenerate)
export { syncChannelDescription } from './describe.js'

// Re-export the preview rationale writer
export {
  generateChannelPickReasons,
  type ChannelPickReasonInput,
} from './reasons.js'

// Re-export STRM functions
export { writeChannelStrm } from './strm.js'

// Re-export AI functions
export {
  generateAIPreferences,
  generateAIPlaylistName,
  generateAIPlaylistDescription,
} from './ai.js'
