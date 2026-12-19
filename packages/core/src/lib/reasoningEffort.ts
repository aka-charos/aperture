/**
 * How hard a model is asked to think, for the roles that pay for thinking twice.
 *
 * WHY THIS EXISTS. A reasoning model bills its scratchpad from the SAME output
 * allowance as the prose it finally writes, so on a batch role the budget is
 * spent silently and the visible symptom is a truncation. Measured on the
 * explanations path: reasoning swung between 0 and 2,283 tokens against a 3,000
 * ceiling, which is why `explanationBatchSettings` now hands large-context
 * models 16,000 — headroom bought to survive a scratchpad nobody asked for. The
 * title-analysis writer hit the identical failure and answers it the same way,
 * with `analysisMaxOutputTokens` defaulting to 8,000. Raising the ceiling treats
 * the symptom; capping the scratchpad treats the cause.
 *
 * THE VOCABULARY IS DATA, NOT A TYPE. This module shipped once with a fixed
 * `minimal | low | medium | high` union and that was wrong in three directions
 * at once. Measured against OpenRouter's live catalog (418 models): 124 models
 * do not reason at all; 140 reason but expose no effort parameter (deepseek-r1
 * among them); the 147 that do draw on **21 distinct vocabularies** built from
 * seven words, and no model offers all seven. Anthropic's take `max` and reject
 * `minimal`. OpenAI's take `xhigh` and `none`. Google's take `minimal` and
 * neither of the others. So a union offers words the model rejects, hides words
 * it accepts, and cannot grow when a vendor adds one.
 *
 * Instead every answer here is derived from what the MODEL declares:
 *
 *   - OpenRouter publishes `reasoning.supported_efforts` per model, refreshed
 *     daily by `openrouter-capabilities.ts`. Live data, exact-id match.
 *   - Native Google declares {@link ReasoningMechanism} `thinkingLevel` per
 *     model in the catalog JSON, and the vocabulary is then fixed by the SDK
 *     (see {@link THINKING_LEVELS}).
 *   - Everything else declares nothing and gets no control. Absent is a
 *     positive fact, exactly as it is for `inputTypeMechanism`.
 *
 * ABSENT MEANS SEND NOTHING. Every role stored before this field existed, and
 * every role whose operator has not chosen, must produce byte-identical
 * requests to what shipped before it — so the resolver returns `undefined`
 * rather than a default effort. That is not timidity: which effort suits a
 * given model is unmeasured here, and this repo does not threshold blind.
 *
 * Pure, so the mapping can be pinned without a provider, a key or a database.
 * The one impure part — asking the catalog what a given OpenRouter model
 * accepts — lives in `ai-provider.ts`, which already owns the cache.
 */

/**
 * HOW an effort instruction reaches a model. Absent means it takes none.
 *
 * `effort` — a provider-level unified parameter (OpenRouter's
 * `reasoning.effort`). Normalising this across a catalog is what OpenRouter is
 * *for*, and the accepted words come from the catalog per model.
 *
 * `thinkingLevel` — Google's `thinkingConfig.thinkingLevel`, which the SDK puts
 * on the wire as `thinking_level`. A **Gemini 3.x** field: Gemini 2.5 uses a
 * different one (`thinkingBudget`, a token count, deliberately not mapped here
 * — turning an effort word into a token count is a number nobody has measured)
 * and 1.5 has no thinking at all. Sending `thinking_level` to either is a 400,
 * which is exactly what a provider-level guard would have shipped for three of
 * the seven models in `google.json`.
 *
 * `reasoningEffort` — a top-level `reasoning_effort` body field, delivered by
 * @ai-sdk/openai-compatible's own provider-options schema (it is a named field
 * there, not passthrough, so the SDK spells it on the wire). Z.AI's GLM-5.x
 * models take it, and unlike the other two mechanisms this one is NOT optional
 * thinking: GLM-5.3 forces deep thinking on — disabling it is documented to
 * return an error — and defaults to the most expensive word it accepts. So
 * absent here does not mean "no scratchpad", it means "the vendor's scratchpad,
 * at max", which is the one case where leaving the setting alone is itself the
 * costly choice.
 */
