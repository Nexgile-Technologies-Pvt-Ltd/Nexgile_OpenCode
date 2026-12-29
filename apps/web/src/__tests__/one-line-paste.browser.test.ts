/**
 * Text of several lines or cells, pasted into a field of one line (one-line-paste.ts): its words stay apart, no tab that
 * nobody sees stays in it, and the page hears of it as of typed text.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the second part is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { oneLine } from '../one-line-paste'

describe('oneLine', () => {
  const KEY = 'k'.repeat(64)
  for (const [name, text, line] of [
    ['two lines', 'Save the basket\nShow the basket', 'Save the basket Show the basket'],
    ['two lines of Windows, the second one indented', 'Save the basket\r\n\tShow it', 'Save the basket Show it'],
    ['a cell of Excel', 'Save the basket\r\n', 'Save the basket'],
    ['two cells beside each other', 'SHOP-1\tSave the basket', 'SHOP-1 Save the basket'],
    ['empty lines around it', '\n\n  Save the basket \n', 'Save the basket'],
    ['line breaks of other programs', 'a\u2028b\u2029c\u0085d\ve', 'a b c d e'],
    ['a key that a mail broke in two', `${KEY}\n${KEY}\r\nend`, `${KEY}${KEY}end`],
    ['a long key and its name in two cells', `${KEY}\tmine`, `${KEY} mine`],
    ['nothing but breaks', '\r\n\t\n', ''],
    ['one line, with the spaces that somebody typed', '  Save  the basket ', '  Save  the basket '],
  ] as const) test(name, () => expect(oneLine(text)).toBe(line))

  test('a million spaces take no time', () => {
    const from = performance.now()
    expect(oneLine(`a${' '.repeat(1_000_000)}b\nc`)).toHaveLength(1_000_004)
    expect(performance.now() - from).toBeLessThan(1_000)
  })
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
if (typeof browser === 'string') console.warn(`[one-line-paste.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

describe.skipIf(typeof browser === 'string')('pasted into the fields of a browser', () => {
  test('a field of one line gets one line at the caret; every other field gets what the browser pastes', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../one-line-paste.ts'), join(import.meta.dir, '../cut-paste.ts')], format: 'esm', target: 'browser' })
    const [oneLinePaste, cutPaste] = await Promise.all(built.outputs.map((output) => output.text()))
    const page = await (browser as Browser).newPage({ viewport: { width: 800, height: 600 } })
    try {
      await page.setContent('<textarea id="from"></textarea><input id="title" value="Shop: ."><input id="mail" type="email"><input id="short" maxlength="8"><input id="secret" type="password"><input id="own"><textarea id="text"></textarea>')
      await page.evaluate(() => {
        document.getElementById('own')!.addEventListener('paste', (event) => event.preventDefault())
        document.addEventListener('input', (event) => { (event.target as HTMLElement).dataset.heard = 'yes' })
      })
      await page.addScriptTag({ type: 'module', content: `${cutPaste}\n;installCutPasteNotice((cut, max) => cut + ' of ' + max)` })
      await page.addScriptTag({ type: 'module', content: `${oneLinePaste}\n;installOneLinePaste()\ndocument.body.dataset.ready = ''` })
      await page.waitForSelector('body[data-ready]')
      const copy = async (text: string) => {
        await page.fill('#from', text)
        await page.focus('#from')
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('ControlOrMeta+c')
      }
      const paste = async (field: string) => {
        await page.focus(field)
        await page.keyboard.press('ControlOrMeta+v')
        return page.inputValue(field)
      }

      await copy('Save\tthe basket\nand show it\n')
      await page.focus('#title')
      await page.evaluate(() => (document.getElementById('title') as HTMLInputElement).setSelectionRange(6, 6))
      expect(await paste('#title')).toBe('Shop: Save the basket and show it.')
      expect(await page.getAttribute('#title', 'data-heard')).toBe('yes')
      await page.keyboard.press('ControlOrMeta+z')
      expect(await page.inputValue('#title')).toBe('Shop: .')
      expect(await paste('#own')).toBe('')
      expect(await paste('#text')).toBe('Save\tthe basket\nand show it\n')

      // what does not fit is counted in the line that is pasted
      expect(await paste('#short')).toBe('Save the')
      await page.waitForSelector('[data-cut-paste]')
      expect(await page.locator('[data-cut-paste]').innerText()).toBe('19 of 8')

      await copy('mara@shop.test\t\n')
      expect(await paste('#mail')).toBe('mara@shop.test')
      await copy('se cret\tword')
      expect(await paste('#secret')).toBe('se cret\tword')
    } finally {
      await page.close()
    }
  }, 30_000)
})
