/**
 * The search query and the header that has to agree with it.
 *
 * Both read `distinctOriginalTitle`, and the failure this pins is silent in
 * both directions: a query missing the original title quietly retrieves and
 * analyses a different film, while one that adds a name the row already
 * carries spends a search term on nothing.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ANALYSIS_PROMPT_VERSION,
  buildAnalysisQuery,
  buildAnalysisPrompt,
  distinctOriginalTitle,
  extractPromptSources,
  questionIdsFor,
  BENCH_PROMPT_VARIANTS,
  BENCH_PROMPT_VERSIONS,
  DRAFT_PROMPT_VERSION,
  editionFor,
  promptChoiceKey,
  promptChoiceLabel,
  libraryVariantFor,
  resolveBenchPromptChoices,
  resolveBenchPromptVersions,
  variantFor,
} from './prompt.js'
import { ARCHIVED_PROMPT_EDITIONS } from './promptEditions.js'
import type { AnalysisSubject } from './prompt.js'

const subject = (over: Partial<AnalysisSubject> = {}): AnalysisSubject => ({
  title: 'Sentimental Value',
  year: 2025,
  mediaType: 'movie',
  reception: {},
  ...over,
})

test('no original title, the query is unchanged', () => {
  const q = buildAnalysisQuery(subject())
  assert.equal(q, 'Sentimental Value 2025 film review')
})

test('a different original title rides beside the localized one, before the year', () => {
  const q = buildAnalysisQuery(subject({ originalTitle: 'Affeksjonsverdi' }))
  assert.equal(
    q,
    'Sentimental Value Affeksjonsverdi 2025 film review'
  )
})

test('a series query keeps its kind', () => {
  const q = buildAnalysisQuery(
    subject({ title: 'Dark', originalTitle: 'Dunkel', mediaType: 'series' })
  )
  assert.ok(q.startsWith('Dark Dunkel 2025 TV series '), q)
})

test('the same name spelled the same way is not repeated', () => {
  assert.equal(distinctOriginalTitle(subject({ originalTitle: 'Sentimental Value' })), null)
})

// The three ways a row carries an original title that is not a second name:
// the sync copies the localized one verbatim, the provider stores it in caps,
// or the two differ only by the accents an engine folds away anyway.
test('case and accents alone are not a different name', () => {
  assert.equal(distinctOriginalTitle(subject({ originalTitle: 'SENTIMENTAL VALUE' })), null)
  assert.equal(
    distinctOriginalTitle(subject({ title: 'Amelie', originalTitle: 'Amélie' })),
    null
  )
  assert.equal(
    distinctOriginalTitle(subject({ title: 'Amélie', originalTitle: 'Amelie' })),
    null
  )
})

test('surrounding whitespace is not a different name', () => {
  assert.equal(distinctOriginalTitle(subject({ originalTitle: '  Sentimental Value ' })), null)
})

test('absent, null and empty all read as no original title', () => {
  assert.equal(distinctOriginalTitle(subject()), null)
  assert.equal(distinctOriginalTitle(subject({ originalTitle: null })), null)
  assert.equal(distinctOriginalTitle(subject({ originalTitle: '   ' })), null)
})

// A subtitle variant IS worth searching for, unlike the assistant's
// titlesOverlap, which folds one into the other because it is answering a
// different question - see the note on distinctOriginalTitle.
test('a longer original title is kept', () => {
  assert.equal(
    distinctOriginalTitle(
      subject({ title: 'Amélie', originalTitle: "Le Fabuleux Destin d'Amélie Poulain" })
    ),
    "Le Fabuleux Destin d'Amélie Poulain"
  )
})

test('a non-Latin original title is kept', () => {
  assert.equal(
    distinctOriginalTitle(subject({ title: 'Drive My Car', originalTitle: 'ドライブ・マイ・カー' })),
    'ドライブ・マイ・カー'
  )
})

/**
 * The corrections versions 8 to 15 paid for, pinned AGAINST VERSION 15,
 * which is now archived and frozen.
 *
 * They used to run against whatever the current prompt was, which is how a
 * promotion turns twenty of them red at once. Version 15 is the edition that
 * accumulated all of them, so that is where they belong - and ./promptEditions.ts
 * says an archived edition must never be edited, which until now nothing
 * checked. These are that check. Version 16 has its own test below, and it
 * deliberately does NOT repeat these: several of them name rules 16 dropped.
 *
 * Each one exists because an abstract rule was already present and did not
 * catch the behaviour - so these are not paraphrases of a rule above them, they
 * are the specific sentence that does the work, and an edit that tidies one
 * away restores a fault this file has already paid for. The assertions are
 * fragments rather than whole strings on purpose: the surrounding rule is free
 * to be rewritten, the clause is not free to disappear.
 */
const questionOrder = (p: string) =>
  [...p.matchAll(/^\d+\. \[([a-z]+)\]/gm)].map((match) => match[1])

test('version 9 reads before, during, after: context, work, making, reception', () => {
  assert.deepEqual(questionOrder(buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })), [
    'tradition',
    'work',
    'circumstances',
    'reception',
  ])
  assert.deepEqual(
    questionOrder(buildAnalysisPrompt(subject({ mediaType: 'series' }), { mode: 'grounding', version: 15 })),
    ['tradition', 'work', 'structure', 'circumstances', 'reception']
  )
})

// Retired from the questions, kept in the union for stored rows - see the note
// on AnalysisQuestionId. A map written now must not be able to claim either.
test('version 9 asks neither intent nor dispute, and the map vocabulary agrees', () => {
  for (const mediaType of ['movie', 'series'] as const) {
    const ids = questionIdsFor(mediaType)
    assert.ok(!ids.includes('intent') && !ids.includes('dispute'), ids.join(','))
    assert.ok(ids.includes('reception'), ids.join(','))
  }
})

test('influence moved from the lineage question to reception', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(!p.includes('what did it influence?'), p)
  assert.ok(p.includes('what it went on to influence to the reception question'), p)
  assert.ok(p.includes('what did it go on to influence?'), p)
})

// The two measured failures of the dispute question: an invented split, and
// "leave it open" carried out as a sentence announcing that it is open.
test('reception asks for consensus where there is one and forbids announcing openness', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('If critics largely agree, say what they agree on.'), p)
  assert.ok(p.includes('with no sentence remarking that the question stays open'), p)
  assert.ok(p.includes('is not a disagreement about it'), p)
  assert.ok(p.includes('no verdict of your own'), p)
})

test('the making question holds intent to what someone actually said', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Neither is an intention read back off the finished work'), p)
  assert.ok(p.includes('Neither is how it was received'), p)
  assert.ok(
    p.includes('Ask whether the finished work would be different if this had not happened.'),
    p
  )
  assert.ok(p.includes('filming locations listed for their own sake'), p)
})

test('the work question refuses credit lists and reveals', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('even with a sentence about its effect attached'), p)
  assert.ok(p.includes('never what it turns out to be'), p)
})

