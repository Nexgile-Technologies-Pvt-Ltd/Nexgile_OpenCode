/** BIG-2: what a person changed on a page of the agent stays with the tab: for this person, this project and this page, until it is taken over. */
import { describe, expect, test } from 'bun:test'
import { KEPT_TYPING_PREFIX } from '../../../security/clear-browser-data'
import { keepWords, wordsOf } from '../kept-words'
import type { OwnWords } from '../model'

const own: OwnWords = { text: '# Cancel\n\nÄ 💳 <b>', left: ['REQ-CAN-002'], kind: 'feature', from: '12.ab' }
function storage() {
  const map = new Map<string, string>()
  return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) }
}

describe('own words on a page', () => {
  test('come back as they were, for this person and this page alone, and go when they are taken over', () => {
    const store = storage()
    keepWords('olivia.acme.shop', 'a1.p1', own, store)
    expect(wordsOf('olivia.acme.shop', 'a1.p1', store)).toEqual(own)
    expect(wordsOf('olivia.acme.shop', 'a1.p2', store)).toBeNull()
    expect(wordsOf('eddie.acme.shop', 'a1.p1', store)).toBeNull()
    // signing out takes everything with this beginning away (clear-browser-data.ts)
    expect([...store.map.keys()].every((key) => key.startsWith(KEPT_TYPING_PREFIX))).toBe(true)
    keepWords('olivia.acme.shop', 'a1.p1', null, store)
    expect(store.map.size).toBe(0)
  })
  test('that something else wrote there are none', () => {
    const store = storage()
    keepWords('o', 'p', own, store)
    const [key] = [...store.map.keys()]
    for (const wrong of ['', 'no JSON', 'null', '[]', '1', '{"text":1}', JSON.stringify({ ...own, left: 'x' }), JSON.stringify({ ...own, kind: undefined })]) {
      store.map.set(key!, wrong)
      expect(wordsOf('o', 'p', store)).toBeNull()
    }
    store.map.set(key!, JSON.stringify({ ...own, left: ['a', 3, null] }))
    expect(wordsOf('o', 'p', store)?.left).toEqual(['a'])
  })
})