export type ReasoningMechanism = 'effort' | 'thinkingLevel' | 'reasoningEffort'

/**
 * The provider that owns each mechanism's `providerOptions` namespace.
 *
 * Spelled as a table rather than inferred, because the namespace key MUST be
 * the provider id — the SDK hands `providerOptions.<id>` to that provider and
 * silently ignores every other key, so a mismatch is not an error, it is a
 * setting that saves, displays and does nothing.
 */
const MECHANISM_PROVIDER: Record<ReasoningMechanism, string> = {
  effort: 'openrouter',
  thinkingLevel: 'google',
  reasoningEffort: 'zai',
}

/**
 * The vocabulary for `thinkingLevel`, fixed by `@ai-sdk/google`.
 *
 * Not read from anywhere because there is nowhere to read it from: the SDK
 * validates this field against a zod `enum(['minimal','low','medium','high'])`
 * before the request is built, so an off-list value throws locally rather than
 * reaching Google. That makes this a hard boundary rather than a guess — and it
 * is why the Google path needs no live lookup while the OpenRouter one does.
 */
export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const

export type ThinkingLevel = (typeof THINKING_LEVELS)[number]

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value)
}

/**
 * The vocabulary for `reasoningEffort`, fixed by Z.AI rather than by an SDK.
 *
 * Written here rather than in the catalog JSON for the same reason
 * {@link THINKING_LEVELS} is: it belongs to the mechanism, not to the model, so
 * a new GLM entry inherits it by declaring the mechanism and cannot mistype it.
 * That is also why `supportedEfforts` stays what its own doc says it is —
 * live OpenRouter data, never hand-written in a catalog file.
 *
 * Three words, from the GLM-5.3 migration guide: `low` (light thinking),
 * `high` (enhanced), `max` (deep, and the default when nothing is sent).
 * There is no `none` and no `minimal`: thinking cannot be switched off on
 * these models, so a word promising that would be a setting that saves and
 * then 400s.
 *
 * Unlike the OpenRouter mechanism there is no live catalog to ask, so this is
 * a claim with a shelf life. It fails the safe way — an effort Z.AI drops is
 * refused by the provider and the request keeps the vendor default, rather
 * than a word Z.AI adds being silently unavailable.
 */
export const GLM_REASONING_EFFORTS = ['low', 'high', 'max'] as const

/**
 * Does this Z.AI model id belong to the family that takes a reasoning effort?
 *
 * WHY A PATTERN AND NOT JUST THE CATALOG. Z.AI is a custom-model provider (its
 * catalog moves faster than this repo does), and a custom model gets no
 * `ModelMetadata`, so a hand-added `glm-5.3` — the ordinary way to reach a model
 * newer than `zai.json` — declared no mechanism and was offered no control. That
 * is not the usual "no control" outcome: GLM-5.x forces deep thinking on and
 * defaults to `max`, so the model ran at the most expensive setting it has, on
 * every call, with nothing on screen saying so.
 *
 * THE ASYMMETRY IS INVERTED HERE, which is why inferring is right when
 * {@link ReasoningMechanism}'s docs say absent must mean "send nothing"
 * everywhere else. Guessing that a model takes an effort costs nothing until an
 * operator actually picks one, because an unset effort still sends no field at
 * all; the worst case is a setting that saves and quietly does not apply.
 * Guessing that it does not costs money on every call, forever, silently. And
 * `reasoning_effort` is OpenAI's own field name on a provider that advertises
 * OpenAI SDK compatibility, so an ignored field is the likely failure rather
 * than a 400.
 *
 * SCOPE. The whole GLM-5 line, from the evidence that GLM-5.3 and GLM-5.3-Flash
 * document it and share their text parameters. `(?![0-9])` so a future `glm-50`
 * is not swept in by a prefix match, and the `[1m]` context suffix Z.AI's own
 * tooling appends is matched because it is the same model. GLM-4.x is
 * deliberately excluded: it uses the older `thinking: {type}` switch, does not
 * force thinking on, and so has neither the capability nor the problem.
 */
