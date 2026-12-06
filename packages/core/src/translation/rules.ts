/**
 * The pure half of synopsis translation: its settings, the prompt, the request
 * body and how an answer is read. No runtime imports beyond the locale table,
 * so every rule here is pinned by `rules.test.ts` without a database or a key.
 *
 * WHY AN INTEGRATION AND NOT AN AI ROLE. Same argument as the decision model
 * (lib/decisionModelRules.ts): one consumer, optional, and a contract of its
 * own. The model it ships for — bilibili's Index-Translate — is a dedicated
 * translation model served at an OpenAI-compatible endpoint, but it is
 * prompted with a fixed Chinese instruction and wants reasoning switched off
 * through `chat_template_kwargs`, neither of which the AI SDK roles would send.
 * A role would also cost ten schema enums (F-002) for something nothing else
 * depends on.
 *
 * TWO PROMPT STYLES, ONE ENDPOINT SHAPE. `index-translate` reproduces
 * `inference/llm/call_api.py`'s `build_prompt` byte for byte, because that is
 * the prompt the model was trained and benchmarked on; `instruction` is a plain
 * system prompt for any other chat model behind an OpenAI-compatible URL
 * (LM Studio, vLLM, OpenRouter, a local Qwen). Both go to
 * `<baseUrl>/chat/completions`.
 */
import {
  APP_LOCALE_OPTIONS,
  DEFAULT_LOCALE,
  isValidAppLocale,
  type AppLocaleCode,
} from '../lib/locales.js'

export const TRANSLATION_PROMPT_STYLES = ['index-translate', 'instruction'] as const
export type TranslationPromptStyle = (typeof TRANSLATION_PROMPT_STYLES)[number]

export function isTranslationPromptStyle(value: unknown): value is TranslationPromptStyle {
  return (
    typeof value === 'string' && (TRANSLATION_PROMPT_STYLES as readonly string[]).includes(value)
  )
}

/** The fields a translation can be made of. A column name, not a label. */
export const TRANSLATABLE_FIELDS = ['overview', 'plot_full'] as const
export type TranslatableField = (typeof TRANSLATABLE_FIELDS)[number]

export function isTranslatableField(value: unknown): value is TranslatableField {
  return typeof value === 'string' && (TRANSLATABLE_FIELDS as readonly string[]).includes(value)
}

/**
 * The `field` a film analysis translation is stored under, in the same
 * `title_translations` table as the synopses. It is deliberately NOT in
 * {@link TRANSLATABLE_FIELDS}: those are columns on `movies`/`series` read
 * through `sourceTextSql`, whereas an analysis is read from `title_analysis`.
 * Every synopsis reader is built from that list, so an analysis row is
 * invisible to all of them without a filter of its own.
 */
export const ANALYSIS_TRANSLATION_FIELD = 'analysis' as const

/** Any field a stored translation or a recorded failure can carry. */
export type TranslationField = TranslatableField | typeof ANALYSIS_TRANSLATION_FIELD

/** The free public Index-Translate endpoint (OpenAI-compatible). */
export const INDEX_TRANSLATE_BASE_URL = 'https://index-translate.bilibili.com/v1'
export const INDEX_TRANSLATE_DEFAULT_MODEL = 'Index-Translate-35B-A3B'
/**
 * The official client sends this, and the README says browser extensions need
 * the bundled proxy because of the endpoint's "CORS/WAF headers" — so the
 * header is sent for the Index-Translate style rather than guessed about.
 */
export const INDEX_TRANSLATE_USER_AGENT = 'Index-Translate-Client/1.0'

