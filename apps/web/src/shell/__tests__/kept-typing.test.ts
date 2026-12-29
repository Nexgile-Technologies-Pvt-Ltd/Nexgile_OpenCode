/** What waits in the tab for the person whose sign-in ended (`kept-typing.ts`). The fields of a page are in e2e/specs/specs-sign-in-ends.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { COMMENT_DRAFT_PREFIX, KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { hasKeptTyping, keepTyping, readKeptTyping, returnComments, taken, writeKeptTyping } from '../kept-typing'

function storage(entries: Record<string, string> = {}, refuses = false) {
  const map = new Map(Object.entries(entries))
  return {
    map,
    get length() { return map.size },
    key: (at: number) => [...map.keys()][at] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuses) throw new DOMException('full', 'QuotaExceededError')
      map.set(key, value)
    },
    removeItem: (key: string) => void map.delete(key),
  }
}
const KEPT = { page: '/o/acme/specs/SHOP/items/SHOP-3?panel=item', fields: [{ dialog: '', label: 'Add a comment', text: 'The bank answers on Monday.' }] }

describe('the words', () => {
  test('are read by the person whose they are, and gone when none is left', () => {
    const store = storage()
    writeKeptTyping('olivia', KEPT, store)
    expect(readKeptTyping('olivia', store)).toEqual(KEPT)
    expect(readKeptTyping('eddie', store)).toBeNull()
    expect(hasKeptTyping(store)).toBe(true)
    writeKeptTyping('olivia', { ...KEPT, fields: [] }, store)
    expect(store.map.size).toBe(0)
    expect(hasKeptTyping(store)).toBe(false)
  })

  test('are taken one by one, also when two are the same', () => {
    const twice = { ...KEPT, fields: [KEPT.fields[0]!, { dialog: 'Add an open point', label: 'Question', text: 'How long?' }, KEPT.fields[0]!] }
    const next = taken(twice, KEPT.fields[0]!)
    expect(next?.fields.map(({ label }) => label)).toEqual(['Question', 'Add a comment'])
    expect(taken({ ...KEPT, fields: [KEPT.fields[0]!] }, { ...KEPT.fields[0]! })).toBeNull()
    expect(taken(KEPT, { dialog: 'x', label: 'Add a comment', text: '' })).toEqual(KEPT)
  })

  test('what is not of this page is nothing, and a browser that keeps nothing stops nobody', () => {
    for (const raw of ['{', 'null', '"text"', '{"page":"https://evil.example","fields":[{"dialog":"","label":"","text":"x"}]}', '{"page":"/o/a","fields":[]}', '{"page":"/o/a","fields":[{"dialog":"","text":"x"}]}']) {
      expect(readKeptTyping('olivia', storage({ [`${KEPT_TYPING_PREFIX}olivia`]: raw }))).toBeNull()
    }
    const refuses = storage({ [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Is this right?' }, true)
    writeKeptTyping('olivia', KEPT, refuses)
    keepTyping('olivia', KEPT.page, refuses)
    expect(refuses.map.size).toBe(1)
    writeKeptTyping('olivia', KEPT, null)
    expect(readKeptTyping('olivia', null)).toBeNull()
    expect(hasKeptTyping(null)).toBe(false)
  })
})

describe('the comments that were begun, which know no person', () => {
  const drafts = { [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Is this right?', [`${COMMENT_DRAFT_PREFIX}d1.t2`]: 'Yes, it is.' }

  test('are put aside for the person, and come back for them alone', () => {
    const store = storage({ ...drafts, other: 'x' })
    keepTyping('olivia', KEPT.page, store)
    // the browser's data is cleared but for what was put aside
    for (const key of [...store.map.keys()]) if (!key.startsWith(KEPT_TYPING_PREFIX)) store.removeItem(key)
    expect(hasKeptTyping(store)).toBe(true)
    returnComments('eddie', store)
    expect([...store.map.keys()].filter((key) => key.startsWith(COMMENT_DRAFT_PREFIX))).toEqual([])
    returnComments('olivia', store)
    expect(Object.fromEntries(store.map)).toEqual(drafts)
  })

  test('never write over words that are newer, and nothing but comments comes back', () => {
    const store = storage({ [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Newer', [`${KEPT_TYPING_PREFIX}olivia.comments`]: JSON.stringify({ ...drafts, 'nexgile.web.other': 'x', [`${COMMENT_DRAFT_PREFIX}d1.t3`]: 4 }) })
    returnComments('olivia', store)
    expect(Object.fromEntries(store.map)).toEqual({ ...drafts, [`${COMMENT_DRAFT_PREFIX}d1.new`]: 'Newer' })
  })
})
