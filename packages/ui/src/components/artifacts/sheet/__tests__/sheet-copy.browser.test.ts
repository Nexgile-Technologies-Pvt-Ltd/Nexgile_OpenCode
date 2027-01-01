/**
 * Cells that somebody copies or cuts in a sheet and pastes again are the same cells (#2215): with their formulas, currencies and texts such as `007`.
 * Another program still gets the text, and what comes from another program is read as typed. In Chromium, with its real clipboard.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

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
if (typeof browser === 'string') console.warn(`[sheet-copy.browser.test] skipped: Chromium is not installed (${browser})`)
const outDir = mkdtempSync(join(tmpdir(), 'ui-sheet-'))
let server: ReturnType<typeof Bun.serve> | undefined

beforeAll(async () => {
  if (typeof browser === 'string') return
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/sheet-entry.tsx')], outdir: outDir, define: { 'process.env.NODE_ENV': '"production"' } })
  if (!built.success) throw new Error(built.logs.join('\n'))
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: ({ url }) => {
      const { pathname } = new URL(url)
      return pathname === '/' ? new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/sheet-entry.js"></script></body></html>', { headers: { 'content-type': 'text/html' } }) : new Response(Bun.file(join(outDir, pathname)))
    },
  })
}, 120_000)
afterAll(async () => {
  void server?.stop(true)
  rmSync(outDir, { recursive: true, force: true })
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

async function inPage(run: (page: Page, sheet: (label: string) => { cells(): Promise<Record<string, unknown>>; go(keys: string): Promise<void> }) => Promise<void>): Promise<void> {
  const page = await (browser as Browser).newPage()
  page.setDefaultTimeout(8_000)
  try {
    await page.goto(String(server!.url))
    await run(page, (label) => ({
      cells: async () => JSON.parse((await page.locator(`[data-sheet="${label}"]`).getAttribute('data-content'))!),
      // from the first cell on
      go: async (keys) => {
        await page.getByRole('grid', { name: label }).focus()
        for (const key of ['ControlOrMeta+Home', ...keys.split(' ')]) await page.keyboard.press(key)
      },
    }))
  } finally {
    await page.close()
  }
}
const EURO = { fmt: 'currency', cur: 'EUR' }
const FIRST = { A1: { v: '007' }, B1: { v: 12.5, ...EURO }, C1: { f: 'B1*2', ...EURO }, D1: { f: 'C1+1' } }
const THREE = 'Shift+ArrowRight Shift+ArrowRight'

test.skipIf(typeof browser === 'string')('copied cells keep their formulas, their currency and a text that looks like a number, also in another sheet', () => inPage(async (page, sheet) => {
  await sheet('Costs').go(`${THREE} ControlOrMeta+c ArrowDown Home ControlOrMeta+v`)
  expect(await sheet('Costs').cells()).toEqual({ ...FIRST, A2: FIRST.A1, B2: FIRST.B1, C2: { f: 'B2*2', ...EURO } })
  await sheet('Other').go('ArrowDown ControlOrMeta+v')
  expect(await sheet('Other').cells()).toEqual({ A2: FIRST.A1, B2: FIRST.B1, C2: { f: 'B2*2', ...EURO } })
  // another program gets what the cells show
  await page.getByLabel('Beside').focus()
  await page.keyboard.press('ControlOrMeta+v')
  expect(await page.getByLabel('Beside').inputValue()).toBe('007\t12.5\t25')
  // and something else on the clipboard is read as somebody types it
  await page.getByLabel('Beside').fill('008\t=1+1')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('ControlOrMeta+c')
  await sheet('Other').go('ControlOrMeta+v')
  expect(await sheet('Other').cells()).toMatchObject({ A1: { v: 8 }, B1: { f: '1+1' } })
}), 30_000)

test.skipIf(typeof browser === 'string')('cut cells move, and the formulas find them where they are now', () => inPage(async (_page, sheet) => {
  await sheet('Costs').go(`${THREE} ControlOrMeta+x`)
  expect(await sheet('Costs').cells()).toEqual({ D1: FIRST.D1 })
  await sheet('Costs').go('ArrowDown ArrowDown ControlOrMeta+v')
  expect(await sheet('Costs').cells()).toEqual({ A3: FIRST.A1, B3: FIRST.B1, C3: { f: 'B3*2', ...EURO }, D1: { f: 'C3+1' } })
  // once more it is a copy of them
  await sheet('Costs').go('ArrowDown ArrowDown ArrowDown ArrowDown ControlOrMeta+v')
  expect(await sheet('Costs').cells()).toMatchObject({ C3: { f: 'B3*2' }, C5: { f: 'B5*2' }, D1: { f: 'C3+1' } })
}), 30_000)
