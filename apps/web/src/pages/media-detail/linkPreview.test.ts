import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  clipText,
  previewFrom,
  previewRequests,
  PREVIEW_TEXT_CHARS,
  plainClick,
  type LinkPreview,
  type PersonPreview,
  type TitlePreview,
} from './linkPreview'

const asTitle = (p: LinkPreview): TitlePreview => {
  assert.notEqual(p.kind, 'person')
  return p as TitlePreview
}
const asPerson = (p: LinkPreview): PersonPreview => {
  assert.equal(p.kind, 'person')
  return p as PersonPreview
}

test('each kind of link asks the routes the app already has', () => {
  assert.deepEqual(
    previewRequests({ kind: 'title', mediaType: 'movie', id: 'm1', label: 'Heat' }, 'el'),
    ['/api/movies/m1?lang=el']
  )
  assert.deepEqual(
    previewRequests({ kind: 'title', mediaType: 'series', id: 's1', label: 'X' }, 'en'),
    ['/api/series/s1?lang=en&preview=true']
  )
  assert.deepEqual(
    previewRequests(
      { kind: 'external', mediaType: 'series', tmdbId: 42, label: 'X', year: null },
      'en'
    ),
    ['/api/discover/tmdb/tv/42']
  )
  // A name with a slash or accent stays one path segment.
  assert.deepEqual(previewRequests({ kind: 'person', name: 'Agnès Varda/x' }, 'en'), [
    '/api/discover/person/Agn%C3%A8s%20Varda%2Fx/profile?quick=true&lang=en',
    '/api/discover/person/Agn%C3%A8s%20Varda%2Fx/titles',
    '/api/discover/person/Agn%C3%A8s%20Varda%2Fx/profile?lang=en',
  ])
})

test('a library title reads the headline rating, never mistaking an unrated title for zero', () => {
  const target = { kind: 'title', mediaType: 'movie', id: 'm1', label: 'Heat' } as const
  const rated = previewFrom(target, [
    {
      title: 'Heat',
      year: 1995,
      quality_rating: '8.1000',
      community_rating: 7.5,
      runtime_minutes: 170,
      genres: ['Crime'],
    },
  ])
  assert.equal(rated.kind, 'title')
  assert.equal(asTitle(rated).rating, 8.1)
  assert.equal(asTitle(rated).runtimeMinutes, 170)
  // A unified rating of null is "rated by nobody", not "use the media server's".
  const unrated = previewFrom(target, [
    { title: 'Heat', quality_rating: null, community_rating: 7.5 },
  ])
  assert.equal(asTitle(unrated).rating, null)
  // An API from before the unified rating keeps the media server's.
  const older = previewFrom(target, [{ title: 'Heat', community_rating: '7.5' }])
  assert.equal(asTitle(older).rating, 7.5)
})

test('the synopsis is the page language’s when one is stored', () => {
  const p = previewFrom({ kind: 'title', mediaType: 'movie', id: 'm1', label: 'Heat' }, [
    {
      title: 'Heat',
      overview: 'English text.',
      localized_synopsis: { overview: 'Ελληνικό κείμενο.' },
    },
  ])
  assert.deepEqual(asTitle(p).synopsis, { text: 'Ελληνικό κείμενο.', cut: false })
})

test('a series that ended spans its years and counts seasons, not minutes', () => {
  const p = previewFrom({ kind: 'title', mediaType: 'series', id: 's1', label: 'X' }, [
    { title: 'X', year: 2008, end_year: 2013, total_seasons: 5, runtime_minutes: 50 },
  ])
  assert.equal(asTitle(p).years, '2008–2013')
  assert.equal(asTitle(p).seasons, 5)
  assert.equal(asTitle(p).runtimeMinutes, null)
})

test('a TMDb title without votes shows no rating, and falls back to the link’s label', () => {
  const p = previewFrom(
    { kind: 'external', mediaType: 'movie', tmdbId: 1, label: 'Le Samouraï', year: 1967 },
    [{ title: '', voteAverage: 0, voteCount: 0, posterPath: '/p.jpg', releaseYear: 1967 }]
  )
  assert.equal(p.kind, 'external')
  assert.equal(asTitle(p).title, 'Le Samouraï')
  assert.equal(asTitle(p).rating, null)
  assert.equal(asTitle(p).posterUrl, 'https://image.tmdb.org/t/p/w185/p.jpg')
  assert.equal(asTitle(p).posterIsProxied, false)
})

test('a person: lifespan for the dead, birth year for the living, counts once titles answer', () => {
  const target = { kind: 'person', name: 'Agnès Varda' } as const
  const dead = previewFrom(target, [{ birthDate: '1928-05-30', deathDate: '2019-03-29' }, null])
  assert.equal(asPerson(dead).lifespan, '1928–2019')
  assert.equal(asPerson(dead).born, null)
  assert.equal(asPerson(dead).movies, null)

  const living = previewFrom(target, [
    { birthDate: '1962-01-01', deathDate: null },
    { stats: { totalMovies: 3, totalSeries: 0, asActor: 1, asDirector: 2 } },
  ])
  assert.equal(asPerson(living).lifespan, null)
  assert.equal(asPerson(living).born, 1962)
  assert.equal(asPerson(living).movies, 3)
  assert.equal(asPerson(living).name, 'Agnès Varda')
})

