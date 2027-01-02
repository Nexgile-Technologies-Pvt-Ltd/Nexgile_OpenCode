/**
 * A press with the mouse gives a button the focus in Safari on a Mac too (press-focus.ts). No engine of Playwright has Safari's rule on
 * Linux, so the page gets it (`pressLikeSafariOnAMac`), in Chromium and, where it is installed, in WebKit.
 *
 * Needs a browser of Playwright (`npx playwright install chromium webkit`); a browser that is not there is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { pressLikeSafariOnAMac } from '../../e2e/support/mac-press'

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

const PAGE = `<style>:focus-visible { outline: 3px solid red }</style>
<input id="words"><button id="button"><span id="inside">Save</span></button><a id="link" href="#there">a link</a><label id="label">Agree <input type="checkbox" id="box"></label>
<div id="around" tabindex="-1"><button id="held">held back</button><button id="within">within</button><button id="own" tabindex="-1">its own</button></div>
<div id="text" contenteditable="true">See <a id="written" href="#rules">the rules</a> <span contenteditable="false"><button id="chip">3 tests</button></span></div>`

async function open(browser: Browser, isInstalled: boolean, context: Parameters<Browser['newContext']>[0] = {}): Promise<Page> {
  const page = await (await browser.newContext(context)).newPage()
  await page.goto('about:blank')
  await page.setContent(PAGE)
  if (isInstalled) {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../press-focus.ts')], format: 'esm', target: 'browser' })
    await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;installPressFocus(true)\ndocument.body.dataset.ready = ''` })
    await page.locator('body[data-ready]').waitFor()
  }
  await page.evaluate(pressLikeSafariOnAMac)
  await page.evaluate(() => document.getElementById('held')!.addEventListener('mousedown', (event) => event.preventDefault()))
  return page
}
/** What has the focus after a press on `id` by somebody who was writing. */
const after = async (page: Page, id: string): Promise<string> => {
  await page.locator('#words').focus()
  await page.locator(`#${id}`).click({ position: { x: 4, y: 6 } })
  await page.waitForTimeout(30)
  return page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName)
}

for (const engine of ENGINES) {
  const browser = browsers.get(engine)!
  if (typeof browser === 'string') console.warn(`[press-focus.browser.test] ${engine} skipped: ${browser}`)
  describe.skipIf(typeof browser === 'string')(`a press in Safari on a Mac (${engine})`, () => {
    test('by itself it gives the focus to what stands around, or to nothing', async () => {
      const page = await open(browser as Browser, false)
      expect([await after(page, 'button'), await after(page, 'link'), await after(page, 'box'), await after(page, 'within'), await after(page, 'own')]).toEqual(['BODY', 'BODY', 'BODY', 'around', 'own'])
    }, 30_000)

    test('now to what was pressed: a button, also on its symbol, a link, a tick box and the words beside it', async () => {
      const page = await open(browser as Browser, true)
      for (const [pressed, has] of [['button', 'button'], ['inside', 'button'], ['link', 'link'], ['box', 'box'], ['label', 'box'], ['within', 'within'], ['own', 'own']] as const) expect(await after(page, pressed), pressed).toBe(has)
      // a part that holds the press back keeps the focus where it is
      expect(await after(page, 'held')).toBe('words')
      // nothing stays in the page, a `tabindex` of its own least of all; and a press shows no ring
      await page.waitForFunction(() => !document.querySelector('[tabindex="0"]'), undefined, { timeout: 5_000 })
      expect(await page.locator('#own').getAttribute('tabindex')).toBe('-1')
      expect(await page.locator('#box').isChecked()).toBe(false)
      await after(page, 'button')
      expect(await page.locator('#button').evaluate((button) => getComputedStyle(button).outlineStyle)).toBe('none')
    }, 30_000)

    test('a link in a text that is being written stays as it is, and is pressed; a button of the editor in it gets the focus', async () => {
      const page = await open(browser as Browser, true)
      // As the editor of the documents does: what changes in its text by itself is drawn anew
      await page.evaluate(() => {
        const text = document.getElementById('text')!
        new MutationObserver((all) => all.forEach(({ target }) => (target as Element).id === 'written' && (target as Element).replaceWith((target as Element).cloneNode(true)))).observe(text, { subtree: true, attributes: true })
        text.addEventListener('click', (event) => {
          event.preventDefault()
          document.body.dataset.pressed = `${document.body.dataset.pressed ?? ''} ${(event.target as Element).id}`
        })
      })
      expect(await after(page, 'written')).toBe('text')
      expect(await after(page, 'chip')).toBe('chip')
      expect(await page.locator('body').getAttribute('data-pressed')).toBe(' written chip')
    }, 30_000)

    test('a finger moves no focus to a button', async () => {
      const page = await open(browser as Browser, true, { hasTouch: true })
      await page.locator('#words').focus()
      await page.locator('#button').tap()
      await page.waitForTimeout(30)
      expect(await page.evaluate(() => document.activeElement!.id)).not.toBe('button')
    }, 30_000)
  })
}

test('no other browser gets it', async () => {
  const { installPressFocus } = await import('../press-focus')
  const seen: string[] = []
  const window = { addEventListener: (kind: string) => seen.push(kind) }
  const before = Reflect.get(globalThis, 'window')
  Reflect.set(globalThis, 'window', window)
  try {
    installPressFocus(false)()
  } finally {
    Reflect.set(globalThis, 'window', before)
  }
  expect(seen).toEqual([])
})
