/**
 * Decide whether the writing model actually answered.
 *
 * THIS MODULE EXISTS BECAUSE A REASONING MODEL SPENT THE WHOLE OUTPUT BUDGET
 * THINKING AND WE STORED THE THOUGHTS. Measured live on the first real pass:
 * the `titleAnalysis` role pointed at `nvidia/nemotron-3.5-lightning:free`,
 * which emits its chain of thought as ordinary content rather than as a
 * separate reasoning part. For *Spring, Summer, Fall, Winter... And Spring* it
 * produced 8,852 characters beginning "Here's a thinking process:", walking
 * through the task and each source in turn, and ran out of tokens mid-sentence
 * in the middle of source [5]. It never wrote a word of the analysis. That text
 * was stored, and the detail page rendered it under "About this Film".
 *
 * Every guard let it through, and the reason each one did is worth keeping:
 *
 *  * `writeFromSources` never looked at `finishReason`, so the direct tell that
 *    the answer was cut off — `'length'` — was returned by the SDK and dropped.
 *  * `parseAnalysisResponse` looked for the closing `SOURCES:` line, did not
 *    find one, and FELL BACK to returning the entire raw string with a null
 *    grade. The contract's own failure signal was computed and then discarded.
 *  * `decideAnalysisFloor` measures whether the text is too SHORT
 *    (`MIN_ANALYSIS_CHARS`). A runaway is invisible to a floor, and 8,852 sails
 *    over 400.
 *
 * This is the `explanationParsing` incident in a second module: there too a
 * reasoning model's thinking was billed from the same ceiling as the prose, and
 * there too the failure produced confident-looking output rather than an error.
 * The lesson did not travel because the two modules share no code — so the
 * checks live here, pure and pinned, rather than inline in `generate.ts`.
 *
 * WHY THESE FAILURES THROW RATHER THAN DECLINE. A decline is stored and
 * permanent (the title is retired until `ANALYSIS_PROMPT_VERSION` moves). "The
 * model did not follow the output contract" is a fact about the MODEL, not
 * about the film — point the role at a model that can and the same title
 * succeeds. Storing it would retire a library over a settings mistake, which is
 * the exact shape of the OMDb-401 and `enrichment_version` incidents. So these
 * leave the row unwritten and the title pending, and the operator gets a loud
 * repeated failure naming the model, which is the thing that actually needs
 * changing.
 */

/** Why a response cannot be read as an answer. */
export type ResponseProblem =
  | { kind: 'truncated' }
  | { kind: 'reasoning_only' }
  | { kind: 'no_begin_marker' }
  | { kind: 'no_contract_line' }
  // Decided in ./structure.ts, which needs the parsed paragraph map and so
  // cannot run here. The union keeps ONE home, because ./generate.ts switches
  // on the kind to choose between retrying, rotating and throwing.
  | { kind: 'runaway'; paragraphs: number }
  | { kind: 'no_sections' }
  | { kind: 'thin_sections'; mapped: number; paragraphs: number }
  | { kind: 'one_section'; questions: number }
  // Decided here, after the structure, by `findDocumentNumberProblem`.
  | { kind: 'document_numbers'; found: string[] }

/**
 * Remove reasoning the model wrapped in explicit tags.
 *
 * DELIBERATELY ONLY THE DELIMITED FORM. Several models emit `<think>…</think>`
 * around their scratchpad, which is unambiguous and safe to cut. A prose
 * preamble ("Here's a thinking process:") is NOT handled here and must not be:
 * guessing where thinking stops and the answer starts is precisely the salvage
 * regex that shipped in `explanationParsing` and produced a worse failure than
 * the one it fixed — sentence fragments stored as finished explanations. The
 * contract check below rejects those instead, which costs a retry and cannot
 * invent an answer.
 *
 * An UNCLOSED opening tag means the model was still thinking when it ran out of
 * room, so everything after it is scratchpad and the result is empty — which
 * `findResponseProblem` reports as `reasoning_only` rather than as an answer.
 */
export function stripReasoningBlocks(raw: string): string {
  return raw
    .replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*$/i, '')
    .trim()
}

/** How much came back on each channel, and the opening of each. */
export interface ResponseShape {
  textChars: number
  reasoningChars: number
  /** The first characters of the content channel. Empty when there were none. */
  textHead: string
  /** The first characters of the reasoning channel, when the provider split it out. */
  reasoningHead?: string
}

/** Enough of a channel to recognise what the model was doing, and no more. */
const HEAD_CHARS = 240

