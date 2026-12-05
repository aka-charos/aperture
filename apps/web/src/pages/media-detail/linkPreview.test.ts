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
  assert.deepEqual(previewRequests({ kind: 'title', mediaType: 'movie', id: 'm1', label: 'Heat' }, 'el'), [
    '/api/movies/m1?lang=el',
  ])
  assert.deepEqual(previewRequests({ kind: 'title', mediaType: 'series', id: 's1', label: 'X' }, 'en'), [
    '/api/series/s1?lang=en&preview=true',
  ])
  assert.deepEqual(
    previewRequests({ kind: 'external', mediaType: 'series', tmdbId: 42, label: 'X', year: null }, 'en'),
    ['/api/discover/tmdb/tv/42']
  )
  // A name with a slash or accent stays one path segment.
  assert.deepEqual(previewRequests({ kind: 'person', name: 'Agnès Varda/x' }, 'en'), [
    '/api/discover/person/Agn%C3%A8s%20Varda%2Fx/profile?quick=true',
    '/api/discover/person/Agn%C3%A8s%20Varda%2Fx/titles',
    '/api/discover/person/Agn%C3%A8s%20Varda%2Fx/profile',
  ])
})

test('a library title reads the headline rating, never mistaking an unrated title for zero', () => {
  const target = { kind: 'title', mediaType: 'movie', id: 'm1', label: 'Heat' } as const
  const rated = previewFrom(target, [
    { title: 'Heat', year: 1995, quality_rating: '8.1000', community_rating: 7.5, runtime_minutes: 170, genres: ['Crime'] },
  ])
  assert.equal(rated.kind, 'title')
  assert.equal(asTitle(rated).rating, 8.1)
  assert.equal(asTitle(rated).runtimeMinutes, 170)
  // A unified rating of null is "rated by nobody", not "use the media server's".
  const unrated = previewFrom(target, [{ title: 'Heat', quality_rating: null, community_rating: 7.5 }])
  assert.equal(asTitle(unrated).rating, null)
  // An API from before the unified rating keeps the media server's.
  const older = previewFrom(target, [{ title: 'Heat', community_rating: '7.5' }])
  assert.equal(asTitle(older).rating, 7.5)
})

test('the synopsis is the page language’s when one is stored', () => {
  const p = previewFrom({ kind: 'title', mediaType: 'movie', id: 'm1', label: 'Heat' }, [
    { title: 'Heat', overview: 'English text.', localized_synopsis: { overview: 'Ελληνικό κείμενο.' } },
  ])
  assert.equal(asTitle(p).synopsis, 'Ελληνικό κείμενο.')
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
  const p = previewFrom({ kind: 'external', mediaType: 'movie', tmdbId: 1, label: 'Le Samouraï', year: 1967 }, [
    { title: '', voteAverage: 0, voteCount: 0, posterPath: '/p.jpg', releaseYear: 1967 },
  ])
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

test('long text is cut at a word with one ellipsis; short text is left alone', () => {
  assert.equal(clipText('  A short   line. '), 'A short line.')
  const long = 'word '.repeat(200)
  const cut = clipText(long)!
  assert.ok(cut.length <= PREVIEW_TEXT_CHARS + 1)
  assert.ok(cut.endsWith('word…'))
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
  const full = { name: 'Agnès Varda', overview: 'Filmmaker.', imageUrl: '/img', tmdbFallbackImageUrl: '/tmdb' }
  assert.equal(asPerson(previewFrom(target, [quick, undefined, undefined])).biography, null)
  const filled = asPerson(previewFrom(target, [quick, undefined, full]))
  assert.equal(filled.biography, 'Filmmaker.')
  assert.equal(filled.tmdbImageUrl, '/tmdb')
  // A failed full profile leaves the media server's record.
  assert.equal(asPerson(previewFrom(target, [quick, null, null])).imageUrl, '/img')
})

test('a key press opens the card like a plain click; a modified or middle click does not', () => {
  const keys = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }
  assert.equal(plainClick({ ...keys }), true) // KeyboardEvent: no `button`
  assert.equal(plainClick({ ...keys, button: 0 }), true)
  assert.equal(plainClick({ ...keys, button: 1 }), false)
  assert.equal(plainClick({ ...keys, button: 0, ctrlKey: true }), false)
  assert.equal(plainClick({ ...keys, metaKey: true }), false)
})

test('a long text ends after its last whole sentence when one is close enough, with no ellipsis', () => {
  const sentence = 'He wrote plays about war and exile. '
  const text = sentence.repeat(40)
  const cut = clipText(text, 200)!
  assert.ok(cut.endsWith('exile.'))
  assert.ok(cut.length <= 200)
  assert.ok(cut.length > 100)
  // A closing quote stays with its sentence.
  assert.equal(clipText(`${'a'.repeat(60)} said "go." ${'b'.repeat(60)}`, 90), `${'a'.repeat(60)} said "go."`)
  // One long sentence falls back to a word, with an ellipsis.
  assert.ok(clipText('word '.repeat(100), 120)!.endsWith('word…'))
})