export interface TranslationConfig {
  /** Off by default; gates the job only. Stored translations are always read. */
  enabled: boolean
  promptStyle: TranslationPromptStyle
  /** OpenAI-compatible root, `<root>` or `<root>/v1`; see {@link chatCompletionsUrl}. */
  baseUrl: string
  model: string
  /** Optional bearer. The free endpoint needs none. */
  apiKey: string
  /**
   * What the stored metadata is written in when its alphabet does not say
   * otherwise — the fallback of `aperture_text_language` (migration 0198). A
   * Greek, Cyrillic, Arabic, Devanagari, Hangul or CJK text is detected and
   * translated from its own language, including into this one.
   */
  sourceLanguage: AppLocaleCode
  /**
   * Which enabled UI languages to translate into. NULL follows the enabled UI
   * languages (minus the source) as they change; a list narrows them. A
   * language not enabled for the interface is never a target, whatever is
   * stored here — nobody could be shown it.
   */
  targetLanguages: AppLocaleCode[] | null
  /** Which columns to translate. */
  fields: Record<TranslatableField, boolean>
  /**
   * Optional constraint, e.g. "keep character names in Latin script". Sent as
   * an instTrans 【注意】 constraint for Index-Translate, appended to the system
   * prompt otherwise. Empty sends the plain prompt.
   */
  instruction: string
  /**
   * How long a request may go SILENT — waiting for the first word, or between
   * words — before it is given up. Not a cap on the whole answer: a streamed
   * translation of a full analysis is still arriving after a minute on a slow
   * local model, and a cap would cut it off healthy (F-131's rule; the
   * absolute backstop is `TRANSLATION_DEADLINE_MS` in ./client.ts).
   */
  timeoutMs: number
  /** Gap between calls to one endpoint; the public one is a free service. */
  callSpacingSeconds: number
  /**
   * Film analyses: their own switch, gating the `translate-title-analyses`
   * job only. Independent of `enabled` (synopses): the two share the
   * endpoint, model, languages, timeout and pacing, and nothing else.
   */
  analysisEnabled: boolean
  /**
   * The analysis counterpart of `instruction` — criticism needs constraints a
   * blurb does not (critics, publications and the titles of other films).
   */
  analysisInstruction: string
  /**
   * People's biographies: their own switch, gating the
   * `translate-person-biographies` job only, for the people the analyses
   * link. They take the synopsis `instruction` (a biography names people,
   * films and places, as a blurb does) and share everything else.
   */
  biographyEnabled: boolean
}

export const DEFAULT_TRANSLATION_CONFIG: TranslationConfig = {
  enabled: false,
  promptStyle: 'index-translate',
  baseUrl: INDEX_TRANSLATE_BASE_URL,
  model: INDEX_TRANSLATE_DEFAULT_MODEL,
  apiKey: '',
  sourceLanguage: DEFAULT_LOCALE,
  targetLanguages: null,
  fields: { overview: true, plot_full: true },
  instruction: '',
  timeoutMs: 120_000,
  callSpacingSeconds: 1,
  analysisEnabled: false,
  analysisInstruction: '',
  biographyEnabled: false,
}

export const TRANSLATION_TIMEOUT_MIN_MS = 5_000
export const TRANSLATION_TIMEOUT_MAX_MS = 600_000
export const TRANSLATION_SPACING_MAX_SECONDS = 120
export const TRANSLATION_INSTRUCTION_MAX_CHARS = 500

function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function sanitizeLanguageList(raw: unknown): AppLocaleCode[] | null {
  if (raw == null) return null
  if (!Array.isArray(raw)) return null
  const seen = new Set<AppLocaleCode>()
  for (const code of raw) {
    if (isValidAppLocale(code)) seen.add(code)
  }
  return [...seen]
}

/**
 * A stored blob, made whole. Absent fields take their defaults and absence is
 * checked BEFORE coercion — `Number(null)` is 0 and finite, so a missing knob
 * would otherwise clamp to its minimum (the discovery-config lesson, F-104).
 * An empty base URL or model reads as the default, so clearing a field on the
 * card restores the free endpoint rather than storing a config that can never
 * run.
 */
export function sanitizeTranslationConfig(
  raw: Partial<TranslationConfig> | null | undefined
): TranslationConfig {
  const input = raw ?? {}
  const d = DEFAULT_TRANSLATION_CONFIG
  const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : ''
  const model = typeof input.model === 'string' ? input.model.trim() : ''
  const fields = (input.fields ?? {}) as Partial<Record<TranslatableField, unknown>>
  return {
    enabled: input.enabled === true,
    promptStyle: isTranslationPromptStyle(input.promptStyle) ? input.promptStyle : d.promptStyle,
    baseUrl: baseUrl || d.baseUrl,
    model: model || d.model,
    apiKey: typeof input.apiKey === 'string' ? input.apiKey.trim() : '',
    sourceLanguage: isValidAppLocale(input.sourceLanguage) ? input.sourceLanguage : d.sourceLanguage,
    targetLanguages: sanitizeLanguageList(input.targetLanguages),
    // Absent reads as ON: both fields were on before the knob existed.
    fields: {
      overview: fields.overview !== false,
      plot_full: fields.plot_full !== false,
    },
    instruction: sanitizeInstruction(input.instruction),
    timeoutMs:
      input.timeoutMs == null
        ? d.timeoutMs
        : Math.round(
            clampNumber(input.timeoutMs, TRANSLATION_TIMEOUT_MIN_MS, TRANSLATION_TIMEOUT_MAX_MS, d.timeoutMs)
          ),
    callSpacingSeconds:
      input.callSpacingSeconds == null
        ? d.callSpacingSeconds
        : clampNumber(input.callSpacingSeconds, 0, TRANSLATION_SPACING_MAX_SECONDS, d.callSpacingSeconds),
    // Absent reads as OFF: the switch did not exist before, and turning on a
    // second job nobody asked for is not what an upgrade should do.
    analysisEnabled: input.analysisEnabled === true,
    analysisInstruction: sanitizeInstruction(input.analysisInstruction),
    // Absent reads as OFF, for the same reason.
    biographyEnabled: input.biographyEnabled === true,
  }
}