test('short text is left alone and not marked as shortened', () => {
  assert.deepEqual(clipText('  A short   line. '), { text: 'A short line.', cut: false })
  assert.equal(clipText(null), null)
})

test('Emby leaves a series without a season count: TMDb’s stands in', () => {
  const p = asTitle(
    previewFrom({ kind: 'title', mediaType: 'series', id: 's1', label: 'X' }, [
      { title: 'X', total_seasons: null, tmdb_total_seasons: 4 },
    ])
  )
  assert.equal(p.seasons, 4)
})

test('a person’s card starts from the media server and takes the full profile once it answers', () => {
  const target = { kind: 'person', name: 'Agnès Varda' } as const
  const quick = { name: 'Agnès Varda', overview: null, imageUrl: '/img' }
  const full = {
    name: 'Agnès Varda',
    overview: 'Filmmaker.',
    imageUrl: '/img',
    tmdbFallbackImageUrl: '/tmdb',
  }
  assert.equal(asPerson(previewFrom(target, [quick, undefined, undefined])).biography, null)
  const filled = asPerson(previewFrom(target, [quick, undefined, full]))
  assert.equal(filled.biography?.text, 'Filmmaker.')
  assert.equal(filled.tmdbImageUrl, '/tmdb')
  // A failed full profile leaves the media server's record.
  assert.equal(asPerson(previewFrom(target, [quick, null, null])).imageUrl, '/img')
})

test('a person’s biography is shown in the page’s language when a translation is stored', () => {
  const target = { kind: 'person', name: 'Agnès Varda' } as const
  const full = {
    name: 'Agnès Varda',
    overview: 'Filmmaker.',
    overviewTranslation: { language: 'el', sourceLanguage: 'en', text: 'Σκηνοθέτρια.' },
  }
  assert.equal(asPerson(previewFrom(target, [full, undefined, undefined])).biography?.text, 'Σκηνοθέτρια.')
  const untranslated = { name: 'Agnès Varda', overview: 'Filmmaker.' }
  assert.equal(asPerson(previewFrom(target, [untranslated, undefined, undefined])).biography?.text, 'Filmmaker.')
  assert.equal(asPerson(previewFrom(target, [full, undefined, undefined])).biographyOutdated, false)
})

test('a translation of an earlier biography is still shown, marked as outdated', () => {
  const target = { kind: 'person', name: 'Agnès Varda' } as const
  const profile = {
    name: 'Agnès Varda',
    overview: 'Filmmaker and photographer.',
    overviewTranslation: { language: 'el', sourceLanguage: 'en', text: 'Σκηνοθέτρια.', outdated: true },
  }
  const card = asPerson(previewFrom(target, [profile, undefined, undefined]))
  assert.equal(card.biography?.text, 'Σκηνοθέτρια.')
  assert.equal(card.biographyOutdated, true)
  // No translation: the original, never marked.
  const plain = asPerson(previewFrom(target, [{ name: 'Agnès Varda', overview: 'Filmmaker.' }, undefined, undefined]))
  assert.equal(plain.biographyOutdated, false)
})

test('a key press opens the card like a plain click; a modified or middle click does not', () => {
  const keys = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
  assert.equal(plainClick({ ...keys }), true) // KeyboardEvent: no `button`
  assert.equal(plainClick({ ...keys, button: 0 }), true)
  assert.equal(plainClick({ ...keys, button: 1 }), false)
  assert.equal(plainClick({ ...keys, button: 0, ctrlKey: true }), false)
  assert.equal(plainClick({ ...keys, metaKey: true }), false)
})

test('a long text keeps whole sentences and says it was shortened', () => {
  const text = 'He wrote plays about war, exile and the family. '.repeat(40)
  const clipped = clipText(text, 200)!
  assert.equal(clipped.cut, true)
  assert.ok(clipped.text.endsWith('family.'))
  assert.ok(clipped.text.length <= 200 && clipped.text.length > 100)
  // A closing quote stays with its sentence.
  assert.equal(
    clipText(`${'a'.repeat(60)} said "Go." B${'b'.repeat(60)}`, 90)?.text,
    `${'a'.repeat(60)} said "Go."`
  )
})

test('an abbreviation never ends the shortened text', () => {
  const opening = 'Peter Sellers plays three roles in the film, among them the president and'
  const text =
    `${opening} Dr. Strangelove, a wheelchair-bound adviser whose past keeps surfacing in his speech. `.repeat(
      5
    )
  const clipped = clipText(text, 140)!
  assert.ok(!clipped.text.endsWith('Dr.'), clipped.text)
  assert.equal(clipped.cut, true)
})

test('with no sentence end in reach it cuts at a word, with an ellipsis', () => {
  const clipped = clipText('word '.repeat(200))!
  assert.equal(clipped.cut, true)
  assert.ok(clipped.text.endsWith('word…'))
  assert.ok(clipped.text.length <= PREVIEW_TEXT_CHARS + 1)
})

test('Chinese is shortened at its own full stops', () => {
  const sentence =
    '导演用克制的镜头语言呈现了人物内心的挣扎与和解，使整部作品充满了沉静而深远的力量。'
  const clipped = clipText(sentence.repeat(20), 200)!
  assert.ok(clipped.text.endsWith('。'))
  assert.equal(clipped.text.length % sentence.length, 0)
})
