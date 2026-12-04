/**
 * The job chains this process is moving along, by chain id.
 *
 * Its own module, beside state.ts's job slots, so readers that only ask "is
 * this chain running" (the after-restore repair, the list route) do not load
 * the runner and with it the whole job executor.
 */

import type { JobChainRun } from '@aperture/core/jobs'

export interface LiveChain {
  run: JobChainRun
  stopRequested: boolean
  /** Index of the step being worked, or null between steps. */
  current: number | null
  /** Ends the current pause early (Stop). */
  wake: () => void
  /** Cancels the run the chain started for the current step; unset otherwise (drive.ts). */
  onStop?: () => void
}

/** A chain runs once at a time. */
export const liveChains = new Map<string, LiveChain>()
/** Chains between the start request and their row, so two starts cannot both pass. */
export const startingChains = new Set<string>()

/** The run this process is moving for a chain, or null. */
export function liveChainRun(chainId: string): JobChainRun | null {
  return liveChains.get(chainId)?.run ?? null
}

/** Ids of the runs this process is moving, so boot and restore never close them. */
export function liveChainRunIds(): string[] {
  return [...liveChains.values()].map((live) => live.run.id)
}

export function isChainRunning(chainId: string): boolean {
  return liveChains.has(chainId) || startingChains.has(chainId)
}
