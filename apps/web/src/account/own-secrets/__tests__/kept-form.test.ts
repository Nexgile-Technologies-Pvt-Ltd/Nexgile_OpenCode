/** CTL-8: what was chosen for a secret waits in the tab while its person signs in again, and its value never does. */
import { describe, expect, test } from 'bun:test'
import { KEPT_TYPING_PREFIX } from '../../../security/clear-browser-data'
import { isBegun, keepForm, keptForm } from '../kept-form'
import { formOf } from '../model'

function storage() {
  const items = new Map<string, string>()
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) }
}
const VALUE = 'made-up-value-0000'
const FORM = { ...formOf(null), name: 'MY_KEY', value: VALUE, multiline: true, everywhere: false, workspaces: [{ id: 'w1', name: '<b>Zahlung</b> \u{1f4b3}' }], ends: '2030-03-01' }

describe('the kept form', () => {
  test('comes back without the value, for the same person in the same space only', () => {
    const tab = storage()
    keepForm('mia', 'acme', { of: null, form: FORM }, tab)
    const { value: _, ...rest } = FORM
    expect(keptForm('mia', 'acme', tab)).toEqual({ of: null, form: rest })
    expect([...tab.items.entries()].flat().join()).not.toContain(VALUE)
    expect(keptForm('eddie', 'acme', tab)).toBeNull()
    expect(keptForm('mia', 'globex', tab)).toBeNull()
    keepForm('mia', 'acme', { of: 'MY_KEY', form: FORM }, tab)
    expect(keptForm('mia', 'acme', tab)?.of).toBe('MY_KEY')
  })
  test('goes with the sign-out, because its name begins like all typed text, and when it is taken away', () => {
    const tab = storage()
    keepForm('mia', 'acme', { of: null, form: FORM }, tab)
    expect([...tab.items.keys()].every((key) => key.startsWith(KEPT_TYPING_PREFIX))).toBe(true)
    keepForm('mia', 'acme', null, tab)
    expect(tab.items.size).toBe(0)
  })
  test('something else under this name is nothing', () => {
    const tab = storage()
    for (const value of ['{', 'null', '3', '[]', '{"of":null}', '{"of":3,"form":{}}', '{"of":null,"form":{"name":"A"}}', '{"of":null,"form":{"name":"A","ends":"","workspaces":[1],"repositories":[]}}']) {
      keepForm('mia', 'acme', { of: null, form: FORM }, tab)
      tab.items.set([...tab.items.keys()][0]!, value)
      expect(keptForm('mia', 'acme', tab)).toBeNull()
    }
  })
  test('a dialog in which nothing was chosen, or only a value typed, is nothing to keep', () => {
    expect(isBegun(formOf(null), null)).toBe(false)
    expect(isBegun({ ...formOf(null), value: VALUE }, null)).toBe(false)
    expect(isBegun({ ...formOf(null), name: 'A' }, null)).toBe(true)
  })
})
