/** CTL-11: two typed values that were not saved wait in the tab, with what the person saw while they typed, for this person and this organisation. */
import { describe, expect, test } from 'bun:test'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { keepHours, keptHours } from '../kept-hours'

function storage() {
  const items = new Map<string, string>()
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
}
const SEEN = { requestMinutes: 90, lookMinutes: null, peopleShown: false, version: 3 }
const KEPT = { form: { request: '2,5', look: '' }, seen: SEEN }

describe('the kept hours', () => {
  test('come back as they were typed, for the same person in the same organisation only', () => {
    const tab = storage()
    keepHours('mia', 'acme', KEPT, tab)
    expect(keptHours('mia', 'acme', tab)).toEqual(KEPT)
    expect(keptHours('eddie', 'acme', tab)).toBeNull()
    expect(keptHours('mia', 'globex', tab)).toBeNull()
  })
  test('go with the sign-out, because their name begins like all typed text', () => {
    const tab = storage()
    keepHours('mia', 'acme', KEPT, tab)
    expect([...tab.items.keys()].every((key) => key.startsWith(KEPT_TYPING_PREFIX))).toBe(true)
  })
  test('are taken away again', () => {
    const tab = storage()
    keepHours('mia', 'acme', KEPT, tab)
    keepHours('mia', 'acme', null, tab)
    expect(tab.items.size).toBe(0)
    expect(keptHours('mia', 'acme', tab)).toBeNull()
  })
  test('something else under this name is nothing, and a long text is cut', () => {
    const tab = storage()
    const put = (value: string) => { keepHours('mia', 'acme', KEPT, tab); tab.items.set([...tab.items.keys()][0]!, value) }
    for (const value of ['{', 'null', '3', '[]', ...[{ form: { request: 2, look: '1' }, seen: SEEN }, { form: { request: '2' }, seen: SEEN }, KEPT.form, { form: KEPT.form }, { form: KEPT.form, seen: { ...SEEN, version: 'x' } }].map((it) => JSON.stringify(it))]) {
      put(value)
      expect(keptHours('mia', 'acme', tab)).toBeNull()
    }
    put(JSON.stringify({ form: { request: '1'.repeat(500), look: '2', more: 'x' }, seen: SEEN }))
    expect(keptHours('mia', 'acme', tab)).toEqual({ form: { request: '1'.repeat(20), look: '2' }, seen: SEEN })
  })
})
