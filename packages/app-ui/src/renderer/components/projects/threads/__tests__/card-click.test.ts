import { describe, expect, it } from 'bun:test'
import { clickOpensThread } from '../card-click'

/** An element as `closest` sees it: the tags and roles from it up to the card. */
const inside = (...path: string[]) => ({
  closest: (selector: string) => (path.some(p => selector.split(', ').includes(p)) ? {} : null) as Element | null,
})

describe('a click on a thread\'s card (THR-07)', () => {
  it('opens the thread', () => {
    expect(clickOpensThread(inside('span', 'li'))).toBe(true)
  })

  it('unfolds Setup output instead, and leaves its text to be marked', () => {
    expect(clickOpensThread(inside('summary', 'details', 'li'))).toBe(false)
    expect(clickOpensThread(inside('pre', 'details', 'li'))).toBe(false)
  })

  it('leaves the buttons, links, fields and menus of the card alone', () => {
    for (const own of ['button', 'a', 'input', 'textarea', 'select', '[role="menu"]', '[role="dialog"]']) {
      expect(clickOpensThread(inside('span', own, 'li'))).toBe(false)
    }
  })
})
