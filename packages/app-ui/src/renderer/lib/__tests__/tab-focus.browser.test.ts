/**
 * Where Tab goes in a chat without a message box (tab-focus.ts), in Chromium, which knows what takes the focus.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const HELPER = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../tab-focus.ts'), 'utf8')).replace(/^export /gm, '')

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
if (typeof browser === 'string') console.warn(`tab-focus.browser.test.ts skipped: ${browser}`)
const page = (typeof browser === 'string' ? null : await browser.newPage()) as Page
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

/** What has the focus after it, and what the function answers. */
async function focusIn(html: string): Promise<[string, boolean]> {
  await page.setContent(`<!doctype html><button id="outside">Outside</button><main>${html}</main><script>${HELPER}; window.focusFirstControl = focusFirstControl</script>`)
  return page.evaluate(() => {
    const isFocused = (window as unknown as { focusFirstControl(root: HTMLElement | null): boolean }).focusFirstControl(document.querySelector('main'))
    return [document.activeElement!.id || document.activeElement!.tagName, isFocused]
  })
}

describe.skipIf(typeof browser === 'string')('the first control of a chat that is only read', () => {
  test('gets the focus, and not one that is switched off, hidden, folded away or no control', async () => {
    expect(await focusIn(`<p>Words</p><a id="no-link">x</a><button disabled>Off</button><button hidden>Hidden</button><div inert><button>Folded away</button></div>
      <div tabindex="-1">Not with Tab</div><button id="menu">Menu</button><button id="later">Later</button>`)).toEqual(['menu', true])
    expect(await focusIn('<a id="link" href="#x">Link</a>')).toEqual(['link', true])
  })

  test('is nothing where there is none, and nothing outside is touched', async () => {
    expect(await focusIn('<p>Words</p><button disabled>Off</button>')).toEqual(['BODY', false])
  })
})
