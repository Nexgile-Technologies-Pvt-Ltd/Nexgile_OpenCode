import type { Locator, Page } from '@playwright/test'

export interface At { x: number; y: number }

/** Longer than a finger has to rest on a thing to take it (long-press.ts). */
const RESTS_MS = 700

type Touch = 'touchStart' | 'touchMove' | 'touchEnd'

/**
 * A finger as the browser gets it from the glass: it decides by itself what scrolls, what is a tap and what a long press. Only Chromium takes one from
 * a test. In the others the page gets the events that a finger brings it, so it can rest on a thing and carry it, and nothing scrolls.
 */
export class Finger {
  private constructor(private readonly page: Page, private readonly isOnGlass: boolean, private readonly send: (type: Touch, at?: At) => Promise<unknown>) {}

  static async on(page: Page): Promise<Finger> {
    if (page.context().browser()?.browserType().name() !== 'chromium') return new Finger(page, false, (type, at) => page.evaluate(tellsPage, { type, at }))
    const session = await page.context().newCDPSession(page)
    return new Finger(page, true, (type, at) => session.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] }))
  }

  /** By the clock of the page, which decides what a long press is. */
  private async rests(ms: number): Promise<void> {
    await this.page.waitForFunction((until) => performance.now() > until, (await this.page.evaluate(() => performance.now())) + ms)
  }

  private async moves(from: At, to: At): Promise<void> {
    for (let n = 1; n <= 12; n++) await this.send('touchMove', { x: from.x + ((to.x - from.x) * n) / 12, y: from.y + ((to.y - from.y) * n) / 12 })
    // Still before it is lifted: a page that rolls on by itself takes the next finger for its own
    await this.rests(300)
    await this.send('touchMove', to)
  }

  async tap(at: At): Promise<void> {
    if (!this.isOnGlass) return this.page.touchscreen.tap(at.x, at.y)
    await this.send('touchStart', at)
    await this.send('touchEnd')
  }

  /** As who wants to scroll. */
  async swipe(from: At, to: At): Promise<void> {
    if (!this.isOnGlass) throw new Error('Only Chromium scrolls under a finger of a test.')
    await this.send('touchStart', from)
    await this.moves(from, to)
    await this.send('touchEnd')
  }

  /** Rests first; `held` looks while it holds what it took. */
  async carry(from: At, to: At, held?: () => Promise<void>): Promise<void> {
    await this.send('touchStart', from)
    await this.rests(RESTS_MS)
    await held?.()
    await this.moves(from, to)
    await this.send('touchEnd')
  }
}

/** The middle of what is seen of it in the window. */
export async function middleOf(locator: Locator): Promise<At> {
  return locator.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    return { x: (Math.max(left, 0) + Math.min(right, window.innerWidth)) / 2, y: (Math.max(top, 0) + Math.min(bottom, window.innerHeight)) / 2 }
  })
}

/** Runs in the page: what a finger tells it, at the thing that it came down on until it is lifted. */
function tellsPage({ type, at }: { type: Touch; at?: At }): void {
  const here = window as unknown as { fingerOfTest?: { on: Element; at: At } }
  if (type === 'touchStart') here.fingerOfTest = { on: document.elementFromPoint(at!.x, at!.y)!, at: at! }
  const { on, at: before } = here.fingerOfTest!
  const { x, y } = at ?? before
  here.fingerOfTest = { on, at: { x, y } }
  const pointer = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type]
  on.dispatchEvent(new PointerEvent(pointer, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: type === 'touchMove' ? -1 : 0, buttons: type === 'touchEnd' ? 0 : 1, bubbles: true, cancelable: true, composed: true }))
  // Firefox and WebKit make a `TouchEvent` only where there is glass
  on.dispatchEvent(Object.assign(new Event(type.toLowerCase(), { bubbles: true, cancelable: true, composed: true }), { touches: type === 'touchEnd' ? [] : [{ clientX: x, clientY: y }], clientX: x, clientY: y }))
}