function sanitizeInstruction(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, TRANSLATION_INSTRUCTION_MAX_CHARS) : ''
}

/** The fields switched on, in a stable order. */
export function enabledFields(config: Pick<TranslationConfig, 'fields'>): TranslatableField[] {
  return TRANSLATABLE_FIELDS.filter((f) => config.fields[f])
}

/**
 * The languages a run translates into: the stored list (or every enabled UI
 * language when none is stored), kept only where the interface offers it, and
 * never the source language. Ordered as the app lists its locales, so the job
 * and the card always walk them in the same order.
 */
export function resolveTargetLanguages(
  config: Pick<TranslationConfig, 'targetLanguages' | 'sourceLanguage'>,
  enabledUiLanguages: readonly string[]
): AppLocaleCode[] {
  const enabled = new Set(enabledUiLanguages)
  const wanted = config.targetLanguages ? new Set<string>(config.targetLanguages) : enabled
  return APP_LOCALE_OPTIONS.map((o) => o.code).filter(
    (code) => code !== config.sourceLanguage && enabled.has(code) && wanted.has(code)
  )
}

/**
 * Every language a text can be translated INTO: the targets above plus the
 * source language itself, when the interface offers it. A text is never sent
 * into the language it is already written in (that is decided per text, in SQL
 * — `textLanguageSql` in ./pending.ts), so in practice the source language only
 * ever receives text whose alphabet says it is something else: a Greek plot is
 * translated into English, an English one never is. App order, so the job, the
 * status counts and the card agree on it.
 */
export function resolveTranslationLanguages(
  config: Pick<TranslationConfig, 'targetLanguages' | 'sourceLanguage'>,
  enabledUiLanguages: readonly string[]
): AppLocaleCode[] {
  const targets = new Set<string>(resolveTargetLanguages(config, enabledUiLanguages))
  if (enabledUiLanguages.includes(config.sourceLanguage)) targets.add(config.sourceLanguage)
  return APP_LOCALE_OPTIONS.map((o) => o.code).filter((code) => targets.has(code))
}

/**
 * `<root>/chat/completions` from whatever an operator pasted.
 *
 * Accepts the root, `<root>/v1`, or the full endpoint, because the README
 * gives `/v1` and an operator copying a curl line gives the whole path; a
 * doubled path 404s, which reads exactly like a server that is not there.
 *
 * `/v1` is added ONLY to a bare host (`http://gpu-box:8000`), where every
 * server this targets (vLLM, LM Studio, llama.cpp, the public endpoint) serves
 * the OpenAI API. A URL that already carries a path is used as given: the
 * OpenAI-compatible root is not always `/vN` — Google's is `…/v1beta/openai`,
 * Z.AI's `…/api/paas/v4` — and appending to those builds a URL that 404s.
 * Returns null for anything that is not an http(s) URL.
 */
export function chatCompletionsUrl(baseUrl: string): string | null {
  const root = apiRoot(baseUrl)
  return root ? `${root}/chat/completions` : null
}

/** `<root>/models`, for the card's model list. Same tolerance as above. */
export function modelsUrl(baseUrl: string): string | null {
  const root = apiRoot(baseUrl)
  return root ? `${root}/models` : null
}

function apiRoot(baseUrl: string): string | null {
  const trimmed = baseUrl.trim()
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  const root = trimmed.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '')
  const bareHost = parsed.pathname.replace(/\/+$/, '') === '' && !parsed.search
  return bareHost ? `${root}/v1` : root
}

/**
 * Index-Translate's names for the app's locales, in Chinese, as its prompt
 * names them. Taken from `call_api.py`'s LANG_NAMES (which keys Greek as
 * `ell_grek`, hence a table keyed by app locale rather than a lookup by code).
 * Typed as a full Record, so a locale added to the app is a compile error here
 * until it has a name — the official client would otherwise send the bare
 * code ("he") into a Chinese sentence.
 */
export const INDEX_TRANSLATE_LANGUAGE_NAMES: Record<AppLocaleCode, string> = {
  en: '英语',
  es: '西班牙语',
  de: '德语',
  fr: '法语',
  it: '意大利语',
  pt: '葡萄牙语',
  nl: '荷兰语',
  ru: '俄语',
  ja: '日语',
  zh: '中文',
  ko: '韩语',
  hi: '印地语',
  ar: '阿拉伯语',
  el: '希腊语',
}