// Version 8's list of banned phrasings was met with synonyms, so the principle
// is what is pinned now, with the measured synonyms named beneath it.
test('attribution is a principle: facts plainly, views with a holder', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('state facts, what is on screen and what it does to the viewer plainly'), p)
  assert.ok(p.includes('Never state such a view as your own'), p)
  assert.ok(p.includes('"is described as"'), p)
  assert.ok(p.includes('"is said to"'), p)
  assert.ok(p.includes('"the sources carry"'), p)
})

test('paragraphs open on substance and a fact is told once', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('its first sentence says something about the film itself'), p)
  // Version 15: GLM paraphrased this example three times.
  assert.ok(!p.includes('"The circumstances of its making"'), p)
  assert.ok(p.includes('Say each fact once, under the question it belongs to'), p)
})

// Kept from version 8: the half of rule 3 that had to go stays gone, and the
// adjacency constraint that replaced it stays.
test('a question may take several paragraphs, but keeps them together', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(!p.includes('Do not write one paragraph per question'), p)
  assert.ok(p.includes('Give a question as many paragraphs as the sources support'), p)
  assert.ok(
    p.includes('do not scatter one question across paragraphs that are not next to each other'),
    p
  )
})

test('the size of the source block does not license length', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Length follows the work, not the amount of source text'), p)
  assert.ok(p.includes('A long source block is not a reason to write more'), p)
})

// The bump is what retires every stored row, so it is the half of the change
// that actually reaches readers - a corrected prompt with a stale version
// number silently applies to nothing already written.
test('the prompt version carries the version-15 corrections', () => {
  assert.ok(ANALYSIS_PROMPT_VERSION >= 15, String(ANALYSIS_PROMPT_VERSION))
})

/**
 * Version 11, from Terminator 2 benched under 9 and the version-10 draft. Each
 * fragment is the clause answering one measured fault - see the notes on the
 * constants in ./prompt.ts.
 */
test('context opens on the kind of work, and a single-work comparison is a critic view', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('not on who directed, wrote or stars in it'), p)
  assert.ok(p.includes('and not on the tags or mood keywords a listing site attaches'), p)
  assert.ok(p.includes("is a critic's view unless a maker said it, and a critic's view belongs to the reception answer"), p)
  // The spoiler test still applies wherever the comparison ends up.
  assert.ok(p.includes('Wherever a comparison appears, it is only safe when it does not carry the ending'), p)
  assert.ok(p.includes('How it was made and what its makers decided belong to the making question'), p)
  // v9's invitation to production, and v10's pull toward single works, stay gone.
  assert.ok(!p.includes('what was it responding to'), p)
  assert.ok(!p.includes('what earlier works'), p)
})

/**
 * Version 12, from Terminator 2 under 10 and 11 and two version-11 library
 * rows: reception had become the longest section and a list of bylines nobody
 * knows, and the work answer had lost what its choices achieve.
 */
test('the work answer says what its choices achieve, and quality stays out', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('if a document says it, that effect is the answer'), p)
  assert.ok(p.includes('whether it is good belongs to the reception question'), p)
  assert.ok(!p.includes('What one critic reads into a choice belongs to the reception answer'), p)
})

test('reception is the shortest answer and says each point once', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('This is the shortest answer: at most two short paragraphs'), p)
  assert.ok(p.includes('never longer than the answer about what the work is doing'), p)
  assert.ok(p.includes('not a sentence for each critic who did'), p)
  assert.ok(p.includes('Leave out one that is only about the re-release or its format'), p)
  assert.ok(p.includes('in terms a critic used'), p)
})

/**
 * Version 13, from Kontroll under 11 and 12 and a version-12 library row (The
 * Zero Years): names are gone, writers' views stay in reception, and weak
 * pages are weighed as what they are.
 */
test('nobody is named', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Never name a critic, scholar, reviewer or publication'), p)
  // v12 still named a critic a general reader would recognise.
  assert.ok(!p.includes('only when a general reader would recognise it'), p)
  assert.ok(!p.includes('needs their name'), p)
  assert.ok(!p.includes('not in every sentence'), 'the licence version 9 gave must stay gone')
})

test("the craft answers speak in the analysis's own voice; readings and verdicts go to reception", () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes("The context, work and making answers speak in your own voice"), p)
  assert.ok(p.includes('it belongs in the reception answer, marked as a critic'), p)
  assert.ok(p.includes('is a reading, and readings belong to the reception question too'), p)
  assert.ok(p.includes('and only one that shaped how the film was received'), p)
  // v12's rule that made every effect need a holder.
  assert.ok(!p.includes('A view written as a plain sentence is still a view'), p)
})

test('weak pages give reception one sentence at most', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('take no reading of the work from them and no claim about where it sits'), p)
  assert.ok(p.includes("Ordinary viewers' reactions get one sentence at most"), p)
})

test('the work, making and reception answers carry the other measured corrections', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('no "sharp", "powerful", "masterful" or "career-best"'), p)
  assert.ok(p.includes('say how a comedy is funny or how a thriller builds suspense'), p)
  assert.ok(p.includes('A list of who held which job is not an answer either'), p)
  assert.ok(p.includes('Neither is what its makers or collaborators went on to do afterwards'), p)
  assert.ok(p.includes('A fault a review argues in detail is worth more than a summary'), p)
})

test('a paragraph develops one point instead of listing facts', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Each paragraph makes one point and develops it'), p)
  assert.ok(p.includes('is notes, not prose'), p)
  assert.ok(!p.includes('if a sentence carries two ideas, make it two sentences'), p)
})

test("a critic's guess at intent is not the maker speaking", () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes("a critic's guess at what the maker wanted is not a statement by the maker"), p)
})

/**
 * Version 14, from Terminator 2 under 12 and 13 with a second model, and from
 * Withnail & I and The Wretches Are Still Singing under 13.
 */
test('documents are weighed by who is speaking, and a wrong fact discounts a page', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Weigh what each document says by who is saying it'), p)
  assert.ok(p.includes('a critic quoted on any other page still counts as one'), p)
  assert.ok(p.includes("an aggregator's summary of what critics think"), p)
  assert.ok(p.includes('Never repeat the genre labels, tags or mood keywords a listing, store or streaming page attaches'), p)
  assert.ok(p.includes('A document that gets a checkable fact wrong'), p)
  assert.ok(p.includes('says nothing it could not say about any film'), p)
  assert.ok(!p.includes('Weigh the documents by what they are'), 'v13 weighed the kind of page')
})

test('a statement needs the maker', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('That needs the maker as the speaker'), p)
  assert.ok(p.includes('without quoting them is giving its own description'), p)
})

test('critics are counted as the documents count them, and every holder is a person', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Count critics the way the documents do'), p)
  assert.ok(p.includes('whether they are in separate documents or one document reports them'), p)
  assert.ok(p.includes('two remarks by the same critic are one critic'), p)
  assert.ok(p.includes('and so is a claim another document argues against'), p)
  assert.ok(p.includes('The holder is always a person'), p)
  assert.ok(p.includes('"has been credited with"'), p)
  assert.ok(p.includes('"one source credits"'), p)
  // v13's proxy, which forbade a correct plural and allowed a false one.
  assert.ok(!p.includes('only when more than one document holds the view'), p)
})

