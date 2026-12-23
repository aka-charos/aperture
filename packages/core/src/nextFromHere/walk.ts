/**
 * "Take me somewhere": a walk that follows Next from here's own choices. From
 * the start it steps to the best suggestion, then to the best suggestion from
 * there, and so on, so every step carries the reasons the list would give —
 * where Trails' walk drew among the strongest links at random and read as
 * random. Two rules keep it a walk rather than one person's filmography: it
 * never returns to a title already on the trail, and it does not follow the
 * same person or franchise twice while another suggestion is on offer.
 *
 * Pure apart from the callback that scores a title's suggestions (it reads
 * the embedding); pinned by nextFromHere.test.ts.
 */

import type { Candidate } from './taste.js'

export interface WalkStepChoice {
  from: number
  to: Candidate
}

/**
 * The suggestion to step to: the best one not on the trail that shares nobody
 * already followed, else the best one not on the trail. Every shared credit
 * counts, not only the strongest: parts of one series usually share a lead
 * too, and the lead alone let a walk run through the whole series (F-226).
 */
export function chooseWalkStep(
  candidates: readonly Candidate[],
  visited: ReadonlySet<number>,
  followed: ReadonlySet<number>
): Candidate | null {
  let fallback: Candidate | null = null
  for (const candidate of candidates) {
    if (visited.has(candidate.title)) continue
    if (!candidate.sharedEntities.some((entity) => followed.has(entity))) return candidate
    fallback ??= candidate
  }
  return fallback
}

/**
 * Up to `steps` steps from `start`. `shouldStop` is asked before each step
 * after the first, so a walk past its time budget returns what it has rather
 * than nothing.
 */
export async function walkSteps(
  start: number,
  steps: number,
  candidatesFrom: (title: number, visited: ReadonlySet<number>) => Promise<readonly Candidate[]>,
  visitedBefore: Iterable<number> = [],
  shouldStop: () => boolean = () => false
): Promise<WalkStepChoice[]> {
  const visited = new Set<number>([start, ...visitedBefore])
  const followed = new Set<number>()
  const walked: WalkStepChoice[] = []
  let current = start
  while (walked.length < steps) {
    if (walked.length > 0 && shouldStop()) break
    const next = chooseWalkStep(await candidatesFrom(current, visited), visited, followed)
    if (!next) break
    walked.push({ from: current, to: next })
    visited.add(next.title)
    for (const entity of next.sharedEntities) followed.add(entity)
    current = next.title
  }
  return walked
}
