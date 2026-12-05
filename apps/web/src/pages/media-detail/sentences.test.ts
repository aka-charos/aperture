import { test } from 'node:test'
import assert from 'node:assert/strict'

import { splitSentences } from './sentences'

const long = (s: string) => `In a passage long enough to count as one, ${s}`

test('sentences break after terminal punctuation before a capital', () => {
  const text = `${long('The first sentence ends here.')} ${long('The second asks something?')} ${long('it said “The third is quoted.”')} 1999 was the year.`
  assert.deepEqual(splitSentences(text), [
    long('The first sentence ends here.'),
    long('The second asks something?'),
    long('it said “The third is quoted.”'),
    // A digit opens a sentence too.
    '1999 was the year.',
  ])
})

test('an abbreviation or initial never ends a sentence', () => {
  for (const abbr of ['Dr.', 'Mr.', 'Mrs.', 'St.', 'Jr.', 'J.', 'U.S.', 'J. R. R.']) {
    const text = `${long('Peter Sellers plays three roles, among them')} ${abbr} Strangelove himself, in a film made at the height of the Cold War.`
    assert.equal(splitSentences(text).length, 1, abbr)
  }
})

test('a lower-case word or a decimal after a stop is not a new sentence', () => {
  assert.equal(
    splitSentences(long('It earned 4.5 million in its first week and more after.')).length,
    1
  )
  assert.equal(splitSentences(long('See e.g. the later cut, which runs longer.')).length, 1)
})

test('a short piece joins what follows', () => {
  assert.deepEqual(splitSentences(`Yes. ${long('The rest of it follows.')}`), [
    `Yes. ${long('The rest of it follows.')}`,
  ])
})

test('Greek capitals open sentences too', () => {
  const a = long('Η πρώτη πρόταση τελειώνει εδώ.')
  const b = long('Η δεύτερη ακολουθεί.')
  assert.deepEqual(splitSentences(`${a} ${b}`), [a, b])
})

test('Chinese and Japanese full stops end a sentence with no space after them', () => {
  const a = '这是一部关于战争与流亡的电影，讲述了一个家庭在动荡年代里的漫长旅程和无法回避的选择。'
  const b = '导演用克制的镜头语言呈现了人物内心的挣扎与和解，使整部作品充满了沉静而深远的力量。'
  assert.deepEqual(splitSentences(a + b), [a, b])
})
