/**
 * Where the focus goes when the row or question that had it is gone (components/focus-place.ts), in Chromium: a list
 * with a Remove button per row, whose dialog closes before or after the row leaves the page.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const codeOf = (file: string) => new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(file, 'utf8')).replace(/^import .*$/gm, '').replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')
const HELPER = [Bun.resolveSync('@nexgile/ui/focus-soon', import.meta.dir), join(import.meta.dir, '../components/focus-place.ts')].map(codeOf).join('\n')

const PAGE = `<!doctype html><html><body><main>
  <h1>Members</h1><button id="invite">Invite member</button>
  <section id="card"><h2>Member directory</h2><ul><li id="ada">Ada <button>Remove</button></li><li id="ben">Ben <button>Remove</button></li></ul></section>
</main><script>${HELPER}
  window.place = () => { window.held = focusPlace(document.activeElement) }
</script></body></html>`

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
if (typeof browser === 'string') console.warn(`[focus-place.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('the focus after a row is gone', () => {
  /** Presses Ada's Remove, opens a dialog over it and closes it; `run` says what happens to the page meanwhile. */
  async function focusedAfter(run: { before?: string; after?: string }): Promise<string> {
    const page: Page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      await page.evaluate(`
        document.querySelector('#ada button').focus()
        window.place()
        document.body.insertAdjacentHTML('beforeend', '<dialog><button>Remove Ada</button></dialog>')
        document.querySelector('dialog').showModal()
        ${run.before ?? ''}
        document.querySelector('dialog').remove()
        window.held.restore()
        ${run.after ?? ''}
      `)
      await page.waitForTimeout(600)
      return await page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName + ' ' + document.activeElement!.textContent)
    } finally {
      await page.close()
    }
  }

  test('nothing is gone: the button that opened the dialog has it again', async () => {
    expect(await focusedAfter({})).toBe('BUTTON Remove')
  }, 60_000)

  test('an option of a list was chosen, and the dialog asks about it: the list has the focus again', async () => {
    const page: Page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      // a select drawn by the page has its options in the page: the chosen one has the focus when `change` comes
      await page.evaluate(`
        document.getElementById('card').insertAdjacentHTML('beforeend', '<select id="who"><option>All</option><option tabindex="0">Some</option></select>')
        window.held = focusPlace(document.querySelector('#who option + option'))
        document.body.insertAdjacentHTML('beforeend', '<dialog><button>Sure</button></dialog>')
        document.querySelector('dialog').showModal()
        document.querySelector('dialog').remove()
        window.held.restore()
      `)
      expect(await page.evaluate(() => document.activeElement!.id)).toBe('who')
    } finally {
      await page.close()
    }
  }, 60_000)

  test('the row is gone, before the dialog closes or when the list is read again: the heading of the list', async () => {
    expect(await focusedAfter({ before: `document.getElementById('ada').remove()` })).toBe('H2 Member directory')
    expect(await focusedAfter({ after: `setTimeout(() => document.getElementById('ada').remove(), 150)` })).toBe('H2 Member directory')
  }, 60_000)

  test('the whole list is gone: the heading of the page', async () => {
    expect(await focusedAfter({ before: `document.getElementById('card').remove()` })).toBe('H1 Members')
  }, 60_000)

  test('a page that puts the focus somewhere itself, and a person who has gone on, are left alone', async () => {
    expect(await focusedAfter({ before: `document.getElementById('ada').remove()`, after: `setTimeout(() => document.getElementById('invite').focus(), 100)` })).toBe('invite')
    expect(await focusedAfter({ after: `document.getElementById('invite').focus(); setTimeout(() => document.getElementById('ada').remove(), 100)` })).toBe('invite')
  }, 60_000)
})
