/** Who goes from a notice to a field stays there (`toast-focus.ts`); a page of a few parts stands for the DOM. `inbox.e2e.ts` has it in a browser. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { watchFocusInToasts, watchToastFocus } from '../toast-focus'

class FakeElement extends EventTarget {
  constructor(readonly inList: boolean) { super() }
  closest() { return this.inList ? this : null }
  focus() { doc.activeElement = this }
  blur() { doc.activeElement = null }
  scrolled: unknown[] = []
  scrollIntoView(how: unknown) { this.scrolled.push(how) }
}

let doc: EventTarget & { activeElement: unknown }
let notice: FakeElement
let before: FakeElement
let next: FakeElement
const names = ['Element', 'HTMLElement'] as const
const kept = names.map(name => (globalThis as Record<string, unknown>)[name])

/** The focus leaves `from` for `to`, and the library of the notices has put it back to the field before. */
function leave(from: FakeElement, to: FakeElement | null) {
  doc.activeElement = before
  const event = Object.assign(new Event('focusout'), { relatedTarget: to })
  Object.defineProperty(event, 'target', { value: from })
  doc.dispatchEvent(event)
}

describe('watchToastFocus', () => {
  let stop: () => void
  beforeAll(() => { Object.assign(globalThis, { Element: FakeElement, HTMLElement: FakeElement }) })
  afterAll(() => { names.forEach((name, i) => { (globalThis as Record<string, unknown>)[name] = kept[i] }) })
  beforeEach(() => {
    doc = Object.assign(new EventTarget(), { activeElement: null as unknown });
    [notice, before, next] = [new FakeElement(true), new FakeElement(false), new FakeElement(false)]
    stop = watchToastFocus(doc as unknown as Document)
  })

  it('from a notice to a field: the focus is in that field', () => {
    leave(notice, next)
    expect(doc.activeElement).toBe(next)
  })

  it('leaves the focus alone where nobody has chosen a place, within the notices, and between two fields', () => {
    for (const [from, to] of [[notice, null], [notice, new FakeElement(true)], [next, new FakeElement(false)]] as const) {
      leave(from, to)
      expect(doc.activeElement).toBe(before)
    }
  })

  const key = (type: string, name: string) => doc.dispatchEvent(Object.assign(new Event(type), { key: name }))

  it('who goes back from a notice with Shift+Tab sees where they are now: it may be far below, and the library has taken the scrolling away', () => {
    key('keydown', 'Tab')
    for (const to of [next, before]) {
      leave(notice, to)
      expect([doc.activeElement, to.scrolled]).toEqual([to, [{ block: 'nearest', inline: 'nearest' }]])
    }
    // a click is beside the place, and the page stays as it is
    key('keyup', 'Tab')
    leave(notice, next)
    leave(notice, new FakeElement(true))
    expect(next.scrolled).toHaveLength(1)
  })

  it('Tab from the last notice goes on, not back to the place before it', () => {
    key('keydown', 'Tab')
    leave(notice, null)
    expect(doc.activeElement).toBeNull()
  })

  it('leaves the place before the notice alone after another key, after the key came up, after a click, and where the focus was not in a notice', () => {
    const ways = [() => key('keydown', 'Enter'), () => key('keyup', 'Tab'), () => doc.dispatchEvent(new Event('pointerdown'))]
    for (const way of ways) {
      key('keydown', 'Tab')
      way()
      leave(notice, null)
      expect(doc.activeElement).toBe(before)
    }
    key('keydown', 'Tab')
    leave(next, null)
    expect(doc.activeElement).toBe(before)
  })

  it('stops with the page that asked for it', () => {
    stop()
    leave(notice, next)
    expect(doc.activeElement).toBe(before)
    key('keydown', 'Tab')
    leave(notice, null)
    expect(doc.activeElement).toBe(before)
  })

  it('tells whether the keyboard is in a notice, and a step from one notice to the next is no moment outside', () => {
    const told: boolean[] = []
    const end = watchFocusInToasts((isIn) => told.push(isIn), doc as unknown as Document)
    const go = (from: FakeElement | null, to: FakeElement | null) => {
      for (const [type, target, relatedTarget] of [['focusout', from, to], ['focusin', to, from]] as const) {
        if (target === null) continue
        const event = Object.assign(new Event(type), { relatedTarget })
        Object.defineProperty(event, 'target', { value: target })
        doc.dispatchEvent(event)
      }
    }
    go(before, notice)
    expect(told.splice(0)).toEqual([true, true])
    go(notice, new FakeElement(true))
    expect(told.splice(0)).toEqual([true, true])
    go(notice, next)
    expect(told.splice(0)).toEqual([false, false])
    go(null, notice)
    go(notice, null)
    expect(told.splice(0)).toEqual([true, false])
    end()
    go(before, notice)
    expect(told).toEqual([])
  })
})
