/**
 * The model `link-analysis-mentions` reads with: the Analysis links role, or
 * Text Generation borrowed while that role is unset, so an install that never
 * fills the card in keeps its links.
 *
 * Reasoning is `analysisLinksEffort`: the role's own effort when the operator
 * chose one, else the weakest the model offers. A borrowed Text Generation
 * model gets the weakest too, never that role's setting, which is chosen for
 * explanations (F-213).
 */
import type { JSONValue, LanguageModel } from 'ai'
import { createChildLogger } from '../lib/logger.js'
import {
  getAnalysisLinksModelInstance,
  getFunctionConfig,
  getReasoningProviderOptionsFor,
  getSupportedReasoningEfforts,
  getTextGenerationModelInstance,
} from '../lib/ai-provider.js'
import { analysisLinksEffort, resolveReasoningEffort } from '../lib/reasoningEffort.js'

const logger = createChildLogger('analysis-mentions-writer')

export interface MentionsWriter {
  /** Which role answered: its own, or Text Generation borrowed. */
  role: 'analysisLinks' | 'textGeneration'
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
  const own = await getFunctionConfig('analysisLinks')
  const role: MentionsWriter['role'] = own ? 'analysisLinks' : 'textGeneration'
  const config = own ?? (await getFunctionConfig('textGeneration'))
  if (!config) throw new Error(MENTIONS_WRITER_NOT_CONFIGURED)

  const model = own
    ? await getAnalysisLinksModelInstance()
    : await getTextGenerationModelInstance()
  if (!model) throw new Error(MENTIONS_WRITER_NOT_CONFIGURED)

  // The effort is a saving, never a precondition: a catalogue that will not
  // answer leaves the call to the provider's default rather than failing it.
  let effort: string | undefined
  let providerOptions: MentionsWriter['providerOptions']
  try {
    const offered = await getSupportedReasoningEfforts(config.provider, config.model, role)
    effort = analysisLinksEffort(own ? resolveReasoningEffort(own) : undefined, offered)
    providerOptions = await getReasoningProviderOptionsFor(config.provider, config.model, role, effort)
  } catch (err) {
    logger.warn(
      { err, provider: config.provider, model: config.model },
      'Could not resolve a reasoning effort for analysis links; sending none'
    )
  }

  return {
    role,
    provider: config.provider,
    modelId: config.model,
    model,
    ...(providerOptions && effort ? { effort, providerOptions } : {}),
  }
}
