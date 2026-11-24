import test from 'node:test'
import assert from 'node:assert/strict'
import { audienceLabel, resolveWatcherAudience, splitMovieAudienceRows } from './watcherAudience.js'

const viewer = { id: 'me', isAdmin: false }
const admin = { id: 'boss', isAdmin: true }

test('an admin sees everyone, whatever their connections', () => {
  assert.deepEqual(resolveWatcherAudience(admin, []), { kind: 'all' })
  assert.deepEqual(resolveWatcherAudience(admin, ['a', 'b']), { kind: 'all' })
})

test('no connections means nobody is named', () => {
  assert.deepEqual(resolveWatcherAudience(viewer, []), { kind: 'none' })
})

test('with connections, the viewer is named first, then the connections', () => {
  assert.deepEqual(resolveWatcherAudience(viewer, ['a', 'b']), {
    kind: 'users',
    userIds: ['me', 'a', 'b'],
  })
})

test('the decided label the client picks its copy from', () => {
  assert.equal(audienceLabel({ kind: 'all' }), 'all')
  assert.equal(audienceLabel({ kind: 'users', userIds: ['me'] }), 'connections')
  assert.equal(audienceLabel({ kind: 'none' }), undefined)
})

const PLAYED_AT = new Date('2026-01-02T03:04:05.000Z')

test('a bookmark is a favoriter, never a watcher, and carries no plays', () => {
  const { watchers, favoriters } = splitMovieAudienceRows([
    // Favoriting an unplayed film writes a row with a play count of 0 but may
    // still carry server fields; none of them may surface as a watch.
    { userId: 'b', name: 'Bookmarker', played: false, isFavorite: true, playCount: 2, lastPlayedAt: PLAYED_AT },
  ])
  assert.deepEqual(watchers, [])
  assert.deepEqual(favoriters, [
    { userId: 'b', name: 'Bookmarker', playCount: 0, lastWatched: null, favorite: true },
  ])
})

test('a played favorite is in both lists, with its plays', () => {
  const { watchers, favoriters } = splitMovieAudienceRows([
    { userId: 'f', name: 'Fan', played: true, isFavorite: true, playCount: 3, lastPlayedAt: PLAYED_AT },
    { userId: 'w', name: 'Watcher', played: true, isFavorite: false, playCount: null, lastPlayedAt: null },
  ])
  const fan = { userId: 'f', name: 'Fan', playCount: 3, lastWatched: PLAYED_AT.toISOString(), favorite: true }
  assert.deepEqual(watchers, [
    fan,
    { userId: 'w', name: 'Watcher', playCount: 0, lastWatched: null, favorite: false },
  ])
  assert.deepEqual(favoriters, [fan])
})
