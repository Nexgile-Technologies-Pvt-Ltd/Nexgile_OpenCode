/**
 * Whoever saves in a window and presses again at once (opens-later.ts, shell/catching-up.ts): the press waits until the page shows what was saved.
 *
 * Needs a browser of Playwright (`npx playwright install chromium firefox webkit`); a browser that is not there is skipped with that reason.
 * `NEXGILE_BROWSER_AT=ws://…` takes those of Playwright's own container (docs/agents/acceptance.md).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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

/** A page with two rows. Each has a button that opens a window with its name, and "Save" changes it at the service. The page asks anew then, and the answer comes after `slowMs`. */
const PAGE = `
import { installOpensLater } from ${JSON.stringify(join(import.meta.dir, '../opens-later.ts'))}
import { rememberingClient } from ${JSON.stringify(join(import.meta.dir, '../shell/catching-up.ts'))}
import { noteAnswer } from ${JSON.stringify(join(import.meta.dir, '../shell/refused-request.ts'))}
const at = Object.assign(window, { slowMs: 200, pressed: [], remove: installOpensLater() })
const names = ['one', 'two']
const shown = [...names]
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const { call } = rememberingClient({ call: async (id) => { await wait(at.slowMs); return [...names] } })
const dialog = document.querySelector('dialog')
const field = document.querySelector('input')
let row = 0
const draw = () => shown.forEach((name, index) => { document.getElementById('name' + index).textContent = name })
const open = (index) => { row = index; field.value = shown[index]; dialog.showModal() }
document.querySelectorAll('[data-row]').forEach((button) => button.addEventListener('click', () => open(Number(button.dataset.row))))
document.querySelectorAll('[data-says]').forEach((one) => one.addEventListener('click', (event) => { event.preventDefault(); at.pressed.push(one.dataset.says) }))
document.getElementById('save').addEventListener('click', async () => {
  names[row] = field.value
  noteAnswer('PATCH', at.answers ?? 200)
  dialog.close()
  const read = async (id) => { const all = await call(id); shown.splice(0, 2, ...all) }
  await read('first')
  // a page may ask for a second thing with the answer to the first one
  if (at.asksTwice) { shown.splice(0, 2, 'half', 'half'); await read('second') }
  draw()
})
document.getElementById('inline').addEventListener('click', () => { noteAnswer('PATCH', 200); void call('read') })
// fields that open in the place of their button, which is another element afterwards
const place = document.getElementById('place')
const closed = (shows) => {
  place.innerHTML = '<button class="in-place">Change it here</button>'
  place.firstChild.addEventListener('click', () => {
    place.innerHTML = '<input aria-label="Here"><button id="keep">Keep</button>'
    place.firstChild.value = shown[1]
    document.getElementById('keep').addEventListener('click', async () => {
      names[1] = place.firstChild.value
      noteAnswer('PUT', 200)
      closed()
      const all = await call('here')
      shown.splice(0, 2, ...all)
    })
  })
}
closed()
// a bar that decides one thing after the other: its buttons are off until the answer is there, and the page asks again then
const decisions = [...document.querySelectorAll('#bar button')]
decisions.forEach((button) => button.addEventListener('click', async () => {
  if (button.getAttribute('aria-disabled') === 'true') return
  at.pressed.push(button.textContent)
  decisions.forEach((one) => one.setAttribute('aria-disabled', 'true'))
  await wait(300)
  noteAnswer('POST', 200)
  void call('list')
  decisions.forEach((one) => one.removeAttribute('aria-disabled'))
}))
draw()
document.body.dataset.ready = ''
`
const BODY = `<ul><li><span id="name0"></span> <button class="row" data-row="0">Change one</button></li><li><span id="name1"></span> <button class="row" data-row="1">Change two</button></li></ul>
<button class="other" data-says="other">Other</button><button class="row" aria-expanded="false" data-says="menu">Menu</button><div role="menu"><div role="menuitem" tabindex="0" data-says="item">Item</div></div>
<a href="#there" data-says="link">Link</a><button id="inline" class="row">Inline</button><button class="row" data-says="same">Same look</button><div id="place"></div>
<div id="bar"><button class="bar">Accept</button><button class="bar">Reject</button><button class="bar">Accept all</button></div><div popover="auto" role="dialog" id="closed">What it remembers <button>Forget</button></div>
<dialog><input aria-label="Name"><button id="save">Save</button></dialog>`

