import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { clearWorkspaceDataFromBrowser } from '../../security/clear-browser-data'
import { draftKey, sessionDrafts } from '../../specs/comments/model'
import { keepWords, readKept } from '../../specs/new-change/new-change'
import { keepStart, readStart } from '../../specs/start/begun-start'
import { forgetGiven, forgetRefused, hasGiven, steadyStorage } from '../steady-storage'

const real = Object.getOwnPropertyDescriptor(globalThis, 'window')
/** A browser with room, one that is full, and one whose company allows no storage. */
let mode: 'room' | 'full' | 'blocked' = 'room'
let items = new Map<string, string>()
const browsers = {
  getItem: (key: string) => items.get(key) ?? null,
  setItem(key: string, value: string) {
    if (mode === 'full') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    items.set(key, value)
  },
  removeItem: (key: string) => void items.delete(key),
}
const storage = () => {
  if (mode === 'blocked') throw new DOMException('Access is denied for this document.', 'SecurityError')
  return browsers
}

beforeEach(() => {
  mode = 'room'
  items = new Map()
  forgetRefused()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { get localStorage() { return storage() }, get sessionStorage() { return storage() } } })
})
afterAll(() => {
  forgetRefused()
  if (real) Object.defineProperty(globalThis, 'window', real)
  else Reflect.deleteProperty(globalThis, 'window')
})

test('the forms that a page has got can be taken away, and nothing that it did not get or that is one plain word', () => {
  forgetGiven()
  for (const [key, value] of Object.entries({ form: '{"old":1}', list: '[1]', word: 'de', other: '{"of":"another page"}' })) items.set(key, value)
  expect([steadyStorage('session').getItem('word'), steadyStorage('session').getItem('nothing'), hasGiven()]).toEqual(['de', null, false])
  steadyStorage('session').getItem('form')
  steadyStorage('local').getItem('list')
  expect(hasGiven()).toBe(true)
  forgetGiven()
  expect([[...items.keys()], hasGiven()]).toEqual([['word', 'other'], false])
})

describe('words that the browser refuses to keep stay with the page', () => {
  test('with room they are in the browser alone', () => {
    steadyStorage('local').setItem('a', 'words')
    expect(items.get('a')).toBe('words')
    items.set('a', 'from another tab')
    expect(steadyStorage('local').getItem('a')).toBe('from another tab')
  })

  test('a full one: the last words count and not the ones from before, and with room again they are in the browser', () => {
    const first = steadyStorage('session')
    first.setItem('a', 'Keep the basket')
    mode = 'full'
    first.setItem('a', 'Keep the basket for 30 days')
    expect(items.get('a')).toBe('Keep the basket')
    expect(steadyStorage('session').getItem('a')).toBe('Keep the basket for 30 days')
    expect(steadyStorage('local').getItem('a')).toBe('Keep the basket')
    mode = 'room'
    first.setItem('a', 'Keep the basket for 60 days')
    expect([items.get('a'), steadyStorage('session').getItem('a')]).toEqual(['Keep the basket for 60 days', 'Keep the basket for 60 days'])
  })

  test('what was sent or taken away is gone from both', () => {
    steadyStorage('local').setItem('a', 'old')
    mode = 'full'
    steadyStorage('local').setItem('a', 'new')
    steadyStorage('local').removeItem('a')
    expect([items.has('a'), steadyStorage('local').getItem('a')]).toEqual([false, null])
  })

  for (const which of ['full', 'blocked'] as const) {
    test(`${which}: a comment, a change and a new project that somebody began are there when they come back to them`, () => {
      mode = which
      sessionDrafts().set(draftKey('doc', null), 'Is this for guests too?')
      expect(sessionDrafts().get(draftKey('doc', null))).toBe('Is this for guests too?')
      keepWords('olivia', 'shop', { text: 'Export the orders', files: [], chatId: null })
      expect(readKept('olivia', 'shop').text).toBe('Export the orders')
      expect(readKept('mia', 'shop').text).toBe('')
      const begun = { text: 'A shop for ladders', already: [], repository: undefined, chosen: null, name: null, places: [], asked: [], files: [] }
      keepStart('olivia', 'acme', begun)
      expect(readStart('olivia', 'acme')?.text).toBe('A shop for ladders')
    })
  }

  test('who signs out leaves nothing for the next person; when the session ends by itself, the words wait', async () => {
    mode = 'blocked'
    sessionDrafts().set(draftKey('doc', null), 'Is this for guests too?')
    const none = { local: null, session: null, caches: null, drafts: null }
    await clearWorkspaceDataFromBrowser({ ...none, keepsUnsent: true })
    expect(sessionDrafts().get(draftKey('doc', null))).toBe('Is this for guests too?')
    await clearWorkspaceDataFromBrowser(none)
    expect(sessionDrafts().get(draftKey('doc', null))).toBe('')
  })
})
