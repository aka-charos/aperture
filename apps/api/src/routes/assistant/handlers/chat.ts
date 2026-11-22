/**
 * Chat streaming handler with AI SDK v5 + Tool UI
 * https://www.tool-ui.com/docs/quick-start
 *
 * Uses a custom stream transformer to buffer tool calls until complete,
 * avoiding issues with @assistant-ui/react expecting tool args to stream in order.
 * See: https://www.aha.io/engineering/articles/streaming-ai-responses-incomplete-json
 */
import { Readable } from 'node:stream'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import {
  streamText,
  convertToModelMessages,
  stepCountIs,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type StepResult,
  type UIMessage,
} from 'ai'
import { getChatModelInstance, getEmbeddingInvocation, withInferenceContext, getLibraryScopeForUser } from '@aperture/core'
import { requireAuth, type SessionUser } from '../../../plugins/auth.js'
import { requireCapability } from '../../../lib/permissions.js'
import { getMediaServerInfo, buildSystemPrompt, applyN8nPreProcess, classifyIntent, latestUserText, assistantErrorText, loadConversationHistory, withUnwatchedFilter, createStatusEmitter, withStatusEvents, withRequestContext, withLibraryScope } from '../helpers/index.js'
import { buildToolCatalog, DISCOVERY_PROMPT } from '../tools/index.js'
import { withToolErrorHandling } from '../tools/utils.js'
import { toolsUnderLimits, turnStatedLimits } from '../tools/titleLimits.js'
import { persistTurn, persistQuestion, type TurnPart } from '../helpers/persistTurn.js'
import { markTurnStarted, markTurnFinished, registerTurnStop } from '../helpers/activeTurns.js'
import { STOPPED, untilStopped } from '../helpers/untilStopped.js'
import {
  createTextLeakFilter,
  hasLeakedToolMarkup,
  stripLeakedToolMarkup,
  withoutLeakedToolMarkup,
} from '../helpers/leakedToolMarkup.js'
import type { ToolContext } from '../types.js'

interface ChatBody {
  messages: UIMessage[]
}

/**
 * Model round trips per turn — a step is one generation plus any tools it calls,
 * NOT one tool call (a step can call several in parallel).
 *
 * The loop only consults `stopWhen` after a step that called tools, so the last
 * step's results are fetched and then never sent back to the model: nothing is
 * left to read them. A turn that spent every step searching therefore ended with
 * no prose at all — the user saw five "No results found" strips and nothing else,
 * because tool results stream to the client independently of the model composing
 * an answer from them.
 *
 * `prepareStep` closes that hole by taking the tools away on the final step, so
 * the model has to write. Note this costs no retrieval: results from the last
 * step could never reach the model anyway, so the effective tool budget was
 * always MAX_STEPS - 1 and this only repurposes a step that was already dead.
 */
const MAX_STEPS = 5

/**
 * Said to the model whenever its tools are taken away (the last step, the
 * "answer now" retry). Told only by `toolChoice: 'none'`, DeepSeek went on
 * searching in its own markup, which the provider then passed through as the
 * answer (F-204, helpers/leakedToolMarkup.ts).
 */
const ANSWER_NOW_NOTE =
  'No tools can be called for the rest of this turn. Answer the user now, in plain prose, from the results you already have. If those did not find what they asked for, say so plainly and suggest what they could tell you to narrow it down. Never write a tool call, function-call syntax or any markup.'

/**
 * Creates a TransformStream that transforms tool-input streaming events
 * into a single complete event. This fixes compatibility issues with
 * @assistant-ui/react which expects tool args to be appended in order.
 *
 * Some models (like GPT-4.1-mini) stream JSON properties in different orders,
 * breaking the "append only" assumption in assistant-ui.
 *
 * Strategy:
 * - Skip tool-input-start (we'll emit tool-input-available instead)
 * - Skip tool-input-delta (causes the argsText error)
 * - Keep tool-input-available (has complete args, frontend needs this)
 * - Keep tool-output-available (has results)
 */
