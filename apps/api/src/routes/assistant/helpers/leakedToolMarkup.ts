/**
 * Tool calls a model wrote as prose (pure, `test:assistant`).
 *
 * DeepSeek models write a tool call in their own markup, which the provider
 * normally turns into a real call before it reaches us. When the tools are
 * switched off for a step (the last step of the budget, the "answer now"
 * retry), the provider has nothing to turn it into and passes the markup
 * through as TEXT. The reader then gets a block of `<｜｜DSML｜｜ invoke …>` lines
 * as the answer, it is saved, and the next turn sends it back to the model as
 * its own earlier reply, so it copies the pattern even with the tools on: no
 * call is made, and the turn ends on markup again (F-204).
 *
 * The markup is never prose. Everything here removes it: from the text the
 * reader watches arrive, from what is saved, and from what is sent back to the
 * model. Only DeepSeek's two formats are recognised. Their delimiters use the
 * fullwidth bar `｜` (or the `DSML` tag), which ordinary prose never writes, so
 * nothing a person could mean is ever removed. A model leaking another format
 * gets its own pattern here, not a looser one.
 */
import type { ModelMessage } from 'ai'

const BAR = '[\\uFF5C|]'
const SEP = '[\\u2581_ ]'

/** One kind of leaked block: how it opens, and the tag that ends it. */
interface BlockKind {
  open: RegExp
  /** Built per match: the closer depends on the name the opener used. */
  close: (opener: RegExpExecArray) => RegExp
  /** true: the block ends at the LAST closer (repeated calls, no wrapper). */
  lastCloser: boolean
}

const BLOCKS: BlockKind[] = [
  // DeepSeek V3.2+: <｜｜DSML｜｜ calls> … </｜｜DSML｜｜ calls>
  {
    open: new RegExp(`<${BAR}{1,2}\\s*DSML\\s*${BAR}{1,2}\\s*((?:function_)?calls)\\s*>`, 'u'),
    close: (m) => new RegExp(`</${BAR}{1,2}\\s*DSML\\s*${BAR}{1,2}\\s*${m[1]}\\s*>`, 'u'),
    lastCloser: false,
  },
  // The same calls written without their wrapper: one or more invokes.
  {
    open: new RegExp(`<${BAR}{1,2}\\s*DSML\\s*${BAR}{1,2}\\s*invoke\\b[^>]*>`, 'u'),
    close: () => new RegExp(`</${BAR}{1,2}\\s*DSML\\s*${BAR}{1,2}\\s*invoke\\s*>`, 'gu'),
    lastCloser: true,
  },
  // DeepSeek V3: <｜tool▁calls▁begin｜> … <｜tool▁calls▁end｜>
  {
    open: new RegExp(`<\\uFF5C\\s*tool${SEP}calls${SEP}begin\\s*\\uFF5C>`, 'u'),
    close: () => new RegExp(`<\\uFF5C\\s*tool${SEP}calls${SEP}end\\s*\\uFF5C>`, 'u'),
    lastCloser: false,
  },
  // A single V3 call without the outer pair.
  {
    open: new RegExp(`<\\uFF5C\\s*tool${SEP}call${SEP}begin\\s*\\uFF5C>`, 'u'),
    close: () => new RegExp(`<\\uFF5C\\s*tool${SEP}call${SEP}end\\s*\\uFF5C>`, 'gu'),
    lastCloser: true,
  },
]

/** A stray special token: <｜end▁of▁sentence｜>, <｜Assistant｜>. */
const LONE_TOKEN = /<｜[^<>\n]{0,60}｜>/gu

/** Cheap gate: text without any of this is returned untouched. */
const ANY_MARKUP = new RegExp(`<${BAR}{1,2}\\s*DSML|<\\uFF5C`, 'u')

/** The longest an opener can be while still incomplete (held back mid-stream). */
const MAX_PARTIAL_OPENER = 64

function firstBlock(text: string): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null
  for (const kind of BLOCKS) {
    const opener = kind.open.exec(text)
    if (!opener || (best && opener.index >= best.start)) continue
    const after = opener.index + opener[0].length
    const rest = text.slice(after)
    let end = text.length
    if (kind.lastCloser) {
      let last: RegExpExecArray | null = null
      const closer = kind.close(opener)
      for (let m = closer.exec(rest); m; m = closer.exec(rest)) last = m
      if (last) end = after + last.index + last[0].length
    } else {
      const m = kind.close(opener).exec(rest)
      if (m) end = after + m.index + m[0].length
    }
    best = { start: opener.index, end }
  }
  return best
}

