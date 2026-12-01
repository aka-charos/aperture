import { queryOne } from '../lib/db.js'
import { generateChannelRecommendations } from './recommendations.js'
import { gatherWebExpansion, getChannelWebSearchSources } from './webExpand.js'
import {
  assembleChannelList,
  generatedCount,
  resolveListSize,
  webShareOf,
  type ListSize,
} from './listSize.js'
import type { ChannelRecommendation, ChannelUpdateOptions } from './types.js'

/**
 * What happened to the web search on one build: the channel's switch was off, no source is
 * configured, the channel has no seeds to search for, or it searched (whether or not anything
 * resolved).
 */
export type ChannelWebSearchOutcome = 'off' | 'unavailable' | 'noSeeds' | 'searched'

export interface ChannelBuild {
  items: ChannelRecommendation[]
  listSize: ListSize
  /** Generated titles in `items` (seeds not counted): what the range is measured against. */
  generated: number
  /** Web picks that made the list. */
  fromWeb: number
  webSearch: ChannelWebSearchOutcome
}

/**
 * Compute the item list a channel would write, without touching the media server, with what the
 * preview needs to explain it.
 *
 * Order: the owner's included seeds (outside the range), then web picks (a search named them as
 * like the seeds), then embedding picks filling up to the channel's maximum (`listSize.ts`).
 *
 * The single source of truth for "what goes in this playlist/collection": both writers call it,
 * and so does the preview endpoint, so what a user approves in the preview dialog is produced by
 * exactly the same code path that would have run on a blind generate.
 */
export async function buildChannelPlan(
  channelId: string,
  opts: ChannelUpdateOptions = {}
): Promise<ChannelBuild> {
  const row = await queryOne<{
    web_expand: boolean | null
    min_items: number | null
    max_items: number | null
  }>('SELECT web_expand, min_items, max_items FROM channels WHERE id = $1', [channelId])
  if (!row) throw new Error(`Channel not found: ${channelId}`)

  const listSize = resolveListSize(row.min_items, row.max_items)

  // Absent ≠ false: a row from before the switch searched on every manual generate.
  let webSearch: ChannelWebSearchOutcome = 'off'
  let web: ChannelRecommendation[] = []
  if (opts.webExpand && row.web_expand !== false) {
    const sources = await getChannelWebSearchSources()
    if (sources.google || sources.fastcrw) {
      const expansion = await gatherWebExpansion(channelId, [], listSize.max)
      webSearch = expansion.outcome
      web = expansion.items
    } else {
      webSearch = 'unavailable'
    }
  }

  // Embedding picks fill what the web's share leaves (`webShareOf`): web picks past the share
  // only fill in when the library runs short, so they never cost the list its embedding picks.
  const generated = await generateChannelRecommendations(channelId, {
    limit: listSize.max - Math.min(web.length, webShareOf(listSize.max)),
    excludeIds: web.map((item) => item.itemId),
  })

  const items = assembleChannelList({
    seeds: generated.filter((item) => item.isSeed),
    web,
    library: generated.filter((item) => !item.isSeed),
    max: listSize.max,
  })

  return {
    items,
    listSize,
    generated: generatedCount(items),
    fromWeb: items.filter((item) => item.fromWeb && !item.isSeed).length,
    webSearch,
  }
}

/** The item list alone, for the two writers. */
export async function buildChannelItems(
  channelId: string,
  opts: ChannelUpdateOptions = {}
): Promise<ChannelRecommendation[]> {
  return (await buildChannelPlan(channelId, opts)).items
}