/**
 * Describe what a model actually returned, for a log line about a rejection.
 *
 * THE REASON THIS EXISTS. A live failure looked like this: OpenRouter recorded
 * the call as `status: 200`, `finish_reason: "stop"`, `cancelled: false` -- a
 * completely successful generation -- while Aperture rejected it three times
 * and stored nothing. Both were correct, and the log could not show why,
 * because it recorded that a response was unusable without recording one
 * character of the response. The decisive number was in the provider's own
 * dashboard and nowhere in ours: `native_tokens_reasoning: 10010`.
 *
 * That is the case `reasoningChars` names. The AI SDK surfaces a provider's
 * separated scratchpad as `reasoningText`, distinct from `text`; a model that
 * puts its whole answer there returns an EMPTY content channel, which is
 * indistinguishable from a model that said nothing at all unless both channels
 * are measured. `stripReasoningBlocks` cannot help — it only knows the inline
 * `<think>` form, and this scratchpad never enters the content stream.
 *
 * DIAGNOSTIC ONLY. Nothing here feeds `findResponseProblem`, and the heads are
 * deliberately not searched for a marker or spliced into an answer: recovering
 * prose from a scratchpad by inspection is the salvage-regex mistake this
 * module was written to record. The heads are for a human reading a log, who
 * can then decide whether the model or the setting is at fault.
 */
export function describeResponseShape(input: {
  text: string
  reasoningText?: string
}): ResponseShape {
  const reasoning = input.reasoningText ?? ''
  return {
    textChars: input.text.length,
    reasoningChars: reasoning.length,
    textHead: input.text.slice(0, HEAD_CHARS),
    // Omitted rather than empty when the provider sent no reasoning channel:
    // "this model does not separate its thinking" and "it thought about
    // nothing" are different facts, and only one of them is worth a log field.
    ...(reasoning ? { reasoningHead: reasoning.slice(0, HEAD_CHARS) } : {}),
  }
}

export interface ResponseCheckInput {
  /** The prose, after the opening marker, reasoning tags and SOURCES line. */
  text: string
  /** The parsed closing grade, or null when the model omitted or garbled it. */
  grade: string | null
  /**
   * Whether the opening marker was found.
   *
   * The load-bearing one. Without it the prose may be an analysis or may be a
   * preamble, and nothing downstream can tell the difference — which is the
   * whole reason the marker exists.
   */
  hadBeginMarker: boolean
  /** The SDK's own account of why generation stopped. */
  finishReason?: string
}

/**
 * The response's problem, or null when it can be read as an answer.
 *
 * Ordered by how directly each one names the cause, so the log line an operator
 * reads is about the real fault rather than a downstream symptom.
 */
export function findResponseProblem(input: ResponseCheckInput): ResponseProblem | null {
  // A cut-off answer is incomplete by definition, whatever it happens to
  // contain — including the case where the model got far enough to write a
  // plausible paragraph before running out. Checked first because it is a
  // cause, and the two below are things it produces.
  if (input.finishReason === 'length') return { kind: 'truncated' }

  // Nothing survived the strip: the entire budget went on a scratchpad.
  if (!input.text.trim()) return { kind: 'reasoning_only' }

  // The answer was never opened, so where it starts is unknown. Everything the
  // model wrote might be the analysis or might be preamble, and there is no
  // honest way to choose — so this is a failure rather than a guess.
  if (!input.hadBeginMarker) return { kind: 'no_begin_marker' }

  // The prompt requires the answer to end with a single `SOURCES: <grade>`
  // line. Its absence means the model was not writing to the contract — it was
  // narrating, refusing, or still thinking — and its presence is the one cheap
  // proof that the thing we are about to store forever is the thing we asked
  // for. This alone would have caught the incident above.
  if (!input.grade) return { kind: 'no_contract_line' }

  return null
}

/**
 * The prompt's own document numbers, written into the article.
 *
 * The prompt introduces each retrieved page as `[n] title - domain`, and those
 * numbers exist for the model alone. Measured on the first Qwen4 titles under
 * version 19, 2026-12-18: The Drama went live reading "Doc [2] describes lines
 * chopped off before they can finish", "Doc [7] compares..." and "Doc [10]
 * notes...", three sentences pointing a reader at documents nobody can see.
 * None of the 5,740 version-18 rows Hemmingway wrote does it, and across the
 * whole stored library these patterns match that one row and one version-6
 * row and nothing else, so neither alternation fires on real prose.
 *
 * A PROBLEM AND NOT A REPAIR, for this module's standing reason: rewriting
 * "Doc [2]" into a publication's name would mean trusting that the model's
 * number is the right page and guessing a name for the domain, which is the
 * salvage this repo has stopped doing. Three in a row leave the title pending,
 * like every other unusable answer.
 *
 * THE RETRY IS BLIND, which is only worth something from a model that samples.
 * It resends the same prompt, as the structure retries do. Qwen4 on Basalt
 * samples at temperature 1.0 by default, so a second answer is a fresh one; a
 * model run greedily would write the same references again, fail all three
 * attempts on every run, and stay pending - the retry log names what it keeps
 * writing (`found`), so that is visible rather than silent.
 *
 * Bracketed numbers anywhere, or "doc", "document" or "source" followed by a
 * number, with or without a full stop or a "#". Up to two digits: the prompt
 * never carries a hundred documents, and a year is four.
 */
