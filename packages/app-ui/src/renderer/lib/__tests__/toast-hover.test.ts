/** Notices go although the browser told of no leave (`toast-hover.ts`); a page of a few parts stands for the DOM. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { watchToastHover } from '../toast-hover'

class FakeElement extends EventTarget {
  constructor(readonly inList: boolean) { super() }
  closest() { return this.inList ? list : null }
}
class FakeMouseEvent extends Event {
  relatedTarget: unknown
  clientX: number
  clientY: number
  constructor(type: string, init: { bubbles?: boolean; relatedTarget?: unknown; clientX?: number; clientY?: number } = {}) {
    super(type, init)
    this.relatedTarget = init.relatedTarget
    this.clientX = init.clientX ?? 0
    this.clientY = init.clientY ?? 0
  }
}

let list: FakeElement & { querySelector(): unknown }
let notice: FakeElement
let box: FakeElement
let under: FakeElement
let expanded: boolean
let told: string[]
let doc: EventTarget & { activeElement: unknown; body: unknown; elementFromPoint(): unknown; querySelector(): unknown }
const names = ['Element', 'MouseEvent', 'PointerEvent'] as const
const kept = names.map(name => (globalThis as Record<string, unknown>)[name])

/** An event as the document sees it, with the part of the page it came from. */
function send(type: string, target: FakeElement) {
  const event = new FakeMouseEvent(type, { clientX: 5, clientY: 5 })
  Object.defineProperty(event, 'target', { value: target })
  doc.dispatchEvent(event)
}
const later = () => new Promise(resolve => setTimeout(resolve, 5))

describe('watchToastHover', () => {
  let stop: () => void
  beforeAll(() => { Object.assign(globalThis, { Element: FakeElement, MouseEvent: FakeMouseEvent, PointerEvent: FakeMouseEvent }) })
  afterAll(() => { names.forEach((name, i) => { (globalThis as Record<string, unknown>)[name] = kept[i] }) })
  beforeEach(() => {
    stop?.()
    expanded = true
    told = []
    list = Object.assign(new FakeElement(true), { querySelector: () => (expanded ? notice : null) })
    for (const type of ['mouseout', 'pointerup']) list.addEventListener(type, () => told.push(type))
    notice = new FakeElement(true)
    box = new FakeElement(false)
    under = box
    doc = Object.assign(new EventTarget(), { activeElement: box as unknown, body: {}, elementFromPoint: () => under, querySelector: () => list })
    stop = watchToastHover(doc as unknown as Document)
  })

  it('a notice that slid on from under a still pointer is told that the pointer left', () => {
    send('pointermove', box)
    send('transitionend', notice)
    expect(told).toEqual(['mouseout'])
  })

  it('says nothing while the pointer is on it, while none is open, for another part\'s transition, or while the keyboard reads them', () => {
    under = notice
    send('transitionend', notice)
    under = box
    expanded = false
    send('transitionend', notice)
    expanded = true
    send('transitionend', box)
    doc.activeElement = notice
    send('transitionend', notice)
    expect(told).toEqual([])
  })

  it('a press that began on a notice and ended elsewhere has ended for it too, then the pointer left', async () => {
    send('pointerdown', notice)
    send('pointerup', box)
    expect(told).toEqual(['pointerup'])
    await later()
    expect(told).toEqual(['pointerup', 'mouseout'])
  })

  it('a press inside a notice, and one that never touched it, are the browser\'s own to tell', async () => {
    send('pointerdown', notice)
    send('pointerup', notice)
    send('pointerdown', box)
    send('pointerup', box)
    await later()
    expect(told).toEqual([])
  })

  /** The focus goes from one part to another, or to none. */
  const go = (from: FakeElement, to: FakeElement | null, isThen: unknown = to) => {
    const event = new FakeMouseEvent('focusout', { relatedTarget: to })
    Object.defineProperty(event, 'target', { value: from })
    doc.dispatchEvent(event)
    doc.activeElement = isThen
  }

  it('the keyboard that leaves the open notices closes them', async () => {
    go(notice, box)
    await later()
    expect(told).toEqual(['mouseout'])
  })

  it('they stay open from one notice to the next, for a window that lost the keyboard, under the pointer, and when something else lost the focus', async () => {
    for (const [from, to, isThen] of [[notice, new FakeElement(true)], [notice, null, notice], [box, null]] as const) {
      go(from, to, isThen)
      await later()
    }
    expect(told).toEqual([])
    under = notice
    go(notice, box)
    await later()
    expect(told).toEqual([])
  })

  /** A key that is held while the focus comes to this part. */
  const press = (key: string, to: FakeElement) => {
    for (const type of ['keydown', 'focusin', 'keyup']) {
      const event = new FakeMouseEvent(type)
      Object.defineProperties(event, { target: { value: to }, key: { value: key } })
      doc.dispatchEvent(event)
    }
  }

  it('who goes on through the page with Tab does not read them, also when the pointer still rests on them', () => {
    under = notice
    press('Tab', box)
    expect(told).toEqual(['mouseout'])
  })

  it('they stay open for Tab inside them, and for a focus that came without Tab', () => {
    under = notice
    press('Tab', new FakeElement(true))
    press('k', box)
    send('focusin', box)
    expect(told).toEqual([])
    expanded = false
    press('Tab', box)
    expect(told).toEqual([])
  })
})