/** English names for the instruction-style prompt. */
const ENGLISH_LANGUAGE_NAMES: Record<AppLocaleCode, string> = {
  en: 'English',
  es: 'Spanish',
  de: 'German',
  fr: 'French',
  it: 'Italian',
  pt: 'Portuguese',
  nl: 'Dutch',
  ru: 'Russian',
  ja: 'Japanese',
  zh: 'Simplified Chinese',
  ko: 'Korean',
  hi: 'Hindi',
  ar: 'Arabic',
  el: 'Greek',
}

/**
 * The Index-Translate prompt, exactly as `call_api.py`'s `build_prompt` builds
 * it with no glossary and genre "文本". Plain form without an instruction; the
 * instTrans constraint form with one. Each instruction line becomes a 【注意】
 * constraint unless it already carries a tag.
 */
export function buildIndexTranslatePrompt(
  text: string,
  target: AppLocaleCode,
  source: AppLocaleCode,
  instruction = ''
): string {
  const tgtName = INDEX_TRANSLATE_LANGUAGE_NAMES[target]
  const srcName = INDEX_TRANSLATE_LANGUAGE_NAMES[source]
  const stripped = text.trim()

  const constraints: string[] = []
  for (const raw of instruction.trim().split('\n')) {
    const line = raw.trim().replace(/^[0-9. ]+/, '')
    if (!line) continue
    constraints.push(
      line.startsWith('【硬性要求】') || line.startsWith('【注意】') || line.startsWith('【软性要求】')
        ? line
        : `【注意】${line}`
    )
  }

  if (constraints.length > 0) {
    const header = `请将以下${srcName}文本翻译成${tgtName}，并且严格遵循所有约束要求。`
    const reqLines = constraints.map((c, i) => `${i + 1}. ${c}`)
    return (
      `${header}\n\n` +
      `【源文】\n` +
      `${stripped}\n\n` +
      `【约束要求】\n` +
      `${reqLines.join('\n')}\n\n` +
      `只输出译文，不要有任何额外说明。`
    )
  }

  return `请将以下${srcName}文本翻译为${tgtName}，直接输出翻译结果，不要进行任何解释。\n\n${stripped}`
}

/** The system prompt for any other chat model. */
export function buildInstructionSystemPrompt(
  target: AppLocaleCode,
  source: AppLocaleCode,
  instruction = ''
): string {
  const lines = [
    `You are a professional translator of film and television synopses.`,
    `Translate the user's text from ${ENGLISH_LANGUAGE_NAMES[source]} into ${ENGLISH_LANGUAGE_NAMES[target]}.`,
    `Keep the meaning, tone and every name exactly; write titles and names the way ${ENGLISH_LANGUAGE_NAMES[target]} publications write them.`,
    `Output only the translation: no notes, no quotation marks around it, no explanation, no original text.`,
  ]
  if (instruction.trim()) lines.push(instruction.trim())
  return lines.join('\n')
}

/**
 * The output allowance for one synopsis. The official client uses 1024, which
 * truncates a long IMDb synopsis (`plot_full` runs to 4,000 characters) once
 * the target script costs more tokens per character than English, as Greek
 * and Hindi do. A ceiling, not a reservation, so headroom costs nothing on a
 * short text.
 */
export function maxTokensFor(text: string): number {
  return Math.min(8192, Math.max(1024, Math.ceil(text.length * 1.5) + 256))
}

/**
 * The longest piece of text one request carries.
 *
 * THE PUBLIC ENDPOINT'S GATEWAY ANSWERS 504 WHEN NOTHING HAS COME BACK FOR TEN
 * SECONDS — a wait for the first byte, not a cap on characters, input or
 * context. Measured 2026-10-11 against `Index-Translate-35B-A3B`: an 18,700-
 * character input with a 50-token answer returned in 2.3s, a 3,300-character
 * input capped at 300 tokens in 3.2s, while 2,200 characters translated whole
 * without streaming 504'd at 10.3s. A non-streamed answer sends nothing until
 * it is finished, so a long OUTPUT trips the wall; a streamed one sends its
 * first token in under a second and keeps the connection busy, and the same
 * 2,200 characters streamed finished in 12.1s, a full 12-paragraph analysis
 * (5,035 characters, 2,105 tokens of Greek) in 19.8s. Every request streams
 * (`buildChatCompletionBody`), which is what retired the old 700-character
 * pieces: those were sized to finish inside ten seconds, and splitting a text
 * costs the model its context — measured, a paragraph opening on "its"
 * translated alone into Greek took the wrong gender for the film (του for
 * η ταινία) where the same paragraph in one call agreed.
 *
 * 6,000 characters is about 2,500 tokens of Greek (~30s), inside every budget
 * measured: `maxTokensFor` allows 8,192 and no output cap below 4,096 was seen.
 * Only a text longer than that is still split.
 */
export const TRANSLATION_CHUNK_CHARS = 6000

