/**
 * A field that has no look of its own for the focus gets a line from index.css: on a page of the shell, and in its windows, which stand outside of the
 * frame (`<dialog>`). In every window such a field showed nothing at all when the keyboard came to it (#2497).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

/** The part of index.css about the focus of fields: from its comment to the next one. */
const css = readFileSync(join(import.meta.dir, '../index.css'), 'utf8')
const RULES = css.slice(css.indexOf("/* The shell's own pages (Specs, settings): a field that draws"), css.indexOf('/* WEB-12: a control of the shared app'))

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
if (typeof browser === 'string') console.warn(`[window-fields.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const fields = (place: string) => `<input id="${place}-words"><textarea id="${place}-text"></textarea><select id="${place}-list"><option>One</select><input type="date" id="${place}-day">
  <input id="${place}-own" class="focus-visible:ring-2">`

describe.skipIf(typeof browser === 'string')('the line of the focus around a field', () => {
  test('is there on a page and in a window, and not where a field has its own or belongs to another app', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><style>:root { --focus-ring: rgb(0, 145, 133) } @layer base { :where(input, textarea, select):focus-visible { outline: none } } ${RULES}</style>
        <div data-shell-frame>${fields('page')}</div><div>${fields('other')}</div><dialog>${fields('window')}</dialog>`)
      const lineAt = async (id: string) => {
        await page.locator(`#${id}`).focus()
        return page.locator(`#${id}`).evaluate((one) => { const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(one); return outlineStyle === 'none' ? null : `${outlineWidth} ${outlineColor}` })
      }
      const kinds = ['words', 'text', 'list', 'day', 'own']
      const all = async (place: string) => { const lines: Array<string | null> = []; for (const kind of kinds) lines.push(await lineAt(`${place}-${kind}`)); return lines }
      const line = '2px rgb(0, 145, 133)'
      expect(await all('page')).toEqual([line, line, line, line, null])
      expect(await all('other')).toEqual([null, null, null, null, null])
      await page.locator('dialog').evaluate((one) => (one as HTMLDialogElement).showModal())
      expect(await all('window')).toEqual([line, line, line, line, null])
    } finally {
      await page.close()
    }
  }, 60_000)
})
