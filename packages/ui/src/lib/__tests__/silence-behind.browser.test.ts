/**
 * What is silent on a page after a dialog or a menu was open over it (silence-behind.ts), in Chromium. That a screen reader says it only once, a
 * test with Orca listens to (apps/web/e2e/by-ear).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const HELPER = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '../silence-behind.ts'), 'utf8')).replace(/^export /gm, '')

const PAGE = `<!doctype html><html><body>
<main id="main"><p id="error" role="alert">It did not work.</p><p id="none" role="alert"></p><p id="now" role="alert" aria-live="polite">Two open.</p>
  <p id="count" role="status">7 entries</p><div id="talk" aria-live="polite"><p>Good morning.</p></div><p id="own" role="status" aria-live="off">Saved.</p><p id="plain">Words.</p></main>
<div id="layer"><p id="in-layer" role="alert">Too long.</p></div><dialog id="dialog"><p id="in-dialog" role="alert">Too short.</p></dialog>
<script>${HELPER}
  const by = (id) => document.getElementById(id)
  const end = silenceBehind()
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
if (typeof browser === 'string') console.warn(`[silence-behind.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('what a dialog leaves silent', () => {
  /** Runs pieces of code, each in a task of its own. The `aria-live` of every place then, and which of them are marked. */
  async function after(...steps: string[]): Promise<{ live: Record<string, string | null>; marked: string[] }> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      for (const step of steps) await page.evaluate(step)
      return await page.evaluate(() => ({
        live: Object.fromEntries([...document.querySelectorAll('[role], [aria-live]')].map((one) => [one.id, one.getAttribute('aria-live')])),
        marked: [...document.querySelectorAll('[data-behind]')].map((one) => one.id),
      }))
    } finally {
      await page.close()
    }
  }
  const AS_IT_WAS = { error: null, none: null, now: 'polite', count: null, talk: 'polite', own: 'off', 'in-layer': null, 'in-dialog': null }
  const SILENT = { ...AS_IT_WAS, error: 'off', now: 'off', count: 'off', talk: 'off' }
  const hide = `by('main').setAttribute('aria-hidden', 'true')`
  const back = `by('main').removeAttribute('aria-hidden')`

  test('what has words is silent behind each kind of dialog, and stays so after it. What is in the dialog is not', async () => {
    expect((await after()).live).toEqual(AS_IT_WAS)
    for (const steps of [[hide, back], [`by('main').inert = true`, `by('main').inert = false`]]) {
      expect((await after(steps[0]!)).live).toEqual(SILENT)
      expect(await after(...steps)).toEqual({ live: SILENT, marked: ['error', 'now', 'count', 'talk'] })
    }
    // This one is over everything else
    expect((await after(`by('dialog').showModal()`, `by('dialog').close()`)).live).toEqual({ ...SILENT, 'in-layer': 'off' })
    expect((await after(`by('dialog').show()`)).live).toEqual(AS_IT_WAS)
    // An error that is hidden itself, and a dialog over a dialog
    expect((await after(`by('error').setAttribute('aria-hidden', 'true')`)).live).toEqual({ ...AS_IT_WAS, error: 'off' })
    expect((await after(hide, `by('layer').setAttribute('aria-hidden', 'true')`)).live).toEqual({ ...SILENT, 'in-layer': 'off' })
  }, 60_000)

  test('other words are read out: after the dialog, while it is open, and a second time', async () => {
    const other = `by('error').textContent = 'It did not work again.'`
    expect(await after(hide, back, other)).toEqual({ live: { ...SILENT, error: null }, marked: ['now', 'count', 'talk'] })
    expect((await after(hide, other, back)).live).toEqual({ ...SILENT, error: null })
    expect((await after(hide, back, other, hide, back)).live).toEqual(SILENT)
    expect((await after(hide, back, other, hide, back, `by('error').firstChild.data = 'Nor now.'`)).live).toEqual({ ...SILENT, error: null })
    // What had a value of its own has it again
    expect((await after(hide, back, `by('talk').append('How are you?')`, `by('now').textContent = ''`)).live).toEqual({ ...SILENT, talk: 'polite', now: 'polite' })
  }, 60_000)

  test('nothing is left of it at the end', async () => {
    expect(await after(hide, back, 'end()')).toEqual({ live: AS_IT_WAS, marked: [] })
    expect((await after('end()', hide)).live).toEqual(AS_IT_WAS)
  }, 60_000)
})
