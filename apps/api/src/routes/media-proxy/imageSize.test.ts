import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_IMAGE_FORMAT,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_IMAGE_WIDTHS,
  defaultWidthFor,
  withDefaultImageOptions,
} from './imageSize.js'

const ENCODING = `quality=${DEFAULT_IMAGE_QUALITY}&format=${DEFAULT_IMAGE_FORMAT}`

test('a poster with only a cache tag gets a width, a quality and a format', () => {
  assert.equal(
    withDefaultImageOptions('Items/779147/Images/Primary', '?tag=bdd0e46b'),
    `?tag=bdd0e46b&maxWidth=${DEFAULT_IMAGE_WIDTHS.itemPrimary}&${ENCODING}`
  )
})

test('a poster with no query string gets one', () => {
  assert.equal(
    withDefaultImageOptions('Items/1/Images/Primary', ''),
    `?maxWidth=${DEFAULT_IMAGE_WIDTHS.itemPrimary}&${ENCODING}`
  )
  assert.equal(
    withDefaultImageOptions('Items/1/Images/Primary', '?'),
    `?maxWidth=${DEFAULT_IMAGE_WIDTHS.itemPrimary}&${ENCODING}`
  )
})

test('a size the caller chose is never overridden, in any case or spelling, and the encoding still applies', () => {
  for (const q of ['?maxWidth=300', '?maxheight=200', '?fillWidth=100&fillHeight=150', '?tag=x&Width=50']) {
    assert.equal(withDefaultImageOptions('Items/1/Images/Primary', q), `${q}&${ENCODING}`)
  }
})

test('a quality or format the caller chose is never overridden, each decided alone', () => {
  const w = `maxWidth=${DEFAULT_IMAGE_WIDTHS.itemPrimary}`
  assert.equal(
    withDefaultImageOptions('Items/1/Images/Primary', '?Quality=95'),
    `?Quality=95&${w}&format=${DEFAULT_IMAGE_FORMAT}`
  )
  assert.equal(
    withDefaultImageOptions('Items/1/Images/Primary', '?format=png'),
    `?format=png&${w}&quality=${DEFAULT_IMAGE_QUALITY}`
  )
  const chosen = '?maxWidth=300&quality=90&format=jpg'
  assert.equal(withDefaultImageOptions('Items/1/Images/Primary', chosen), chosen)
})

test('each kind gets its own width; other kinds are left alone', () => {
  assert.equal(defaultWidthFor('Items/1/Images/Backdrop'), DEFAULT_IMAGE_WIDTHS.backdrop)
  assert.equal(defaultWidthFor('Items/1/Images/Backdrop/2'), DEFAULT_IMAGE_WIDTHS.backdrop)
  assert.equal(defaultWidthFor('Items/1/Images/Thumb'), DEFAULT_IMAGE_WIDTHS.thumb)
  assert.equal(defaultWidthFor('Persons/Geoffrey%20Rush/Images/Primary'), DEFAULT_IMAGE_WIDTHS.person)
  assert.equal(defaultWidthFor('items/1/images/primary'), DEFAULT_IMAGE_WIDTHS.itemPrimary)
  assert.equal(defaultWidthFor('Items/1/Images/Logo'), null)
  assert.equal(defaultWidthFor('Users/abc/Images/Primary'), null)
})

test('a kind we do not size keeps its own encoding: logos keep transparency, avatars are untouched', () => {
  assert.equal(withDefaultImageOptions('Items/1/Images/Logo', '?tag=x'), '?tag=x')
  assert.equal(withDefaultImageOptions('Users/abc/Images/Primary', ''), '')
})