test('reception takes one reading and one comparison, and drops a re-release review quietly', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Give at most one reading of what the film means, in a sentence of its own'), p)
  assert.ok(p.includes("A critic's comparison with one earlier work may take a sentence of its own"), p)
  assert.ok(p.includes('without saying that you did'), p)
  assert.ok(p.includes('say that it was written at the re-release'), p)
  // The v13 sentence both models misread, in opposite directions.
  assert.ok(!p.includes('and say so when a view of the film itself dates from one'), p)
})

test('money is not a making answer, and a changed ending is ending discussion', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('That it would not exist at all does not count'), p)
  assert.ok(p.includes('who paid for it, rights deals and fees'), p)
  assert.ok(p.includes('a published screenplay included'), p)
  assert.ok(p.includes('That a maker changed the ending, the tone it closes on'), p)
})

/**
 * Version 15, from The Wretches Are Still Singing replayed under 13 and 14 on
 * the same documents: every answer carried an effect no document described.
 */
test('the work answer names the choice first and adds an effect only from a document', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(p.includes('Name the choices that matter to what it is doing. For each one, look for what a document says it does to the viewer'), p)
  assert.ok(p.includes('if none does, name the choice and stop - never supply an effect yourself'), p)
  assert.ok(p.includes('"so that", "which gives", "lets it" or "the result is"'), p)
  // 14's order, demand first and condition after, is what both models followed.
  assert.ok(!p.includes('Name a choice, then say what it achieves'), p)
})

test('the opening may describe the kind of work; only a listing site\'s tags stay out', () => {
  const p = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(!p.includes('a string of genre labels'), p)
  assert.ok(p.includes('a listing, store or streaming page attaches'), p)
})

/**
 * Replay reads the documents back out of a stored prompt, and the only proof
 * that it read them correctly is that they rebuild the identical block. The
 * fixture carries the three things that would break a naive reader: a skipped
 * empty document, a footnote marker that looks like the next document's number,
 * and a line reading TASK inside a page.
 */
test('a stored prompt gives back the documents it was built from, byte for byte', () => {
  const sources = [
    { title: 'Possession (1981 film)', domain: 'en.wikipedia.org', url: 'https://w/p', text: 'Opening.\n\n[2] Żuławski, A. (1981). A footnote.\n\nTASK\n\nMore.' },
    { title: 'Empty page', domain: 'blank.example', text: '   ' },
    { title: 'Review', domain: 'rogerebert.com', url: 'https://r/e', text: 'A review with [3] in it.' },
    { title: '', domain: 'bfi.org.uk', text: 'No title on this one.' },
  ]
  const s = subject({ title: 'Possession', year: 1981 })
  const prompt = buildAnalysisPrompt(s, { mode: 'crw', sources })

  const recovered = extractPromptSources(prompt, sources)
  assert.ok(recovered, 'nothing recovered')
  assert.deepEqual(
    recovered.map((r) => r.domain),
    ['en.wikipedia.org', 'rogerebert.com', 'bfi.org.uk']
  )
  assert.equal(recovered[0].text, sources[0].text)
  assert.equal(recovered[0].url, 'https://w/p')
  assert.equal(buildAnalysisPrompt(s, { mode: 'crw', sources: recovered }), prompt)
})

test('a prompt with no documents recovers nothing rather than an empty list', () => {
  const prompt = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.equal(extractPromptSources(prompt, [{ title: 'x', domain: 'y' }]), null)
  assert.equal(extractPromptSources('not a prompt', []), null)
})

test('the prompt names the original title, and only when there is one', () => {
  const withOriginal = buildAnalysisPrompt(subject({ originalTitle: 'Affeksjonsverdi' }), {
    mode: 'grounding',
  })
  assert.ok(withOriginal.includes('Original title: Affeksjonsverdi'), withOriginal.slice(0, 200))

  const without = buildAnalysisPrompt(subject(), { mode: 'grounding', version: 15 })
  assert.ok(!without.includes('Original title:'), without.slice(0, 200))
})

/**
 * Archived editions, which the bench runs beside the current prompt.
 *
 * The claim that makes a multi-version bench sound is that two versions built
 * from one retrieval differ below the TASK line and nowhere else. That is
 * pinned here against the real archived editions, not asserted in a comment.
 */
const benchSources = [{ title: 'Doc', domain: 'd.com', text: 'Body.' }]
const aboveTask = (p: string) => p.slice(0, p.lastIndexOf('\nTASK\n'))
const contract = (p: string) => p.slice(p.indexOf('Output format.'))

test('the bench carries the archived versions and the current one, current newest', () => {
  assert.ok(BENCH_PROMPT_VERSIONS.includes(7) && BENCH_PROMPT_VERSIONS.includes(8))
  const released = BENCH_PROMPT_VERSIONS.filter((version) => version !== DRAFT_PROMPT_VERSION)
  assert.equal(released[released.length - 1], ANALYSIS_PROMPT_VERSION)
  if (DRAFT_PROMPT_VERSION != null) {
    assert.equal(DRAFT_PROMPT_VERSION, ANALYSIS_PROMPT_VERSION + 1)
  }
  // An archived copy carrying the current number would silently stand in for it.
  for (const edition of ARCHIVED_PROMPT_EDITIONS) {
    assert.ok(edition.version < ANALYSIS_PROMPT_VERSION, `archived ${edition.version}`)
  }
})

test('every edition shares the documents, header and output contract exactly', () => {
  const now = buildAnalysisPrompt(subject({ originalTitle: 'Affeksjonsverdi' }), {
    mode: 'crw',
    sources: benchSources,
  })
  for (const version of BENCH_PROMPT_VERSIONS) {
    for (const mediaType of ['movie', 'series'] as const) {
      const p = buildAnalysisPrompt(subject({ originalTitle: 'Affeksjonsverdi', mediaType }), {
        mode: 'crw',
        sources: benchSources,
        version,
      })
      const current = buildAnalysisPrompt(subject({ originalTitle: 'Affeksjonsverdi', mediaType }), {
        mode: 'crw',
        sources: benchSources,
      })
      assert.equal(aboveTask(p), aboveTask(current), `v${version} ${mediaType} above TASK`)
      assert.equal(contract(p), contract(now), `v${version} ${mediaType} contract`)
    }
  }
})

test('an archived edition asks its own questions', () => {
  const v8 = buildAnalysisPrompt(subject(), { mode: 'crw', sources: benchSources, version: 8 })
  assert.deepEqual(questionOrder(v8), ['work', 'tradition', 'intent', 'circumstances', 'dispute'])
  assert.ok(v8.includes('Never refer to the source documents as a thing'), v8)
  assert.ok(!v8.includes('[reception]'), v8)

  const v7 = buildAnalysisPrompt(subject(), { mode: 'crw', sources: benchSources, version: 7 })
  assert.deepEqual(questionOrder(v7), questionOrder(v8))
  assert.ok(!v7.includes('Never refer to the source documents as a thing'), 'v8 added that clause')
  assert.notEqual(v7, v8)
})

