import { expect, test } from 'bun:test'
import { StudioProjectDescription, StudioProjectTitle } from '@nexgile/platform-client'
import { nameOf, textOf } from '../name'

test('a name out of a document: signs that nobody sees do not stop it (#1708)', () => {
  for (const [typed, name] of [
    ['  Refund\t a  customer ', 'Refund  a  customer'], ['\u202Bاسترداد\u202C', 'استرداد'], ['\u2067שלום\u2069 🧾', 'שלום 🧾'], ['a\u0000b\u009fc', 'a b c'], ['\u202E \u2066', ''], ['👩‍👩‍👧', '👩‍👩‍👧'],
  ] as const) {
    expect(nameOf(typed)).toBe(name)
    expect(StudioProjectTitle.safeParse(nameOf(typed)).success, typed).toBe(name !== '')
  }
  expect(StudioProjectTitle.safeParse('\u202Bاسترداد\u202C').success, 'the service refuses what was typed').toBe(false)
  expect(textOf(' \u202Bfirst\r\nsecond\rthird\u202C\n')).toBe('first\nsecond\nthird')
  expect(StudioProjectDescription.safeParse(textOf('\u202Ba\r\nb')).success).toBe(true)
})
