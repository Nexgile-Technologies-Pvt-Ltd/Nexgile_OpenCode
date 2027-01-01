/**
 * The second half of a double click (second-half.ts): what the first half put under the pointer does not hear it. In every engine of Playwright that is there
 * (`npx playwright install chromium firefox webkit`); one that is not is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const ENGINES = ['chromium', 'firefox', 'webkit'] as const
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

/** Each of these stands alone at one place, so that what takes its place lies under the pointer. */
const PAGE = `<style>.at { position: absolute; left: 20px; width: 200px; height: 40px }</style>
<div id="asks" class="at" style="top: 20px"><button style="width: 200px; height: 40px">Rotate link</button></div>
<div id="menu" class="at" style="top: 80px"><button style="width: 200px; height: 40px">Menu</button></div>
<div id="same" class="at" style="top: 140px"><button style="width: 200px; height: 40px">Next</button></div>
<div id="list" class="at" style="top: 200px"><button data-row="1" style="display: block; width: 200px; height: 40px">Remove 1</button><button data-row="2" style="display: block; width: 200px; height: 40px">Remove 2</button></div>
<div id="text" class="at" style="top: 300px"><button style="width: 200px; height: 40px">Show</button></div>`

async function open(browser: Browser, isInstalled: boolean): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.setContent(PAGE)
  if (isInstalled) {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../second-half.ts')], format: 'esm', target: 'browser' })
    await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;installSecondHalf()\ndocument.body.dataset.ready = ''` })
    await page.locator('body[data-ready]').waitFor()
  }
  await page.evaluate(() => {
    const heard: string[] = ((window as unknown as { heard: string[] }).heard = [])
    const put = (place: string, html: string, says: string, kind = 'click') => {
      document.querySelector(`#${place} > button`)!.addEventListener(kind, () => {
        heard.push(place)
        document.getElementById(place)!.innerHTML = html
        document.querySelector(`#${place} > *`)!.addEventListener('click', () => heard.push(says))
      })
    }
    put('asks', '<button style="width: 200px; height: 40px"><span>Yes, rotate it</span></button>', 'yes')
    put('menu', '<div role="menuitem" style="height: 40px">Delete</div>', 'delete', 'pointerdown')
    put('text', '<p style="height: 40px; margin: 0">Some words</p>', 'words')
    document.querySelector('#same > button')!.addEventListener('click', () => heard.push('next'))
    for (const one of document.querySelectorAll<HTMLElement>('#list > button')) one.addEventListener('click', () => { heard.push(`remove ${one.dataset.row}`); one.remove() })
  })
  return page
}

const at = (place: string) => ({ asks: 40, menu: 100, same: 160, list: 220, text: 320 })[place]!
const heardAfter = async (page: Page, press: () => Promise<unknown>) => {
  await page.evaluate(() => { (window as unknown as { heard: string[] }).heard.length = 0 })
  await press()
  return page.evaluate(() => [...(window as unknown as { heard: string[] }).heard])
}

for (const engine of ENGINES) {
  const browser = browsers.get(engine)!
  if (typeof browser === 'string') console.warn(`[second-half.browser.test] ${engine} skipped: ${browser}`)
  describe.skipIf(typeof browser === 'string')(`a double click in ${engine}`, () => {
    test('on a button that asks first does not say yes, and a menu that opens under it takes nothing', async () => {
      const [without, page] = [await open(browser as Browser, false), await open(browser as Browser, true)]
      // what is measured is there
      expect(await heardAfter(without, () => without.mouse.dblclick(100, at('asks')))).toEqual(['asks', 'yes'])
      expect(await heardAfter(page, () => page.mouse.dblclick(100, at('asks')))).toEqual(['asks'])
      expect(await heardAfter(page, () => page.mouse.dblclick(100, at('menu')))).toEqual(['menu'])
      // whoever has read it presses once more, or uses the keyboard
      expect(await heardAfter(page, () => page.mouse.click(100, at('asks')))).toEqual(['yes'])
      expect(await heardAfter(page, () => page.locator('#asks > button').press('Enter'))).toEqual(['yes'])
      expect(await heardAfter(page, () => page.mouse.dblclick(100, at('asks')))).toEqual(['yes', 'yes'])
    })

    test('is like Enter that is held down: what gets the focus meanwhile does not hear it, and the same button does', async () => {
      const [without, page] = [await open(browser as Browser, false), await open(browser as Browser, true)]
      // a second "down" of a key that is down already is what a browser sends while it is held
      const hold = async (on: Page, place: string) => {
        await on.evaluate(() => new MutationObserver(() => document.querySelector<HTMLElement>('#asks > button')?.focus()).observe(document.getElementById('asks')!, { childList: true }))
        await on.locator(`#${place} > button`).first().focus()
        await on.keyboard.down('Enter')
        await on.keyboard.down('Enter')
        await on.keyboard.up('Enter')
      }
      expect(await heardAfter(without, () => hold(without, 'asks'))).toEqual(['asks', 'yes'])
      expect(await heardAfter(page, () => hold(page, 'asks'))).toEqual(['asks'])
      expect(await heardAfter(page, () => page.keyboard.press('Enter'))).toEqual(['yes'])
      expect(await heardAfter(page, () => hold(page, 'same'))).toEqual(await heardAfter(without, () => hold(without, 'same')))
    })

    test('counts twice on the same button, on what stood there before, and on a text', async () => {
      const page = await open(browser as Browser, true)
      expect(await heardAfter(page, () => page.mouse.dblclick(100, at('same')))).toEqual(['next', 'next'])
      expect(await heardAfter(page, () => page.mouse.dblclick(100, at('list')))).toEqual(['remove 1', 'remove 2'])
      expect(await heardAfter(page, () => page.mouse.dblclick(100, at('text')))).toEqual(['text', 'words'])
    })
  })
}
