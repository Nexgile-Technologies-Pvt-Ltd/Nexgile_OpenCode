/**
 * The text of a page (html-text.ts), in Chromium, whose parser reads it.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const HELPER = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../html-text.ts'), 'utf8')).replace(/^export /gm, '')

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
if (typeof browser === 'string') console.warn(`html-text.browser.test.ts skipped: ${browser}`)
const page = (typeof browser === 'string' ? null : await browser.newPage()) as Page
if (page) await page.setContent(`<!doctype html><script>${HELPER}; window.textOfHtml = textOfHtml</script>`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

const textOf = (html: string) => page.evaluate(markup => (window as unknown as { textOfHtml(html: string): string }).textOfHtml(markup), html)

describe.skipIf(typeof browser === 'string')('the text of a page', () => {
  test('is a line for each paragraph and heading, whatever is inside them', async () => {
    expect(await textOf('<h2>14. End and\n renewal</h2><p>This contract <b>ends on</b> 30&nbsp;September <i>2027</i>.<br>It renews.</p><ul><li>One</li><li>Two</li></ul>'))
      .toBe('14. End and renewal\n\nThis contract ends on 30 September 2027.\nIt renews.\n\nOne\n\nTwo')
  })

  test('has the cells of a row apart, on one line', async () => {
    expect(await textOf('<table><tr><th>Supplier</th><th>Notice</th></tr><tr><td> Brightpack </td><td>6 months</td></tr></table>')).toBe('Supplier\tNotice\n\nBrightpack\t6 months')
  })

  test('has nothing of the page that is not text, and runs nothing', async () => {
    const text = await textOf('<head><title>T</title><style>p{}</style></head><body><script>window.ran = 1</script><template>hidden</template><p>Words</p><img src=x onerror="window.ran = 1"></body>')
    expect(text).toBe('Words')
    expect(await page.evaluate(() => (window as unknown as { ran?: number }).ran)).toBeUndefined()
  })
})
