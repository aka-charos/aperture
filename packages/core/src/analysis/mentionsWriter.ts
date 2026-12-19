/**
 * The model `link-analysis-mentions` reads with: the Analysis links role, or
 * Text Generation borrowed while that role is unset, so an install that never
 * fills the card in keeps its links (`chooseMentionsModel`, pure).
 *
 * Reasoning is `analysisLinksEffort`: the role's own effort when the operator
 * chose one the model offers, else the weakest the model offers. A borrowed
 * Text Generation model gets the weakest too, never that role's setting, which
 * is chosen for explanations (F-215).
 */
import type { JSONValue, LanguageModel } from 'ai'
import { createChildLogger } from '../lib/logger.js'
import { getFunctionConfig, getRoleLanguageModel } from '../lib/ai-provider.js'
import { analysisLinksEffort } from '../lib/reasoningEffort.js'
import { isOpenRouterCatalogReadable } from '../lib/openrouter-capabilities.js'
import { resolveWriterReasoning } from '../lib/shortText.js'
import {
  THINKING_UNKNOWN,
  chooseMentionsModel,
  thinkingIsUnknown,
  type MentionsRole,
} from './mentionsWriterRules.js'

const logger = createChildLogger('analysis-mentions-writer')

export interface MentionsWriter {
  /** Which role answered: its own, or Text Generation borrowed. */
  role: MentionsRole
  provider: string
  modelId: string
  model: LanguageModel
  /** The effort sent, for logs. Absent when nothing was sent. */
  effort?: string
  providerOptions?: Record<string, Record<string, JSONValue>>
}

export const MENTIONS_WRITER_NOT_CONFIGURED =
  'Neither the Analysis links role nor Text Generation is configured. Configure one in Admin > AI.'

export async function getMentionsWriter(): Promise<MentionsWriter> {
  const choice = chooseMentionsModel(
    await getFunctionConfig('analysisLinks'),
    await getFunctionConfig('textGeneration')
  )
  if (!choice) throw new Error(MENTIONS_WRITER_NOT_CONFIGURED)
  const { role, config, configuredEffort } = choice

  const model = await getRoleLanguageModel(config, role)
  const reasoning = await resolveWriterReasoning(
    config,
    role,
    (offered) => {
      const effort = analysisLinksEffort(configuredEffort, offered)
      if (configuredEffort && effort !== configuredEffort) {
        logger.warn(
          { provider: config.provider, model: config.model, configuredEffort, sent: effort, offered },
          'Analysis links: the saved reasoning effort is not offered by this model; sending the weakest it offers'
        )
      }
      return effort
    },
    'analysis links'
  )
  if (
    !reasoning.effort &&
    thinkingIsUnknown({
      provider: config.provider,
      effort: reasoning.effort,
      catalogReadable: await isOpenRouterCatalogReadable(),
    })
  ) {
    throw new Error(THINKING_UNKNOWN)
  }

  return { role, provider: config.provider, modelId: config.model, model, ...reasoning }
}
