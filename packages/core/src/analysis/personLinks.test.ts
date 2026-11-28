import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analysisPeople, linkAnalysisPeople, type PersonLinkContext } from './personLinks.js'

/** Each link as `surface -> person`, in order. */
function links(text: string, context: PersonLinkContext, alsoNamedIn: string[] = []): string[] {
  const [section] = linkAnalysisPeople([text], context, alsoNamedIn)
  return section.links.map((link) => `${text.slice(link.start, link.end)} -> ${link.name}`)
}

const credits = (...names: string[]): PersonLinkContext => ({ credits: names, characters: [] })

const library =
  (...names: string[]) =>
  (written: string): string | null =>
    names.find((name) => name.toLowerCase() === written.toLowerCase()) ?? null

test('a credited full name links once per section, at the first mention', () => {
  const text = 'It established Vittorio De Sica as a romantic lead. De Sica sings with a studied nostalgia.'
  assert.deepEqual(links(text, credits('Vittorio De Sica', 'Lia Franca')), ['Vittorio De Sica -> Vittorio De Sica'])
})

test('a bare surname links to the one credit that carries it, possessive left out', () => {
  assert.deepEqual(links('Camerini co-wrote the scenario.', credits('Mario Camerini')), ['Camerini -> Mario Camerini'])
  assert.deepEqual(links("The film reaches back into Argento's own catalogue.", credits('Dario Argento')), [
    'Argento -> Dario Argento',
  ])
  // A surname of several words: the words after the first name.
  assert.deepEqual(links("It recalls De Sica's Bicycle Thieves.", credits('Vittorio De Sica')), [
    'De Sica -> Vittorio De Sica',
  ])
})

test('a surname two credits share links neither, but their full names do', () => {
  const text = 'The Coen pair wrote it. Ethan Coen cut it.'
  assert.deepEqual(links(text, credits('Joel Coen', 'Ethan Coen')), ['Ethan Coen -> Ethan Coen'])
})

test('a two-word credit matches written in either order', () => {
  assert.deepEqual(links('Zhang Yimou reimagined her as strong-willed.', credits('Yimou Zhang')), [
    'Zhang Yimou -> Yimou Zhang',
  ])
})

test('a credit matches across accents, case and a middle initial', () => {
  assert.deepEqual(links('Jolanta Dylewska and Rafal Paradowski shoot the forests.', credits('Rafał Paradowski')), [
    'Rafal Paradowski -> Rafał Paradowski',
  ])
  assert.deepEqual(links('co-scripted with Paul Scheuring of Prison Break', credits('Paul T. Scheuring')), [
    'Paul Scheuring -> Paul T. Scheuring',
  ])
  assert.deepEqual(links('The music of Mihály Vig is recorded first.', credits('Mihály Víg')), [
    'Mihály Vig -> Mihály Víg',
  ])
  assert.deepEqual(links('Writer Yōzō Tanaka expanded the novel.', credits('Yôzô Tanaka')), [
    'Yōzō Tanaka -> Yôzô Tanaka',
  ])
})

test("a name's words are separated by one space, never by a comma", () => {
  const context: PersonLinkContext = { credits: [], characters: [], libraryPerson: library('Yimou Zhang') }
  // Read across the comma this was "Yimou Zhang" twice over.
  assert.deepEqual(links('It shaped careers, with Zhang Yimou, Zhang Hanyu, and John Woo citing it.', context), [
    'Zhang Yimou -> Yimou Zhang',
  ])
})

test("a surname inside someone else's full name does not link", () => {
  assert.deepEqual(links("It uses Herbert Zimmermann's original radio commentary.", credits('Verena Zimmermann')), [])
  assert.deepEqual(links('At the time Hong Kong cinema was producing them.', credits('Elvina Kong')), [])
  // Glued from behind: the next word continues the name.
  assert.deepEqual(links('the brotherhood of Guan Yu, Zhang Fei, and Liu Bei', credits('Xiao Le Liu')), [])
  assert.deepEqual(links("in Jackie Chan's Drunken Master", credits('Tai-lee Chan')), [])
})

