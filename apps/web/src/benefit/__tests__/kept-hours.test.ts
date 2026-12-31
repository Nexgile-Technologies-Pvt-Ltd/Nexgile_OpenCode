/** CTL-11: two typed values that were not saved wait in the tab, for this person and this organisation. */
import { describe, expect, test } from 'bun:test'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { keepHours, keptHours } from '../kept-hours'

function storage() {
  const items = new Map<string, string>()
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
}
const FORM = { request: '2,5', look: '' }

describe('the kept hours', () => {
  test('come back as they were typed, for the same person in the same organisation only', () => {
    const tab = storage()
    keepHours('mia', 'acme', FORM, tab)
    expect(keptHours('mia', 'acme', tab)).toEqual(FORM)
    expect(keptHours('eddie', 'acme', tab)).toBeNull()
    expect(keptHours('mia', 'globex', tab)).toBeNull()
  })
  test('go with the sign-out, because their name begins like all typed text', () => {
    const tab = storage()
    keepHours('mia', 'acme', FORM, tab)
    expect([...tab.items.keys()].every((key) => key.startsWith(KEPT_TYPING_PREFIX))).toBe(true)
  })
  test('are taken away again', () => {
    const tab = storage()
    keepHours('mia', 'acme', FORM, tab)
    keepHours('mia', 'acme', null, tab)
    expect(tab.items.size).toBe(0)
    expect(keptHours('mia', 'acme', tab)).toBeNull()
  })
  test('something else under this name is nothing, and a long text is cut', () => {
    const tab = storage()
    const put = (value: string) => { keepHours('mia', 'acme', FORM, tab); tab.items.set([...tab.items.keys()][0]!, value) }
    for (const value of ['{', 'null', '3', '{"request":2,"look":"1"}', '{"request":"2"}', '[]']) {
      put(value)
      expect(keptHours('mia', 'acme', tab)).toBeNull()
    }
    put(JSON.stringify({ request: '1'.repeat(500), look: '2', more: 'x' }))
    expect(keptHours('mia', 'acme', tab)).toEqual({ request: '1'.repeat(20), look: '2' })
  })
})