export function isGlmReasoningModel(modelId: string): boolean {
  return /^glm-5(?![0-9])/i.test(modelId.trim())
}

/**
 * Every effort word seen in the live catalog, weakest first.
 *
 * This is a DISPLAY ORDER and a label key set — never a filter. Nothing is
 * dropped for being absent from it: OpenRouter's field is an open string and a
 * vendor may add a word tomorrow, so an unrecognised value is offered as-is and
 * labelled with its own name. Filtering here would hide a capability the model
 * genuinely has, which is the failure this module was rebuilt to stop making.
 */
export const KNOWN_REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const

/**
 * The effort words an OpenRouter catalogue entry declares, or null for "offer
 * no control".
 *
 * A model that thinks by default, may be told not to (`mandatory: false`) and
 * lists no levels has an on/off switch, and its one word is `none`. Read as
 * "no control", such a model was sent nothing and thought at full length:
 * Ling 3.0 Flash spent whole 8,000-token answers thinking (F-215). A model's
 * own list is kept exactly as written.
 */
export function catalogReasoningEfforts(
  reasoning:
    | { mandatory?: boolean; default_enabled?: boolean; supported_efforts?: unknown }
    | null
    | undefined
): string[] | null {
  if (Array.isArray(reasoning?.supported_efforts)) {
    return reasoning.supported_efforts.filter((e): e is string => typeof e === 'string')
  }
  return reasoning?.mandatory === false && reasoning.default_enabled === true ? ['none'] : null
}

/** The facts a model declares about reasoning. Structurally a `ModelMetadata`. */
export interface ReasoningCapableModel {
  reasoningMechanism?: ReasoningMechanism
  /** Live, per model, for the `effort` mechanism. Ignored for `thinkingLevel`. */
  supportedEfforts?: readonly string[]
}

/**
 * What this model actually accepts. Empty means "offer no control".
 *
 * One function so the offered list, the saved value and the sent field cannot
 * disagree: the settings dropdown, the settings route's validation and the
 * request builder all ask this same question and get the same answer.
 */
export function reasoningEffortsFor(
  model: ReasoningCapableModel | null | undefined
): readonly string[] {
  const mechanism = model?.reasoningMechanism
  if (!mechanism) return []
  // The SDK's enum is the authority here, not the catalog: a `thinkingLevel`
  // model's list is fixed and any wider claim would throw before the wire.
  if (mechanism === 'thinkingLevel') return THINKING_LEVELS
  // Same reasoning, different authority: Z.AI publishes no per-model catalog to
  // read, so the vocabulary is the mechanism's own.
  if (mechanism === 'reasoningEffort') return GLM_REASONING_EFFORTS
  return model?.supportedEfforts ?? []
}

