import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  imageCacheControl,
  TAGGED_IMAGE_MAX_AGE_SECONDS,
  UNTAGGED_IMAGE_MAX_AGE_SECONDS,
} from './cacheControl.js'

test('a tagged image is kept without asking again, privately', () => {
  const value = imageCacheControl('?tag=04d3bf92a276fecf')
  assert.equal(value, `private, max-age=${TAGGED_IMAGE_MAX_AGE_SECONDS}, immutable`)
  // The tag is read whatever its case and wherever it sits.
  assert.equal(imageCacheControl('?maxWidth=300&Tag=abc'), value)
})

test('an image without a usable tag keeps the short life', () => {
  for (const query of ['', '?', '?maxWidth=300', '?tag=', '?tag=%20', '?tags=abc']) {
    const value = imageCacheControl(query)
    assert.match(value, new RegExp(`^private, max-age=${UNTAGGED_IMAGE_MAX_AGE_SECONDS}, stale-while-revalidate=`), query)
    assert.doesNotMatch(value, /immutable/, query)
  }
})

test('never public: the route is behind sign-in', () => {
  for (const query of ['', '?tag=abc']) assert.doesNotMatch(imageCacheControl(query), /public/)
})

test('a tagged image lets go within a month, so a new proxy width reaches it', () => {
  assert.ok(TAGGED_IMAGE_MAX_AGE_SECONDS <= 31 * 24 * 60 * 60)
})
