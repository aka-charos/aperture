/**
 * Which role `link-analysis-mentions` reads with, and whose effort setting
 * counts. Pure; the writer that applies it is `./mentionsWriter.ts` (F-215).
 */
import { resolveReasoningEffort } from '../lib/reasoningEffort.js'

export type MentionsRole = 'analysisLinks' | 'textGeneration'

export interface MentionsModelChoice<C> {
  role: MentionsRole
  config: C
  /**
   * The effort the operator chose for THIS job, or undefined. Only the
   * Analysis links role's own setting: a borrowed Text Generation config's
   * effort is chosen for explanations and must never reach this job.
   */
  configuredEffort: string | undefined
}

/** The role's own config when set, else Text Generation borrowed, else null. */
export function chooseMentionsModel<C extends { reasoningEffort?: string }>(
  own: C | null | undefined,
  textGeneration: C | null | undefined
): MentionsModelChoice<C> | null {
  if (own) return { role: 'analysisLinks', config: own, configuredEffort: resolveReasoningEffort(own) }
  if (textGeneration) return { role: 'textGeneration', config: textGeneration, configuredEffort: undefined }
  return null
}

/** Where to look when five reads in a row fail. */
export function mentionsRoleLabel(role: MentionsRole): string {
  return role === 'analysisLinks'
    ? 'the Analysis links role'
    : 'the Text Generation role, which the job borrows while Analysis links is unset'
}
