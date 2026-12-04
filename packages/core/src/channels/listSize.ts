/**
 * How many titles a playlist or collection holds, and in what order its parts are put together.
 *
 * Pure: no database, no model. The generator (`build.ts`), the routes that save a channel and
 * the preview all read the range through these functions, so a stored value is interpreted one
 * way everywhere.
 *
 * The range counts generated titles only. Seeds the owner asked to include sit on top of it, as
 * they always have: the owner named those titles, so they never cost the list a pick.
 */
import type { ChannelRecommendation } from './types.js'

/**
 * Defaults for a channel that never set a range. Before the range existed a generate wrote 20
 * embedding picks plus up to 20 web picks, so 20–40 keeps every existing channel where it was.
 */
export const DEFAULT_MIN_ITEMS = 20
export const DEFAULT_MAX_ITEMS = 40
/** Largest list a channel may ask for. Bounds the candidate pool (3x this) and the preview. */
export const MAX_LIST_ITEMS = 200

export interface ListSize {
  min: number
  max: number
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_LIST_ITEMS
}

/**
 * The range a stored row means. NULL (or anything unusable) reads as the default for that end;
 * a stored minimum above the resolved maximum lifts the maximum to it, so the list is never
 * asked to be smaller than its own floor.
 */
export function resolveListSize(min: unknown, max: unknown): ListSize {
  const lo = isCount(min) ? min : DEFAULT_MIN_ITEMS
  const hi = isCount(max) ? max : DEFAULT_MAX_ITEMS
  return { min: lo, max: Math.max(lo, hi) }
}

/** Why a range cannot be saved: a code the dialog words, and the API's own sentence. */
export interface ListSizeProblem {
  code: 'range' | 'order'
  message: string
}

/**
 * Why a range sent to the API cannot be saved, or null when it can. `null` for either end means
 * "use the default"; `undefined` means "not sent" and is judged against what is stored. Never
 * clamps: an out-of-range number is refused, not quietly changed.
 */
export function listSizeProblem(
  min: unknown,
  max: unknown,
  stored: { min: number | null; max: number | null } = { min: null, max: null }
): ListSizeProblem | null {
  for (const [label, value] of [
    ['minItems', min],
    ['maxItems', max],
  ] as const) {
    if (value === null || value === undefined) continue
    if (!isCount(value)) {
      return { code: 'range', message: `${label} must be a whole number from 1 to ${MAX_LIST_ITEMS}` }
    }
  }
  const effective = resolveListSize(
    min === undefined ? stored.min : min,
    max === undefined ? stored.max : max
  )
  const explicitMax = max === undefined ? stored.max : max
  if (typeof explicitMax === 'number' && effective.min > explicitMax) {
    return { code: 'order', message: 'minItems cannot be larger than maxItems' }
  }
  return null
}

/**
 * Put a generated list together: seeds first (not counted), then web picks, then embedding
 * picks, each title once, generated titles cut at `max`. With web search on, the web does the
 * finding (searches written from what the list is for); embedding nearness only fills what the
 * web left, so web picks are never capped below the maximum.
 */
export function assembleChannelList(parts: {
  seeds: ChannelRecommendation[]
  web: ChannelRecommendation[]
  library: ChannelRecommendation[]
  max: number
}): ChannelRecommendation[] {
  const seen = new Set<string>()
  const out: ChannelRecommendation[] = []
  for (const seed of parts.seeds) {
    if (seen.has(seed.itemId)) continue
    seen.add(seed.itemId)
    out.push(seed)
  }
  let generated = 0
  for (const pick of [...parts.web, ...parts.library]) {
    if (generated >= parts.max) break
    if (seen.has(pick.itemId)) continue
    seen.add(pick.itemId)
    out.push(pick)
    generated++
  }
  return out
}

/** Generated titles in a list (seeds excluded): what the range is measured against. */
export function generatedCount(items: ChannelRecommendation[]): number {
  return items.filter((item) => !item.isSeed).length
}
