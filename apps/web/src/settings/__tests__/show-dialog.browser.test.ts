/**
 * Where the focus starts in a dialog with a choice (components/show-dialog.ts), in Chromium: on the option that is chosen,
 * also in a browser that starts on the first one, as Safari does. An arrow key goes on from there.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

/** The file on its own: what the shell remembers of a dialog that opened (`noteOpened`) has its own tests. */
const CODE = `const noteOpened = () => {}
${new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../components/show-dialog.ts'), 'utf8')).replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '').replace(/^import .*$/gm, '')}`

const PAGE = `<!doctype html><html><body><dialog><div data-dialog-body tabindex="0">
  <label><input type="radio" name="place" id="top"> At the top</label>
  <label><input type="radio" name="place" id="folder"> In a folder</label>
  <label><input type="radio" name="place" id="end"> At the end</label>
  <label><input type="radio" name="other" id="other" checked> Another question</label>
</div><button id="save">Save</button></dialog><script>${CODE}</script></body></html>`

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
if (typeof browser === 'string') console.warn(`[show-dialog.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('where a dialog with a choice starts', () => {
  /** Opens the dialog after `before` and answers what has the focus. `first`: the browser starts on the first field, as Safari does. */
  async function start(before: string, first: boolean): Promise<string> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      return await page.evaluate(`(() => {
        const dialog = document.querySelector('dialog')
        ${first ? "dialog.showModal = () => { HTMLDialogElement.prototype.showModal.call(dialog); dialog.querySelector('input, button').focus() }" : ''}
        ${before}
        showDialog(dialog)
        return document.activeElement.id
      })()`)
    } finally {
      await page.close()
    }
  }

  for (const first of [false, true]) {
    const who = first ? 'a browser that starts on the first field' : 'Chromium'
    test(`${who}: on the chosen option`, async () => {
      expect(await start("document.querySelector('#folder').checked = true", first)).toBe('folder')
    })

    test(`${who}: on the first option when none is chosen yet`, async () => {
      expect(await start('', first)).toBe('top')
    })

    test(`${who}: on a field before the options, and it stays there`, async () => {
      expect(await start("document.querySelector('#folder').checked = true; document.querySelector('[data-dialog-body]').insertAdjacentHTML('afterbegin', '<input id=name>')", first)).toBe('name')
    })
  }
})
