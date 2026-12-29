/**
 * The first press after something was dragged (press-after-drag.ts): WebKit sends no `pointerdown` for it. Run in WebKit where it is
 * installed, and in Chromium with that event taken away, so that the test says something on every machine.
 *
 * Needs a browser of Playwright (`npx playwright install chromium webkit`); a browser that is not there is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const ENGINES = ['chromium', 'webkit'] as const
const browsers = new Map<(typeof ENGINES)[number], Browser | string>()
for (const engine of ENGINES) {
  try {
    if (process.platform === 'win32') throw new Error("Playwright's browsers never connect under Bun on Windows")
    browsers.set(engine, await (await import('@playwright/test'))[engine].launch())
  } catch (error) {
    browsers.set(engine, error instanceof Error ? error.message.split('\n')[0]! : String(error))
  }
}
afterAll(async () => {
  for (const browser of browsers.values()) if (typeof browser !== 'string') await browser.close()
})

const PAGE = `<div id="row" draggable="true" style="width:120px;height:40px">a row</div><div id="place" style="width:120px;height:40px;margin-top:40px">a place</div>
<button id="menu">menu</button><button id="refuses">refuses</button>`

async function open(browser: Browser, isInstalled: boolean, takesAway: boolean): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.setContent(PAGE)
  await page.evaluate((takes) => {
    const at = window as unknown as { seen: string[]; wasDragged: boolean }
    at.seen = []
    // what WebKit does by itself
    if (takes) {
      window.addEventListener('dragstart', () => { at.wasDragged = true }, true)
      window.addEventListener('pointerdown', (event) => {
        if (at.wasDragged && event.isTrusted) event.stopImmediatePropagation()
        at.wasDragged = false
      }, true)
    }
    const place = document.getElementById('place')!
    for (const kind of ['dragover', 'drop']) place.addEventListener(kind, (event) => event.preventDefault())
    for (const id of ['menu', 'refuses']) for (const kind of ['pointerdown', 'mousedown', 'click']) document.getElementById(id)!.addEventListener(kind, (event) => {
      if (id === 'refuses' && kind === 'pointerdown') event.preventDefault()
      const { button, clientX, clientY, shiftKey, isPrimary } = event as PointerEvent
      at.seen.push(`${kind} ${button} at ${clientX > 0 && clientY > 0}${kind === 'pointerdown' ? ` first ${isPrimary}` : ''}${shiftKey ? ' shift' : ''}`)
    })
  }, takesAway)
  if (isInstalled) {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../press-after-drag.ts')], format: 'esm', target: 'browser' })
    await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;installPressAfterDrag()\ndocument.body.dataset.ready = ''` })
    await page.locator('body[data-ready]').waitFor()
  }
  return page
}

async function drag(page: Page): Promise<void> {
  await page.locator('#row').hover()
  await page.mouse.down()
  await page.locator('#place').hover()
  await page.locator('#place').hover()
  await page.mouse.up()
}

const press = async (page: Page, id: string, options: { modifiers?: ['Shift'] } = {}): Promise<string[]> => {
  await page.evaluate(() => { (window as unknown as { seen: string[] }).seen = [] })
  await page.locator(`#${id}`).click(options)
  return page.evaluate(() => (window as unknown as { seen: string[] }).seen)
}
const WHOLE = ['pointerdown 0 at true first true', 'mousedown 0 at true', 'click 0 at true']

for (const engine of ENGINES) {
  const browser = browsers.get(engine)!
  if (typeof browser === 'string') console.warn(`[press-after-drag.browser.test] ${engine} skipped: ${browser}`)
  describe.skipIf(typeof browser === 'string')(`a press after a drag in ${engine}`, () => {
    test('without it the first press has no pointerdown', async () => {
      const page = await open(browser as Browser, false, engine !== 'webkit')
      expect(await press(page, 'menu')).toEqual(WHOLE)
      await drag(page)
      expect(await press(page, 'menu')).toEqual(WHOLE.slice(1))
      expect(await press(page, 'menu')).toEqual(WHOLE)
    }, 30_000)

    test('with it every press is whole, once, after each drag', async () => {
      const page = await open(browser as Browser, true, engine !== 'webkit')
      expect(await press(page, 'menu')).toEqual(WHOLE)
      for (let round = 0; round < 2; round++) {
        await drag(page)
        expect(await press(page, 'menu')).toEqual(WHOLE)
        expect(await press(page, 'menu')).toEqual(WHOLE)
      }
      await drag(page)
      expect((await press(page, 'menu', { modifiers: ['Shift'] }))[0]).toBe('pointerdown 0 at true first true shift')
      // a part that refuses the pointer gets no mousedown, as from the browser itself
      const refused = await press(page, 'refuses')
      await drag(page)
      expect(await press(page, 'refuses')).toEqual(refused)
    }, 30_000)

    test('where the browser sends it, nothing comes twice', async () => {
      const page = await open(browser as Browser, true, false)
      await drag(page)
      expect((await press(page, 'menu')).filter((line) => line.startsWith('pointerdown'))).toHaveLength(1)
    }, 30_000)
  })
}
