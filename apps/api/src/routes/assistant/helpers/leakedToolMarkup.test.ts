/**
 * Tool calls written as prose (helpers/leakedToolMarkup.ts, F-204).
 *
 * The bug this pins: with its tools switched off, DeepSeek wrote its next
 * search as `<｜｜DSML｜｜ calls>` text; the reader got that block as the answer,
 * it was saved, and the next turn copied it with the tools on.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { ModelMessage } from 'ai'
import {
  createTextLeakFilter,
  hasLeakedToolMarkup,
  streamSafeText,
  stripLeakedToolMarkup,
  withoutLeakedToolMarkup,
} from './leakedToolMarkup.js'

const B = '｜｜'
const dsml = (tag: string) => `<${B}DSML${B} ${tag}>`
const dsmlEnd = (tag: string) => `</${B}DSML${B} ${tag}>`

/** The turn-2 answer from the conversation that found this, verbatim in shape. */
const LEAKED = [
  'That narrows it a lot. Let me dig into the library.',
  '',
  dsml('calls'),
  `${dsml('invoke name="findCandidatesInLibrary"')}`,
  `${dsml('parameter name="type" string="true"')}movies${dsmlEnd('parameter')}`,
  `${dsml('parameter name="yearMin" string="false"')}1950${dsmlEnd('parameter')}`,
  dsmlEnd('invoke'),
  `${dsml('invoke name="searchByKeyword"')}`,
  `${dsml('parameter name="keyword" string="true"')}lighthouse${dsmlEnd('parameter')}`,
  dsmlEnd('invoke'),
  dsmlEnd('calls'),
].join('\n')

test('a DSML calls block is removed and the prose before it kept', () => {
  assert.equal(hasLeakedToolMarkup(LEAKED), true)
  assert.equal(stripLeakedToolMarkup(LEAKED), 'That narrows it a lot. Let me dig into the library.')
})

test('an answer that is only markup strips to nothing', () => {
  const only = LEAKED.split('\n').slice(2).join('\n')
  assert.equal(stripLeakedToolMarkup(only), '')
})

test('prose after a closed block survives', () => {
  const text = `Searching.\n${dsml('calls')}\n${dsml('invoke name="x"')}${dsmlEnd('invoke')}\n${dsmlEnd('calls')}\nDone.`
  assert.equal(stripLeakedToolMarkup(text), 'Searching.\n\nDone.')
})

test('an unterminated block runs to the end of the text', () => {
  const cut = `Here goes.\n${dsml('calls')}\n${dsml('invoke name="searchContent"')}\n${dsml('parameter name="q"')}lig`
  assert.equal(stripLeakedToolMarkup(cut), 'Here goes.')
})

test('invokes without their wrapper are removed, every one of them', () => {
  const text = `A.\n${dsml('invoke name="a"')}x${dsmlEnd('invoke')}\n${dsml('invoke name="b"')}y${dsmlEnd('invoke')}`
  assert.equal(stripLeakedToolMarkup(text), 'A.')
})

test("DeepSeek V3's older call format and stray special tokens are removed", () => {
  const v3 =
    'Looking.\n<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>searchContent\n```json\n{"q":"x"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>'
  assert.equal(stripLeakedToolMarkup(v3), 'Looking.')
  assert.equal(stripLeakedToolMarkup('Done.<｜end▁of▁sentence｜>'), 'Done.')
})

test('ordinary prose comes back as the same string, angle brackets and pipes included', () => {
  for (const text of [
    'Plain answer.\n\n\n  with odd spacing  ',
    'If a < b and c > d, pick <i>Stalker</i> | or the other one.',
    'A table: | Title | Year |',
    '<|im_end|> belongs to another model and is left alone',
  ]) {
    assert.equal(stripLeakedToolMarkup(text), text)
    assert.equal(hasLeakedToolMarkup(text), false)
  }
})

test('mid-stream, a possible opener is held back and nothing of the markup is shown', () => {
  assert.equal(streamSafeText('Let me look <'), 'Let me look ')
  assert.equal(streamSafeText(`Let me look <${B}DSM`), 'Let me look ')
  assert.equal(streamSafeText('a < b'), 'a < b')
  assert.equal(streamSafeText('see <b>this</b>'), 'see <b>this</b>')
})

test('the stream filter sends the clean text whatever the chunking', () => {
  for (const size of [1, 2, 3, 5, 7, 13, 64, LEAKED.length]) {
    const filter = createTextLeakFilter()
    let shown = ''
    for (let i = 0; i < LEAKED.length; i += size) shown += filter.push('t1', LEAKED.slice(i, i + size))
    shown += filter.end('t1')
    assert.equal(shown.trimEnd(), 'That narrows it a lot. Let me dig into the library.', `chunk ${size}`)
    assert.ok(!shown.includes('DSML'), `chunk ${size}`)
  }
})

test('the stream filter passes ordinary text through unchanged, and keeps parts apart', () => {
  const text = 'If a < b, watch <i>Solaris</i>.\n\nThen <'
  const filter = createTextLeakFilter()
  let one = ''
  let two = ''
  for (const ch of text) {
    one += filter.push('a', ch)
    two += filter.push('b', ch)
  }
  one += filter.end('a')
  two += filter.end('b')
  assert.equal(one, text)
  assert.equal(two, text)
  assert.equal(filter.end('never-opened'), '')
})

test("model history loses the markup from the assistant's turns only", () => {
  const user: ModelMessage = { role: 'user', content: LEAKED }
  const clean: ModelMessage = { role: 'assistant', content: 'Fine.' }
  const messages: ModelMessage[] = [
    user,
    { role: 'assistant', content: LEAKED },
    clean,
    {
      role: 'assistant',
      content: [
        { type: 'text', text: LEAKED.split('\n').slice(2).join('\n') },
        { type: 'tool-call', toolCallId: 'c1', toolName: 'searchContent', input: {} },
      ],
    },
    { role: 'assistant', content: [{ type: 'text', text: dsml('calls') }] },
  ]
  const out = withoutLeakedToolMarkup(messages)
  assert.equal(out.length, 4, 'the markup-only message is dropped')
  assert.equal(out[0], user, 'what the user typed is theirs')
  assert.deepEqual(out[1], { role: 'assistant', content: 'That narrows it a lot. Let me dig into the library.' })
  assert.equal(out[2], clean, 'untouched messages are the same objects')
  assert.deepEqual(out[3], {
    role: 'assistant',
    content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'searchContent', input: {} }],
  })
})

test('the chat handler cleans what it shows, saves and sends back', () => {
  const source = readFileSync(new URL('../handlers/chat.ts', import.meta.url), 'utf8')
  assert.match(source, /withoutLeakedToolMarkup\(convertToModelMessages\(/)
  assert.match(source, /createTextLeakFilter\(\)/)
  assert.match(source, /hasLeakedToolMarkup\(/)
  const history = readFileSync(new URL('./conversationHistory.ts', import.meta.url), 'utf8')
  assert.match(history, /stripLeakedToolMarkup\(/)
  const conversations = readFileSync(new URL('../handlers/conversations.ts', import.meta.url), 'utf8')
  assert.match(conversations, /stripLeakedToolMarkup\(/)
})
