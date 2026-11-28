import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  analysisPeople,
  linkAnalysisPeople,
  linkSections,
  type PersonLinkContext,
} from './personLinks.js'
import { attachLinks } from './mentionLinks.js'

/**
 * Each link as `surface -> person`, in order. `original` makes `text` a
 * translation of it, read with it as one analysis.
 */
function links(text: string, context: PersonLinkContext, original: string[] = []): string[] {
  const [section] = original.length
    ? linkSections(original, [text], context).translation!
    : linkAnalysisPeople([text], context)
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

test("a first name opening a sentence is someone else's name, an ordinary opener is not", () => {
  // Measured on the library: Piero Tosi designed the sets; Giuseppe Tosi is in the cast.
  assert.deepEqual(links('One critic calls it fabulous. Piero Tosi designed the sets.', credits('Giuseppe Tosi')), [])
  assert.deepEqual(links('A crime film. Hong Kong cinema was booming.', credits('Elvina Kong')), [])
  assert.deepEqual(links('A sports film. Herbert Zimmermann called the match.', credits('Verena Zimmermann')), [])
  const hall: PersonLinkContext = { credits: [], characters: [], libraryPerson: library('Albert Hall') }
  assert.deepEqual(links('A concert film. Royal Albert Hall hosts it.', hall), [])
  // A word the sentence capitalises is still not part of the name.
  assert.deepEqual(links("The ending is weak. Against Lenzi's later gialli it holds up.", credits('Umberto Lenzi')), [
    'Lenzi -> Umberto Lenzi',
  ])
  // ...and the analysis's own lower-case words count as ordinary ones.
  assert.deepEqual(
    links('It is a grim watch. Grim Ozon is rare; the grim register suits him.', credits('François Ozon')),
    ['Ozon -> François Ozon']
  )
})

test('an ordinary word opening a sentence is not the surname it spells', () => {
  assert.deepEqual(links('The cast is strong. Black humour runs through it.', credits('Jack Black')), [])
  // In the middle of a sentence the capital is the name's.
  assert.deepEqual(links('The film gives Black room to improvise.', credits('Jack Black')), ['Black -> Jack Black'])
  // An analysis that names the person in full means them by the bare word too.
  const [, second] = linkAnalysisPeople(
    ['Todd Field wrote and directed it.', 'Field told The New Yorker this was deliberate.'],
    credits('Todd Field')
  )
  assert.deepEqual(second.people, ['Todd Field'])
})

test("the person's own first name, spelled another way, makes the two words theirs", () => {
  assert.deepEqual(links("Yuri Kuznetsov's casting is the surprise.", credits('Yuriy Kuznetsov')), [
    'Yuri Kuznetsov -> Yuriy Kuznetsov',
  ])
  assert.deepEqual(links('A thriller. Roy Chow has said it began as a short.', credits('Roy Hin Yeung Chow')), [
    'Roy Chow -> Roy Hin Yeung Chow',
  ])
  assert.deepEqual(links('A drama. Hannes Thanheiser plays the farmer.', credits('Johannes Thanheiser')), [
    'Hannes Thanheiser -> Johannes Thanheiser',
  ])
})

test('openers, jobs and run-together initials do not hide a name', () => {
  assert.deepEqual(links('It was praised. Meanwhile Maroh herself contested it.', credits('Jul Maroh')), [
    'Maroh -> Jul Maroh',
  ])
  assert.deepEqual(links('Cameraman Ondříček, a documentary specialist, shoots it.', credits('Miroslav Ondříček')), [
    'Ondříček -> Miroslav Ondříček',
  ])
  assert.deepEqual(links('Director F.W. Murnau had made Nosferatu.', credits('F.W. Murnau')), [
    'F.W. Murnau -> F.W. Murnau',
  ])
})

test('a sentence may open with a quotation mark', () => {
  assert.deepEqual(links('It opens. "From Fellini it takes the parade."', credits('Federico Fellini')), [
    'Fellini -> Federico Fellini',
  ])
  assert.deepEqual(links('It opens. “From Fellini it takes the parade.”', credits('Federico Fellini')), [
    'Fellini -> Federico Fellini',
  ])
})

test('a name is matched only where it is written as a name', () => {
  assert.deepEqual(links('He knew how long will last.', credits('Will Long')), [])
  assert.deepEqual(links('the grace kelly look is everywhere', credits('Grace Kelly')), [])
})

test('a middle initial may be written on either side', () => {
  assert.deepEqual(links('Samuel L. Jackson plays the lead.', credits('Samuel L. Jackson')), [
    'Samuel L. Jackson -> Samuel L. Jackson',
  ])
  assert.deepEqual(links('Samuel Jackson plays the lead.', credits('Samuel L. Jackson')), [
    'Samuel Jackson -> Samuel L. Jackson',
  ])
  assert.deepEqual(links('It adapts J. R. R. Tolkien closely.', credits('J. R. R. Tolkien')), [
    'J. R. R. Tolkien -> J. R. R. Tolkien',
  ])
  const writers: PersonLinkContext = {
    credits: [],
    characters: [],
    libraryPerson: library('Philip K. Dick', 'George R. R. Martin'),
  }
  assert.deepEqual(links('It adapts Philip K. Dick and nods to George R. R. Martin.', writers), [
    'Philip K. Dick -> Philip K. Dick',
    'George R. R. Martin -> George R. R. Martin',
  ])
})

test('a family name stored first is a surname too, on the romanised given-name shape only', () => {
  assert.deepEqual(links("Bong's camera stays low.", credits('Bong Joon-ho')), ['Bong -> Bong Joon-ho'])
  assert.deepEqual(links("Wong's long takes drift.", credits('Wong Kar-wai')), ['Wong -> Wong Kar-wai'])
  // A Western hyphenated surname offers no bare first name.
  assert.deepEqual(links('In the duet Olivia sings first.', credits('Olivia Newton-John')), [])
})

test('a particle opening a sentence still begins the surname', () => {
  assert.deepEqual(links('Von Sydow plays Andreas through stillness.', credits('Max von Sydow')), [
    'Von Sydow -> Max von Sydow',
  ])
  // Two credits whose surnames differ only in the particle's case share it.
  assert.deepEqual(links('De Funès improvised his scenes.', credits('Louis de Funès', 'Olivier De Funès')), [])
  // A particle of another language inside a full name.
  assert.deepEqual(links('Sebastian Hiort af Ornas carries it.', credits('Sebastian Hiort af Ornäs')), [
    'Sebastian Hiort af Ornas -> Sebastian Hiort af Ornäs',
  ])
})

test('a library name is found under either apostrophe', () => {
  const context: PersonLinkContext = { credits: [], characters: [], libraryPerson: (n) => (n === 'Conan O’Brien' ? n : null) }
  assert.deepEqual(links("It recalls Conan O'Brien sketches.", context), ["Conan O'Brien -> Conan O’Brien"])
  assert.deepEqual(links('It recalls Conan O’Brien sketches.', context), ['Conan O’Brien -> Conan O’Brien'])
})

test("a translation's sections carry the original's people in the same place, or everyone when cut differently", () => {
  const original = [{ text: 'Mario Camerini directed it.' }, { text: 'Lia Franca sings.' }]
  const context = credits('Mario Camerini', 'Lia Franca')
  const linked = linkSections(
    original.map((s) => s.text),
    ['Ο Mario Camerini τη σκηνοθέτησε.', 'Η Λία Φράνκα τραγουδά.'],
    context
  )
  const aligned = attachLinks(original, [{ text: 'a' }, { text: 'b' }], linked)
  assert.deepEqual(aligned.translation!.map((s) => s.people), [['Mario Camerini'], ['Lia Franca']])
  assert.deepEqual(aligned.translation![0].links.map((l) => (l.kind === 'person' ? l.name : l.kind)), ['Mario Camerini'])
  assert.deepEqual(aligned.translation![1].links, [])

  const oneRun = attachLinks(original, [{ text: 'all of it' }], linkSections(original.map((s) => s.text), ['x'], context))
  assert.deepEqual(oneRun.translation!.map((s) => s.people), [['Mario Camerini', 'Lia Franca']])

  const none = attachLinks(original, null, linkSections(original.map((s) => s.text), null, context))
  assert.equal(none.translation, null)
  assert.deepEqual(none.original.map((s) => s.people), [['Mario Camerini'], ['Lia Franca']])
})

test('what these rules know of the title is handed on, so a stored mention never overrides it', () => {
  const context: PersonLinkContext = {
    credits: ['Joel Coen', 'Ethan Coen', 'Louis de Funès', 'Sergi López'],
    characters: ['Captain Vidal', 'Joker', 'Mamma de Lulli'],
  }
  const { decided } = linkSections(['Coen shot it.'], null, context)
  assert.deepEqual(decided?.ownSurnames.get('coen'), ['joel coen', 'ethan coen'])
  assert.deepEqual(decided?.ownSurnames.get('de funes'), ['louis de funes'])
  assert.deepEqual(decided?.ownSurnames.get('lopez'), ['sergi lopez'])
  for (const name of ['captain vidal', 'vidal', 'joker', 'mamma de lulli', 'lulli']) {
    assert.ok(decided?.characterNames.has(name), name)
  }
  // A particle inside a character's name is no name of its own.
  assert.ok(!decided?.characterNames.has('de'))
})
