import type { Locator, Page } from '@playwright/test'

export interface At { x: number; y: number }

/** Longer than a finger has to rest on a thing to take it (long-press.ts). */
const RESTS_MS = 700

/** A finger as the browser gets it from the glass: it decides by itself what scrolls, what is a tap and what a long press. Only in Chromium. */
export class Finger {
  private constructor(private readonly page: Page, private readonly send: (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: At) => Promise<unknown>) {}

  static async on(page: Page): Promise<Finger> {
    const session = await page.context().newCDPSession(page)
    return new Finger(page, (type, at) => session.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] }))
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
    await this.send('touchStart', at)
    await this.send('touchEnd')
  }

  /** As who wants to scroll. */
  async swipe(from: At, to: At): Promise<void> {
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