function createToolBufferingStream(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()

  // Buffer for accumulating SSE data
  let buffer = ''
  // Tool calls the model wrote as text never reach the reader (F-204).
  const leaks = createTextLeakFilter()
  const dataEvent = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)

  return new TransformStream({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true })

      // Process complete SSE events (end with \n\n)
      const events = buffer.split('\n\n')
      // Keep the last incomplete event in the buffer
      buffer = events.pop() || ''

      for (const event of events) {
        if (!event.trim()) continue

        // Parse SSE event to get data
        const lines = event.split('\n')
        let eventData = ''

        for (const line of lines) {
          if (line.startsWith('data:')) {
            eventData = line.slice(5).trim()
          }
        }

        // Parse JSON data to check the type field
        let dataType = ''
        let parsed: { type?: string; id?: string; delta?: string } | null = null
        try {
          parsed = JSON.parse(eventData)
          dataType = parsed?.type || ''
        } catch {
          // If we can't parse, pass through
        }

        // Text is sent as it is cleared: markup removed, a possible opener
        // held back until it is clearly prose (helpers/leakedToolMarkup.ts).
        if (parsed && dataType === 'text-delta' && typeof parsed.id === 'string') {
          const delta = leaks.push(parsed.id, typeof parsed.delta === 'string' ? parsed.delta : '')
          if (delta) controller.enqueue(dataEvent({ ...parsed, delta }))
          continue
        }
        if (parsed && dataType === 'text-end' && typeof parsed.id === 'string') {
          const rest = leaks.end(parsed.id)
          if (rest) controller.enqueue(dataEvent({ type: 'text-delta', id: parsed.id, delta: rest }))
        }

        // Filter out ONLY the streaming delta events
        // - tool-input-start: SKIP (we'll use tool-input-available instead)
        // - tool-input-delta: SKIP (causes the argsText append error)
        // - tool-input-available: KEEP (has complete args, needed by frontend)
        // - tool-output-available: KEEP (has results)
        if (dataType === 'tool-input-start' || dataType === 'tool-input-delta') {
          continue // Skip streaming events
        }

        // Emit the event
        controller.enqueue(encoder.encode(event + '\n\n'))
      }
    },
    flush(controller) {
      // Emit any remaining buffered data
      if (buffer.trim()) {
        controller.enqueue(encoder.encode(buffer))
      }
    },
  })
}

/**
 * Cards in a tool result — `{ items }` plus every `{ carousels: [{ items }] }`,
 * the two shapes the content tools return (see helpers/unwatched.ts, which
 * walks the same containers to filter them).
 *
 * Deliberately shape-tolerant rather than typed against the tool results: this
 * exists only to make a log line legible, and a tool whose payload it does not
 * recognise must log a 0, never throw inside onStepFinish.
 */
function countCards(value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0
  const record = value as Record<string, unknown>
  let count = Array.isArray(record.items) ? record.items.length : 0
  if (Array.isArray(record.carousels)) {
    for (const carousel of record.carousels) {
      if (typeof carousel !== 'object' || carousel === null) continue
      const items = (carousel as Record<string, unknown>).items
      if (Array.isArray(items)) count += items.length
    }
  }
  return count
}

/** `"getWatchHistory:30"` — the one line that explains a wall of posters. */
function describeToolResult(result: { toolName: string; output?: unknown }): string {
  return `${result.toolName}:${countCards(result.output)}`
}

