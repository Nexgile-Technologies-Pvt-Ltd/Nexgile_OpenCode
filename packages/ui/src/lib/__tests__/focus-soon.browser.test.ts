/**
 * The focus after an answer of the server (focus-soon.ts), in Chromium: a page that draws the outcome late, as on a busy
 * computer.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const HELPER = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../focus-soon.ts'), 'utf8')).replace(/^export /gm, '')

const PAGE = `<!doctype html><html><body><main>
  <input id="search"><fieldset id="form"><button id="save">Save</button></fieldset><p id="outcome" tabindex="-1" hidden>Saved.</p>
</main><script>${HELPER}
  const save = document.getElementById('save')
  const outcome = document.getElementById('outcome')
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
if (typeof browser === 'string') console.warn(`[focus-soon.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('the focus after an answer', () => {
  /** Save has the focus; `code` runs in the page, `then` is what the person does 60 ms later. Where the focus is after 400 ms. */
  async function focusedAfter(code: string, then?: (page: Page) => Promise<void>): Promise<string> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      await page.evaluate(`save.focus(); ${code}`)
      if (then) {
        await page.waitForTimeout(60)
        await then(page)
      }
      await page.waitForTimeout(400)
      return await page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName)
    } finally {
      await page.close()
    }
  }

  test('goes to what is there already, and to what the page shows only later', async () => {
    expect(await focusedAfter(`outcome.hidden = false; focusSoon(() => outcome)`)).toBe('outcome')
    expect(await focusedAfter(`focusSoon(() => outcome); setTimeout(() => { outcome.hidden = false }, 200)`)).toBe('outcome')
    expect(await focusedAfter(`outcome.remove(); focusSoon(() => document.getElementById('outcome')); setTimeout(() => { outcome.hidden = false; document.querySelector('main').append(outcome) }, 200)`)).toBe('outcome')
  }, 60_000)

  test('goes back to a button that is locked for a while longer', async () => {
    expect(await focusedAfter(`save.disabled = true; focusSoon(() => (isFocusLost() ? save : null)); setTimeout(() => { save.disabled = false }, 200)`)).toBe('save')
  }, 60_000)

  test('only when it is lost: a button that is still there keeps it, and one that goes later gives it away', async () => {
    const lost = `outcome.hidden = false; focusSoon(() => (isFocusLost() ? outcome : null));`
    expect(await focusedAfter(lost)).toBe('save')
    expect(await focusedAfter(`${lost} setTimeout(() => save.remove(), 200)`)).toBe('outcome')
  }, 60_000)

  test('a person who goes on is left alone, with a key or a press, and so is a page that moved it itself', async () => {
    const late = `focusSoon(() => outcome); setTimeout(() => { outcome.hidden = false }, 200);`
    expect(await focusedAfter(late, page => page.keyboard.press('Shift+Tab'))).toBe('search')
    expect(await focusedAfter(late, page => page.locator('#search').click())).toBe('search')
    expect(await focusedAfter(`${late} setTimeout(() => document.getElementById('search').focus(), 60)`)).toBe('search')
  }, 60_000)

  test('what got it and is drawn away a moment later gives it to what stands there then, unless the person went on', async () => {
    // the button of the old drawing is still there when the answer comes, and gone with the next one
    const old = `outcome.hidden = false; save.blur(); focusSoon(() => (isFocusLost() ? (document.getElementById('save') ?? outcome) : null)); setTimeout(() => save.remove(), 200);`
    expect(await focusedAfter(old)).toBe('outcome')
    expect(await focusedAfter(old, page => page.keyboard.press('Shift+Tab'))).toBe('search')
    expect(await focusedAfter(old, page => page.mouse.click(300, 400))).toBe('BODY')
    // nor does it come back to what somebody left without a key: another part of the page took it
    expect(await focusedAfter(`${old} setTimeout(() => { document.getElementById('search').focus() }, 100)`)).toBe('search')
  }, 60_000)

  test('gives up when it does not come', async () => {
    expect(await focusedAfter(`focusSoon(() => outcome); const now = performance.now.bind(performance); setTimeout(() => { performance.now = () => now() + 6_000 }, 60); setTimeout(() => { outcome.hidden = false }, 200)`)).toBe('save')
  }, 60_000)

  const locked = (what: 'save' | 'form') => `installFocusAfterLock(); save.blur(); save.focus(); const lock = (is) => { document.getElementById('${what}').disabled = is }; lock(true); setTimeout(() => lock(false), 200);`

  test('a button that is locked while its press is answered has it again afterwards, also when its form was locked', async () => {
    expect(await focusedAfter(`save.disabled = true; setTimeout(() => { save.disabled = false }, 200)`)).toBe('BODY')
    expect(await focusedAfter(locked('save'))).toBe('save')
    expect(await focusedAfter(locked('form'))).toBe('save')
    // locked in both ways: only when it can be pressed again
    expect(await focusedAfter(`${locked('form')} save.disabled = true`)).toBe('BODY')
    // the second time as well
    expect(await focusedAfter(`${locked('save')} setTimeout(() => lock(true), 250); setTimeout(() => lock(false), 320)`)).toBe('save')
  }, 60_000)

  test('not when the person went on meanwhile, or the page put it somewhere else', async () => {
    expect(await focusedAfter(locked('save'), page => page.locator('#search').click())).toBe('search')
    expect(await focusedAfter(locked('save'), page => page.mouse.click(300, 400))).toBe('BODY')
    expect(await focusedAfter(`${locked('save')} setTimeout(() => { outcome.hidden = false; outcome.focus() }, 200)`)).toBe('outcome')
    expect(await focusedAfter(`${locked('save')} setTimeout(() => { outcome.hidden = false; focusSoon(() => outcome) }, 100)`)).toBe('outcome')
  }, 60_000)

  test('what should have it after the answer gets it, although the button had it back first', async () => {
    expect(await focusedAfter(`${locked('save')} setTimeout(() => focusSoon(() => outcome), 100); setTimeout(() => { outcome.hidden = false }, 300)`)).toBe('outcome')
    // and a person who presses another key or place then is still left alone
    expect(await focusedAfter(`${locked('save')} setTimeout(() => focusSoon(() => outcome), 30); setTimeout(() => { outcome.hidden = false }, 300)`, page => page.locator('#search').click())).toBe('search')
  }, 60_000)
})
