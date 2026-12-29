/** What the pages measure in pixels, beside a style whose widths are in `rem` (`../text-scale.ts`). */
import { afterEach, expect, test } from 'bun:test'
import { inLetters, roomIn, roomInWindow, textScale, windowFrom, windowUnder } from '../text-scale'

const real = Object.fromEntries((['document', 'window', 'getComputedStyle'] as const).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
/** A browser whose letters are so large, with a window of 1440 pixels. */
const withLetters = (fontSize: string) => {
  const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  put('document', { documentElement: {} })
  put('window', { innerWidth: 1440 })
  put('getComputedStyle', () => ({ fontSize }))
}
afterEach(() => {
  for (const [name, was] of Object.entries(real)) {
    if (was) Object.defineProperty(globalThis, name, was)
    else Reflect.deleteProperty(globalThis, name)
  }
})

test('letters of 16 pixels change nothing', () => {
  withLetters('16px')
  expect([textScale(), roomInWindow(), roomIn({ clientWidth: 900 })]).toEqual([1, 1440, 900])
})

test('with letters half as large again a window and a box have room for a third less', () => {
  withLetters('24px')
  expect([textScale(), roomInWindow(), roomIn({ clientWidth: 900 })]).toEqual([1.5, 960, 600])
})

test('small letters give more room, and a size that cannot be read is taken for the usual one', () => {
  withLetters('12px')
  expect(roomInWindow()).toBe(1920)
  withLetters('')
  expect(textScale()).toBe(1)
})

test('where nothing is drawn there are no larger letters', () => {
  Reflect.deleteProperty(globalThis, 'getComputedStyle')
  expect(textScale()).toBe(1)
})

test('lengths and widths of the window are written for the style in its own unit', () => {
  expect(inLetters(400)).toBe('25rem')
  expect(windowFrom(1440)).toBe('(min-width: 90rem)')
  // just under, as the style's own `max-` widths
  expect(parseFloat(/[\d.]+/.exec(windowUnder(1440))![0])).toBeCloseTo(90, 1)
  expect(parseFloat(/[\d.]+/.exec(windowUnder(1440))![0])).toBeLessThan(90)
})