export function registerChatHandler(fastify: FastifyInstance) {
  fastify.post<{ Body: ChatBody }>(
    '/api/assistant/chat',
    { preHandler: [requireAuth, requireCapability('assistant')], schema: { tags: ["ai-assistant"] } },
    async (request: FastifyRequest<{ Body: ChatBody }>, reply: FastifyReply) => {
      const user = request.user as SessionUser
      const { messages } = request.body

      if (!messages || !Array.isArray(messages)) {
        return reply.status(400).send({ error: 'Messages array is required' })
      }

      try {
        const chatModel = await getChatModelInstance()
        const embedding = await getEmbeddingInvocation()
        const mediaServer = await getMediaServerInfo()
        // Composer toggle: only suggest titles the user hasn't watched. Enforced
        // on tool output (see withUnwatchedFilter) so it holds regardless of
        // whether the model honours the instruction.
        const excludeWatched = request.headers['x-exclude-watched'] === 'true'

        if (!embedding.setId) {
          return reply.status(500).send({ error: 'Embedding model not configured' })
        }

        const conversationId =
          typeof request.headers['x-conversation-id'] === 'string'
            ? request.headers['x-conversation-id'].trim()
            : ''

        // onError replaces the SDK's masked "An error occurred" with a stable
        // AI_ERROR:<code>:<detail> string the frontend maps to localized copy.
        // Needed in BOTH places below: this one covers everything execute does,
        // the one on toUIMessageStream covers mid-stream model/provider failures.
        // Ends this turn when the reader presses Stop (POST …/conversations/:id/stop).
        // Not tied to the request closing: leaving the conversation or the tab
        // must let the turn finish and be saved (helpers/activeTurns.ts).
        const stop = new AbortController()
        let releaseStop = () => {}

        const onStreamError = (error: unknown) => {
          fastify.log.error({ err: error }, 'Assistant stream error')
          // The turn is over however badly. Without this the conversation keeps
          // telling a returning reader that an answer is coming until the
          // staleness sweep gives up on it fifteen minutes later.
          if (conversationId) markTurnFinished(conversationId)
          releaseStop()
          return assistantErrorText(error)
        }

        // Bill every model this turn runs to the conversation, for the AI spend
        // dashboard. A chat turn is the one place where several models fire for a
        // single user action (intent routing, tools, discovery, the completion),
        // so the conversation total is the only meaningful per-turn cost.
        // createUIMessageStream invokes `execute` synchronously, so this scope
        // covers all of it — see core lib/inferenceContext.ts.
        const inferenceContext = {
          feature: 'assistant.chat',
          sessionId: conversationId || undefined,
          userId: user.id,
        }

        // Everything slow runs INSIDE execute, on an already-open stream, so each
        // phase can report itself to the UI (transient `data-status` parts) rather
        // than the user watching one static "Thinking…" through prompt building,
        // intent routing and the whole discovery pipeline.
        //
        // Error behaviour is unchanged in kind: the SDK catches a rejected execute
        // and enqueues `{ type: 'error', errorText: onError(err) }` — exactly the
        // `start` + `error` pair the pre-stream failure path (see the catch below)
        // builds by hand. So a failure while building the prompt or routing intent
        // still reaches the client as a coded, localizable string.
        const stream = withInferenceContext(inferenceContext, () =>
          createUIMessageStream({
          onError: onStreamError,
          execute: async ({ writer }) => {
            // Creates the assistant message client-side; must precede any part.
            writer.write({ type: 'start' })
            const emit = createStatusEmitter(writer)

            emit('preparing')
            const systemPrompt = await buildSystemPrompt(
              user.id,
              user.isAdmin,
              mediaServer?.name,
              excludeWatched
            )

            // What this viewer may open: the libraries the media server lets
            // them into, those enabled here, and their parental rating. During
            // an assumption this is the assumed account's, which is the point.
            const scope = await getLibraryScopeForUser(user.id)

            // Create tool context
            const toolContext: ToolContext = {
              userId: user.id,
              isAdmin: user.isAdmin,
              scope,
              // setId is "provider:model", plus "~<mode>" when the embeddings
              // role names a retrieval mode.
              embedding,
              mediaServer,
              excludeWatched,
              // Only the discovery tool reads this: it hides nine sequential
              // stages behind one tool call, so the per-tool wrapper below would
              // otherwise go quiet for the longest stretch of the turn.
              onStatus: emit,
            }

            // Rebuild prior turns from the persisted conversation (the source of
            // truth). The client's chat runtime is remounted — and emptied — whenever
            // a conversation is (re)loaded or first assigned an id, so a follow-up
            // would otherwise arrive with no history and the assistant would both
            // forget and improvise a fresh, unrelated answer. The conversation id is
            // sent as a header; history is scoped to this user. Falls back to the
            // client-sent messages when there's no id / no stored history.
            let baseMessages: UIMessage[] = messages
            if (conversationId) {
              try {
                const history = await loadConversationHistory(conversationId, user.id)
                if (history.length > 0) {
                  // DB history is authoritative for prior turns; append only the newly
                  // typed message (the client's last) to avoid double-counting the
                  // turns it still holds in a continuous, un-remounted session.
                  const lastClientMessage = messages[messages.length - 1]
                  baseMessages = lastClientMessage ? [...history, lastClientMessage] : history
                }
              } catch (err) {
                fastify.log.warn(
                  { err, conversationId },
                  'Failed to load conversation history; using client messages as-is'
                )
              }
            }

            // Optional n8n pre-processing hook (fails open if n8n is unreachable)
            const { messages: processedMessages, systemAppend } = await applyN8nPreProcess(
              baseMessages,
              { id: user.id, isAdmin: user.isAdmin }
            )

            // Route intent: 'discovery' adds the findCandidatesInLibrary tool, which
            // gathers web-sourced candidates itself (inside its execute, on the Web
            // Search role) so the assistant can stream its opening line before that
            // slow work runs; 'library' (the default) leaves the assistant untouched.
            // Fails open to library.

            // The question goes in NOW, not with the answer at the end. A turn
            // runs for minutes, and a reader who came back to the conversation
            // while it was working found it entirely empty — which reads as a
            // lost conversation rather than as work in progress. Marking the
            // turn active is what lets that reader be told an answer is coming.
            if (conversationId) {
              markTurnStarted(conversationId)
              releaseStop = registerTurnStop(conversationId, user.id, stop)
              await persistQuestion({
                conversationId,
                userId: user.id,
                userText: latestUserText(messages),
                log: request.log,
              })
            }

            emit('understanding')
            const intent = await classifyIntent(processedMessages)
            request.log.info({ intent }, 'Assistant intent classified')
            // What the user actually typed this turn. Drives the discovery search,
            // and is stamped onto every card list so the UI can act on the request
            // later (naming a playlist after it) without re-reading the thread.
            const userRequest = latestUserText(processedMessages)
            const isDiscovery = intent === 'discovery'
            const discoveryAppend = isDiscovery ? DISCOVERY_PROMPT : ''

            // The whole catalog, assembled in one place (tools/index.ts) so the
            // schema test checks exactly what is sent here. On a discovery turn
            // it adds findCandidatesInLibrary and drops the tools it duplicates.
            const allTools = await buildToolCatalog(
              toolContext,
              isDiscovery ? { userRequest } : null
            )
            // Backstop: uncaught tool errors become { id, error } payloads instead
            // of aborting the stream with a masked "An error occurred". Wraps the
            // unwatched filter too, so a failure there can't abort the stream.
            // withStatusEvents wraps that so entering a tool is reported before any
            // of it runs; withRequestContext is outermost because it stamps the
            // finished result, once the filter has settled which cards remain.
            // withLibraryScope is innermost and unconditional: it is a
            // permission, so no card may reach a later wrapper — or the model —
            // before it has been filtered.
            const scopedTools = withLibraryScope(allTools, scope)
            const tools = withRequestContext(
              withStatusEvents(
                withToolErrorHandling(
                  excludeWatched ? withUnwatchedFilter(scopedTools, user.id) : scopedTools
                ),
                emit
              ),
              userRequest
            )

            request.log.info(
              {
                toolCount: Object.keys(tools).length,
                model: typeof chatModel === 'string' ? chatModel : chatModel.modelId,
                excludeWatched,
              },
              'Starting chat stream'
            )

            const system = [systemPrompt, systemAppend, discoveryAppend].filter(Boolean).join('\n\n')
            // A leaked call left in an earlier answer is copied by the model as
            // the way to search here, so it never reaches it (F-204).
            const modelMessages = withoutLeakedToolMarkup(convertToModelMessages(processedMessages))

            // What the reader has been shown, kept as it streams so a stopped turn
            // can be saved as far as it got: every finished step, plus the text of
            // the step that was still being written.
            const finishedSteps: StepResult<typeof tools>[] = []
            let unfinishedText = ''
            const trackText = ({ chunk }: { chunk: { type: string; text?: string } }) => {
              if (chunk.type === 'text-delta' && chunk.text) unfinishedText += chunk.text
            }

            // Stream the response using AI SDK v5
            // stopWhen allows the model to continue generating text after tool results
            const result = streamText({
              model: chatModel,
              system,
              messages: modelMessages,
              tools,
              toolChoice: 'auto',
              stopWhen: stepCountIs(MAX_STEPS),
              // Stop ends the model call itself, not just the browser's reading of it.
              abortSignal: stop.signal,
              onChunk: trackText,
              // stepNumber is 0-indexed, so MAX_STEPS - 1 is the last step the
              // loop will run. Forcing toolChoice 'none' there turns "ran out of
              // budget mid-search" into "answered with whatever it found", which
              // is worse than a good answer and far better than silence.
              prepareStep: ({ stepNumber, steps }) => {
                if (stepNumber !== MAX_STEPS - 1) {
                  // Once a turn has stated limits, the tools that cannot honour
                  // them stop being on offer: an answer held to "under 90 minutes"
                  // must not be padded with whatever is top rated.
                  return turnStatedLimits(steps)
                    ? { activeTools: toolsUnderLimits(Object.keys(tools) as (keyof typeof tools)[]) }
                    : undefined
                }
                // Warn, not info: reaching this means the model burned every
                // search it had. The turn still answers, but something upstream
                // (a filter returning nothing, a tool it can't drive) made it
                // spend the whole budget looking.
                request.log.warn(
                  { stepNumber, maxSteps: MAX_STEPS },
                  'Step budget exhausted — forcing an answer without tools'
                )
                return { toolChoice: 'none', system: `${system}\n\n${ANSWER_NOW_NOTE}` }
              },
              onStepFinish: (step) => {
                finishedSteps.push(step)
                unfinishedText = ''
                request.log.info(
                  {
                    // Tool NAMES and card counts, not Object.keys(step) — that
                    // was the same seven strings every time and said nothing.
                    // When a turn comes back with the wrong content, "which
                    // tool, returning how many cards" is the entire question,
                    // and reconstructing it from poster requests in the access
                    // log is not a debugging strategy.
                    tools: step.toolCalls?.map((call) => call.toolName) ?? [],
                    results: step.toolResults?.map(describeToolResult) ?? [],
                    hasText: !!step.text,
                    textLength: step.text?.length,
                  },
                  'Step finished'
                )
                // Tools have returned; whatever comes next is the model writing
                // prose, which is a meaningfully different wait to sit through.
                if (step.toolResults?.length) emit('composing')
              },
            })

            // sendStart: false — `start` was already written above, and a second
            // one would open a second assistant message.
            writer.merge(result.toUIMessageStream({ sendStart: false, onError: onStreamError }))

            // The step budget is not the only way a turn ends without an answer,
            // and it turned out not to be the common one. The loop also stops
            // the moment a step calls no tools — normally because the model just
            // wrote the answer, but a model that returns an EMPTY step ends the
            // turn exactly the same way. Measured on deepseek-v4-flash: step 1
            // wrote a 122-character opener and called the discovery tool, step 2
            // came back `tools: [], hasText: false`, and the reader was left
            // with fifteen cards under a sentence that stops mid-clause. No
            // warning fired, because prepareStep only guards the budget and only
            // two of five steps had been spent.
            //
            // So the guarantee has to be about the ANSWER, not the budget: if
            // the last step wrote nothing, ask once more with the tools taken
            // away. Only the final step counts — an opener before a tool call is
            // not an answer, which is precisely the case that fails here.
            // A Stop ends the wait at once (helpers/untilStopped.ts); the turn is
            // then saved from the steps it finished and the text it was writing.
            const awaitedSteps = await untilStopped(result.steps, stop.signal)
            let stopped = awaitedSteps === STOPPED
            const steps = awaitedSteps === STOPPED ? finishedSteps : awaitedSteps
            // Everything the answer is made of, in order. Rebuilt from the
            // steps rather than taken off the UI stream, because this has to
            // happen whether or not a browser is still attached — the whole
            // point of saving it here (see helpers/persistTurn.ts).
            const turnParts: TurnPart[] = []
            const collect = (from: readonly StepResult<typeof tools>[]) => {
              for (const step of from) {
                const text = stripLeakedToolMarkup(step.text ?? '')
                if (text.trim()) turnParts.push({ type: 'text', text })
                for (const call of step.toolResults ?? []) {
                  turnParts.push({
                    type: 'tool',
                    toolCallId: call.toolCallId,
                    toolName: call.toolName,
                    args: call.input,
                    result: call.output,
                  })
                }
              }
            }
            collect(steps)

            // A last step that wrote a tool call as text did not answer either,
            // whatever prose came before the markup (F-204).
            const lastText = steps.at(-1)?.text ?? ''
            const leaked = hasLeakedToolMarkup(lastText)
            if (!stopped && (leaked || !stripLeakedToolMarkup(lastText).trim())) {
              request.log.warn(
                { steps: steps.length, maxSteps: MAX_STEPS, leakedToolMarkup: leaked },
                leaked
                  ? 'Turn ended on a tool call written as text — asking again without tools'
                  : 'Turn ended with no answer — asking again without tools'
              )
              emit('composing')
              unfinishedText = ''
              const forced = streamText({
                model: chatModel,
                system: `${system}\n\n${ANSWER_NOW_NOTE}`,
                // The model's own turn so far: its opener, its tool calls and
                // their results. Without them the retry has no idea what those
                // fifteen cards are. Its leaked markup is left out, or it reads
                // as the way to continue.
                messages: withoutLeakedToolMarkup([
                  ...modelMessages,
                  ...(await result.response).messages,
                ]),
                // Tools stay declared but unusable: a history holding tool calls
                // is only valid against the tool set that produced it, and
                // toolChoice 'none' is what makes this a second attempt at
                // prose rather than a second attempt at searching.
                tools,
                toolChoice: 'none',
                abortSignal: stop.signal,
                onChunk: trackText,
              })
              writer.merge(forced.toUIMessageStream({ sendStart: false, onError: onStreamError }))
              // One retry, then let it go: the cards are still a useful answer,
              // and a third round trip on a turn that already took two minutes
              // spends the reader's time to say the same nothing twice.
              const forcedSteps = await untilStopped(forced.steps, stop.signal)
              if (forcedSteps === STOPPED) {
                stopped = true
              } else {
                const forcedText = forcedSteps.map((step) => step.text ?? '').join('')
                if (!stripLeakedToolMarkup(forcedText).trim()) {
                  request.log.warn(
                    {
                      model: typeof chatModel === 'string' ? chatModel : chatModel.modelId,
                      leakedToolMarkup: hasLeakedToolMarkup(forcedText),
                    },
                    'Forced answer came back empty too'
                  )
                }
                collect(forcedSteps)
              }
            }

            if (stopped) {
              // The text the reader watched arrive in the step that was cut off.
              const unfinished = stripLeakedToolMarkup(unfinishedText)
              if (unfinished.trim()) turnParts.push({ type: 'text', text: unfinished })
              request.log.info(
                { conversationId, savedParts: turnParts.length },
                'Turn stopped by the reader'
              )
            }

            // Written here, from inside the request that produced it, rather
            // than by the browser after the fact. A reader who switches
            // conversation mid-turn used to lose the entire exchange — question
            // and answer both, since the client saved them as one batch once
            // `isRunning` went false, and switching empties the runtime first.
            if (conversationId) {
              await persistTurn({
                conversationId,
                userId: user.id,
                parts: turnParts,
                log: request.log,
              })
              // Cleared after the write, never before: a reader polling this
              // conversation takes "no longer generating" as "the answer is
              // saved", and clearing first would hand them an empty turn.
              markTurnFinished(conversationId)
            }
            releaseStop()
          },
          })
        )

        const webResponse = createUIMessageStreamResponse({ stream })

        // Forward status + headers to Fastify
        reply.status(webResponse.status)
        webResponse.headers.forEach((value: string, key: string) => reply.header(key, value))

        // Pipe through the tool buffering transform to fix streaming order issues
        // Then pipe to Node response
        const bufferedStream = webResponse.body!.pipeThrough(createToolBufferingStream())
        const nodeStream = Readable.fromWeb(
          bufferedStream as Parameters<typeof Readable.fromWeb>[0]
        )

        return reply.send(nodeStream)
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error'
        const errorStack = err instanceof Error ? err.stack : undefined
        fastify.log.error({ err, errorMessage, errorStack }, 'Assistant chat error')

        if (reply.raw.headersSent) {
          reply.raw.end()
          return
        }

        // Only pre-flight failures reach here now (resolving the configured
        // models, opening the stream) — anything thrown inside execute is caught
        // by the SDK and routed through onStreamError instead. A bare 500 would
        // be swallowed silently by the chat UI, so return a UI-message stream:
        // `start` creates the assistant message, `error` carries the coded
        // message the frontend localizes — same path as mid-stream errors.
        const errorText = assistantErrorText(err)
        const webResponse = createUIMessageStreamResponse({
          stream: createUIMessageStream({
            execute: ({ writer }) => {
              writer.write({ type: 'start' })
              writer.write({ type: 'error', errorText })
            },
          }),
        })
        reply.status(webResponse.status)
        webResponse.headers.forEach((value: string, key: string) => reply.header(key, value))
        return reply.send(Readable.fromWeb(webResponse.body! as Parameters<typeof Readable.fromWeb>[0]))
      }
    }
  )
}
