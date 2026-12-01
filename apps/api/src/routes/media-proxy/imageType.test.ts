import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageContentType, sniffImageType } from './imageType.js'

const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const GIF = Buffer.from('GIF89a', 'ascii')

test('the first bytes name the type', () => {
  assert.equal(sniffImageType(WEBP), 'image/webp')
  assert.equal(sniffImageType(JPEG), 'image/jpeg')
  assert.equal(sniffImageType(PNG), 'image/png')
  assert.equal(sniffImageType(GIF), 'image/gif')
  assert.equal(sniffImageType(Buffer.from('RIFF1234WAVE', 'ascii')), null)
  assert.equal(sniffImageType(Buffer.alloc(0)), null)
})

test("the server's header wins; without one the bytes decide, never a guessed JPEG", () => {
  assert.equal(imageContentType('image/jpeg', WEBP), 'image/jpeg')
  assert.equal(imageContentType(null, WEBP), 'image/webp')
  assert.equal(imageContentType('  ', PNG), 'image/png')
  assert.equal(imageContentType(null, Buffer.from('nope')), 'application/octet-stream')
})
