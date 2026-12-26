/**
 * The keys of an input method (input-method.ts): the Enter that picks a Japanese word is not the Enter that saves a
 * field, and its Escape not the one that closes something. The words are composed by Chromium itself, as an input method
 * of the system does it.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { isInputMethodKey } from '../input-method'

test('which keys are an input method’s: said by the browser, or by the code 229 (Safari)', () => {
  expect(isInputMethodKey({ isComposing: true, keyCode: 13 })).toBe(true)
  expect(isInputMethodKey({ isComposing: false, keyCode: 229 })).toBe(true)
  expect(isInputMethodKey({ isComposing: false, keyCode: 13 })).toBe(false)
})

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
if (typeof browser === 'string') console.warn(`[input-method.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

describe.skipIf(typeof browser === 'string')('a word written with an input method', () => {
  test('Enter and Escape that pick or drop the word reach no field of the page; the next ones do, and an editor sees all', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../input-method.ts')], format: 'esm', target: 'browser' })
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<input id="name"><textarea id="box"></textarea><div id="editor" contenteditable="true"></div>')
      await page.addScriptTag({
        type: 'module',
        content: `${await built.outputs[0]!.text()}\n;window.seen = []\ninstallInputMethodKeys()\ndocument.addEventListener('keydown', event => window.seen.push(event.target.id + ' ' + event.key + (event.isComposing ? ' composing' : '')))\ndocument.body.dataset.ready = ''`,
      })
      await page.waitForSelector('body[data-ready]')
      const system = await page.context().newCDPSession(page)
      const compose = (text: string) => system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
      const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen.splice(0))

      for (const field of ['name', 'box']) {
        await page.focus(`#${field}`)
        await compose('にほん')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await page.keyboard.press('Escape')
        expect(await seen()).toEqual([])
        await system.send('Input.insertText', { text: '日本' })
        await page.keyboard.press('Enter')
        await page.keyboard.press('Escape')
        expect(await seen()).toEqual([`${field} Enter`, `${field} Escape`])
        expect((await page.inputValue(`#${field}`)).trim()).toBe('日本')
      }

      await page.focus('#editor')
      await compose('にほん')
      await page.keyboard.press('Enter')
      expect(await seen()).toEqual(['editor Enter composing'])
    } finally {
      await page.close()
    }
  })
})
