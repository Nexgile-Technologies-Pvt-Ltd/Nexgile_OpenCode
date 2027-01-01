/**
 * A button that goes away from under the mouse while it is held (press-that-moved.ts): a field says what is wrong with it once it is left, its words push "Save"
 * down, and the browser counts the press for what lies around it.
 *
 * Needs a browser of Playwright (`npx playwright install chromium firefox webkit`); a browser that is not there is skipped with that reason.
 * `NEXGILE_BROWSER_AT=ws://…` takes those of Playwright's own container (docs/agents/acceptance.md).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const ENGINES = ['chromium', 'firefox', 'webkit'] as const
const browsers = new Map<(typeof ENGINES)[number], Browser | string>()
for (const engine of ENGINES) {
  try {
    if (process.platform === 'win32') throw new Error("Playwright's browsers never connect under Bun on Windows")
    const type = (await import('@playwright/test'))[engine]
    browsers.set(engine, await (process.env.NEXGILE_BROWSER_AT ? type.connect(process.env.NEXGILE_BROWSER_AT) : type.launch()))
  } catch (error) {
    browsers.set(engine, error instanceof Error ? error.message.split('\n')[0]! : String(error))
  }
}
let code = ''
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../press-that-moved.ts')], format: 'esm', target: 'browser' })
  code = await built.outputs[0]!.text()
})
afterAll(async () => {
  for (const browser of browsers.values()) if (typeof browser !== 'string') await browser.close()
})

/** The words under the field are 60 px high: where a button was, another one is then, or nothing. */
const PAGE = `<style>button, a, label { display: block; height: 30px; margin: 0 }</style>
<form><input id="field"><p id="words" hidden style="height:60px;margin:0">Type an amount.</p>
<button type="button" id="above">above</button><button id="save">save</button><button id="off" disabled>off</button><a id="link" href="#there">link</a>
<label id="words-of-box"><input type="checkbox" id="box">a box</label><div id="text" contenteditable="true"><a id="in-text" href="#text">a link in a text</a></div></form>`

type At = Window & { seen: string[] }

async function open(browser: Browser, isInstalled: boolean): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await fill(page, isInstalled)
  return page
}

async function fill(page: Page, isInstalled: boolean): Promise<void> {
  await page.setContent(PAGE)
  await page.evaluate(() => {
    const at = window as unknown as At
    at.seen = []
    const words = document.getElementById('words')!
    document.getElementById('field')!.addEventListener('blur', () => { words.hidden = false })
    document.querySelector('form')!.addEventListener('submit', (event) => {
      event.preventDefault()
      at.seen.push('submit')
    })
    for (const one of document.querySelectorAll('button, a, #box')) one.addEventListener('click', (event) => at.seen.push(`${one.id} ${(event as MouseEvent).detail}`))
  })
  if (isInstalled) {
    await page.addScriptTag({ type: 'module', content: `${code}\n;installPressThatMoved()\ndocument.body.dataset.ready = ''` })
    await page.locator('body[data-ready]').waitFor()
  }
}

/** Writes in the field, presses what has this id at its place, and lets go `by` pixels beside it. */
async function press(page: Page, id: string, by = 0): Promise<string[]> {
  await page.evaluate(() => {
    (window as unknown as At).seen = []
    document.getElementById('words')!.hidden = true
  })
  await page.locator('#field').focus()
  const box = (await page.locator(`#${id}`).boundingBox())!
  const [x, y] = [box.x + 20, box.y + 15]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.locator('#words').waitFor()
  if (by > 0) await page.mouse.move(x + by, y)
  await page.mouse.up()
  return page.evaluate(() => (window as unknown as At).seen)
}

