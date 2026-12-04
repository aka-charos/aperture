import { createChildLogger } from '../lib/logger.js'
import { generateChannelRecommendations, loadChannelContext } from './recommendations.js'
import { gatherWebExpansion, getChannelWebSearchSources } from './webExpand.js'
import { assembleChannelList, generatedCount, resolveListSize, type ListSize } from './listSize.js'
import { sharedThemeKeywords } from './theme.js'
import type { ChannelRecommendation, ChannelUpdateOptions } from './types.js'

const logger = createChildLogger('channels')

/**
 * What happened to the web search on one build: the channel's switch was off, no source is
 * configured, the channel has nothing to search from (no description, preferences or seeds),
 * or it searched (whether or not anything resolved).
 */
export type ChannelWebSearchOutcome = 'off' | 'unavailable' | 'noBrief' | 'searched'

export interface ChannelBuild {
  items: ChannelRecommendation[]
  listSize: ListSize
  /** Generated titles in `items` (seeds not counted): what the range is measured against. */
  generated: number
  /** Web picks that made the list. */
  fromWeb: number
  webSearch: ChannelWebSearchOutcome
  /** The web searches that ran, for the preview to show. */
  webQueries: string[]
  /** The tags library picks were kept to (`theme.ts`); empty = no theme, no limit. */
  themeKeywords: string[]
}

/**
 * Compute the item list a channel would write, without touching the media server, with what the
 * preview needs to explain it.
 *
 * Order: the owner's included seeds (outside the range), then web picks (searches written from
 * what the list is for), then embedding picks filling up to the channel's maximum, kept to the
 * seeds' shared theme when they have one (`listSize.ts`, `theme.ts`).
 *
 * The single source of truth for "what goes in this playlist/collection": both writers call it,
 * and so does the preview endpoint, so what a user approves in the preview dialog is produced by
 * exactly the same code path that would have run on a blind generate.
 */
export async function buildChannelPlan(
  channelId: string,
  opts: ChannelUpdateOptions = {}
): Promise<ChannelBuild> {
  // One read of the channel, its seeds, the owner's watched titles and scope, for every step.
  const context = await loadChannelContext(channelId)
  const row = context.channel

  const listSize = resolveListSize(row.min_items, row.max_items)
  // The seeds' shared theme (`theme.ts`), from the seeds of the media the channel holds.
  const themeKeywords = sharedThemeKeywords(context.seeds.map((seed) => seed.keywords))

  // Absent ≠ false: a row from before the switch searched on every manual generate.
  let webSearch: ChannelWebSearchOutcome = 'off'
  let webQueries: string[] = []
  let web: ChannelRecommendation[] = []
  if (opts.webExpand && row.web_expand !== false) {
    const sources = await getChannelWebSearchSources()
    if (sources.google || sources.fastcrw) {
      const expansion = await gatherWebExpansion(context, [], listSize.max, sources)
      webSearch = expansion.outcome
      webQueries = expansion.queries
      web = expansion.items
    } else {
      webSearch = 'unavailable'
    }
  }

  // Embedding picks only fill what the web left.
  const generated = await generateChannelRecommendations(channelId, {
    limit: listSize.max - Math.min(web.length, listSize.max),
    excludeIds: web.map((item) => item.itemId),
    requireKeywords: themeKeywords,
    context,
  })

  const items = assembleChannelList({
    seeds: generated.filter((item) => item.isSeed),
    web,
    library: generated.filter((item) => !item.isSeed),
    max: listSize.max,
  })

  // Every pick and where it came from: a preview is never stored, so this is the only record
  // of what one proposed.
  logger.info(
    {
      channelId,
      listSize,
      webSearch,
      webQueries,
      themeKeywords,
      picks: items.map((item) => ({
        title: item.year ? `${item.title} (${item.year})` : item.title,
        source: item.isSeed ? 'seed' : item.fromWeb ? 'web' : 'library',
      })),
    },
    'Channel list built'
  )

  return {
    items,
    listSize,
    generated: generatedCount(items),
    fromWeb: items.filter((item) => item.fromWeb && !item.isSeed).length,
    webSearch,
    webQueries,
    themeKeywords,
  }
}

/** The item list alone, for the two writers. */
export async function buildChannelItems(
  channelId: string,
  opts: ChannelUpdateOptions = {}
): Promise<ChannelRecommendation[]> {
  return (await buildChannelPlan(channelId, opts)).items
}