let code = ''
const folder = mkdtempSync(join(tmpdir(), 'opens-later-'))
beforeAll(async () => {
  writeFileSync(join(folder, 'page.ts'), PAGE)
  const built = await Bun.build({ entrypoints: [join(folder, 'page.ts')], format: 'esm', target: 'browser' })
  code = await built.outputs[0]!.text()
})
afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  for (const browser of browsers.values()) if (typeof browser !== 'string') await browser.close()
})

type At = Window & { slowMs: number; answers?: number; asksTwice?: boolean; pressed: string[]; remove(): void }
const set = (page: Page, to: Partial<Pick<At, 'slowMs' | 'answers' | 'asksTwice'>>) => page.evaluate((more) => void Object.assign(window, more), to)
const pressed = (page: Page) => page.evaluate(() => (window as unknown as At).pressed)
const field = (page: Page) => page.getByLabel('Name')
const isOpen = (page: Page) => page.evaluate(() => document.querySelector('dialog')!.open)
const press = (page: Page, name: string) => page.getByText(name, { exact: true }).click()

/** Writes another name into the first row and presses "Save". */
async function save(page: Page, name = 'changed'): Promise<void> {
  await press(page, 'Change one')
  await field(page).fill(name)
  await press(page, 'Save')
}

for (const [engine, browser] of browsers) {
  const title = typeof browser === 'string' ? `${engine}: skipped, ${browser}` : engine
  describe.skipIf(typeof browser === 'string')(title, () => {
    async function open(): Promise<Page> {
      const page = await (await (browser as Browser).newContext()).newPage()
      await page.setContent(BODY)
      await page.addScriptTag({ type: 'module', content: code })
      await page.waitForSelector('body[data-ready]')
      return page
    }

    test('the window of the same button has what was saved, and until then the button says that it is busy', async () => {
      const page = await open()
      await save(page)
      await press(page, 'Change one')
      expect(await isOpen(page)).toBe(false)
      const button = page.getByText('Change one')
      expect(await button.getAttribute('aria-busy')).toBe('true')
      // somebody who presses twice opens it once
      await button.click()
      await field(page).waitFor()
      expect(await field(page).inputValue()).toBe('changed')
      expect(await button.getAttribute('aria-busy')).toBeNull()
      await page.context().close()
    })

    test('with the keyboard too, and the window of the next row, and when the page asks twice', async () => {
      const page = await open()
      await set(page, { asksTwice: true })
      await save(page)
      await page.keyboard.press('Enter')
      expect(await isOpen(page)).toBe(false)
      await field(page).waitFor()
      expect(await field(page).inputValue()).toBe('changed')
      await field(page).fill('again')
      await press(page, 'Save')
      await press(page, 'Change two')
      expect(await isOpen(page)).toBe(false)
      await field(page).waitFor()
      expect(await field(page).inputValue()).toBe('two')
      expect(await page.locator('#name0').textContent()).toBe('again')
      await page.context().close()
    })

    test('everything else goes on at once: another button, a link, the button of a menu. An item of a menu waits', async () => {
      const page = await open()
      await save(page)
      for (const name of ['Other', 'Link', 'Menu']) await press(page, name)
      expect(await pressed(page)).toEqual(['other', 'link', 'menu'])
      await save(page)
      await press(page, 'Item')
      expect(await pressed(page)).toHaveLength(3)
      await page.waitForFunction(() => (window as unknown as At).pressed.length === 4)
      await page.context().close()
    })

    test('fields that open in the place of their button have what was saved too, each time. Another button that looks the same does not wait', async () => {
      const page = await open()
      const here = page.getByLabel('Here')
      await press(page, 'Change it here')
      for (const text of ['first', 'second']) {
        await here.fill(text)
        await press(page, 'Keep')
        await press(page, 'Change it here')
        expect(await here.count()).toBe(0)
        await here.waitFor()
        expect(await here.inputValue()).toBe(text)
      }
      await press(page, 'Keep')
      await press(page, 'Same look')
      expect(await pressed(page)).toEqual(['same'])
      await page.context().close()
    })

    test('what stands in `data-at-once` opens at once: whoever pressed it writes on', async () => {
      const page = await open()
      await set(page, { slowMs: 1_000 })
      await page.evaluate(() => void (document.getElementById('place')!.dataset.atOnce = ''))
      const here = page.getByLabel('Here')
      await press(page, 'Change it here')
      await here.fill('first')
      await press(page, 'Keep')
      await press(page, 'Change it here')
      expect(await here.count()).toBe(1)
      expect(await page.locator('[aria-busy]').count()).toBe(0)
      await page.context().close()
    })

    test('a press on a button that is off is not kept for later, and the next one on another button counts', async () => {
      const page = await open()
      await set(page, { slowMs: 500 })
      await press(page, 'Accept')
      for (const name of ['Accept all', 'Accept']) await page.getByText(name, { exact: true }).dispatchEvent('click')
      await page.waitForFunction(() => document.querySelector('#bar [aria-disabled]') === null)
      await press(page, 'Reject')
      expect(await pressed(page)).toEqual(['Accept', 'Reject'])
      await page.waitForTimeout(1_500)
      expect(await pressed(page)).toEqual(['Accept', 'Reject'])
      expect(await page.locator('[aria-busy]').count()).toBe(0)
      await page.context().close()
    })

    test('what decides by itself goes on at once, each time, also beside a window that is closed or that the person is not in', async () => {
      const page = await open()
      await set(page, { slowMs: 1_000 })
      const decide = async (...names: string[]) => {
        for (const name of names) {
          await page.waitForFunction(() => document.querySelector('#bar [aria-disabled]') === null)
          const had = (await pressed(page)).length
          await press(page, name)
          expect((await pressed(page)).slice(had)).toEqual([name])
        }
      }
      await decide('Accept', 'Accept', 'Reject', 'Accept', 'Accept all', 'Accept')
      await page.evaluate(() => document.getElementById('closed')!.setAttribute('popover', 'manual'))
      await page.evaluate(() => (document.getElementById('closed') as HTMLElement & { showPopover(): void }).showPopover())
      await decide('Reject', 'Accept', 'Reject')
      await page.context().close()
    })

    test('whoever has gone on to another place by then gets no window', async () => {
      const page = await open()
      await save(page)
      await press(page, 'Change one')
      await page.evaluate(() => document.querySelector<HTMLElement>('.other')!.focus())
      await page.waitForFunction(() => document.getElementById('name0')!.textContent === 'changed')
      await page.waitForFunction(() => document.querySelector('[aria-busy]') === null)
      expect(await isOpen(page)).toBe(false)
      await page.context().close()
    })

    test('on a slow line nobody waits longer than three seconds', async () => {
      const page = await open()
      await set(page, { slowMs: 60_000 })
      await save(page)
      const from = performance.now()
      await press(page, 'Change one')
      await field(page).waitFor()
      const ms = performance.now() - from
      expect(ms).toBeGreaterThan(2_500)
      expect(ms).toBeLessThan(6_000)
      await page.context().close()
    })

    test('nothing waits after a change without a window, after one that was refused, or once it is removed', async () => {
      const page = await open()
      await set(page, { slowMs: 2_000 })
      await press(page, 'Inline')
      await press(page, 'Same look')
      expect(await pressed(page)).toEqual(['same'])
      await set(page, { answers: 409 })
      await save(page)
      await press(page, 'Same look')
      expect(await pressed(page)).toEqual(['same', 'same'])
      await set(page, { answers: 200 })
      await page.evaluate(() => (window as unknown as At).remove())
      await save(page)
      await press(page, 'Same look')
      expect(await pressed(page)).toEqual(['same', 'same', 'same'])
      await page.context().close()
    })
  })
}
