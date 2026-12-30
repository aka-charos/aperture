import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTrailIndex, createView, type TitleSource } from '../trails/graph.js'
import { CRITIC_ITEMS, criticSentence, pickCritics, type CriticText } from './critics.js'
import { sharedCredits } from './criticsLoad.js'

const text = (over: Partial<CriticText> = {}): CriticText => ({
  analysis: [
    'The crew came straight from Peeping Tom, and the shoot ran long over the winter.',
    "Powell's Peeping Tom supplies the premise of watched voyeurism. Roman Polanski's *Repulsion* informs its hallucinatory sensibility.",
    'One reviewer read it as Psycho told from behind the camera, and said so at some length in print.',
  ].join('\n\n'),
  paragraphMap: [
    { paragraph: 1, questions: ['circumstances'] },
    { paragraph: 2, questions: ['tradition'] },
    { paragraph: 3, questions: ['reception'] },
  ],
  translation: null,
  characters: [],
  titles: [],
  ...over,
})

test('the sentence comes from what the title is, descends from or was compared to, never from its making', () => {
  assert.equal(criticSentence(text(), 'Peeping Tom', []), "Powell's Peeping Tom supplies the premise of watched voyeurism.")
  // What critics compared it to is a tie too: Occupation: Rainfall is "Red Dawn
  // played Australian" only there.
  assert.equal(
    criticSentence(text(), 'Psycho', []),
    'One reviewer read it as Psycho told from behind the camera, and said so at some length in print.'
  )
  const onlyMaking = text({ paragraphMap: [{ paragraph: 1, questions: ['circumstances'] }] })
  assert.equal(criticSentence(onlyMaking, 'Peeping Tom', []), null)
  // Emphasis marks are not part of the sentence.
  assert.equal(criticSentence(text(), 'Repulsion', []), "Roman Polanski's Repulsion informs its hallucinatory sensibility.")
})

test('an analysis with no paragraph map, or a passage about the making too, ties nothing', () => {
  assert.equal(criticSentence(text({ paragraphMap: null }), 'Repulsion', []), null)
  const mixed = [{ paragraph: 2, questions: ['tradition' as const, 'circumstances' as const] }]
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

test("another person's surname, or one inside the title, is not the shared person", () => {
  const own = (analysis: string) => text({ analysis, paragraphMap: [{ paragraph: 1, questions: ['tradition'] }] })
  const said = own("Its scale descends from Peter Jackson's King Kong, and so does its pity for the beast.")
  assert.match(criticSentence(said, 'King Kong', ['Samuel L. Jackson']) ?? '', /^Its scale/)
  assert.equal(criticSentence(said, 'King Kong', ['Peter Jackson']), null)
  const fox = own('The dry line readings are close kin to Fantastic Mr. Fox, only slower and sadder.')
  assert.match(criticSentence(fox, 'Fantastic Mr. Fox', ['Michael J. Fox']) ?? '', /^The dry/)
  // A short surname, and a first name spelled another way, are still theirs.
  const li = own('When Li returned to the part of Chen Zhen in Fist of Legend, he was a star.')
  assert.equal(criticSentence(li, 'Fist of Legend', ['Jet Li']), null)
  const shot = own('Alexander Knyazhinsky, who would later shoot Stalker, builds the world from fragments.')
  assert.equal(criticSentence(shot, 'Stalker', ['Aleksandr Knyazhinsky']), null)
  // Two shared people of one surname: a bare surname still names one of them.
  const coens = own('Coen shot it the way Fargo was shot, flat and white and far from anyone.')
  assert.equal(criticSentence(coens, 'Fargo', ['Joel Coen', 'Ethan Coen']), null)
})

test('a sentence is never cut inside a title that holds a stop of its own', () => {
  const analysis =
    'It is a sequel made to be sung. It follows the pattern of Mamma Mia! Here We Go Again, trading plot for songs, and of Chicago too.'
  const own = text({ analysis, paragraphMap: [{ paragraph: 1, questions: ['tradition'] }] })
  const whole = /^It is a sequel.*Here We Go Again, trading plot for songs, and of Chicago too\.$|^It follows.*and of Chicago too\.$/
  assert.match(criticSentence(own, 'Mamma Mia! Here We Go Again', []) ?? '', whole)
  // An abbreviation ending a title ends no sentence; a short last word does.
  const cut = (prose: string, surface: string) =>
    criticSentence(text({ analysis: prose, paragraphMap: own.paragraphMap }), surface, [])
  assert.match(cut("The trick descends from Buster Keaton's Sherlock Jr. (1924), which set the method first.", 'Sherlock Jr.') ?? '', /first\.$/)
  assert.match(cut('The banter owes all of its charm to Cabin in the Sky. Then the film goes its own way.', 'Cabin in the Sky') ?? '', /Sky\.$/)
  // Another title's stop does not cut the sentence that names this one.
  assert.match(criticSentence({ ...own, titles: ['Mamma Mia! Here We Go Again', 'Chicago'] }, 'Chicago', []) ?? '', whole)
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
