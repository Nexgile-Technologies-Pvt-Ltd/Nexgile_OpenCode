/**
 * A finger on a computer with a touch screen (finger.ts, long-press.ts): what waits for the mouse shows, nothing unseen is pressed, and one
 * that rests on a thing takes it while one that moves scrolls. The touches are the browser's own, so it decides itself what scrolls.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'

let browser: Browser | string
try {
  if (process.platform === 'win32') throw new Error("Playwright's browsers never connect under Bun on Windows")
  browser = await (await import('@playwright/test')).chromium.launch()
} catch (error) {
  browser = error instanceof Error ? error.message.split('\n')[0]! : String(error)
}
if (typeof browser === 'string') console.warn(`[finger] skipped: ${browser}`)
afterAll(async () => { if (typeof browser !== 'string') await browser.close() })

const PAGE = `<meta name="viewport" content="width=device-width"><style>
  body { margin: 0 } button, [role=row] { display: block; width: 200px; height: 40px; margin: 0; padding: 0 }
  .quiet { opacity: 0 } [data-finger] .quiet, .quiet:hover { opacity: 1 } .always { opacity: 0 }
  #row { display: flex; width: 200px; height: 40px } #row > a { flex: 1; min-width: 0 } #late { width: 0; overflow: hidden; opacity: 0 } [data-finger] #late { width: 60px; opacity: 1 }
  #scroller { height: 200px; overflow: auto; touch-action: manipulation }
</style>
<button id="plain">Plain</button><button id="quiet" class="quiet">Stop</button><button id="cover" class="always">Unseen on purpose</button>
<div id="row"><a id="name" href="#name">A page</a><button id="late">Menu</button></div>
<div id="scroller"><a id="bar" href="#opened" draggable="false" style="display:block;height:60px">SHOP-1 a bar with words</a><p style="height:900px">Below</p></div>`

type At = { x: number; y: number }

async function open(options: BrowserContextOptions, work: (page: Page, finger: (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: At[]) => Promise<unknown>) => Promise<void>): Promise<void> {
  const context = await (browser as Browser).newContext({ viewport: { width: 400, height: 600 }, ...options })
  try {
    const page = await context.newPage()
    await page.goto('about:blank')
    await page.setContent(PAGE)
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/finger-entry.ts')], format: 'esm', target: 'browser' })
    await page.addScriptTag({ type: 'module', content: await built.outputs[0]!.text() })
    await page.locator('html[data-ready]').waitFor()
    const session = await context.newCDPSession(page)
    await work(page, (type, ...at) => session.send('Input.dispatchTouchEvent', { type, touchPoints: at.map((one, id) => ({ ...one, id })) }))
  } finally {
    await context.close()
  }
}
const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said.join(' '))
const isFinger = (page: Page) => page.evaluate(() => document.documentElement.dataset.finger !== undefined)

describe.skipIf(typeof browser === 'string')('a finger on a computer with a touch screen', () => {
  test('shows what waits for the mouse; its first press on something unseen only shows it, and the mouse takes it back', async () => {
    await open({}, async (page, finger) => {
      const tap = async (y: number) => {
        await finger('touchStart', { x: 50, y })
        await finger('touchEnd')
        await page.waitForTimeout(150)
      }
      expect(await isFinger(page)).toBe(false)
      await tap(60)
      expect(await isFinger(page)).toBe(true)
      expect(await said(page)).toBe('')
      // The next one is meant
      await tap(60)
      expect(await said(page)).toBe('click:quiet')
      // What stays unseen is a tick box under a drawing of ours, and is pressed as ever
      await tap(100)
      await tap(20)
      expect(await said(page)).toBe('click:quiet click:cover click:plain')

      await page.mouse.move(50, 500)
      expect(await isFinger(page)).toBe(false)
      await page.mouse.click(50, 60)
      expect(await said(page)).toBe('click:quiet click:cover click:plain click:quiet')
      expect(await isFinger(page)).toBe(false)
    })
  }, 60_000)

  test('its first press on something that is seen counts, and one that only shows takes no later press with it', async () => {
    await open({}, async (page, finger) => {
      await finger('touchStart', { x: 50, y: 20 })
      await finger('touchEnd')
      await page.waitForFunction(() => (window as unknown as { said: string[] }).said.length === 1)
      expect(await said(page)).toBe('click:plain')
      await page.mouse.move(50, 500)
      // Unseen, and the finger goes away sideways: no click comes, and the next press is another one
      await finger('touchStart', { x: 50, y: 60 })
      await finger('touchMove', { x: 350, y: 60 })
      await finger('touchEnd')
      await page.mouse.click(50, 20)
      expect(await said(page)).toBe('click:plain click:plain')
    })
  }, 60_000)

  test('its first press on a row does not press the menu that comes under it', async () => {
    await open({}, async (page, finger) => {
      const tap = async (x: number) => {
        await finger('touchStart', { x, y: 140 })
        await finger('touchEnd')
        await page.waitForTimeout(150)
      }
      await tap(190)
      expect(await isFinger(page)).toBe(true)
      expect([await said(page), new URL(page.url()).hash]).toEqual(['', ''])
      await tap(190)
      expect(await said(page)).toBe('click:late')
      // and where the row still is, the first press counts
      await page.mouse.move(50, 500)
      await tap(50)
      expect(await said(page)).toBe('click:late click:name')
    })
  }, 60_000)

  for (const [device, options] of [['a phone', { hasTouch: true, isMobile: true }], ['a computer with a touch screen', {}]] as const) {
    test(`on ${device} one that moves at once scrolls and takes nothing; one that rests takes the bar, and opens nothing`, async () => {
      await open(options, async (page, finger) => {
        const bar = { x: 60, y: 190 }
        const scrolled = () => page.locator('#scroller').evaluate((one) => one.scrollTop)
        const move = async (to: At) => {
          for (let n = 1; n <= 8; n++) await finger('touchMove', { x: bar.x + ((to.x - bar.x) * n) / 8, y: bar.y + ((to.y - bar.y) * n) / 8 })
          await page.waitForTimeout(200)
          await finger('touchMove', to)
          await finger('touchEnd')
        }
        await finger('touchStart', bar)
        await move({ x: 60, y: 60 })
        expect(await scrolled()).toBeGreaterThan(60)
        expect(await said(page)).toBe('')
        await page.locator('#scroller').evaluate((one) => one.scrollTo(0, 0))
        await page.waitForTimeout(700)

        await finger('touchStart', bar)
        await page.waitForFunction(() => (window as unknown as { said: string[] }).said.includes('taken'))
        await move({ x: 160, y: 100 })
        expect(await scrolled()).toBeLessThan(3)
        expect(await said(page)).toBe('taken moved up')
        expect(await page.evaluate(() => getSelection()?.toString() ?? '')).toBe('')

        // Taken and let go where it is: no press either
        await finger('touchStart', bar)
        await page.waitForTimeout(700)
        await finger('touchEnd')
        await page.waitForTimeout(300)
        expect(await said(page)).toBe('taken moved up taken up')

        // Two fingers make the page larger, and take nothing
        await finger('touchStart', bar)
        await finger('touchStart', bar, { x: 200, y: 190 })
        await page.waitForTimeout(700)
        await finger('touchEnd')
        expect(await said(page)).toBe('taken moved up taken up')

        // A tap is a press as ever
        await finger('touchStart', bar)
        await finger('touchEnd')
        await page.waitForFunction(() => location.hash === '#opened')
        expect(await said(page)).toBe('taken moved up taken up click:bar')
      })
    }, 60_000)
  }

  test('the mouse takes it at once', async () => {
    await open({}, async (page) => {
      await page.mouse.move(60, 190)
      await page.mouse.down()
      expect(await said(page)).toBe('taken')
      await page.mouse.move(120, 190)
      await page.mouse.up()
      expect(await said(page)).toStartWith('taken moved up')
    })
  }, 60_000)

  test('a mouse with something in its hand marks no words on its way, and lets go of those that were marked', async () => {
    await open({}, async (page) => {
      const marked = () => page.evaluate(() => getSelection()!.toString())
      const over = async (fromY: number) => {
        await page.mouse.move(20, fromY)
        await page.mouse.down()
        await page.mouse.move(60, fromY + 20, { steps: 4 })
        await page.mouse.move(300, 330, { steps: 8 })
      }
      // Words that nobody takes are marked as ever
      await over(230)
      await page.mouse.up()
      expect(await marked()).toContain('Below')
      expect(await said(page)).toBe('')

      await over(172)
      expect(await marked()).toBe('')
      await page.mouse.up()
      expect(await marked()).toBe('')
      expect(await said(page)).toBe('taken moved up')

      await over(230)
      await page.mouse.up()
      expect(await marked()).toContain('Below')
    })
  })
})
