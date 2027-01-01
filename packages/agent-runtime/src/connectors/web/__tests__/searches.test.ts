/** What the page that tries a search says of a connection to the web. */
import { expect, test } from 'bun:test'
import type { Json } from '../../../contracts/index.ts'
import { browserSitesOf, searchOfConnection } from '../searches.ts'

test('a connection says who searches, what is found, on how many sites, and for which country', () => {
  expect(searchOfConnection({ search: 'brave', sites: ['a.example', 'b.example'], country: 'AT' })).toEqual({ service: 'brave', name: 'Brave Search', finds: ['pages', 'news', 'pictures', 'videos'], answers: false, sites: 2, country: 'AT' })
  expect(searchOfConnection({ search: 'perplexity', sites: ['*'] })).toEqual({ service: 'perplexity', name: 'Perplexity', finds: ['pages'], answers: true, sites: null, country: null })
})

test('one that only opens pages, and one whose settings are not right, search nothing', () => {
  for (const settings of Array.of<{ [name: string]: Json }>({ sites: ['a.example'], browser: true }, { search: 'nobody', sites: ['a.example'] }, { search: 'brave' }, {})) expect(searchOfConnection(settings)).toBeNull()
  expect(browserSitesOf({ sites: ['a.example'], browser: true })).toEqual(['a.example'])
  expect([browserSitesOf({ sites: ['a.example'] }), browserSitesOf({ browser: true })]).toEqual([[], []])
})
