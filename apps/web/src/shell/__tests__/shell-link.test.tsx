/** Which clicks on a link of the shell stay with the browser. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { MouseEvent, ReactElement } from 'react'
import { ShellLink } from '../ShellLink'

const saved = Object.getOwnPropertyDescriptor(globalThis, 'window')
let went: string[] = []
beforeEach(() => {
  went = []
  const history = { state: null, pushState: (_: unknown, __: string, to: string) => void went.push(to), replaceState: () => {} }
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: Object.assign(new EventTarget(), { history, location: { pathname: '/', search: '', hash: '', href: 'http://localhost/' }, scrollX: 0, scrollY: 0 }) })
})
afterEach(() => {
  if (saved) Object.defineProperty(globalThis, 'window', saved)
  else delete (globalThis as { window?: unknown }).window
})

/** Presses the link, and says whether the browser was kept from following it. */
function press(over: Partial<MouseEvent> = {}, target?: string): boolean {
  let isTaken = false
  const link = ShellLink({ href: '/o/acme/specs', target, children: 'Specs' }) as ReactElement<{ onClick(event: unknown): void }>
  link.props.onClick({ button: 0, defaultPrevented: false, preventDefault: () => void (isTaken = true), ...over })
  return isTaken
}

test('a plain click moves within the page; with a key, another button or a new tab it is the browser\'s', () => {
  expect(press()).toBe(true)
  expect(went).toEqual(['/o/acme/specs'])
  for (const over of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) expect([over, press(over)]).toEqual([over, false])
  // the page that somebody works on stays where it is
  expect(press({}, '_blank')).toBe(false)
  expect(went).toHaveLength(1)
})