/** Sort a model's own list into the familiar weak→strong order for display. */
export function orderReasoningEfforts(efforts: readonly string[]): readonly string[] {
  const rank = (e: string) => {
    const i = (KNOWN_REASONING_EFFORTS as readonly string[]).indexOf(e)
    // An unrecognised word sorts after every known one rather than being
    // dropped — see KNOWN_REASONING_EFFORTS.
    return i === -1 ? KNOWN_REASONING_EFFORTS.length : i
  }
  return [...efforts].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

/**
 * The weakest reasoning short interactive text may ask for — playlist names,
 * descriptions, preferences and preview notes.
 *
 * Those calls are sent this rather than the role's configured effort, because
 * the role's setting is chosen for batch prose (explanations, the Watcher
 * Identity) and "max" there is what starved them: measured on a production
 * ledger, `deepseek-v4.1-flash` spent all 600 tokens of a name call reasoning
 * in most attempts and every token of every preview-note call. A three-word name
 * needs no deliberation.
 *
 * A FLOOR, not a target of "as little as possible": `none` and `minimal` are
 * skipped even when a model offers them, on the operator's call — some thought
 * is what keeps a name from being the first cliché that fits.
 */
export const SHORT_TEXT_REASONING_FLOOR = 'low'

/**
 * The weakest effort this model offers at or above `floor`, or `undefined` to
 * send nothing.
 *
 * `low` when the model has it; otherwise the next level up the model does have
 * (`medium`, then `high`…), since a model offering only strong levels still
 * thinks less at its weakest one. Never anything below the floor.
 *
 * An unrecognised word is never chosen: this has to RANK, and a word absent from
 * {@link KNOWN_REASONING_EFFORTS} has no rank. That is not the filtering that
 * constant forbids — the word stays offered in the settings picker; it just
 * cannot be called the weakest.
 */
export function weakestEffortAtOrAbove(
  efforts: readonly string[],
  floor: string = SHORT_TEXT_REASONING_FLOOR
): string | undefined {
  const known = KNOWN_REASONING_EFFORTS as readonly string[]
  const floorRank = known.indexOf(floor)
  if (floorRank === -1) return undefined

  let chosen: string | undefined
  let chosenRank = Number.POSITIVE_INFINITY
  for (const effort of efforts) {
    const rank = known.indexOf(effort)
    if (rank === -1 || rank < floorRank || rank >= chosenRank) continue
    chosen = effort
    chosenRank = rank
  }
  return chosen
}

/**
 * The effort stored on a config, trimmed and lower-cased — or `undefined`.
 *
 * Normalisation only. Whether the value is *acceptable* depends on the model
 * and is decided by {@link resolveReasoningOptions}, which has the model's list;
 * deciding it here would need a vocabulary, which is the thing this module no
 * longer has.
 */
export function resolveReasoningEffort(
  config: { reasoningEffort?: string } | null | undefined
): string | undefined {
  const raw = config?.reasoningEffort
  if (typeof raw !== 'string') return undefined
  const normalized = raw.trim().toLowerCase()
  return normalized === '' ? undefined : normalized
}

/**
 * What to put in `providerOptions`, keyed by the provider's own namespace.
 *
 * OpenRouter's `effort` is typed `'high' | 'medium' | 'low'` by
 * `@openrouter/ai-sdk-provider@1.5.4`, which is a stale narrow annotation
 * rather than an enforcement: `doGenerate` spreads `providerOptions.openrouter`
 * verbatim into the request body with no schema in the way (the same mechanism
 * F-038 records for `extraBody` on the embeddings side), so `xhigh`, `max`,
 * `minimal` and `none` all reach the wire. Typed as the open string the wire
 * takes, since narrowing to the annotation would drop words the catalog says
 * the model accepts.
 */
export type ReasoningProviderOptions =
  | { openrouter: { reasoning: { effort: string } } }
  | { google: { thinkingConfig: { thinkingLevel: ThinkingLevel } } }
  // `reasoningEffort` is a named field on @ai-sdk/openai-compatible's provider
  // options, which puts it on the wire as `reasoning_effort`. The namespace is
  // `zai` because that is the `name` the provider instance is created with, and
  // the SDK derives its providerOptions key from exactly that.
  | { zai: { reasoningEffort: string } }

export interface ReasoningDelivery {
  /** Spread into the call's `providerOptions`; absent means send nothing. */
  providerOptions?: ReasoningProviderOptions
  /**
   * Why an effort that WAS asked for is not being sent. `null` when it is being
   * sent, and also when none was asked for — the caller logs only the first,
   * and the two are not the same event.
   *
   * `model` — this model declares no mechanism, so it takes no effort.
   * `provider` — the mechanism belongs to a different provider's namespace.
   * `effort` — the model has a vocabulary and this word is not in it.
   */
  undeliverable: 'model' | 'provider' | 'effort' | null
}

/**
 * The one place an effort becomes a request field.
 *
 * NOTHING IS ROUNDED. An effort the model does not list is reported
 * undeliverable and nothing is sent, leaving the provider's own default. Mapping
 * `minimal` onto `low` for a model that lacks `minimal` would make the settings
 * page and the wire disagree about what was asked for — the same class of fault
 * as an embedding set id naming a mode the vectors were never embedded in — and
 * the silent direction of that error is *cheaper thinking than asked for*, which
 * shows up as quality nobody can trace. Falling back to the default errs toward
 * more thinking, which shows up as cost an operator can see.
 *
 * The model's own list is the authority for BOTH providers, which is what makes
 * this safe to call without knowing which of OpenRouter's 418 models an operator
 * typed in.
 */
export function resolveReasoningOptions(input: {
  provider: string
  model: ReasoningCapableModel | null | undefined
  effort: string | undefined
}): ReasoningDelivery {
  const { provider, model, effort } = input

  if (!effort) return { undeliverable: null }

  const mechanism = model?.reasoningMechanism
  if (!mechanism) return { undeliverable: 'model' }
  if (MECHANISM_PROVIDER[mechanism] !== provider) return { undeliverable: 'provider' }

  const supported = reasoningEffortsFor(model)
  if (!supported.includes(effort)) return { undeliverable: 'effort' }

  if (mechanism === 'thinkingLevel') {
    // Unreachable given the check above, since `reasoningEffortsFor` returns
    // exactly THINKING_LEVELS for this mechanism. Kept because it is what
    // narrows the type, and because the SDK throws rather than ignoring an
    // off-list value — a guard whose absence would be a crash, not a no-op.
    if (!isThinkingLevel(effort)) return { undeliverable: 'effort' }
    return {
      providerOptions: { google: { thinkingConfig: { thinkingLevel: effort } } },
      undeliverable: null,
    }
  }

  if (mechanism === 'reasoningEffort') {
    return {
      providerOptions: { zai: { reasoningEffort: effort } },
      undeliverable: null,
    }
  }

  return {
    providerOptions: { openrouter: { reasoning: { effort } } },
    undeliverable: null,
  }
}

/**
 * The roles that actually READ this, and therefore the only ones allowed to
 * store it.
 *
 * The two writing roles write short structured prose from data already
 * assembled for them — the shape of work needing the least deliberation, and
 * the shape whose failure mode is a truncated answer rather than a slow one.
 * `analysisLinks` only reads, and unlike them its unset effort is not "send
 * nothing" but the weakest the model offers ({@link analysisLinksEffort}).
 * `chat` is deliberately absent: it is interactive, a reader is watching, and
 * thinking is often the point.
 *
 * A role that stored an effort nothing reads would be a setting an operator can
 * see, save and believe in while no request changes — the same fault the
 * mechanism check above refuses one level down.
 */
export const ROLES_WITH_REASONING_EFFORT = ['textGeneration', 'titleAnalysis', 'analysisLinks'] as const

/**
 * The effort the Analysis links role sends: the one the operator chose, else
 * the weakest this model offers — `none` where it has one.
 *
 * A deliberate exception to "unset sends nothing" (F-099), for the same reason
 * short text has its floor: the provider's default is often deep thinking, and
 * finding the names in a paragraph needs none. Measured on DeepSeek V4.1 Flash,
 * `low` still thought about 2,500 tokens per analysis, five times the cost of
 * the answer, and `none` lost no link that mattered.
 *
 * `configured` is the role's OWN setting. When the job borrows Text Generation
 * (the role is unset) pass undefined: that role's effort is chosen for prose.
 * A setting the model does not offer (the model was changed after it was
 * saved) gives the weakest too, never nothing: nothing is the provider's
 * default, often its deepest thinking.
 */
export function analysisLinksEffort(
  configured: string | undefined,
  offered: readonly string[]
): string | undefined {
  if (configured != null && offered.includes(configured)) return configured
  return weakestEffortAtOrAbove(offered, KNOWN_REASONING_EFFORTS[0])
}

export function roleReadsReasoningEffort(fn: string): boolean {
  return (ROLES_WITH_REASONING_EFFORT as readonly string[]).includes(fn)
}
