/**
 * What somebody types on after the page took their text away is no shortcut (`stray-letters.ts` and `stray-letters-first.ts`, #2554). In every engine of Playwright that is there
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

const PAGE = `<div id="document" contenteditable="true">The basket <a id="link" href="#there">there</a></div><textarea id="answer"></textarea><input id="name"><input id="all" type="checkbox">
<ul id="menu" role="menu" tabindex="-1"><li role="menuitem">Open</li></ul><button id="again">Open it again</button><input id="pair-note"><section id="pair" tabindex="-1">Are these the same?</section>`

/** `heard`: each key that a shortcut of the page would have taken. */
const open = async (browser: Browser, isInstalled = true): Promise<Page> => {
  const page = await (await browser.newContext()).newPage()
  await page.setContent(PAGE)
  await page.evaluate(() => {
    const heard: string[] = ((window as unknown as { heard: string[] }).heard = [])
    document.addEventListener('keydown', (event) => {
      const isInText = event.target instanceof Element && event.target.closest('textarea, input:not([type="checkbox"]), [contenteditable="true"], [role="menu"]')
      if (!event.defaultPrevented && !isInText && event.key.length === 1 && !event.ctrlKey) heard.push(event.key)
    })
    document.getElementById('again')!.addEventListener('click', () => heard.push('pressed'))
    // a card whose letters decide, and which does not ask whether anybody has dealt with the key
    for (const kind of ['keydown', 'keyup'] as const) document.getElementById('pair')!.addEventListener(kind, (event) => heard.push(`${kind} ${event.key}`))
  })
  if (isInstalled) {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../stray-letters-first.ts')], format: 'esm', target: 'browser' })
    await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;window.stop = installStrayLetters()\ndocument.body.dataset.ready = ''` })
    await page.locator('body[data-ready]').waitFor()
  }
  return page
}
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0).join(''))
const type = async (page: Page, id: string, words: string) => {
  await page.locator(`#${id}`).focus()
  await page.keyboard.type(words)
}
/** The page takes a text away, each in the way that one does. */
const CLOSED = {
  'the editor is gone': ['document', () => document.getElementById('document')!.remove()],
  'the document is locked': ['document', () => { const text = document.getElementById('document')!; text.contentEditable = 'false'; text.blur() }],
  'the form is gone': ['answer', () => document.getElementById('answer')!.remove()],
  'the form waits': ['answer', () => { const text = document.getElementById('answer') as HTMLTextAreaElement; text.disabled = true; text.blur() }],
} as const

for (const engine of ENGINES) {
  const browser = browsers.get(engine)!
  if (typeof browser === 'string') console.warn(`[stray-letters] ${engine} skipped: ${browser}`)
  const on = browser as Browser
  describe.skipIf(typeof browser === 'string')(engine, () => {
    for (const [what, [id, close]] of Object.entries(CLOSED))
      test(`${what}: what is typed on does nothing, and after a pause the shortcuts work`, async () => {
        const page = await open(on)
        await type(page, id, 'Free from ')
        await page.evaluate(close)
        await page.keyboard.type('eight? 30 gh')
        expect(await heard(page)).toBe('')
        await page.waitForTimeout(1_700)
        await page.keyboard.type('gh')
        expect(await heard(page)).toBe('gh')
        await page.context().close()
      }, 30_000)

    test('nobody hears them, also a shortcut that does not ask whether the key was taken', async () => {
      const page = await open(on)
      // as the shortcuts listen that people choose themselves
      await page.evaluate(() => {
        const unasked: string[] = ((window as unknown as { unasked: string[] }).unasked = [])
        window.addEventListener('keydown', ({ key, target }) => void (target === document.body && unasked.push(key)), true)
      })
      const unasked = () => page.evaluate(() => (window as unknown as { unasked: string[] }).unasked.join(''))
      await type(page, 'document', 'Free ')
      await page.evaluate(CLOSED['the editor is gone'][1])
      await page.keyboard.type('eight')
      expect(await unasked()).toBe('')
      await page.waitForTimeout(1_700)
      await page.keyboard.type('gh')
      expect(await unasked()).toBe('gh')
      await page.context().close()
    }, 30_000)

    test('a new line, a key on the words and a click into the text are still writing in it', async () => {
      const page = await open(on)
      for (const [last, press] of Object.entries({
        Enter: () => page.keyboard.press('Enter'),
        bold: () => page.keyboard.press('Control+b'),
        'taken back': () => page.keyboard.press('Control+z'),
        'a word back': () => page.keyboard.press('Control+ArrowLeft'),
        'a click into it': () => page.locator('#document').click({ position: { x: 5, y: 5 } }),
      })) {
        await type(page, 'document', 'Free')
        await press()
        await page.evaluate(() => { const text = document.getElementById('document')!; const next = text.cloneNode(true); text.remove(); document.body.prepend(next) })
        await page.keyboard.type('eight')
        // whoever writes a document writes the next line as well
        await page.keyboard.press('Enter')
        await page.keyboard.type('gh')
        expect([last, await heard(page)]).toEqual([last, ''])
      }
      await page.context().close()
    }, 30_000)

    test('a link in the text leads away from it, and what is pressed then is meant', async () => {
      const page = await open(on)
      await type(page, 'document', 'Free')
      await page.locator('#link').click()
      await page.evaluate(CLOSED['the editor is gone'][1])
      await page.keyboard.type('gh')
      expect(await heard(page)).toBe('gh')
      await page.context().close()
    }, 30_000)

    test('whoever was thinking when the text went writes on as if it were there', async () => {
      const page = await open(on)
      for (const what of ['the editor is gone', 'the form waits'] as const) {
        const [id, close] = CLOSED[what]
        await type(page, id, 'Free')
        await page.waitForTimeout(1_700)
        await page.evaluate(close)
        await page.keyboard.type('eight')
        expect([what, await heard(page)]).toEqual([what, ''])
        // who comes back to it later does not
        await page.waitForTimeout(1_700)
        await page.keyboard.type('gh')
        expect([what, await heard(page)]).toEqual([what, 'gh'])
      }
      await page.context().close()
    }, 30_000)

    test('a document that is locked and opened again takes the letters, and is watched as before', async () => {
      const page = await open(on)
      const lock = (isOpen: boolean) => page.evaluate((to) => void (document.getElementById('document')!.contentEditable = String(to)), isOpen)
      await type(page, 'document', 'Free')
      await lock(false)
      await page.keyboard.type('eight')
      await lock(true)
      await type(page, 'document', 'Free')
      await page.waitForTimeout(1_700)
      await lock(false)
      await page.keyboard.type('eight')
      expect(await heard(page)).toBe('')
      await page.context().close()
    }, 30_000)

    test('without it every letter is heard', async () => {
      const page = await open(on, false)
      await type(page, 'document', 'Free from ')
      await page.evaluate(CLOSED['the editor is gone'][1])
      await page.keyboard.type('eight')
      expect(await heard(page)).toBe('eight')
      await page.context().close()
    }, 30_000)

    test('whoever leaves the text themselves uses the shortcuts at once: a click, Escape, Tab, Enter, Ctrl, and a text that is still there', async () => {
      const page = await open(on)
      for (const [what, leave] of Object.entries({
        'a click': () => page.mouse.click(300, 400),
        Escape: () => page.keyboard.press('Escape'),
        Tab: () => page.keyboard.press('Tab'),
        Enter: () => page.keyboard.press('Enter'),
        Ctrl: () => page.keyboard.press('Control+Enter'),
      })) {
        await type(page, 'name', 'Free')
        await leave()
        await page.evaluate(() => { const field = document.getElementById('name')!; const next = field.cloneNode() as HTMLInputElement; next.value = ''; field.replaceWith(next) })
        await page.keyboard.type('gh')
        expect([what, await heard(page)]).toEqual([what, 'gh'])
      }
      await type(page, 'answer', 'Free')
      await page.locator('#answer').blur()
      await page.keyboard.type('gh')
      expect(await heard(page)).toBe('gh')
      await page.context().close()
    }, 30_000)

    test('another field that has the focus then takes every letter, a menu too; and a space presses no button that got the focus', async () => {
      const page = await open(on)
      await type(page, 'document', 'Free ')
      await page.evaluate(() => { document.getElementById('document')!.remove(); document.getElementById('name')!.focus() })
      await page.keyboard.type('eight g')
      expect([await page.locator('#name').inputValue(), await heard(page)]).toEqual(['eight g', ''])
      await page.evaluate(() => { document.getElementById('name')!.remove(); document.getElementById('menu')!.focus() })
      expect(await page.evaluate(() => { const key = new KeyboardEvent('keydown', { key: 'o', bubbles: true, cancelable: true }); document.activeElement!.dispatchEvent(key); return key.defaultPrevented })).toBe(false)
      await type(page, 'answer', 'Free')
      await page.evaluate(() => { document.getElementById('answer')!.remove(); document.getElementById('again')!.focus() })
      await page.keyboard.type(' eight of ')
      expect(await heard(page)).toBe('')
      // a card that got the focus and decides with a letter hears nothing, nor of the keys of an input method; after a pause it does
      await type(page, 'pair-note', 'Free')
      await page.evaluate(() => { document.getElementById('pair-note')!.remove(); document.getElementById('pair')!.focus() })
      await page.keyboard.type('yes no')
      await page.evaluate(() => { for (const key of ['Process', 'Dead']) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code: 'KeyY', bubbles: true, cancelable: true })) })
      expect(await heard(page)).toBe('')
      await page.waitForTimeout(1_700)
      await page.keyboard.press('y')
      expect(await heard(page)).toBe('keydown yykeyup y')
      // a tick is no text
      await page.waitForTimeout(1_700)
      await page.locator('#all').focus()
      await page.keyboard.press('g')
      await page.evaluate(() => document.getElementById('all')!.remove())
      await page.keyboard.press('h')
      expect(await heard(page)).toBe('gh')
      await page.context().close()
    }, 30_000)
  })
}