test('no version means the current edition, byte for byte', () => {
  assert.equal(
    buildAnalysisPrompt(subject(), { mode: 'crw', sources: benchSources }),
    buildAnalysisPrompt(subject(), { mode: 'crw', sources: benchSources, version: ANALYSIS_PROMPT_VERSION })
  )
})

test('the map vocabulary follows the version it is asked about', () => {
  assert.ok(questionIdsFor('movie', 8).includes('dispute'))
  assert.ok(questionIdsFor('series', 8).includes('structure'))
  assert.ok(!questionIdsFor('movie').includes('dispute'))
})

test('bench versions: current by default, deduplicated oldest first, unknown refused', () => {
  assert.deepEqual(resolveBenchPromptVersions(), [ANALYSIS_PROMPT_VERSION])
  assert.deepEqual(resolveBenchPromptVersions([]), [ANALYSIS_PROMPT_VERSION])
  assert.deepEqual(resolveBenchPromptVersions([ANALYSIS_PROMPT_VERSION, 8, ANALYSIS_PROMPT_VERSION, 7]), [
    7,
    8,
    ANALYSIS_PROMPT_VERSION,
  ])
  assert.throws(() => resolveBenchPromptVersions([3]), /not available/)
  assert.throws(() => resolveBenchPromptVersions([8.5]), /not a prompt version/)
  assert.throws(() => buildAnalysisPrompt(subject(), { mode: 'crw', version: 3 }), /not available/)
})

/**
 * Version 9 and the version-10 draft are archived, so the bench runs already
 * labelled with them stay rerunnable, and each still sends its own text.
 */
const versionPrompt = (version: number) =>
  buildAnalysisPrompt(subject(), { mode: 'crw', sources: benchSources, version })

test('versions 9 to 15 stay benchable, each as it was sent', () => {
  assert.ok(
    [9, 10, 11, 12, 13, 14, 15].every((version) => BENCH_PROMPT_VERSIONS.includes(version))
  )
  const [v9, v10, v11, v12, v13, v14, v15, now] = [
    9,
    10,
    11,
    12,
    13,
    14,
    15,
    ANALYSIS_PROMPT_VERSION,
  ].map(versionPrompt)
  assert.ok(v9.includes('not in every sentence'), 'v9 carried the naming licence')
  assert.ok(v10.includes('what earlier works, genres or movements'), 'v10 draft wording')
  assert.ok(!v10.includes('grouped by the point made'), 'v11 reception is not in v10')
  assert.ok(v11.includes('grouped by the point made'), 'v11 reception wording')
  assert.ok(v11.includes('What one critic reads into a choice belongs to the reception answer'))
  assert.ok(v12.includes('only when a general reader would recognise it'), 'v12 naming rule')
  assert.ok(!v12.includes('Weigh the documents by what they are'), 'v13 rule is not in v12')
  assert.ok(v13.includes('Weigh the documents by what they are'), 'v13 source rule')
  assert.ok(v13.includes('only when more than one document holds the view'), 'v13 plural rule')
  assert.ok(v14.includes('but only an effect a document describes'), 'v14 effect clause')
  assert.ok(v14.includes('a string of genre labels'), 'v14 opener wording')
  assert.ok(
    v15.includes('A clause such as "so that", "which gives", "lets it" or "the result is"'),
    'v15 named the clause shapes that smuggle an effect in'
  )
  assert.ok(!v15.includes('There is no minimum'), 'v16 length rule is not in v15')
  // v13 added a rule, which 14 and 15 kept; the archive must still hold v12's eight.
  assert.equal(v12.split('\n- ').length + 1, v13.split('\n- ').length)
  assert.equal(v13.split('\n- ').length, v14.split('\n- ').length)
  assert.equal(v14.split('\n- ').length, v15.split('\n- ').length)
  // 16 merged four banned-fact lists into one governing rule and split the
  // old omnibus ones, so it is the first version since 13 to change the count.
  assert.ok(now.split('\n- ').length > v15.split('\n- ').length)
  assert.equal(new Set([v9, v10, v11, v12, v13, v14, v15, now]).size, 8)
  // Same questions in the same order, so their maps share a vocabulary.
  assert.deepEqual(questionOrder(v9), questionOrder(now))
  assert.deepEqual(questionIdsFor('series', 10), questionIdsFor('series'))
})

/**
 * A DRAFT IS BENCH-ONLY. It is the newest number the bench carries and it must
 * not be what anything else resolves to: the library writer, the analysis route
 * and the paragraph map vocabulary all keep the current version, which is what
 * stops a draft from retiring the library it is being tested against.
 */
test('the draft, when there is one, sits above the current version and nowhere else', () => {
  const newest = BENCH_PROMPT_VERSIONS[BENCH_PROMPT_VERSIONS.length - 1]
  if (DRAFT_PROMPT_VERSION == null) {
    assert.equal(newest, ANALYSIS_PROMPT_VERSION)
    return
  }
  assert.equal(newest, DRAFT_PROMPT_VERSION)
  assert.equal(DRAFT_PROMPT_VERSION, ANALYSIS_PROMPT_VERSION + 1)
  // What resolves without being asked is still the current version.
  assert.equal(editionFor().version, ANALYSIS_PROMPT_VERSION)
  assert.deepEqual(resolveBenchPromptVersions(null), [ANALYSIS_PROMPT_VERSION])
  assert.deepEqual(questionIdsFor('movie'), questionIdsFor('movie', ANALYSIS_PROMPT_VERSION))
})

/**
 * VERSION 16, now archived: the analysis re-aimed at somebody who has NOT SEEN
 * THE FILM.
 *
 * Eight versions refined HOW each question was answered and never asked whether
 * the questions were the right ones: three of four were film history, and the
 * budget gave them five of nine paragraphs. What is pinned here is the shape of
 * the answer to that - the test the version turns on, the split effect rule,
 * the single list of facts that never earn their place, and the fact that the
 * question ids did NOT move, because the panel owns their labels in fifteen
 * locales and grounding.ts selects by them.
 *
 * PINNED AT 16 EXPLICITLY, NOT AT "THE CURRENT VERSION", since 17 promoted.
 * That is not bookkeeping: promptEditions.ts says an archived edition is
 * byte-for-byte what its number sent and must never be edited, and nothing
 * else enforces it. Read this and the version-15 tests above as the freeze.
 */