export interface TextChunk {
  text: string
  /** How this chunk is joined to the one before it: '' (first), 'sentence' or 'paragraph'. */
  joinBefore: '' | 'sentence' | 'paragraph'
}

/**
 * Sentence-sized units of one paragraph. A boundary is sentence punctuation
 * (optionally closed by a quote or bracket) FOLLOWED BY WHITESPACE, and only
 * the whitespace is removed — so "3.5 million", "U.S." and a leading "..." stay
 * exactly as written. A match-based splitter silently drops any character it
 * cannot match and breaks "3.5" into "3." + "5", which the join then sends as
 * "3. 5": the text translated would no longer be the text stored.
 */
function sentencesOf(paragraph: string): string[] {
  return paragraph
    .split(/(?<=[.!?…]["'”’)\]]*)\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * A sentence longer than the limit, cut at the last space before it. Only a
 * single "word" longer than half the limit (a URL, say) is cut mid-word.
 */
function hardSplit(sentence: string, maxChars: number): string[] {
  const out: string[] = []
  let rest = sentence
  while (rest.length > maxChars) {
    const cut = rest.lastIndexOf(' ', maxChars)
    const at = cut > maxChars / 2 ? cut : maxChars
    out.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}

/**
 * Cut a synopsis into pieces of at most `maxChars`, on paragraph breaks first,
 * then sentence ends, then (for a single overlong sentence) spaces. A text
 * under the limit is ONE chunk, so a short overview builds exactly the request
 * it always did. Pieces are packed greedily so a long synopsis is as few calls
 * as the limit allows — each call is a paced request to a shared free service.
 */
export function splitForTranslation(text: string, maxChars = TRANSLATION_CHUNK_CHARS): TextChunk[] {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) return trimmed ? [{ text: trimmed, joinBefore: '' }] : []

  const chunks: TextChunk[] = []
  const paragraphs = trimmed.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  for (const paragraph of paragraphs) {
    const units = sentencesOf(paragraph).flatMap((s) => (s.length > maxChars ? hardSplit(s, maxChars) : [s]))
    let current = ''
    let firstInParagraph = true
    const flush = () => {
      if (!current) return
      chunks.push({
        text: current,
        joinBefore: chunks.length === 0 ? '' : firstInParagraph ? 'paragraph' : 'sentence',
      })
      firstInParagraph = false
      current = ''
    }
    for (const unit of units) {
      if (current && current.length + 1 + unit.length > maxChars) flush()
      current = current ? `${current} ${unit}` : unit
    }
    flush()
  }
  return chunks
}

/**
 * Put translated chunks back together. Sentences are joined with a space,
 * except into Chinese and Japanese, which write none between sentences;
 * paragraphs keep their blank line.
 */
export function joinTranslatedChunks(
  parts: ReadonlyArray<{ text: string; joinBefore: TextChunk['joinBefore'] }>,
  target: AppLocaleCode
): string {
  const sentenceGap = target === 'zh' || target === 'ja' ? '' : ' '
  return parts
    .map((p) => (p.joinBefore === 'paragraph' ? '\n\n' : p.joinBefore === 'sentence' ? sentenceGap : '') + p.text)
    .join('')
}

/**
 * The provider's message and requested wait from an error body. Errors arrive
 * in several shapes: OpenAI's `{ error: { message } }`, a bare `{ message }`,
 * and FastAPI's `{ detail }` — which the public endpoint uses with an OpenAI
 * error NESTED inside it (`{ detail: { error: { message, retry_after } } }`),
 * so both layers are read. Non-JSON falls back to the raw text.
 */
export function readErrorBody(text: string): { message: string | null; retryAfterSeconds: number | null } {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { message: text.trim().slice(0, 300) || null, retryAfterSeconds: null }
  }
  const layers: unknown[] = [json]
  const detail = (json as { detail?: unknown } | null)?.detail
  if (detail && typeof detail === 'object') layers.push(detail)

  let message: string | null = null
  let retryAfterSeconds: number | null = null
  for (const layer of layers) {
    const obj = layer as { error?: unknown; message?: unknown; detail?: unknown; retry_after?: unknown }
    const error = obj.error
    const errObj = error && typeof error === 'object' ? (error as { message?: unknown; retry_after?: unknown }) : null
    message ??=
      typeof error === 'string'
        ? error
        : typeof errObj?.message === 'string'
          ? errObj.message
          : typeof obj.message === 'string'
            ? obj.message
            : typeof obj.detail === 'string'
              ? obj.detail
              : null
    for (const raw of [errObj?.retry_after, obj.retry_after]) {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
      if (retryAfterSeconds == null && Number.isFinite(n) && n >= 0) retryAfterSeconds = n
    }
  }
  return { message: message ?? (text.trim().slice(0, 300) || null), retryAfterSeconds }
}

/**
 * How long to wait before retry number `attempt` (1-based) of a 429, in ms.
 *
 * THE ENDPOINT'S OWN FIGURE IS A FLOOR, NOT THE ANSWER. The public endpoint's
 * limit is 60,000 tokens per minute per IP and it answers "retry in 1s" when
 * the window is a hair over (measured: current 59,720, requested 567). A
 * sliding minute that full frees a few hundred tokens a second at best, so a
 * one-second wait mostly buys a second refusal. The wait is therefore the
 * larger of what the server asked for (body `retry_after`, then the
 * `Retry-After` header in seconds — an HTTP date reads as absent) and a
 * backoff of 5s doubling per attempt, capped at {@link RATE_LIMIT_MAX_WAIT_MS}
 * so a server asking for an hour fails the call instead of parking the job.
 */
export function rateLimitWaitMs(
  bodyRetryAfterSeconds: number | null,
  header: string | null,
  attempt = 1
): number {
  const headerSeconds = header != null && header.trim() !== '' ? Number(header) : NaN
  const asked =
    bodyRetryAfterSeconds ?? (Number.isFinite(headerSeconds) && headerSeconds >= 0 ? headerSeconds : 0)
  const backoff = RATE_LIMIT_BASE_WAIT_S * 2 ** Math.max(0, attempt - 1)
  return Math.round(Math.min(RATE_LIMIT_MAX_WAIT_MS, Math.max(asked, backoff) * 1000))
}

export const RATE_LIMIT_BASE_WAIT_S = 5
export const RATE_LIMIT_MAX_WAIT_MS = 60_000
/**
 * Retries of ONE request after a 429. 5 + 10 + 20 + 40 + 60 + 60 seconds is
 * over three minutes — three full windows of a per-minute limit — after which
 * the failure is reported as before and the pair moves to the back of the queue.
 */
export const RATE_LIMIT_MAX_RETRIES = 6

/**
 * What is being translated. A synopsis and a film analysis get different
 * instructions — a blurb versus a piece of criticism with critics, publications
 * and other films named in it — and the operator writes a separate instruction
 * list for each. A person's biography takes the synopsis instruction under a
 * prompt of its own.
 */
export type TranslationKind = 'synopsis' | 'analysis' | 'biography'

export interface ChatCompletionBody {
  model: string
  messages: Array<{ role: 'system' | 'user'; content: string }>
  temperature: number
  max_tokens: number
  /** Always true: see {@link TRANSLATION_CHUNK_CHARS} for why a request streams. */
  stream: true
  chat_template_kwargs?: { enable_thinking: boolean }
}

/**
 * The request body. Greedy decoding (temperature 0) in both styles, as the
 * model card prescribes for Index-Translate. `chat_template_kwargs` only for
 * the Index-Translate style: its client sends it so the model's reasoning
 * cannot replace the translation, while a stricter OpenAI-compatible server
 * may reject a field it does not know. No `stream_options`: usage is not
 * read, and an older server rejects the field.
 *
 * `prompt` says which text this is and carries that kind's instruction; it
 * defaults to the synopsis prompt with `config.instruction`, the only kind
 * there was before analyses.
 */
export function buildChatCompletionBody(
  config: Pick<TranslationConfig, 'model' | 'promptStyle' | 'instruction'>,
  text: string,
  target: AppLocaleCode,
  source: AppLocaleCode,
  prompt: { kind: TranslationKind; instruction: string } = { kind: 'synopsis', instruction: config.instruction }
): ChatCompletionBody {
  const base = {
    model: config.model,
    temperature: 0,
    max_tokens: maxTokensFor(text),
    stream: true as const,
  }
  if (config.promptStyle === 'index-translate') {
    // Index-Translate's prompt is the same for every kind: its own client has
    // one, and the model was trained on it. The kinds differ only in the
    // operator's constraints.
    return {
      ...base,
      messages: [
        { role: 'user', content: buildIndexTranslatePrompt(text, target, source, prompt.instruction) },
      ],
      chat_template_kwargs: { enable_thinking: false },
    }
  }
  const system =
    prompt.kind === 'analysis'
      ? buildAnalysisSystemPrompt(target, source, prompt.instruction)
      : prompt.kind === 'biography'
        ? buildBiographySystemPrompt(target, source, prompt.instruction)
        : buildInstructionSystemPrompt(target, source, prompt.instruction)
  return {
    ...base,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text.trim() },
    ],
  }
}

/**
 * The system prompt for a film analysis, for any chat model. It differs from
 * the synopsis one in what the text is (criticism, not a blurb), in what must
 * survive untouched (the names of critics, publications and other works), and
 * in one structural rule: THE PARAGRAPHS MUST COME BACK ONE FOR ONE, because the
 * stored paragraph index that puts the section headings over an analysis is
 * reused, unchanged, over its translation (see ./analysisText.ts).
 */
export function buildAnalysisSystemPrompt(
  target: AppLocaleCode,
  source: AppLocaleCode,
  instruction = ''
): string {
  const lines = [
    `You are a professional translator of film criticism.`,
    `Translate the user's text from ${ENGLISH_LANGUAGE_NAMES[source]} into ${ENGLISH_LANGUAGE_NAMES[target]}.`,
    `Keep the meaning, register and argument exactly. Keep every name exact — people, critics, publications and the titles of films and other works — and write them the way ${ENGLISH_LANGUAGE_NAMES[target]} publications write them.`,
    `Keep the paragraphs exactly: one translated paragraph for each source paragraph, separated by a blank line, in the same order. Never merge, split, drop or add a paragraph.`,
    `Output only the translation: no notes, no headings, no quotation marks around it, no original text.`,
  ]
  if (instruction.trim()) lines.push(instruction.trim())
  return lines.join('\n')
}

/**
 * The system prompt for a person's biography, for any chat model: a short
 * factual text about a real person, naming the films, places and other people
 * of their life.
 */
export function buildBiographySystemPrompt(
  target: AppLocaleCode,
  source: AppLocaleCode,
  instruction = ''
): string {
  const lines = [
    `You are a professional translator of biographies of film and television people.`,
    `Translate the user's text from ${ENGLISH_LANGUAGE_NAMES[source]} into ${ENGLISH_LANGUAGE_NAMES[target]}.`,
    `Keep every fact, date and name exactly; write the titles of works and the names of places the way ${ENGLISH_LANGUAGE_NAMES[target]} publications write them.`,
    `Keep the paragraphs as they are.`,
    `Output only the translation: no notes, no quotation marks around it, no explanation, no original text.`,
  ]
  if (instruction.trim()) lines.push(instruction.trim())
  return lines.join('\n')
}

/** Drop a reasoning block if one leaked through — `call_api.py`'s strip_think. */
export function stripThink(text: string): string {
  let out = text
  const end = out.indexOf('</think>')
  if (end !== -1) out = out.slice(end + '</think>'.length)
  out = out.trim()
  if (out.startsWith('<think>')) out = out.slice('<think>'.length)
  return out.trim()
}

export type CompletionReading =
  | { ok: true; text: string }
  /**
   * `sizeRelated`: the refusal is one a SMALLER request could avoid — the
   * answer was cut off at the output limit, or came back too short to be all of
   * it. An analysis falls back to section-by-section on these; an echo or an
   * empty answer is not about size, and a smaller request would fail the same.
   */
  | { ok: false; reason: string; sizeRelated?: boolean }

/**
 * Read one (non-streamed) chat-completion response into a translation, or the
 * reason it is not one. A server that ignores `stream: true` answers this way.
 * The judgement is {@link judgeTranslation}'s, shared with the streamed path.
 */
export function readCompletion(json: unknown, sourceText: string, target?: AppLocaleCode): CompletionReading {
  const choice = (json as { choices?: unknown[] } | null)?.choices?.[0] as
    | { message?: { content?: unknown }; finish_reason?: unknown }
    | undefined
  if (!choice) return { ok: false, reason: 'The response carried no choices' }
  return judgeTranslation(choice.message?.content, choice.finish_reason, sourceText, target)
}

/**
 * Whether an answer is a usable translation. A truncated answer is refused even
 * when it has text — storing a synopsis that stops mid-sentence would retire the
 * title until its source changes, the short-text lesson (F-137). An answer
 * identical to a sentence-length source is refused too: a model that echoes its
 * input has not translated anything ({@link ECHO_CHECK_MIN_CHARS} for why a short
 * source is exempt). And an answer far SHORTER than its source is refused
 * ({@link translationLengthProblem}), since a model can drop text without
 * saying so.
 */
export function judgeTranslation(
  content: unknown,
  finishReason: unknown,
  sourceText: string,
  target?: AppLocaleCode
): CompletionReading {
  if (typeof content !== 'string') return { ok: false, reason: 'The response carried no text' }
  if (finishReason === 'length') {
    return { ok: false, reason: 'The translation was cut off at the output limit', sizeRelated: true }
  }
  const text = stripThink(content)
  if (!text) return { ok: false, reason: 'The model returned an empty translation' }
  if (sourceText.trim().length >= ECHO_CHECK_MIN_CHARS && normalizeForEcho(text) === normalizeForEcho(sourceText)) {
    return { ok: false, reason: 'The model returned the source text unchanged' }
  }
  const short = target ? translationLengthProblem(sourceText, text, target) : null
  if (short) return { ok: false, reason: short, sizeRelated: true }
  return { ok: true, text }
}

/**
 * The shortest a translation may be, as a share of its source's characters.
 *
 * A MODEL CAN DROP TEXT AND STILL FINISH CLEANLY. Measured 2026-10-11: handed
 * one paragraph six times, Index-Translate translated it ONCE and stopped with
 * `finish_reason: stop` — 6,605 characters in, 1,292 out (0.20), no error. So
 * a short answer is not caught by the truncation test and would be stored as
 * the whole translation. Real translations sit far above these floors: into
 * Greek a synopsis and a full analysis both came back at ~1.2x their English.
 * Chinese, Japanese and Korean write far fewer characters for the same text,
 * hence their own, lower floor. Below {@link LENGTH_CHECK_MIN_CHARS} a short
 * source can legitimately shrink (a title, a name), so it is not judged.
 */
export const MIN_TRANSLATION_LENGTH_RATIO = 0.4
export const MIN_TRANSLATION_LENGTH_RATIO_COMPACT = 0.15
const COMPACT_SCRIPT_TARGETS: ReadonlySet<AppLocaleCode> = new Set<AppLocaleCode>(['zh', 'ja', 'ko'])
export const LENGTH_CHECK_MIN_CHARS = 300

/** Why an answer is too short to be the whole translation, or null when it is not. */
export function translationLengthProblem(
  sourceText: string,
  translated: string,
  target: AppLocaleCode
): string | null {
  const source = sourceText.trim().length
  if (source < LENGTH_CHECK_MIN_CHARS) return null
  const floor = COMPACT_SCRIPT_TARGETS.has(target)
    ? MIN_TRANSLATION_LENGTH_RATIO_COMPACT
    : MIN_TRANSLATION_LENGTH_RATIO
  const out = translated.trim().length
  if (out / source >= floor) return null
  return (
    `The translation is ${out.toLocaleString('en')} characters for a ` +
    `${source.toLocaleString('en')}-character source, too short to be all of it, so the model probably dropped part`
  )
}

export interface StreamedCompletion {
  content: string
  finishReason: string | null
  model: string | null
  /** A failure the server reported inside the stream, after its 200. */
  error: string | null
  /** False when not one `data:` event was readable — not a stream at all. */
  sawData: boolean
}

/**
 * Reads a streamed (server-sent events) chat completion as it arrives.
 *
 * Bytes arrive in arbitrary pieces, so a line can be cut anywhere — including
 * mid-JSON — and only complete lines are parsed. `data: [DONE]` ends the
 * stream; `data: {...}` carries `choices[0].delta.content`, a `finish_reason`
 * on the last chunk and usually `model`. A server can also report a failure
 * MID-STREAM as `data: {"error": ...}` after the 200 has been sent, so the HTTP
 * status alone does not say the answer is complete; that error is surfaced
 * rather than read as a short translation. Anything that is not a `data:` line
 * (comments, keep-alives, `event:` lines) is ignored.
 */
export function createStreamReader() {
  let buffer = ''
  let content = ''
  let finishReason: string | null = null
  let model: string | null = null
  let error: string | null = null
  let sawData = false

  const readLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) return
    const data = trimmed.slice(5).trim()
    if (!data || data === '[DONE]') return
    let json: unknown
    try {
      json = JSON.parse(data)
    } catch {
      return
    }
    sawData = true
    const obj = json as {
      model?: unknown
      error?: unknown
      choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }>
    }
    if (obj.error != null) {
      error ??= readErrorBody(data).message ?? 'The endpoint reported an error mid-stream'
      return
    }
    if (typeof obj.model === 'string' && obj.model) model = obj.model
    const choice = obj.choices?.[0]
    if (typeof choice?.delta?.content === 'string') content += choice.delta.content
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason
  }

  return {
    push(chunk: string): void {
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        readLine(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
    },
    /** Everything read, after flushing a last line that had no newline. */
    finish(): StreamedCompletion {
      if (buffer) readLine(buffer)
      buffer = ''
      return { content, finishReason, model, error, sawData }
    },
  }
}

/**
 * Below this, an answer identical to its source is accepted. A sentence that
 * comes back unchanged was not translated; a one-word or very short overview
 * ("TBA", a title, a name) can legitimately be the same in both languages, and
 * refusing it would leave it pending and re-send it on every run, forever.
 */
export const ECHO_CHECK_MIN_CHARS = 40

function normalizeForEcho(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Model ids from an OpenAI-style `/models` listing; anything else is empty. */
export function readModelList(json: unknown): string[] {
  const data = (json as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const ids = data
    .map((m) => (m && typeof (m as { id?: unknown }).id === 'string' ? (m as { id: string }).id : null))
    .filter((id): id is string => !!id)
  return [...new Set(ids)].sort()
}