const DOCUMENT_NUMBER = /\[\d{1,2}\]|\b(?:docs?|documents?|sources?)\.?\s*#?\d{1,2}\b/gi

/** Every distinct document reference in `text`, as written. */
export function findDocumentNumbers(text: string): string[] {
  return [...new Set(text.match(DOCUMENT_NUMBER) ?? [])]
}

/** The problem for an article that cites the prompt's document numbers, or null. */
export function findDocumentNumberProblem(text: string): ResponseProblem | null {
  const found = findDocumentNumbers(text)
  return found.length > 0 ? { kind: 'document_numbers', found } : null
}

/** An operator-facing sentence naming the model, because the model is the fix. */
export function describeResponseProblem(
  problem: ResponseProblem,
  context: { title: string; modelId: string; maxOutputTokens?: number; outputTokens?: number }
): string {
  const suffix =
    ` Model: ${context.modelId}. If this repeats for every title, the Title Analysis role is` +
    ` pointed at a model that cannot follow the prompt's output format — a reasoning model that` +
    ` writes its scratchpad as ordinary text is the usual cause.`

  switch (problem.kind) {
    // The three structural faults. Each names the count that failed, because
    // the fix is the same in every case - the model has to label the paragraphs
    // it already wrote - and the number is what shows how far off it was.
    case 'runaway':
      return (
        `The analysis for "${context.title}" ran to ${problem.paragraphs} paragraphs against a prompt` +
        ` asking for at most eight, which is a model that lost the thread and repeated itself` +
        ` rather than one that wrote at length.${suffix}`
      )
    case 'no_sections':
      return (
        `The analysis for "${context.title}" came back as one unbroken block: the model wrote no` +
        ` usable list of which paragraph answers which question, so the article would have had` +
        ` no headings.${suffix}`
      )
    case 'thin_sections':
      return (
        `The analysis for "${context.title}" labelled only ${problem.mapped} of its` +
        ` ${problem.paragraphs} paragraphs, so most of the article would have had no heading.` +
        `${suffix}`
      )
    case 'document_numbers':
      // No suffix: the model followed the format and wrote a usable article,
      // except that it cited its sources by the prompt's numbers. Retried
      // rather than stored, and it says so plainly.
      return (
        `The analysis for "${context.title}" cites its sources by the numbers the prompt gave` +
        ` them (${problem.found.slice(0, 3).join(', ')}), which mean nothing to a reader, so it` +
        ` was not stored. Model: ${context.modelId}.`
      )
    case 'one_section':
      return (
        `The analysis for "${context.title}" answered only ${problem.questions} of the questions it` +
        ` was asked, so there is nothing to break it into sections with.${suffix}`
      )
    case 'truncated': {
      // Deliberately NOT the suffix above. `finishReason: 'length'` is the
      // provider stating that the ceiling was reached, which is a fact about
      // the SETTING, not about the model's ability to follow a format -- and
      // telling an operator to change models when the fix is one number sent
      // them looking in the wrong place. Measured live: an analysis truncated
      // at the 8,000-token default, and the advice given was to swap the
      // model. A reasoning model spends this allowance on its scratchpad
      // before writing a word, so the ceiling that fits a 900-word answer is
      // several times the answer's own length.
      const ceiling = context.maxOutputTokens
        ? ` The limit is currently ${context.maxOutputTokens.toLocaleString('en-US')} tokens`
        : ' The limit is set'
      const spent =
        context.outputTokens != null
          ? ` and the model used ${context.outputTokens.toLocaleString('en-US')} of it`
          : ''
      return (
        `The analysis for "${context.title}" was cut off before it finished: the model hit its` +
        ` output limit.${ceiling}${spent} (Settings > Integrations > Retrieval > "Max output` +
        ` tokens"). Raise it — a reasoning model bills its thinking from the same allowance as` +
        ` the prose, so it can spend the whole budget before writing any answer.` +
        ` Model: ${context.modelId}.`
      )
    }
    case 'reasoning_only':
      return (
        `The model returned only reasoning for "${context.title}" and no analysis.${suffix}`
      )
    case 'no_begin_marker':
      return (
        `The response for "${context.title}" did not open with the required marker line,` +
        ` so there is no way to tell the analysis from anything written before it.${suffix}`
      )
    case 'no_contract_line':
      return (
        `The response for "${context.title}" did not end with the required SOURCES line,` +
        ` so it is not an answer to the prompt.${suffix}`
      )
  }
}
