/**
 * Pasted text that is longer than its field takes (cut-paste.ts): the page says how much was left out, under the field,
 * in an open dialog too.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { charactersCut } from '@nexgile/ui/cut-paste'

test('what is left out: counted with what stands in the field, what is replaced, and a line break as one character', () => {
  const field = { value: 'abcde', maxLength: 10, selectionStart: 5, selectionEnd: 5 }
  expect(charactersCut(field, 'x'.repeat(5))).toBe(0)
  expect(charactersCut(field, 'x'.repeat(9))).toBe(4)
  expect(charactersCut({ ...field, selectionStart: 0 }, 'x'.repeat(9))).toBe(0)
  expect(charactersCut(field, 'a\r\nb\r\nc')).toBe(0)
  expect(charactersCut({ ...field, maxLength: -1 }, 'x'.repeat(9_000))).toBe(0)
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
if (typeof browser === 'string') console.warn(`[cut-paste.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

describe.skipIf(typeof browser === 'string')('a long text pasted into a field of a browser', () => {
  test('the notice stands under the field, goes with the next change, and never comes for a text that fits', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../../../../packages/ui/src/lib/cut-paste.ts')], format: 'esm', target: 'browser' })
    const page = await (browser as Browser).newPage({ viewport: { width: 800, height: 600 } })
    try {
      await page.setContent('<textarea id="from"></textarea><p><textarea id="short" maxlength="10"></textarea></p><textarea id="own" maxlength="10"></textarea><dialog><input id="name" maxlength="10"></dialog>')
      await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;document.getElementById('own').addEventListener('paste', event => event.preventDefault())\ninstallCutPasteNotice((cut, max) => cut + ' of ' + max, '')\ndocument.body.dataset.ready = ''` })
      await page.waitForSelector('body[data-ready]')
      const notice = page.locator('[data-cut-paste]')
      const copy = async (text: string) => {
        await page.fill('#from', text)
        await page.focus('#from')
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('ControlOrMeta+c')
      }
      const paste = async (field: string) => {
        await page.focus(field)
        await page.keyboard.press('ControlOrMeta+v')
      }

      await copy('x'.repeat(25))
      await paste('#own')
      await paste('#short')
      await notice.waitFor()
      expect(await page.inputValue('#short')).toBe('x'.repeat(10))
      expect(await notice.allInnerTexts()).toEqual(['15 of 10'])
      expect(await page.evaluate(() => document.querySelector('[data-cut-paste]')!.getBoundingClientRect().top - document.getElementById('short')!.getBoundingClientRect().bottom)).toBeCloseTo(6, 0)
      await page.keyboard.press('Backspace')
      expect(await notice.count()).toBe(0)

      await page.evaluate(() => document.querySelector('dialog')!.showModal())
      await paste('#name')
      await notice.waitFor()
      expect(await page.evaluate(() => document.querySelector('[data-cut-paste]')!.closest('dialog') !== null)).toBe(true)
      await page.evaluate(() => document.querySelector('dialog')!.close())

      await copy('short')
      await page.fill('#short', '')
      await paste('#short')
      await page.waitForFunction(() => (document.getElementById('short') as HTMLTextAreaElement).value === 'short')
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
      expect(await notice.count()).toBe(0)
    } finally {
      await page.close()
    }
  }, 30_000)
})
