/**
 * While the keyboard of a phone is open, the bars at the bottom of a page are away, with the real style sheets. Chrome on Android makes the
 * window lower for it, as `setViewportSize` does here.
 *
 * Needs Playwright's Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { devices, type Browser, type Page } from '@playwright/test'

const SRC = join(import.meta.dir, '..')
let browser: Browser | string
try {
  if (process.platform === 'win32') throw new Error("Playwright's browsers never connect under Bun on Windows")
  browser = await (await import('@playwright/test')).chromium.launch()
} catch (error) {
  browser = error instanceof Error ? error.message.split('\n')[0]! : String(error)
}
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

const PAGE = `<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"><div data-shell-frame="" style="height: 100vh">
<header class="shell-header"><input id="outside"><nav class="product-nav"><ul><li><a data-product-link href="#">Specs</a></li></ul></nav></header>
<main id="main"><div class="document-frame" data-phone="">
  <div id="text" contenteditable="true">words</div><textarea id="box"></textarea><input id="name"><input id="tick" type="checkbox"><button id="press">Save</button>
  <div class="frame-phases" id="documents">Design</div>
</div></main></div></div>`
const { defaultBrowserType: _, ...phone } = devices['Pixel 7']!

describe.skipIf(typeof browser === 'string')('the keyboard of a phone', () => {
  const at = async (page: Page, width: number, height: number) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60))))
  }
  /** Which of the two bars are seen, and whether the page still leaves the place of the first one free. */
  const bars = (page: Page) => page.evaluate(() => ({
    products: document.querySelector('.product-nav')!.checkVisibility(),
    documents: document.getElementById('documents')!.checkVisibility(),
    isRoomKept: getComputedStyle(document.querySelector('[data-shell-frame]')!).paddingBottom !== '0px',
  }))
  const ALL = { products: true, documents: true, isRoomKept: true }
  const AWAY = { products: false, documents: false, isRoomKept: false }

  async function open(options: Parameters<Browser['newPage']>[0], work: (page: Page) => Promise<void>) {
    const page = await (browser as Browser).newPage(options)
    try {
      await page.setContent(PAGE)
      for (const sheet of ['shell/shell-header.css', 'specs/editor/document-frame.css']) await page.addStyleTag({ path: join(SRC, sheet) })
      // the page has the width of the phone, as it has when the app starts
      await page.waitForFunction((width) => document.documentElement.clientWidth === width, options!.viewport!.width)
      const built = await Bun.build({ entrypoints: [join(SRC, 'room-while-typing.ts')], format: 'esm', target: 'browser' })
      await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;window.stop = installRoomWhileTyping(document.getElementById('root'))` })
      await page.waitForFunction(() => 'stop' in window)
      await work(page)
    } finally {
      await page.close()
    }
  }

  test('takes the place of the bars, and gives it back when it closes, also while the field keeps the focus', async () => {
    await open(phone, async (page) => {
      for (const field of ['text', 'box', 'name']) {
        await page.locator(`#${field}`).focus()
        expect(await bars(page)).toEqual(ALL)
        await at(page, 412, 509)
        expect(await bars(page)).toEqual(AWAY)
        await at(page, 412, 839)
        expect(await bars(page)).toEqual(ALL)
      }
    })
  })

  test('from one field to the next, and with a press on a button, nothing moves', async () => {
    await open(phone, async (page) => {
      await page.locator('#text').focus()
      await at(page, 412, 509)
      for (const next of ['name', 'press', 'box', 'outside', 'text']) {
        await page.locator(`#${next}`).focus()
        expect({ next, ...(await bars(page)) }).toEqual({ next, ...AWAY })
      }
      await page.evaluate(() => (window as unknown as { stop(): void }).stop())
      expect(await bars(page)).toEqual(ALL)
    })
  })

  test('a lower window without a keyboard keeps its bars: the address bar comes, nobody types, the phone is turned, two fingers enlarge the page', async () => {
    await open(phone, async (page) => {
      await page.locator('#text').focus()
      await at(page, 412, 750)
      expect(await bars(page)).toEqual(ALL)
      await at(page, 412, 839)
      await page.locator('#tick').focus()
      await at(page, 412, 509)
      expect(await bars(page)).toEqual(ALL)
      await at(page, 412, 839)
      await page.locator('#text').focus()
      await at(page, 600, 412)
      expect(await bars(page)).toEqual(ALL)
      await at(page, 412, 839)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
      await page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
      expect(await page.evaluate(() => Math.round(visualViewport!.height))).toBeLessThan(500)
      expect(await bars(page)).toEqual(ALL)
    })
  })

  test('a window that somebody with a mouse makes lower keeps them', async () => {
    await open({ viewport: { width: 600, height: 839 } }, async (page) => {
      await page.locator('#text').focus()
      await at(page, 600, 400)
      expect(await bars(page)).toEqual(ALL)
    })
  })
})
