/**
 * The keyboard on the screen of a telephone (above-keyboard.ts, as-typed.ts): a window with a field and a button stands above it on an iPhone and on Android, the line that
 * somebody writes in stays in sight, and a code arrives as it was typed.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { type Browser, devices, type Page } from '@playwright/test'
import { layKeyboard, withKeyboardOver } from '../phone-keyboard'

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
if (typeof browser === 'string') console.warn(`[phone-keyboard.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

const PHONE = { ...devices['Pixel 7'], viewport: { width: 390, height: 800 } }
const KEYBOARD = 340
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content"><style>
  body { margin: 0 } dialog { margin: auto; padding: 0; border: 0; width: 300px; overflow: hidden }
  html[data-above-keyboard] dialog:modal { inset-block: var(--seen-top) var(--seen-below) }
  form { display: flex; flex-direction: column; max-height: calc(var(--seen, 100dvh) - 50px) } #scrolls { min-height: 0; overflow: auto }
  #bar { position: fixed; bottom: 0 } html[data-keyboard] #bar { display: none }
</style></head><body>
  <button id="bar">Help</button>
  <input id="code" spellcheck="false"><input id="name"><input id="person" spellcheck="false" autocapitalize="words"><input id="mail" inputmode="email"><textarea id="text"></textarea><div id="rich" contenteditable spellcheck="false"></div>
  <label for="key">Key</label><input id="key" spellcheck="false"><input id="tick" type="checkbox" spellcheck="false">
  <div id="document" style="height: 700px; overflow: auto"><div id="long" contenteditable>LONG</div><div id="table" style="height: 300px; overflow: auto"><p style="height: 200px">Rows</p><textarea id="cell"></textarea><p style="height: 200px">Rows</p></div><div id="save" style="position: sticky; bottom: 0; height: 90px; background: white">Save</div></div>
  <dialog><form><div id="scrolls"><input id="first"><p style="height: 380px">What it is for</p><textarea id="reason" rows="3"></textarea><p style="height: 60px">And more</p></div><button id="send">Send</button></form></dialog>
</body></html>`.replace('LONG', Array.from({ length: 200 }, (_, at) => `<p id="p${at}">Line ${at}</p>`).join('') + '<p id="empty"><br></p>')

async function open(run: (page: Page) => Promise<void>, context: object = PHONE, isOver = false): Promise<void> {
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/phone-keyboard-entry.ts')], format: 'esm', target: 'browser' })
  const opened = await (browser as Browser).newContext(context)
  try {
    if (isOver) await withKeyboardOver(opened)
    const page = await opened.newPage()
    await page.route('https://phone.test/', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }))
    await page.goto('https://phone.test/')
    await page.addScriptTag({ type: 'module', content: await built.outputs[0]!.text() })
    await page.waitForFunction(() => (window as unknown as { isReady?: boolean }).isReady)
    await run(page)
  } finally {
    await opened.close()
  }
}
const soon = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 60)))
const marks = (page: Page) => page.evaluate(() => [...document.documentElement.attributes].map(({ name, value }) => (value ? `${name}=${value}` : name)).filter((one) => one !== 'style'))
const bottomOf = (page: Page, what: string) => page.locator(what).evaluate((one) => Math.round(one.getBoundingClientRect().bottom))

describe.skipIf(typeof browser === 'string')('the keyboard of a telephone', () => {
  test('lies over the window on an iPhone: a dialog stands above it with its field and its button, wherever Safari has moved the page, and has all of its room again afterwards', async () => {
    await open(async (page) => {
      await page.evaluate(() => document.querySelector('dialog')!.showModal())
      await page.locator('#reason').tap()
      const [button, field] = [await bottomOf(page, '#send'), await bottomOf(page, '#reason')]
      for (const top of [0, 120, KEYBOARD]) {
        await layKeyboard(page, KEYBOARD, top)
        await soon(page)
        const edge = 800 - KEYBOARD + top
        expect(await bottomOf(page, '#send')).toBeLessThanOrEqual(edge)
        expect(await bottomOf(page, '#send')).toBeGreaterThan(edge - 60)
        expect(await bottomOf(page, '#reason')).toBeLessThanOrEqual(await bottomOf(page, '#scrolls'))
        expect(await page.locator('dialog').evaluate((one) => one.getBoundingClientRect().top)).toBeGreaterThanOrEqual(top)
      }
      expect(await page.locator('#bar').isVisible()).toBe(false)
      await layKeyboard(page, 0)
      await soon(page)
      expect(await marks(page)).toEqual([])
      expect([await bottomOf(page, '#send'), await bottomOf(page, '#reason')]).toEqual([button, field])
    }, PHONE, true)
  })

  test('takes the lower half of the window on Android: the line that somebody writes in comes back into the part that scrolls', async () => {
    await open(async (page) => {
      await page.evaluate(() => document.querySelector('dialog')!.showModal())
      await page.locator('#reason').tap()
      await page.setViewportSize({ width: 390, height: 800 - KEYBOARD })
      await soon(page)
      expect(await marks(page)).toEqual(['data-keyboard'])
      expect(await bottomOf(page, '#send')).toBeLessThanOrEqual(800 - KEYBOARD)
      expect(await bottomOf(page, '#reason')).toBeLessThanOrEqual(await bottomOf(page, '#scrolls'))
      // the next field, with the keyboard still open
      await page.locator('#scrolls').evaluate((one) => { one.scrollTop = 0 })
      await page.locator('#first').evaluate((one: HTMLElement) => one.focus({ preventScroll: true }))
      await page.locator('#reason').evaluate((one: HTMLElement) => one.focus({ preventScroll: true }))
      await soon(page)
      expect(await bottomOf(page, '#reason')).toBeLessThanOrEqual(await bottomOf(page, '#scrolls'))
      // whoever scrolls up to read while they write is left alone
      await page.locator('#scrolls').evaluate((one) => { one.scrollTop = 0 })
      await soon(page)
      expect(await page.locator('#scrolls').evaluate((one) => one.scrollTop)).toBe(0)
    })
  })

  test('a long text stays where somebody writes in it, also in an empty line, and does not go to its end', async () => {
    await open(async (page) => {
      await page.locator('#document').evaluate((one) => { one.style.height = '100dvh'; one.scrollIntoView() })
      for (const line of ['#p60', '#empty']) {
        await page.setViewportSize({ width: 390, height: 800 })
        await page.locator(line).evaluate((one) => one.scrollIntoView({ block: 'end' }))
        await page.locator(line).tap()
        await page.locator(line).evaluate((one) => document.getSelection()!.collapse(one, 0))
        await page.setViewportSize({ width: 390, height: 800 - KEYBOARD })
        await soon(page)
        const [top, bottom] = await page.locator(line).evaluate((one) => { const [box, room] = [one.getBoundingClientRect(), one.closest('#document')!.getBoundingClientRect()]; return [box.top - room.top, room.bottom - box.bottom] })
        expect(top).toBeGreaterThan(0)
        // above the bar with Save, which stays at the bottom
        expect(bottom).toBeGreaterThanOrEqual(line === '#empty' ? 0 : 90)
        expect(bottom).toBeLessThan(200)
      }
    })
  })

  test('a cell of a table that scrolls, in a page that scrolls, comes into sight in both', async () => {
    await open(async (page) => {
      await page.locator('#document').evaluate((one) => { one.style.height = '100dvh'; one.scrollIntoView() })
      await page.locator('#cell').tap()
      await page.locator('#document').evaluate((one) => { one.scrollTop = 5_200 })
      await page.locator('#table').evaluate((one) => { one.scrollTop = 0 })
      await page.setViewportSize({ width: 390, height: 800 - KEYBOARD })
      await soon(page)
      const cell = await bottomOf(page, '#cell')
      expect(cell).toBeLessThanOrEqual(await bottomOf(page, '#table'))
      expect(cell).toBeLessThanOrEqual((await bottomOf(page, '#document')) - 90)
      expect(cell).toBeGreaterThan(40)
    })
  })

  test('a page that makes room for an iPhone by itself, a picture later, has the line in sight afterwards too', async () => {
    await open(async (page) => {
      await page.evaluate(() => {
        const text = document.querySelector<HTMLElement>('#document')!
        text.style.cssText = 'position: fixed; inset: 0; overflow: auto'
        window.visualViewport!.addEventListener('resize', () => requestAnimationFrame(() => { text.style.bottom = `${innerHeight - window.visualViewport!.height}px` }))
      })
      await page.locator('#p60').evaluate((one) => one.scrollIntoView({ block: 'end' }))
      await page.locator('#p60').evaluate((one) => { one.parentElement!.focus({ preventScroll: true }); document.getSelection()!.collapse(one, 0) })
      await layKeyboard(page, KEYBOARD)
      await soon(page)
      const line = await bottomOf(page, '#p60')
      expect(line).toBeLessThanOrEqual(800 - KEYBOARD - 90)
      expect(line).toBeGreaterThan(100)
    }, PHONE, true)
  })

  test('is not there for bars that come and go, for a page that two fingers made larger, for a press on a box, and for somebody with a mouse', async () => {
    await open(async (page) => {
      await page.locator('#text').tap()
      await layKeyboard(page, 90)
      await soon(page)
      expect(await marks(page)).toEqual([])
      await layKeyboard(page, 0)
      await page.locator('#tick').tap()
      await layKeyboard(page, KEYBOARD)
      await soon(page)
      expect(await marks(page)).toEqual([])
      await layKeyboard(page, 0)
      await page.locator('#text').tap()
      const system = await page.context().newCDPSession(page)
      await system.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
      await soon(page)
      expect(await marks(page)).toEqual([])
    }, PHONE, true)
    await open(async (page) => {
      await page.locator('#text').click()
      await page.setViewportSize({ width: 800, height: 300 })
      await soon(page)
      expect(await marks(page)).toEqual([])
    }, { viewport: { width: 800, height: 800 } })
  })

  test('corrects and begins with a capital letter in a text and in a name, and not in a code, a key or an address', async () => {
    await open(async (page) => {
      const asks = (id: string) => page.locator(id).evaluate((one) => [one.getAttribute('autocapitalize'), one.getAttribute('autocorrect')])
      for (const id of ['#code', '#mail', '#rich', '#name', '#text', '#person', '#tick']) await page.locator(id).tap()
      await page.locator('label').tap()
      for (const id of ['#code', '#mail', '#rich', '#key']) expect({ id, asks: await asks(id) }).toEqual({ id, asks: ['none', 'off'] })
      for (const id of ['#name', '#text', '#tick']) expect({ id, asks: await asks(id) }).toEqual({ id, asks: [null, null] })
      expect(await asks('#person')).toEqual(['words', 'off'])
    })
  })

  test('a page with words that somebody wrote cannot be pulled down, and one without them can', async () => {
    await open(async (page) => {
      const pulls = () => page.evaluate(() => [document.documentElement, document.body].map((one) => getComputedStyle(one).overscrollBehaviorY))
      expect(await pulls()).toEqual(['auto', 'auto'])
      await page.locator('#text').tap()
      await page.keyboard.type('Two sentences')
      expect(await pulls()).toEqual(['none', 'none'])
      await page.locator('#code').tap()
      await page.keyboard.type('a-1')
      // one was sent and is empty now, the other one is gone with its form
      await page.evaluate(() => { document.querySelector<HTMLTextAreaElement>('#text')!.value = ''; document.querySelector('#code')!.remove() })
      await page.locator('#tick').tap()
      await page.waitForFunction(() => document.documentElement.style.overscrollBehaviorY === '')
      expect(await pulls()).toEqual(['auto', 'auto'])
    })
  })
})
