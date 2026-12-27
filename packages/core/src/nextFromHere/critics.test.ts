import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTrailIndex, createView, type TitleSource } from '../trails/graph.js'
import { CRITIC_ITEMS, criticSentence, pickCritics, type CriticText } from './critics.js'
import { sharedCredits } from './criticsLoad.js'

const text = (over: Partial<CriticText> = {}): CriticText => ({
  analysis: [
    'The crew came straight from Peeping Tom, and the shoot ran long over the winter.',
    "Powell's Peeping Tom supplies the premise of watched voyeurism. Roman Polanski's *Repulsion* informs its hallucinatory sensibility.",
    'One reviewer preferred Psycho to it, and said so at some length in print.',
  ].join('\n\n'),
  paragraphMap: [
    { paragraph: 1, questions: ['circumstances'] },
    { paragraph: 2, questions: ['tradition'] },
    { paragraph: 3, questions: ['reception'] },
  ],
  translation: null,
  characters: [],
  ...over,
})

test('the sentence comes from what the title is and descends from, not from its making or reception', () => {
  assert.equal(criticSentence(text(), 'Peeping Tom', []), "Powell's Peeping Tom supplies the premise of watched voyeurism.")
  assert.equal(criticSentence(text(), 'Psycho', []), null)
  // Emphasis marks are not part of the sentence.
  assert.equal(criticSentence(text(), 'Repulsion', []), "Roman Polanski's Repulsion informs its hallucinatory sensibility.")
})

test('an analysis with no paragraph map, or a passage answering reception too, ties nothing', () => {
  assert.equal(criticSentence(text({ paragraphMap: null }), 'Repulsion', []), null)
  const mixed = [{ paragraph: 2, questions: ['tradition' as const, 'reception' as const] }]
  assert.equal(criticSentence(text({ paragraphMap: mixed }), 'Repulsion', []), null)
})

test('a sentence about someone who worked on both is a credit; a later one may still tie them', () => {
  const analysis =
    'Jaye Davidson, known for The Crying Game, plays the antagonist with real poise. Its secret is kept the way The Crying Game keeps its own, by looking away.'
  const own = text({ analysis, paragraphMap: [{ paragraph: 1, questions: ['tradition'] }] })
  assert.equal(
    criticSentence(own, 'The Crying Game', ['Jaye Davidson']),
    'Its secret is kept the way The Crying Game keeps its own, by looking away.'
  )
  const only = text({ analysis: analysis.split('. ')[0] + '.', paragraphMap: own.paragraphMap })
  assert.equal(criticSentence(only, 'The Crying Game', ['Jaye Davidson']), null)
})

test('a surname counts only written as a name, and a Jr. is not one', () => {
  const analysis = 'It plays the king of comedy straight, the way Heat never would have. Then it turns and leaves.'
  const own = text({ analysis, paragraphMap: [{ paragraph: 1, questions: ['work'] }] })
  assert.match(criticSentence(own, 'Heat', ['Stephen King']) ?? '', /^It plays/)
  const junior = text({
    analysis: 'Robert Downey plays him as he played Iron Man, all speed and no rest at all.',
    paragraphMap: own.paragraphMap,
  })
  assert.equal(criticSentence(junior, 'Iron Man', ['Robert Downey Jr.']), null)
})

test('a name is the work only where the panel would link it', () => {
  const said = (analysis: string, surface: string, characters: string[] = []) =>
    criticSentence(text({ analysis, characters, paragraphMap: [{ paragraph: 1, questions: ['tradition'] }] }), surface, [])
  // Part of a longer name; the real mention further on still counts.
  assert.match(said('It has the damp corridors of Alien Resurrection and little else. Its patience it takes from Alien, of course.', 'Alien') ?? '', /^Its patience/)
  assert.equal(said('It has the damp corridors of Alien Resurrection and little else.', 'Alien'), null)
  // An ordinary word (the analysis writes it in lower case too) opening a sentence.
  assert.equal(said('Taken together, the two halves argue to the end. The method is taken from the stage, plainly.', 'Taken'), null)
  // A character of its own.
  assert.equal(said('The war for the city turns on what Joker wants from it, and why.', 'Joker', ['Arthur Fleck / Joker']), null)
  assert.equal(said('The film engages with the Jesse James legend after the war.', 'Jesse James', ['Jesse James']), null)
  assert.equal(said('It opened in 300 theatres and stayed in them for a season.', '300'), null)
})

