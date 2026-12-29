/**
 * A card lands in the column where it is let go, in Chromium on a busy machine: the pointer is faster there than the
 * drawing, and a drag that ends with what was drawn last puts the card into a column that it only passed, or nowhere.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/board-drop-entry.tsx'))

describe.skipIf(fixture.isMissing)('a card that is let go on a busy machine', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const middle = async (page: Page, selector: string) => {
    const box = (await page.locator(selector).boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  /** `pause`: how long the card is held on its way, so that the page has drawn a part of it. */
  async function drag(page: Page, to: { x: number; y: number }, pause = 0): Promise<void> {
    const from = await middle(page, '[data-card]')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 10, from.y + 10, { steps: 2 })
    if (pause > 0) await page.waitForTimeout(pause)
    await page.mouse.move(to.x, to.y, { steps: 6 })
    await page.mouse.up()
  }
  const drops = async (page: Page, wanted: string) => {
    await page.waitForFunction((all) => document.querySelector('[data-drops]')?.getAttribute('data-drops') === all, wanted, { timeout: 5_000 }).catch(() => undefined)
    expect(await page.locator('[data-drops]').getAttribute('data-drops')).toBe(wanted)
    expect(await page.locator('[data-dragged]').getAttribute('data-dragged')).toBe('false')
  }

  test('lands there, not in a column that it passed, and also when nothing of the drag was drawn yet', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-card]').waitFor()
      await drag(page, await middle(page, '[data-column="d"]'), 400)
      await drops(page, 'd')
      await page.locator('[data-column="d"] [data-card]').waitFor()
      await drag(page, await middle(page, '[data-column="b"]'))
      await drops(page, 'd b')
      await page.locator('[data-column="b"] [data-card]').waitFor()
    })
  }, 60_000)

  test('beside the columns it stays where it was; Escape and a press without a move are no drop', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-card]').waitFor()
      await drag(page, { x: 300, y: 500 }, 400)
      await drops(page, 'nowhere')
      const from = await middle(page, '[data-card]')
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x + 200, from.y, { steps: 4 })
      await page.waitForTimeout(400)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await drops(page, 'nowhere canceled')
      await page.locator('[data-card]').click()
      await page.waitForTimeout(300)
      await drops(page, 'nowhere canceled')
      expect(new URL(page.url()).hash).toBe('#opened')
    })
  }, 60_000)

  /** The finger as the browser gets it: it decides by itself whether it scrolls. */
  async function fingerOf(page: Page) {
    const session = await page.context().newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: { x: number; y: number }[]) => session.send('Input.dispatchTouchEvent', { type, touchPoints: at.map((one, id) => ({ ...one, id })) })
    /** `rest`: how long the finger lies still before it moves. */
    return async (from: { x: number; y: number }, to: { x: number; y: number }, rest = 0, second?: { x: number; y: number }) => {
      await send('touchStart', from)
      if (second) {
        await send('touchStart', from, second)
        await page.waitForTimeout(rest)
        return void (await send('touchEnd'))
      }
      if (rest > 0) await page.waitForTimeout(rest)
      for (let n = 1; n <= 10; n++) await send('touchMove', { x: from.x + ((to.x - from.x) * n) / 10, y: from.y + ((to.y - from.y) * n) / 10 })
      // Still at the end, too: what rolls on by itself takes the next finger for its own
      await page.waitForTimeout(400)
      await send('touchMove', to)
      await send('touchEnd')
    }
  }
  const scrolled = (page: Page) => page.locator('[data-board]').evaluate((board) => [Math.round(board.scrollLeft), Math.round(board.scrollTop)])

  for (const [device, options] of [['a phone', { viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true }], ['a computer with a touch screen', { viewport: { width: 500, height: 700 } }]] as const) {
    test(`on ${device} a finger that moves at once scrolls the board, also over a card; one that rests on a card takes it, and opens nothing`, async () => {
      await fixture.open(async (page) => {
        await page.locator('[data-card]').waitFor()
        const move = await fingerOf(page)
        const card = await middle(page, '[data-card]')
        await move(card, { x: card.x, y: card.y - 200 })
        await page.waitForFunction(() => document.querySelector('[data-board]')!.scrollTop > 60, null, { timeout: 5_000 })
        await page.locator('[data-board]').evaluate((board) => board.scrollTo(0, 0))
        await drops(page, '')

        await move(card, { x: 230, y: 120 }, 600)
        await drops(page, 'b')
        await page.locator('[data-column="b"] [data-card]').waitFor()
        // (the first move of a finger that holds a card is still the browser's)
        expect((await scrolled(page))[1]).toBeLessThan(3)

        // Taken and let go at once: it stays where it is
        const now = await middle(page, '[data-card]')
        await move(now, now, 600)
        await drops(page, 'b b')
        expect(new URL(page.url()).hash).toBe('')

        // Two fingers make the page larger, and take no card
        await move(now, now, 700, { x: now.x + 100, y: now.y + 100 })
        await drops(page, 'b b')
        await page.touchscreen.tap(now.x, now.y).catch(() => page.locator('[data-card]').click())
        await page.waitForFunction(() => location.hash === '#opened', null, { timeout: 5_000 })
        await drops(page, 'b b')
      }, options)
    }, 60_000)
  }
})
