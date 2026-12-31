/** EAS-6: after a decision the focus stays in the row, also when the page is slow to unlock its buttons. The whole way is in `specs-verdict-files.e2e.ts`. */
import { expect, test } from 'bun:test'
import { controlNear } from '../control-near'

interface Control {
  name: string
  disabled: boolean
}
const control = (name: string, disabled = false): Control => ({ name, disabled })
const heading = { name: 'heading' } as unknown as HTMLElement
/** A list as the page draws it: each row with its id and what can be pressed in it. */
const list = (...rows: [string, ...Control[]][]) =>
  ({ querySelectorAll: () => rows.map(([verdictRow, ...controls]) => ({ dataset: { verdictRow }, querySelectorAll: () => controls })) }) as unknown as HTMLElement
const near = (of: HTMLElement | null, id: string, at: number) => (controlNear(of, id, at, heading) as unknown as Control | null)?.name ?? null

test('the first control of the row that was decided', () => {
  expect(near(list(['a', control('a1')], ['b', control('b1'), control('b2')]), 'b', 1)).toBe('b1')
  expect(near(list(['a', control('a1')], ['b', control('b1', true), control('b2')]), 'b', 1)).toBe('b2')
})

test('while all of them are locked nothing yet: the heading does not take the focus from them', () => {
  expect(near(list(['a', control('a1')], ['b', control('b1', true), control('b2', true)]), 'b', 1)).toBeNull()
})

test('a row that left the list: the one in its place, the last one, and the heading when there is none, or nothing to press', () => {
  expect(near(list(['a', control('a1')], ['c', control('c1')]), 'b', 1)).toBe('c1')
  expect(near(list(['a', control('a1')]), 'b', 4)).toBe('a1')
  expect(near(list(['a', control('a1')]), 'b', -1)).toBe('a1')
  expect(near(list(), 'b', 1)).toBe('heading')
  expect(near(null, 'b', 1)).toBe('heading')
  expect(near(list(['b']), 'b', 0)).toBe('heading')
})