test('the translated sentence is the counterpart of the one chosen, not the first naming the work', () => {
  const analysis = 'Jaye Davidson, known for The Crying Game, plays him with poise. Its secret is kept the way The Crying Game keeps its own.'
  const translation = 'Ο Jaye Davidson, γνωστός από το «The Crying Game», τον υποδύεται με άνεση. Το μυστικό φυλάσσεται όπως στο «The Crying Game».'
  const own = text({ analysis, translation, paragraphMap: [{ paragraph: 1, questions: ['tradition'] }] })
  assert.match(criticSentence(own, 'The Crying Game', ['Jaye Davidson']) ?? '', /^Το μυστικό/)
})

test('the translated sentence is shown when it can be told which one it is', () => {
  const second = 'Το «Peeping Tom» δίνει την αφετηρία της ταινίας, το βλέμμα που παρακολουθεί. Η «Αποστροφή» του Πολάνσκι δίνει τον παραληρηματικό της τόνο.'
  const translation = ['Πρώτη παράγραφος.', second, 'Τρίτη παράγραφος.'].join('\n\n')
  // By the name, where it is kept as written.
  assert.match(criticSentence(text({ translation }), 'Peeping Tom', []) ?? '', /αφετηρία/)
  // By its place, where the title itself was translated.
  assert.match(criticSentence(text({ translation }), 'Repulsion', []) ?? '', /παραληρηματικό/)
  // Cut into other sentences, or other paragraphs: the original.
  const merged = ['Πρώτη.', 'Όλα σε μία πρόταση, με την «Αποστροφή» μέσα της και τίποτε άλλο.', 'Τρίτη.'].join('\n\n')
  assert.match(criticSentence(text({ translation: merged }), 'Repulsion', []) ?? '', /^Roman/)
  assert.match(criticSentence(text({ translation: second }), 'Peeping Tom', []) ?? '', /^Powell/)
})

test('one entry a work, the start speaking first, and unseen before seen', () => {
  const link = (title: number, source: 'start' | 'title') => ({ title, source, sentence: `${source} ${title}` })
  // 11 is another copy of 1.
  const works = (title: number) => title % 10
  const got = pickCritics([link(11, 'title'), link(1, 'start'), link(2, 'start'), link(3, 'title')], works, (t) => t === 1)
  assert.deepEqual(
    got.map(({ title, source, seen }) => [title, source, seen]),
    [
      [2, 'start', false],
      [3, 'title', false],
      [1, 'start', true],
    ]
  )
  const many = Array.from({ length: 30 }, (_, title) => link(title, 'start'))
  assert.equal(pickCritics(many, (t) => t, () => false).length, CRITIC_ITEMS)
})

test('a shared maker or franchise has its own row; a shared actor only marks their sentences', () => {
  const film = (id: string, credits: TitleSource['credits']): TitleSource => ({
    type: 'movie',
    id,
    title: id,
    year: 2000,
    posterUrl: null,
    credits,
  })
  const person = (name: string, role: 'director' | 'lead' | 'writer') => ({ name, role })
  const index = buildTrailIndex([
    film('a', [person('Ana Díaz', 'director'), person('Bo Lee', 'lead'), { name: 'Saga', role: 'franchise' }]),
    film('b', [person('Ana Díaz', 'director')]),
    film('c', [person('Bo Lee', 'lead'), person('Ana Díaz', 'writer')]),
    film('d', [{ name: 'Saga', role: 'franchise' }]),
  ])
  const view = createView(index, null)
  assert.equal(sharedCredits(view, 0, 1).ownRow, true)
  const actor = sharedCredits(view, 0, 2)
  assert.deepEqual([actor.ownRow, [...actor.people].sort()], [false, ['Ana Díaz', 'Bo Lee']])
  assert.equal(sharedCredits(view, 0, 3).ownRow, true)
})
