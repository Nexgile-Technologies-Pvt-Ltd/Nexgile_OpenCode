import { expect, test } from 'bun:test'
import type { Card } from '../catalogue.ts'
import { isWebFound, placeOfWeb, websIn, webState } from '../web.ts'

type One = Parameters<typeof webState>[0][number]
const web = (more: Partial<One> = {}): One => ({ name: 'the-web', kind: 'web', pausedAt: null, isOfPeople: false, secret: { source: 'env', kept: null } as unknown as One['secret'], functionSecrets: [], lastTest: null, ...more })
const tested = (ok: boolean) => web({ lastTest: { ok } as One['lastTest'] })

test('of several, the one that somebody has to know about first', () => {
  expect(webState([])).toBe('off')
  expect(webState([web()])).toBe('untested')
  expect(webState([web(), tested(true)])).toBe('ready')
  expect(webState([tested(true), tested(false)])).toBe('bad')
  expect(webState([web({ pausedAt: '2026-12-29T10:00:00Z' })])).toBe('paused')
  // the page has a place for the key, and nobody has given it
  expect(webState([tested(true), web({ secret: { source: 'stored', kept: null } as unknown as One['secret'] })])).toBe('no_key')
  expect(websIn([web(), web({ kind: 'http', name: 'shop' })]).map(({ name }) => name)).toEqual(['the-web'])
})

test('it is found by the beginning of each word, and by nothing else', () => {
  const own = 'Web search internet page browser Brave Tavily'
  for (const text of ['', ' ', 'web', 'SEARCH the web'.replace('the ', ''), 'brow', 'brave, internet']) expect([text, isWebFound(text, own)]).toEqual([text, true])
  for (const text of ['send a mail', 'eb', 'web mail', 'searching']) expect([text, isWebFound(text, own)]).toEqual([text, false])
})

test('it stands among those that the area uses, or among the others, by its name', () => {
  const cards = (...names: string[]): Card[] => names.map((name) => ({ app: { id: name.toLowerCase(), name } as Card['app'], found: [] }))
  const all = cards('Gmail', 'Zendesk', 'Asana', 'Todoist', 'Workday')
  const inUse = new Set(['gmail', 'zendesk'])
  const at = (isUsed: boolean, isSearch = false, some = all) => placeOfWeb(some, { name: 'Web search', isUsed, inUse, isSearch })
  expect([at(true), at(false), at(false, true)]).toEqual([1, 4, 5])
  expect([at(true, false, cards('Gmail', 'Asana')), at(false, false, cards('Gmail', 'Asana')), at(true, false, [])]).toEqual([1, 2, 0])
})