test('a sentence start or a job in front of a name is not part of it', () => {
  const context: PersonLinkContext = {
    credits: [],
    characters: [],
    libraryPerson: library('Yuen Woo-ping', 'Ridley Scott', 'Albert Hall'),
  }
  assert.deepEqual(links('A wire-work epic. Director Yuen Woo-ping shapes it.', context), [
    'Yuen Woo-ping -> Yuen Woo-ping',
  ])
  assert.deepEqual(links("From Ridley Scott's Legend it takes a palette.", context), ['Ridley Scott -> Ridley Scott'])
  assert.deepEqual(links("They play London's Royal Albert Hall.", context), [])
})

test("a surname that is a character's name links only when the person is named in full", () => {
  const context: PersonLinkContext = { credits: ['Francisco Vidal'], characters: ['Captain Vidal'] }
  assert.deepEqual(links('In the mill Vidal shaves by lamplight.', context), [])
  // Named in full elsewhere in the analysis (here: the original of a translation).
  assert.deepEqual(links('In the mill Vidal shaves.', context, ['Francisco Vidal plays a smaller part.']), [
    'Vidal -> Francisco Vidal',
  ])
})

test('a credit who is also the character is still linked by surname', () => {
  const context: PersonLinkContext = {
    credits: ['Federico Fellini', 'Marcello Mastroianni'],
    characters: ['Federico Fellini', 'Himself'],
  }
  assert.deepEqual(links('Fellini handles light with specific invention.', context), ['Fellini -> Federico Fellini'])
})

test('a surname of two letters, or half a hyphenated name, never links on its own', () => {
  assert.deepEqual(links("Li's kicks are filmed whole.", credits('Jet Li')), [])
  assert.deepEqual(links('Park Eun-bin and Sung Yoo-bin play siblings.', credits('Seong Yu-bin')), [])
})

test('a library person needs a full, capitalised name', () => {
  const context: PersonLinkContext = { credits: [], characters: [], libraryPerson: library('Douglas Sirk', 'Lars von Trier') }
  assert.deepEqual(links('Fassbinder watched Douglas Sirk all winter; Sirk shows.', context), [
    'Douglas Sirk -> Douglas Sirk',
  ])
  assert.deepEqual(links('the provocations of Lars von Trier', context), ['Lars von Trier -> Lars von Trier'])
  assert.deepEqual(links('the douglas sirk melodramas', context), [])
})

test('without the library index only the title\'s own credits link', () => {
  assert.deepEqual(links('Douglas Sirk is the model; Melville cut it.', credits('Jean-Pierre Melville')), [
    'Melville -> Jean-Pierre Melville',
  ])
})

test('one person reached two ways is linked once', () => {
  const context: PersonLinkContext = {
    credits: ['Yimou Zhang'],
    characters: [],
    libraryPerson: library('Zhang Yimou'),
  }
  assert.deepEqual(links('Zhang Yimou made it after Hero; Zhang Yimou also wrote it.', context), [
    'Zhang Yimou -> Yimou Zhang',
  ])
})

test('names kept in a translation link there too, the range pointing at the translated text', () => {
  const text = 'Ο Emin Alper μεταφυτεύει αυτά τα μοτίβα στην Τουρκία.'
  assert.deepEqual(links(text, credits('Emin Alper')), ['Emin Alper -> Emin Alper'])
  // A curly apostrophe is the same apostrophe.
  assert.deepEqual(links('Ο O’Brien γράφει.', credits("Pat O'Brien")), ['O’Brien -> Pat O\'Brien'])
})

test('sections are linked separately and the analysis lists everyone once, in order', () => {
  const sections = linkAnalysisPeople(
    ['Mario Camerini directed it.', 'Lia Franca sings; Camerini cuts away.'],
    credits('Mario Camerini', 'Lia Franca')
  )
  assert.deepEqual(sections.map((section) => section.people), [['Mario Camerini'], ['Lia Franca', 'Mario Camerini']])
  assert.deepEqual(analysisPeople(sections), ['Mario Camerini', 'Lia Franca'])
})
