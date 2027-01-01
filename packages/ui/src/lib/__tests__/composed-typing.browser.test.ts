/**
 * The pages of a run with NEXGILE_E2E_INPUT_METHOD (../composed-typing.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { composedTyping, withComposedTyping } from '../composed-typing'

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
if (typeof browser === 'string') console.warn(`[composed-typing.browser.test] skipped: Chromium is not installed (${browser})`)

test('1, or nothing', () => {
  expect([undefined, '', '0', '1'].map((value) => composedTyping(value))).toEqual([false, false, false, true])
  expect(() => composedTyping('yes')).toThrow('NEXGILE_E2E_INPUT_METHOD')
})

describe.skipIf(typeof browser === 'string')('a run with an input method', () => {
  afterAll(() => (browser as Browser).close())

  test('a text is put together and then chosen; a number, a password and an empty field are filled as ever', async () => {
    const context = await withComposedTyping(browser as Browser, true).newContext()
    const page = await context.newPage()
    await page.setContent(`
      <input id="title" value="before"><textarea id="note"></textarea><input id="count" type="number"><input id="key" type="password">
      <script>
        window.told = []
        for (const type of ['compositionstart', 'compositionend']) addEventListener(type, ({ target }) => told.push(target.id + ' ' + type))
        addEventListener('keydown', ({ target, key, isComposing, keyCode }) => key === 'Enter' && told.push(target.id + ' Enter ' + isComposing + ' ' + keyCode))
      </script>`)
    const fill = async (id: string, text: string) => {
      await page.locator(`#${id}`).fill(text)
      return [await page.locator(`#${id}`).inputValue(), await page.evaluate(() => (window as unknown as { told: string[] }).told.splice(0))]
    }
    const composed = (id: string) => [`${id} compositionstart`, `${id} Enter true 229`, `${id} compositionend`]
    expect(await fill('title', '返品 of today')).toEqual(['返品 of today', composed('title')])
    expect(await fill('note', 'two\nlines')).toEqual(['two\nlines', [...composed('note'), ...composed('note')]])
    // no word goes over the end of a line: half of this one would end with it
    expect((await fill('note', 'North\nSouth\n'))[0]).toBe('North\nSouth\n')
    expect(await fill('title', '')).toEqual(['', []])
    expect(await fill('count', '12')).toEqual(['12', []])
    expect(await fill('key', 'a secret')).toEqual(['a secret', []])
    await context.close()
  }, 60_000)
})
