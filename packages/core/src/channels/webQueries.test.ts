import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CHANNEL_WEB_QUERIES, fallbackSearchQueries, parseSearchQueries } from './webQueries.js'

test('a model answer becomes clean queries', () => {
  const text = [
    '1. best christmas horror comedy movies',
    '- "underrated christmas movies about estranged families"',
    '* christmas black comedy films list.',
    'Query 4: animated christmas movies for adults',
  ].join('\n')
  assert.deepEqual(parseSearchQueries(text), [
    'best christmas horror comedy movies',
    'underrated christmas movies about estranged families',
    'christmas black comedy films list',
    'animated christmas movies for adults',
  ])
})

test('blanks, duplicates and sentences are dropped, and the count is capped', () => {
  const long = 'a'.repeat(120)
  const text = ['', 'christmas movies', 'Christmas Movies', long, 'b', 'c', 'd', 'e', 'f'].join('\n')
  const queries = parseSearchQueries(text)
  assert.equal(queries.length, CHANNEL_WEB_QUERIES)
  assert.deepEqual(queries, ['christmas movies', 'b', 'c', 'd'])
})

test('without a model, the name and the first seeds make the searches', () => {
  assert.deepEqual(
    fallbackSearchQueries('Christmas in all flavors', [
      { title: 'Krampus', year: 2015, mediaType: 'movie' },
      { title: 'Fargo', year: null, mediaType: 'series' },
    ]),
    ['best Christmas in all flavors movies', 'movies like Krampus 2015', 'tv shows like Fargo']
  )
  assert.equal(
    fallbackSearchQueries('', Array.from({ length: 9 }, (_, i) => ({ title: `T${i}`, year: null, mediaType: 'movie' as const })))
      .length,
    CHANNEL_WEB_QUERIES
  )
})
