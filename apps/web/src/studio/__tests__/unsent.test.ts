/**
 * What somebody typed into a form of Studio and did not send (#1568), without a page: whose it is, when it goes, and what a browser that
 * refuses does. In a browser: apps/web/e2e/studio/unsent.e2e.ts.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { clearWorkspaceDataFromBrowser, STUDIO_UNSENT_PREFIX } from '../../security/clear-browser-data'
import { sessionStore } from '../../shell/session'
import { keepUnsentDocuments, keepUnsentText, unsentDocuments, unsentText } from '../assistant/unsent'
import { mayStay } from '../release/KeyPage'
import { isKeptInput, isToKeep } from '../try/input'
import { isGroup, isText, isTyped, keepUnsent, unsentOf } from '../unsent'

const kept = new Map<string, string>()
let room = Number.POSITIVE_INFINITY
const storage = {
  get length() { return kept.size },
  key: (index: number) => [...kept.keys()][index] ?? null,
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (value.length > room) throw new DOMException('full', 'QuotaExceededError')
    kept.set(key, value)
  },
  removeItem: (key: string) => void kept.delete(key),
  clear: () => kept.clear(),
}
const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
let session: ReturnType<typeof spyOn<typeof sessionStore, 'snapshot'>>
const signIn = (id: string) => session.mockReturnValue({ state: 'signed-in', session: { user: { id } } } as never)
beforeEach(() => {
  kept.clear()
  room = Number.POSITIVE_INFINITY
  session = spyOn(sessionStore, 'snapshot')
  signIn('olivia')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: storage } })
})
afterEach(() => {
  session.mockRestore()
  if (before) Object.defineProperty(globalThis, 'window', before)
  else delete (globalThis as { window?: unknown }).window
})

describe('unsent words', () => {
  test('are there again for the person who wrote them, and for nobody else', () => {
    keepUnsent('map.p.rule/limit', { note: 'Because of the audit' })
    expect(unsentOf('map.p.rule/limit', isGroup)).toEqual({ note: 'Because of the audit' })
    expect(unsentOf('map.p.rule/other', isGroup)).toBeNull()
    signIn('adam')
    expect(unsentOf('map.p.rule/limit', isGroup)).toBeNull()
    keepUnsent('map.p.rule/limit', { note: 'Mine' })
    signIn('olivia')
    expect(unsentOf('map.p.rule/limit', isGroup)).toEqual({ note: 'Because of the audit' })
    keepUnsent('map.p.rule/limit', null)
    expect(unsentOf('map.p.rule/limit', isGroup)).toBeNull()
    signIn('adam')
    expect(unsentOf('map.p.rule/limit', isGroup)).toEqual({ note: 'Mine' })
  })

  test('in a form that this page does not know are left alone', () => {
    keepUnsent('a', { note: 1 })
    expect(unsentOf('a', isText)).toBeNull()
    expect(unsentOf('a', isTyped)).toBeNull()
    kept.set(`${STUDIO_UNSENT_PREFIX}olivia.a`, '{"half')
    expect(unsentOf('a', isGroup)).toBeNull()
    expect([null, [], 'text', 1].some(isGroup)).toBe(false)
  })

  test('that find no room are not kept, and older ones do not come back in their place', () => {
    keepUnsent('a', 'first')
    room = 10
    keepUnsent('a', 'much longer than what there is room for')
    expect(unsentOf('a', isText)).toBeNull()
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { get sessionStorage() { throw new DOMException('denied', 'SecurityError') } } })
    expect(() => keepUnsent('a', 'x')).not.toThrow()
    expect(unsentOf('a', isText)).toBeNull()
  })

  test('stay when the session ended by itself, and go when the person signs out', async () => {
    keepUnsentText('p', null, 'Raise the limit')
    keepUnsentDocuments('p', null, [{ id: 'd', name: 'rules.pdf' } as never])
    kept.set('something-else', '1')
    await clearWorkspaceDataFromBrowser({ local: null, session: storage, caches: null, drafts: null, keepsUnsent: true })
    expect([unsentText('p', null), unsentDocuments('p', null).length, kept.has('something-else')]).toEqual(['Raise the limit', 1, false])
    await clearWorkspaceDataFromBrowser({ local: null, session: storage, caches: null, drafts: null })
    expect(kept.size).toBe(0)
  })
})

describe('what is never kept', () => {
  test('a key that may be a private one', () => {
    expect(mayStay('-----BEGIN PUBLIC KEY-----\nMCow\n-----END PUBLIC KEY-----')).toBe(true)
    for (const text of ['-----BEGIN PRIVATE KEY-----\nMC4C', '-----BEGIN PUBLIC KEY-----\nx\n-----BEGIN PRIVATE KEY-----', 'MC4CAQAwBQYDK2VwBCIEIA', '']) expect(mayStay(text), text).toBe(false)
  })
  test('a file of several megabytes', () => {
    expect(isToKeep({ as: 'file', name: 'x.json', bytes: 5_000_000, value: {} })).toBe(false)
    expect([{ as: 'fields', typed: { a: '1' } }, { as: 'json', text: '{}' }].every(isKeptInput)).toBe(true)
    expect([{ as: 'fields', typed: { a: 1 } }, { as: 'json' }, { as: 'file', value: {} }, null].some(isKeptInput)).toBe(false)
  })
})