for (const engine of ENGINES) {
  const browser = browsers.get(engine)!
  if (typeof browser === 'string') console.warn(`[press-that-moved.browser.test] ${engine} skipped: ${browser}`)
  describe.skipIf(typeof browser === 'string')(`a press whose button moved away, in ${engine}`, () => {
    test('without it the press on a button is lost', async () => {
      const page = await open(browser as Browser, false)
      expect(await press(page, 'save')).toEqual([])
    }, 30_000)

    test('with it the button is pressed, once: a button that sends the form, a link, a box by its words', async () => {
      const page = await open(browser as Browser, true)
      for (let round = 0; round < 2; round++) {
        expect(await press(page, 'save')).toEqual(['save 1', 'submit'])
        expect(await press(page, 'above')).toEqual(['above 1'])
      }
      expect((await press(page, 'link'))[0]).toBe('link 1')
      expect(page.url()).toEndWith('#there')
      expect(await press(page, 'words-of-box')).toHaveLength(1)
      expect(await page.locator('#box').isChecked()).toBe(true)
      await page.evaluate(() => document.getElementById('words-of-box')!.addEventListener('click', (event) => event.preventDefault(), { once: true }))
      expect(await press(page, 'words-of-box')).toEqual([])
      expect(await page.locator('#box').isChecked()).toBe(true)
    }, 30_000)

    test.skipIf(engine === 'firefox')('a finger too', async () => {
      const page = await (await (browser as Browser).newContext({ hasTouch: true })).newPage()
      await fill(page, true)
      await page.locator('#field').focus()
      const box = (await page.locator('#save').boundingBox())!
      await page.touchscreen.tap(box.x + 20, box.y + 15)
      await page.locator('#words').waitFor()
      await page.waitForFunction(() => (window as unknown as At).seen.length > 0)
      expect(await page.evaluate(() => (window as unknown as At).seen)).toEqual(['save 1', 'submit'])
    }, 30_000)

    test('a press that somebody takes back, one on a button that is off, and a link in a text that is being written do nothing', async () => {
      const page = await open(browser as Browser, true)
      expect(await press(page, 'save', 40)).toEqual([])
      expect(await press(page, 'off')).toEqual([])
      expect(await press(page, 'in-text')).toEqual([])
      expect(await press(page, 'above')).toEqual(['above 1'])
    }, 30_000)

    test('a press does nothing behind a window that has come meanwhile, nor for what has come under the pointer or lies around both', async () => {
      const page = await open(browser as Browser, true)
      const meanwhile = (does: 'opens a window' | 'takes it away' | 'puts a button there') => page.evaluate((what) => {
        const at = window as unknown as At
        const words = document.getElementById('words')!
        document.querySelector('form')!.onclick = ({ target, currentTarget }) => { if (target === currentTarget) at.seen.push('the form') }
        document.getElementById('field')!.addEventListener('blur', () => {
          if (what === 'takes it away') document.getElementById('save')!.remove()
          if (what === 'puts a button there') words.outerHTML = '<div id="words" style="height:60px"><button type="button" style="width:100%" onclick="seen.push(&quot;another&quot;)">another</button></div>'
          if (what === 'opens a window') document.body.appendChild(Object.assign(document.createElement('dialog'), { textContent: 'Somebody else has changed it' })).showModal()
        }, { once: true })
      }, does)
      await meanwhile('puts a button there')
      expect(await press(page, 'above')).toEqual(['above 1'])
      await fill(page, true)
      await meanwhile('opens a window')
      expect(await press(page, 'above')).toEqual([])
      await fill(page, true)
      await meanwhile('takes it away')
      expect(await press(page, 'save')).toEqual([])
    }, 30_000)

    test('a press counts when the button goes down below the edge of the window', async () => {
      const page = await open(browser as Browser, true)
      const box = (await page.locator('#above').boundingBox())!
      await page.setViewportSize({ width: 600, height: Math.ceil(box.y + box.height) })
      expect(await press(page, 'above')).toEqual(['above 1'])
    }, 30_000)

    test('a press that stays where it was counts once, as ever', async () => {
      const page = await open(browser as Browser, true)
      await page.locator('#field').focus()
      await page.locator('#above').click()
      await page.evaluate(() => { (window as unknown as At).seen = [] })
      for (const id of ['above', 'save']) await page.locator(`#${id}`).click()
      await page.locator('#above').dblclick()
      expect(await page.evaluate(() => (window as unknown as At).seen)).toEqual(['above 1', 'save 1', 'submit', 'above 1', 'above 2'])
    }, 30_000)
  })
}