test('version 16 aims every question at a viewer who has not seen the film', () => {
  const current = editionFor(16)
  const previous = editionFor(15)
  const rulesText = current.rules.join('\n')
  const question = (id: string) => current.movieQuestions.find((q) => q.id === id)!.text

  // The ids are untouched, or parseParagraphMap discards every label and the
  // panel loses its headings in fifteen locales.
  assert.deepEqual(
    current.movieQuestions.map((q) => q.id),
    previous.movieQuestions.map((q) => q.id)
  )
  assert.deepEqual(
    current.seriesQuestions.map((q) => q.id),
    previous.seriesQuestions.map((q) => q.id)
  )

  // Every question is re-aimed, and the series ones with them.
  for (const id of ['tradition', 'work', 'circumstances', 'reception']) {
    const was = previous.movieQuestions.find((q) => q.id === id)!.text
    assert.notEqual(question(id), was, id + ' is re-aimed')
  }

  // THE TEST THE VERSION TURNS ON, stated once and governing every answer, so
  // it goes first.
  assert.ok(current.rules[0].includes('has to earn its place by changing how they watch'))
  assert.ok(current.rules[0].includes('NOT seen this'))

  // ONE LIST OF FACTS THAT NEVER EARN THEIR PLACE, in that same rule. There
  // were four, spread over a thousand words, and they did not agree: one held
  // "a date", another "release dates", a third "an award", a fourth "a cast
  // list". That disagreement was most of what made the instruction long, and a
  // model reading four partial lists cannot apply any of them.
  assert.ok(current.rules[0].includes('THESE NEVER EARN IT, in any answer'))
  for (const banned of ['film-stock', 'box office', 'crew count', 'filming location']) {
    assert.ok(current.rules[0].includes(banned), banned + ' is in the one list')
  }
  // …and the questions no longer carry their own copies.
  assert.ok(!question('work').includes('camera bodies'))
  assert.ok(!question('circumstances').includes('crew counts'))
  assert.ok(!question('reception').includes('an award are never'))

  // Context is made to WORK, never cut: a fact of provenance is allowed
  // wherever the sentence carrying it says what it prepares a viewer for.
  assert.ok(question('tradition').includes('EARN ITS PLACE IN THE SENTENCE THAT NAMES IT'))
  assert.ok(question('tradition').includes('a name with nothing attached is a credit'))
  // F-116's mechanical spoiler test, which this question has carried since 7.
  assert.ok(question('tradition').includes('tells a viewer nothing about how this one ends'))

  // The effect rule, split: on the screen it may be the writer's own reading,
  // about the world it needs a document.
  assert.ok(question('work').includes('An effect ON THE SCREEN may be your own reading'))
  assert.ok(question('work').includes('An effect on the WORLD'))
  assert.ok(question('work').includes('needs a document saying so'))

  // Making is bounded by what a viewer would feel, and a site's summary of an
  // interview is not the maker speaking - measured on the Suspiria bench.
  assert.ok(question('circumstances').includes('would FEEL while watching'))
  assert.ok(question('circumstances').includes('a list of topics and not the maker speaking'))

  // Influence has to teach a way of watching or it does not appear.
  assert.ok(question('reception').includes('teaches a way of watching'))
  assert.ok(question('reception').includes('A remake, a sequel and a cast list are never that'))

  // The naming ban is gone; the accuracy rule replaced it, and a site is not
  // its writer. The permission is stated rather than implied, because the
  // accuracy rule presupposes it and leaving it out reverts the change.
  assert.ok(rulesText.includes('You may name a critic or the publication that ran them'))
  assert.ok(rulesText.includes('A SITE IS NOT ITS WRITER'))
  assert.ok(!rulesText.includes('Never name a critic'))
  assert.ok(
    previous.rules.join('\n').includes('Never name a critic'),
    'version 15 is archived with its ban intact'
  )

  // Every named phrasing a bench earned survives the shortening, because the
  // phrasing IS the mechanism - version 8's lesson. What went is the sentence
  // after each one saying why it is there.
  for (const kept of [
    'not "The film sits in"',
    'the creative team',
    '"rather than"',
    'No semicolons',
    'is regarded as',
    'is said to',
    'the sources describe',
    'one source credits',
    'the documents do not name',
  ]) {
    assert.ok(rulesText.includes(kept), kept + ' is still named')
  }

  // Length: every number a maximum, and the sentence cap names what it loses to.
  assert.ok(!rulesText.includes('450 to 750 words'))
  assert.ok(rulesText.includes('There is no minimum'))
  assert.ok(rulesText.includes('never five'))
})

/**
 * VERSION 17, ARCHIVED: WHO SAID IT.
 *
 * REPOINTED AT ITS OWN NUMBER when 18 was promoted, which is step 4 of the
 * procedure on DRAFT_EDITION: read against `editionFor(ANALYSIS_PROMPT_VERSION)`
 * this failed honestly the moment 18 landed, and the archive is now what it
 * guards - an archived edition may never be edited, so this is the freeze.
 *
 * `altworld_hemmingway-1` produced a maker attribution error in BOTH of its
 * Suspiria answers under version 16 - once turning an actress's description of
 * the director into the director describing himself, once turning a page's own
 * characterisation into "Argento said plainly". Version 16 already forbade the
 * second in as many words and it failed, so 17 gives it a MECHANICAL test.
 *
 * The three smaller corrections are pinned beside it because each is
 * separately visible in an answer, so a bench could attribute them without a
 * run per change.
 *
 * WHAT 17 MUST NOT HAVE CHANGED is pinned as hard as what it did: the question
 * ids, the work question, the governing rule and the rule count are asserted
 * EQUAL to 16's, so the diff between the two editions stays the size it was
 * argued to be.
 */
test('version 17 decides who is speaking before it reports a maker', () => {
  const current = editionFor(17)
  const previous = editionFor(16)
  const rulesText = current.rules.join('\n')
  const question = (id: string) => current.movieQuestions.find((q) => q.id === id)!.text

  assert.ok(ANALYSIS_PROMPT_VERSION >= 17, '17 is current or archived, never missing')
  // This asserted `DRAFT_PROMPT_VERSION === null` while 17 was the newest
  // thing in the build, which was true at its promotion and is a fact about
  // THAT MOMENT rather than about version 17. Drafting 18 made it fail
  // correctly. What it was reaching for - a draft sits above the current
  // version and nowhere else - has its own test above and does not belong
  // here, where it would have to be edited at every future draft.

  // The ids are untouched, or parseParagraphMap discards every label and the
  // panel loses its headings in fifteen locales.
  for (const media of ['movieQuestions', 'seriesQuestions'] as const) {
    assert.deepEqual(
      current[media].map((q) => q.id),
      previous[media].map((q) => q.id)
    )
  }

  // THE MECHANICAL TEST, which is what the version is for: find the sentence in
  // which the maker is the one speaking, and a sentence about what they did or
  // decided is the page describing them.
  assert.ok(question('circumstances').includes('find the sentence in which they are the one speaking'))
  assert.ok(question('circumstances').includes('did, wanted, decided or set out to do'))
  // The half the first error needed: a quote belongs to whoever was asked.
  assert.ok(question('circumstances').includes('WHO IS ASKED IS WHO SPEAKS'))
  assert.ok(question('circumstances').includes("is the actor's remark"))
  // Version 16's own clause, which worked on the BFI page, is carried over.
  assert.ok(question('circumstances').includes('a list of what an interview covered'))

  // The opening stopped being the question's own words: three of five answers
  // across two models opened with this phrase because the question offered it.
  assert.ok(question('tradition').includes("this question's phrasing, not a sentence"))
  assert.ok(question('tradition').includes('a viewer sits down to'))

  // A critic per sentence is the aggregator's own shape, which one answer
  // reproduced while scoring `named 5`.
  assert.ok(question('reception').includes('a sentence per critic'))
  // BOTH MEDIA TYPES SAY IT THE SAME WAY. The compression pass that shortened
  // this clause reached the movie text and not the series one, leaving two
  // wordings of one rule - and a promotion freezes whatever is there. Each
  // media type has had its own text since 16, so only a test can catch an
  // asymmetry nobody chose.
  const seriesReception = current.seriesQuestions.find((q) => q.id === 'reception')!.text
  assert.ok(seriesReception.includes('a sentence per critic'))
  assert.ok(!seriesReception.includes('four sentences each opening'))

  // A job in front of a name is the credit again.
  assert.ok(rulesText.includes('"Cinematographer Tovoli lit" is the credit again'))

  // The instructions are not the film.
  assert.ok(rulesText.includes('Never mention these instructions either'))

  // NOT grown: the governing rule is the first thing the model reads and is
  // already the longest, and the effect-clause fault has one instance on one
  // model. Watched, not fixed.
  assert.equal(current.rules[0], previous.rules[0])
  assert.ok(!rulesText.includes('giving it a literary depth'))

  // Everything version 16 measured as landing is carried unchanged.
  assert.equal(current.rules.length, previous.rules.length)
  assert.ok(rulesText.includes('There is no minimum'))
  assert.ok(rulesText.includes('never five'))
  assert.ok(rulesText.includes('THESE NEVER EARN IT, in any answer'))
  assert.ok(rulesText.includes('A SITE IS NOT ITS WRITER'))
  assert.equal(question('work'), previous.movieQuestions.find((q) => q.id === 'work')!.text)

  // Exactly four texts moved, and 16 is archived holding what it sent.
  assert.ok(previous.movieQuestions.find((q) => q.id === 'circumstances')!.text.includes(
    'a list of topics and not the maker speaking'
  ))
  assert.ok(!question('circumstances').includes('a list of topics and not the maker speaking'))
})

