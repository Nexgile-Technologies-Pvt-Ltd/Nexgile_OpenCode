import { describe, expect, test } from 'bun:test'
import { listenForFragmentLinks } from '../fragment-link'

/** A window with nothing but an address and its `hashchange`. */
function fakeWindow(hash = '') {
  const listeners = new Set<() => void>()
  const win = {
    location: { hash },
    addEventListener: (_: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
  }
  const goTo = (next: string) => {
    win.location.hash = next
    for (const listener of listeners) listener()
  }
  return { win: win as unknown as Parameters<typeof listenForFragmentLinks>[1], goTo }
}

describe('a link opened in the tab that shows its page', () => {
  test('is told each time, and not when the fragment is taken away or after the page has gone', () => {
    const { win, goTo } = fakeWindow('#token=first')
    let links = 0
    const stop = listenForFragmentLinks(() => links++, win)
    expect(links, 'the link the page was loaded with is the page\'s own').toBe(0)
    goTo('#token=second')
    goTo('')
    goTo('#token=third')
    expect(links).toBe(2)
    stop()
    goTo('#token=fourth')
    expect(links).toBe(2)
  })
})