function removeBlocks(text: string): string {
  let out = text
  for (let block = firstBlock(out); block; block = firstBlock(out)) {
    out = out.slice(0, block.start) + out.slice(block.end)
  }
  return out.replace(LONE_TOKEN, '')
}

/** Whether the text holds tool-call markup a model wrote instead of calling. */
export function hasLeakedToolMarkup(text: string | undefined | null): boolean {
  if (!text || !ANY_MARKUP.test(text)) return false
  return firstBlock(text) !== null || new RegExp(LONE_TOKEN.source, 'u').test(text)
}

/**
 * The text without leaked markup. Text holding none comes back as it was,
 * byte for byte; where a block was cut, the blank lines it leaves are closed.
 * An unfinished block (the stream was cut off inside it) runs to the end.
 */
export function stripLeakedToolMarkup(text: string): string {
  if (!text || !ANY_MARKUP.test(text)) return text
  const cleaned = removeBlocks(text)
  if (cleaned === text) return text
  return cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trimEnd()
}

/**
 * The part of a text still being written that is safe to show now: markup
 * removed, and a trailing `<` or `<｜…` that may yet become an opener held
 * back. Each answer is a prefix of the next one for the same growing text,
 * which is what lets a stream send only the difference.
 */
export function streamSafeText(text: string): string {
  const cleaned = ANY_MARKUP.test(text) ? removeBlocks(text) : text
  const lt = cleaned.lastIndexOf('<')
  if (lt === -1) return cleaned
  const tail = cleaned.slice(lt)
  const couldOpen =
    tail.length <= MAX_PARTIAL_OPENER &&
    !tail.includes('>') &&
    (tail.length === 1 || tail[1] === '｜' || tail[1] === '|' || tail[1] === '/')
  return couldOpen ? cleaned.slice(0, lt) : cleaned
}

/**
 * Filters streamed text parts by id: `push` answers what to send for a delta
 * (possibly nothing), `end` what is left to send before the part closes.
 */
export function createTextLeakFilter() {
  const parts = new Map<string, { raw: string; sent: string }>()
  const difference = (state: { sent: string }, next: string): string => {
    // Never retract: a shorter or diverging answer sends nothing more.
    if (!next.startsWith(state.sent)) return ''
    const add = next.slice(state.sent.length)
    state.sent = next
    return add
  }
  return {
    push(id: string, delta: string): string {
      const state = parts.get(id) ?? { raw: '', sent: '' }
      parts.set(id, state)
      state.raw += delta
      return difference(state, streamSafeText(state.raw))
    },
    end(id: string): string {
      const state = parts.get(id)
      if (!state) return ''
      parts.delete(id)
      // Whitespace already sent stays sent; only what follows it matters.
      const final = ANY_MARKUP.test(state.raw) ? removeBlocks(state.raw).trimEnd() : state.raw
      return difference(state, final)
    },
  }
}

/**
 * Model history without leaked markup in the assistant's own turns. An
 * assistant message left with nothing is dropped. Messages holding none are
 * passed through as the same objects.
 */
export function withoutLeakedToolMarkup(messages: ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = []
  for (const message of messages) {
    if (message.role !== 'assistant') {
      out.push(message)
      continue
    }
    if (typeof message.content === 'string') {
      if (!hasLeakedToolMarkup(message.content)) {
        out.push(message)
        continue
      }
      const text = stripLeakedToolMarkup(message.content)
      if (text.trim()) out.push({ ...message, content: text })
      continue
    }
    if (!message.content.some((part) => part.type === 'text' && hasLeakedToolMarkup(part.text))) {
      out.push(message)
      continue
    }
    const content = message.content.flatMap((part) => {
      if (part.type !== 'text' || !hasLeakedToolMarkup(part.text)) return [part]
      const text = stripLeakedToolMarkup(part.text)
      return text.trim() ? [{ ...part, text }] : []
    })
    if (content.length > 0) out.push({ ...message, content })
  }
  return out
}