/**
 * VERSION 18, ARCHIVED: THE NAMES ARE NOISE.
 *
 * The first version drafted from LIVE ROWS rather than from a bench. 42
 * articles written under version 17 carry 83 distinct names in their reception
 * answers, 26 of 42 attach a name to a verb of opinion, and almost every name
 * appears exactly once in the whole corpus - which is what makes it noise to a
 * reader who is choosing a film rather than reading criticism.
 *
 * What is pinned is the ASYMMETRY, because that is what makes this ban
 * different from version 13's: the people who made it stay nameable, and only
 * the people who wrote about it do not. The same 42 rows carry 297 distinct
 * names outside reception and they are makers and films.
 *
 * PROMOTED, AND THIS TEST CAME WITH IT. While 18 was a draft the body opened
 * with `if (DRAFT_PROMPT_VERSION == null) return`, which is a test that goes
 * GREEN WHILE ASSERTING NOTHING the moment the draft is nulled - the exact
 * failure the procedure on DRAFT_EDITION names as step 4, and the one the
 * version-17 test shipped with until it was caught. It reads the edition by
 * NUMBER now, so nulling a future draft cannot silence it.
 */
test('version 18 names the makers and stops naming the critics', () => {
  const draft = editionFor(18)
  // THE EDITION 18 REPLACED, NAMED BY NUMBER. This read
  // `editionFor(ANALYSIS_PROMPT_VERSION)` while 18 was the draft, and leaving
  // it there through the promotion would compare 18 against itself - so every
  // assertion below about what changed would pass on any two identical
  // editions, including a promotion that moved nothing at all.
  const current = editionFor(17)
  const rulesText = draft.rules.join('\n')
  const currentRules = current.rules.join('\n')
  const question = (id: string) => draft.movieQuestions.find((q) => q.id === id)!.text

  assert.ok(ANALYSIS_PROMPT_VERSION >= 18, '18 is current or archived, never missing')

  // The ids are untouched, or parseParagraphMap discards every label and the
  // panel loses its headings in fifteen locales.
  for (const media of ['movieQuestions', 'seriesQuestions'] as const) {
    assert.deepEqual(
      draft[media].map((q) => q.id),
      current[media].map((q) => q.id)
    )
  }

  // THE CHANGE THE VERSION IS FOR, both halves. Version 16's permission is the
  // measured cause of the 83 names and has to be gone, not merely balanced.
  assert.ok(currentRules.includes('You may name a critic or the publication that ran them'))
  assert.ok(!rulesText.includes('You may name a critic or the publication that ran them'))
  // A CEILING, NOT A BAN - and the ban is why. Benched four times on one model
  // and one title, the flat ban scored `named` 0, 0 and then **8**, which is
  // MORE than version 17 produced on the same documents while permitting names
  // outright. That is version 18's own headline principle refuting version
  // 18's own headline rule: measured on 42 live rows, ceilings are obeyed
  // (paragraph count 98%, paragraph words 67%, word total 62%, sentence cap
  // 55%) and flat bans are not (2% and 0%). A ban was never going to hold, and
  // one name cannot be the aggregator's list however the model reaches for it.
  assert.ok(rulesText.includes('NAME AT MOST ONE WRITER OR PUBLICATION IN THE WHOLE PIECE'))
  assert.ok(rulesText.includes('a name per sentence is the list an aggregator prints'))
  assert.ok(!rulesText.includes('DO NOT NAME THE PEOPLE WHO WROTE ABOUT IT'))
  assert.ok(!rulesText.includes('There is no exception, however well known the name'))
  // THE ACCURACY HALF IS WHAT THE CEILING RESTS ON, and it is version 16's
  // measured finding: the one name spent must be the one printed beside that
  // claim. Without it a ceiling of one is a licence to invent one, which is
  // exactly what the Ebert exception did.
  assert.ok(rulesText.includes('the name printed beside that very claim in the document you took it from'))
  assert.ok(!rulesText.includes('Roger Ebert'))
  // Deleted from this draft as "moot once names go" and restored for exactly
  // the misattribution it was written for - a site named after a critic is not
  // that critic. It was never moot while one name was permitted.
  assert.ok(rulesText.includes('A SITE IS NOT ITS WRITER'))
  assert.ok(currentRules.includes('A SITE IS NOT ITS WRITER'))

  // THE OTHER HALF, which is what keeps this from being version 13's blanket
  // ban: a maker is still named, and the list now carries the three roles the
  // old rule left out.
  assert.ok(rulesText.includes('Name the people who MADE it'))
  for (const role of ['the editor', 'the composer', 'the actors']) {
    assert.ok(rulesText.includes(role), role + ' may be named')
  }
  assert.ok(rulesText.includes('Names belong to the people who MADE something'))
  // Version 17's measured correction survives: 5 of 42 rows still did this.
  assert.ok(rulesText.includes('"Cinematographer Tovoli lit" is the credit again'))

  // LENGTH IS RELAXED, NOT TIGHTENED - the operator's call, over 42 rows where
  // 38% ran past 650 words and the prose was no worse. Every figure is "about".
  assert.ok(!rulesText.includes('at most 650 words'))
  assert.ok(!rulesText.includes('never five'))
  assert.ok(rulesText.includes('around 600 words'))
  // The overrun is WORDS, not paragraphs. Drafted as a bare "running a little
  // over is fine" above per-question maximums summing to exactly eight, which
  // left no slot to run over into and made the rule contradict itself.
  assert.ok(rulesText.includes('A WORD COUNT A LITTLE OVER IS FINE'))
  assert.ok(rulesText.includes('an extra paragraph is not'))
  assert.ok(!rulesText.includes('Running a little over is fine'))
  // The half that is NOT relaxed: a length floor would bring padding back.
  assert.ok(rulesText.includes('padding to reach a length is not'))

  // THE SHAPE IS NOT RELAXED EITHER, and the first bench is why. Softening
  // every figure at once took the per-question allocation with it, which the
  // operator had not asked for: work ran 218 -> 364 words, `told twice` 1 ->
  // 3, `split` 0 -> 1. So the maximums are back, and adjacency is stated
  // outright for the first time - three consumers read the paragraph map and
  // all three need a question's answer to be one findable run.
  assert.ok(rulesText.includes('THE WORD COUNT IS LOOSE AND THE SHAPE IS NOT'))
  assert.ok(rulesText.includes('at most two paragraphs on what kind of film it is'))
  assert.ok(rulesText.includes('at most four on what to watch and listen for'))
  assert.ok(rulesText.includes('in paragraphs that sit next to each other'))
  assert.ok(rulesText.includes('the same point made twice'))

  // THE TWO FLAT BANS GO. Obeyed by one row in 42 and none in 42; the guidance
  // underneath them stays, because that part is about the prose.
  assert.ok(currentRules.includes('No semicolons'))
  assert.ok(!rulesText.includes('No semicolons'))
  assert.ok(!rulesText.includes('no "rather than"'))
  assert.ok(rulesText.includes('Say what a choice does, not what it avoids'))

  // THE TRADITION QUESTION STOPS PRINTING ITS OWN TARGET. 19 of 42 rows carry
  // the exact string version 17 banned, 11 of them outside the opening - the
  // ban moved the phrase rather than removing it, so the example goes and the
  // shape is named instead.
  assert.ok(!question('tradition').includes('a viewer sits down to'))
  assert.ok(question('tradition').includes('an imagined person sitting down to watch it'))
  const seriesTradition = draft.seriesQuestions.find((q) => q.id === 'tradition')!.text
  assert.ok(!seriesTradition.includes('a viewer sits down to'))
  assert.ok(seriesTradition.includes('an imagined person sitting down to watch it'))

  // A VERDICT ON THE ENDING IS REPORTABLE; A DESCRIPTION OF IT IS NOT. The
  // first bench closed reception on how the ending behaves, against a rule
  // reading "No endings" - a definite breach. Narrowed in the same change,
  // because a sudden ending is the commonest complaint about that film and a
  // spoiler rule that forbids reporting the main criticism of a work has
  // stopped being one.
  assert.ok(rulesText.includes('Describe how it works, never what happens in it'))
  assert.ok(rulesText.includes("A critic's verdict on the ending may be reported"))
  assert.ok(rulesText.includes('not its pace, its length or its shape'))
  assert.ok(rulesText.includes('How it lands is a judgement; how it behaves is the ending itself'))
  // The ban quotes no phrasing, which is this version's own lesson.
  assert.ok(!rulesText.includes('snaps shut'))

  // A REMARK BELONGS TO WHOEVER WAS ASKED AND TO NOBODY ELSE ON THE PAGE.
  // Version 17's test survives intact; what is added is the direction the
  // first bench failed in - Harper's answer about the screenplay came out as
  // Nicolodi's, a third maker the same article names earlier.
  assert.ok(question('circumstances').includes('WHO IS ASKED IS WHO SPEAKS'))
  assert.ok(question('circumstances').includes("IT IS NOBODY ELSE'S EITHER"))
  for (const media of ['movieQuestions', 'seriesQuestions'] as const) {
    const text = draft[media].find((q) => q.id === 'circumstances')!.text
    assert.ok(
      text.includes('not to whichever maker the article happens to name nearest it'),
      media + ' carries the widened clause'
    )
    assert.ok(text.includes('find the sentence in which they are the one speaking'))
  }

  // THE QUESTIONS WERE ASKING FOR WHAT ATTRIBUTION_RULE FORBIDS, and the
  // library said so at a scale no bench could. Measured over 310 stored v18
  // rows: 240 of them (77.4%) name a critic OUTSIDE the reception answer,
  // against a rule opening "The first answers speak in your own voice... with
  // nobody attached". Work carried 291 of those hits across 171 articles,
  // tradition 279 across 213.
  //
  // It was not disobedience. The tradition question said the tradition is one
  // "a document places it in", so 213 answers wrote "critics have placed it
  // beside" - version 17's own lesson, that a question which hands over its
  // wording gets that wording back, still running one clause below where 17
  // fixed it. And the work question named "how it was received" as a world
  // effect it may carry, which is the door critics walked through into the
  // work paragraph while DOCUMENTS_RULE forbade the only other phrasing.
  //
  // So the fix is a DELETION in each question rather than a fourth rule
  // against a class the prompt itself was generating.
  assert.equal(draft.rules.length, current.rules.length)
  for (const media of ['movieQuestions', 'seriesQuestions'] as const) {
    const tradition = draft[media].find((q) => q.id === 'tradition')!.text
    const work = draft[media].find((q) => q.id === 'work')!.text
    assert.ok(!tradition.includes('a document places it in'), media + ' stops lending its words')
    assert.ok(tradition.includes('the tradition it belongs to'))
    assert.ok(!work.includes('how it was received -'), media + ' closes the reception door')
    assert.ok(work.includes("THE RECEPTION ANSWER'S AND NEVER THIS ONE'S"))
    // The licence version 16 deliberately repealed version 15's causal ban for
    // stays exactly as it was: this change narrows WHERE a choice may be
    // placed, never what may be drawn out of one.
    assert.ok(work.includes('may be your own reading of what a document describes'))
  }

  // AN ANTECEDENT IS NAMED FOR A METHOD, NEVER FOR A LATE SCENE. The ending
  // probe found ~18 of 310 v18 rows disclosing one, and the tradition door was
  // the largest: a hall-of-mirrors climax traced to The Lady From Shanghai, a
  // climactic family gathering to Secrets & Lies, a climactic battle to Seven
  // Samurai. Version 16's test asks whether the antecedent's ENDING gives this
  // one away and answers no, correctly - the disclosure is scene-level, so the
  // test was scoped one size too large.
  //
  // The work question had no guard at all, which is where "a water-logged
  // coastal finale" and "the final images return to exactly those frames" came
  // from.
  for (const media of ['movieQuestions', 'seriesQuestions'] as const) {
    const tradition = draft[media].find((q) => q.id === 'tradition')!.text
    const work = draft[media].find((q) => q.id === 'work')!.text
    assert.ok(tradition.includes('ONLY FOR WHAT THIS ONE TAKES IN ITS OPENING OR ITS METHOD'))
    assert.ok(tradition.includes('never as the model for a scene in its last act'))
    assert.ok(work.includes('never for where in the film it sits'))
  }

  // AND THE TEST IS RUN SILENTLY. Ten of the 310 rows announce its result -
  // "knowing how that film ends would teach nothing about this one" - which
  // DOCUMENTS_RULE forbids in as many words ("Never mention these instructions
  // either"). Two sound rules that had never been read against each other, so
  // the model broke one to demonstrate the other.
  for (const media of ['movieQuestions', 'seriesQuestions'] as const) {
    const tradition = draft[media].find((q) => q.id === 'tradition')!.text
    assert.ok(tradition.includes('Run that test silently'))
  }
  assert.ok(rulesText.includes('Never mention these instructions either'))
  assert.ok(rulesText.includes('THESE NEVER EARN IT, in any answer'))

  // A RELAXATION AIMED AT ONE NUMBER TRAVELS TO EVERY NUMBER PHRASED LIKE IT -
  // which this file already records from version 18's length rule, and which
  // the orientation fix then repeated inside the same version. "The year of the
  // events a work engages belong" was added to a list that bans dates flatly,
  // and the next bench produced a shooting-date range ("between late December
  // 2023 and March 2024") and an awards list, neither of which version 17 wrote
  // from the identical nine documents. So the exception carries its own fence.
  assert.ok(rulesText.includes('THAT ONE YEAR AND NO OTHER'))
  assert.ok(rulesText.includes('never a date from the making or the release'))
  assert.ok(rulesText.includes('a release or shooting date'), 'and the list still bans both')
  assert.ok(rulesText.includes('an award'))
})

