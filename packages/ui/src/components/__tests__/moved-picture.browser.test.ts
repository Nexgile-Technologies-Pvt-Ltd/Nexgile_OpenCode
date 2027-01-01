/**
 * An enlarged picture (useRichBlockInteractions.ts) in Chromium: it is moved by pulling it with the mouse and with a finger, by a press on the place
 * that somebody wants to see, and with the arrow keys.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[moved-picture.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a picture that is larger than its place', () => {
  async function withPicture(use: (page: Page) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/moved-picture-entry.tsx')], target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
    const page = await (browser as Browser).newPage({ viewport: { width: 400, height: 600 }, ...options })
    try {
      await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><div id="root"></div></body></html>')
      await page.addScriptTag({ content: await built.outputs[0]!.text(), type: 'module' })
      await page.locator('[data-picture]').waitFor()
      await use(page)
    } finally {
      await page.close()
    }
  }
  /** How far the middle of the picture is from the middle of its place, once it rests. */
  const offset = async (page: Page): Promise<[number, number]> => {
    await Bun.sleep(150)
    return page.evaluate(() => {
      const [a, b] = ['[data-picture]', '[data-place]'].map((one) => document.querySelector(one)!.getBoundingClientRect()) as [DOMRect, DOMRect]
      return [Math.round(a.x + a.width / 2 - b.x - b.width / 2), Math.round(a.y + a.height / 2 - b.y - b.height / 2)]
    })
  }
  const middle = async (page: Page): Promise<{ x: number; y: number }> => {
    const { x, y, width, height } = (await page.locator('[data-place]').boundingBox())!
    return { x: x + width / 2, y: y + height / 2 }
  }

  test('goes with the mouse, and a press brings that place to the middle', () => withPicture(async (page) => {
    const { x, y } = await middle(page)
    await page.mouse.move(x + 100, y + 100)
    await page.mouse.down()
    await page.mouse.move(x + 40, y + 70, { steps: 4 })
    await page.mouse.up()
    expect(await offset(page)).toEqual([-60, -30])
    await page.mouse.click(x + 90, y - 80)
    expect(await offset(page)).toEqual([-150, 50])
    // a hand that shakes a little has pressed, and not pulled
    await page.mouse.move(x - 50, y)
    await page.mouse.down()
    await page.mouse.move(x - 48, y + 1)
    await page.mouse.up()
    expect(await offset(page)).toEqual([-102, 49])
  }))

  test('a button on it is pressed by a press, and not by a movement that begins there', () => withPicture(async (page) => {
    const { x, y } = await middle(page)
    const pressed = () => page.locator('[data-pressed]').innerText()
    await page.mouse.click(x, y)
    expect([await pressed(), await offset(page)]).toEqual(['1', [0, 0]])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 30, y, { steps: 3 })
    await page.mouse.up()
    expect([await pressed(), await offset(page)]).toEqual(['1', [30, 0]])
    // with the keyboard it is pressed too, and the picture stays
    await page.getByRole('button', { name: 'Frame' }).press('Enter')
    expect([await pressed(), await offset(page)]).toEqual(['2', [30, 0]])
  }))

  test('the arrow keys look around in it, and never lose it', () => withPicture(async (page) => {
    await page.getByRole('button', { name: 'Small' }).focus()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-place'))).toBe(true)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    expect(await offset(page)).toEqual([-60, -60])
    for (let at = 0; at < 12; at++) await page.keyboard.press('ArrowLeft')
    expect(await offset(page)).toEqual([600, -60])
  }))

  test('a picture of which everything is seen stays, whatever is pressed', () => withPicture(async (page) => {
    await page.getByRole('button', { name: 'Small' }).click()
    await Bun.sleep(150)
    const { x, y } = await middle(page)
    await page.mouse.click(x + 90, y - 80)
    await page.locator('[data-place]').press('ArrowRight')
    expect(await offset(page)).toEqual([0, 0])
  }))

  test('a finger moves it, and passes over one of which everything is seen', () => withPicture(async (page) => {
    const touch = await page.context().newCDPSession(page)
    const pull = async (from: { x: number; y: number }, by: { x: number; y: number }): Promise<void> => {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
      for (let step = 1; step <= 6; step++) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (by.x * step) / 6, y: from.y + (by.y * step) / 6 }] })
        await Bun.sleep(20)
      }
      // it rests before it goes away: after a throw the browser takes the next touch for one that stops the movement
      await Bun.sleep(150)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const at = await middle(page)
    await pull(at, { x: -60, y: -90 })
    expect(await offset(page)).toEqual([-60, -90])
    expect(await page.evaluate(() => scrollY)).toBe(0)
    await page.touchscreen.tap(at.x + 50, at.y)
    expect(await offset(page)).toEqual([-110, -90])
    await page.getByRole('button', { name: 'Small' }).tap()
    await pull(at, { x: 0, y: -90 })
    expect(await offset(page)).toEqual([0, 0])
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(30)
  }, { hasTouch: true, isMobile: true }))
})