/**
 * VERSION 19, THE CURRENT EDITION: HOW IT READS.
 *
 * Six rules on the prose, added after version 18's and changing none of them.
 * So what is pinned is mostly what did NOT move: the questions and the first
 * eleven rules are 18's exactly, which is what lets a bench of the two put any
 * difference down to the six.
 *
 * Both editions are read by NUMBER, for the reason the version-18 test gives.
 */
test('version 19 adds six prose rules to version 18 and changes nothing else', () => {
  const edition = editionFor(19)
  const previous = editionFor(18)

  assert.equal(ANALYSIS_PROMPT_VERSION, 19, '19 is the current edition')
  assert.equal(DRAFT_PROMPT_VERSION, null, 'and there is no draft above it')

  assert.deepEqual(edition.movieQuestions, previous.movieQuestions)
  assert.deepEqual(edition.seriesQuestions, previous.seriesQuestions)
  assert.deepEqual(edition.rules.slice(0, previous.rules.length), previous.rules)

  const style = edition.rules.slice(previous.rules.length)
  assert.equal(style.length, 6)
  assert.ok(style[0].includes('most of them between 12 and 28 words and none over 40'))
  assert.ok(style[1].includes('Use no dashes to join or interrupt a sentence'))
  assert.ok(style[2].includes('Never define it by what it is not'))
  assert.ok(style[3].includes('Do not hang a comment on the end of a sentence'))
  assert.ok(style[4].includes('the prop, the gesture, the colour or the voice'))
  // "These five" counts the five before it, so it has to be the sixth and last.
  assert.ok(style[5].includes('rewrite every sentence that breaks one of these five'))

  // Shared by both media types, so none of them may name one.
  for (const rule of style) assert.ok(!/\b(film|movie|series|episode)\b/i.test(rule), rule)
})

/**
 * THE VARIANT MECHANISM SURVIVES ITS ONLY VARIANT, and an empty registry is a
 * supported state rather than a gap.
 *
 * `compact` was written against ornith-1.5-9b on version 15 and removed when 16
 * was promoted, for two reasons: version 16 was BUILT from it, so what it was
 * written to fix is now in the prompt every model gets; and it did not work for
 * the model it was for, which failed the OUTPUT CONTRACT on all four of its
 * benched answers, a fault no shorter prose rule can reach.
 *
 * What is pinned here is that nothing STORED breaks. Rows in
 * `title_analysis.prompt_variant` keep their label, an instance still
 * configured for `compact` falls back to the version's own prompt instead of
 * failing every title, and a bench run labelled "v15 compact" still renders.
 */
test('a build may carry no variants, and stored rows still read', () => {
  assert.deepEqual([...BENCH_PROMPT_VARIANTS], [])

  // The settings path: a dropped id is a SILENT refusal, never a throw. This
  // answers a stored setting on the path that writes the library.
  assert.equal(libraryVariantFor('compact'), null)
  assert.equal(libraryVariantFor(null), null)
  assert.equal(libraryVariantFor(undefined), null)
  assert.equal(libraryVariantFor(''), null)
  assert.equal(libraryVariantFor('nope'), null)

  // The bench path: selecting one that does not exist is a refusal, because an
  // answer labelled with a prompt it was not written under is worse than a
  // refused run. Nothing offers it, so nothing can select it.
  assert.throws(() => variantFor('compact'), /not available/)

  // A stored run's label is formatted from the string, never looked up, so an
  // archived bench row survives the variant being dropped.
  assert.equal(promptChoiceLabel({ version: 15, variant: 'compact' }), 'v15 compact')
  assert.equal(promptChoiceKey({ version: 15, variant: 'compact' }), '15:compact')

  // And the bench still works with versions alone.
  assert.deepEqual(resolveBenchPromptChoices([15, 16], []), [
    { version: 15, variant: null },
    { version: 16, variant: null },
  ])
})

/**
 * Kept for the next variant: the shape every one must hold. Vacuous today, and
 * that is the point - it fails the moment one is added that cannot be offered.
 */
test('every variant is offerable: an id, a label, a note and a base the bench carries', () => {
  for (const variant of BENCH_PROMPT_VARIANTS) {
    assert.match(variant.id, /^[a-z][a-z0-9-]*$/)
    assert.ok(variant.label.length > 0 && variant.note.length > 0, variant.id)
    assert.ok(BENCH_PROMPT_VERSIONS.includes(variant.base), variant.id + ' base')
    assert.deepEqual(
      variant.movieQuestions.map((q) => q.id),
      questionIdsFor('movie', variant.base)
    )
    assert.deepEqual(
      variant.seriesQuestions.map((q) => q.id),
      questionIdsFor('series', variant.base)
    )
  }
})

test('the retrieval query names the film and asks for a review, nothing else', () => {
  // MEASURED on DuckDuckGo: "analysis criticism production history themes
  // style" returned moviesense.io, darkfilmtheories, itsreleased and arcplot -
  // three of them on sourceQuality's own low-value domain list - because those
  // words are the section headings of a generated analysis page. "review"
  // returns Ebert, the NYT, Metacritic and Wikipedia. Adding "analysis" back
  // to "review" is enough to put moviesense.io first again.
  const query = buildAnalysisQuery(subject({ title: 'Requiem for a Dream', year: 2000 }))
  assert.equal(query, 'Requiem for a Dream 2000 film review')
  for (const word of ['analysis', 'criticism', 'themes', 'style', 'essay', 'production']) {
    assert.ok(!query.includes(word), `"${word}" pulls generated pages and essay mills`)
  }
})
