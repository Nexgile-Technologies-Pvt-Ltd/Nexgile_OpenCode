/**
 * The browser's own search finds what a part of the page has not drawn yet (`page-search.ts`, #2215): it draws all of itself when the keys of
 * the search are pressed, before the browser begins to look. In Chromium, whose search is asked by `window.find`.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { isPageSearch } from '../page-search'

const keys = (over: Partial<KeyboardEvent>) => ({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over })

test('the keys of the search, on each keyboard', () => {
  for (const one of [
    { key: 'f', code: 'KeyF', ctrlKey: true }, { key: 'F', code: 'KeyF', ctrlKey: true }, { key: 'f', metaKey: true }, { key: 'g', ctrlKey: true },
    { key: 'G', code: 'KeyG', metaKey: true, shiftKey: true }, { key: 'F3' }, { key: 'F3', shiftKey: true },
    // Russian, Greek, and French by the letter
    { key: 'а', code: 'KeyF', ctrlKey: true }, { key: 'φ', code: 'KeyF', ctrlKey: true }, { key: 'f', code: 'KeyF', ctrlKey: true },
  ]) expect(isPageSearch(keys(one)), JSON.stringify(one)).toBe(true)
  for (const one of [
    { key: 'f', code: 'KeyF' }, { key: 'F', code: 'KeyF', shiftKey: true }, { key: 'f', code: 'KeyF', ctrlKey: true, altKey: true }, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true },
    { key: 'f', ctrlKey: true, metaKey: true }, { key: 'p', code: 'KeyP', ctrlKey: true }, { key: 'u', code: 'KeyF', ctrlKey: true }, { key: 'F4' },
  ]) expect(isPageSearch(keys(one)), JSON.stringify(one)).toBe(false)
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
if (typeof browser === 'string') console.warn(`[page-search.browser.test] skipped: Chromium is not installed (${browser})`)

describe.skipIf(typeof browser === 'string')("the browser's own search", () => {
  const outDir = mkdtempSync(join(tmpdir(), 'ui-page-search-'))
  let server: ReturnType<typeof Bun.serve> | undefined

  beforeAll(async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/page-search-entry.tsx')], outdir: outDir, splitting: true, define: { 'process.env.NODE_ENV': '"production"' } })
    if (!built.success) throw new Error(built.logs.join('\n'))
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: ({ url }) => {
        const { pathname } = new URL(url)
        return pathname === '/'
          ? new Response('<!doctype html><html><head><link rel="stylesheet" href="/page-search-entry.css"><style>.relative{position:relative}.absolute{position:absolute}.overflow-auto{overflow:auto}</style></head><body><div id="root"></div><script type="module" src="/page-search-entry.js"></script></body></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
          : new Response(Bun.file(join(outDir, pathname)))
      },
    })
  }, 120_000)
  afterAll(async () => {
    void server?.stop(true)
    rmSync(outDir, { recursive: true, force: true })
    await Promise.race([(browser as Browser).close().catch(() => {}), Bun.sleep(15_000)])
  })

  async function inPage(run: (page: Page, finds: (words: string) => Promise<boolean>) => Promise<void>, search = ''): Promise<void> {
    const page = await (browser as Browser).newPage()
    page.setDefaultTimeout(8_000)
    try {
      await page.goto(String(server!.url) + search)
      await (search ? page.getByText('Bulb 1', { exact: true }) : page.getByRole('grid', { name: 'Lamps' })).waitFor()
      await run(page, (words) => page.evaluate((text) => {
        getSelection()!.removeAllRanges()
        return (window as unknown as { find(text: string): boolean }).find(text)
      }, words))
    } finally {
      await page.close()
    }
  }

  const LAST = ['The words of eight', '// the lamp number 5999', 'Shade 2000', 'Page 300 of the manual']

  test('finds the last line of a long file and of a long table, and parts in one another', () => inPage(async (page, finds) => {
    for (const words of LAST) expect(await finds(words), words).toBe(false)
    await page.keyboard.press('Control+f')
    for (const words of LAST) expect(await finds(words), words).toBe(true)
  }), 30_000)

  test('of a long PDF only the words come, and the pictures of the pages that are in view', () => inPage(async (page, finds) => {
    const pictures = page.locator('[data-pdf-page] canvas')
    const before = await pictures.count()
    await page.keyboard.press('Control+f')
    expect(await finds(LAST[3]!)).toBe(true)
    expect(await pictures.count()).toBe(before)
    await page.locator('[data-pdf-page="300"]').scrollIntoViewIfNeeded()
    await page.locator('[data-pdf-page="300"] canvas').waitFor({ state: 'attached' })
    expect(await pictures.count()).toBeLessThan(10)
  }), 30_000)

  test('a key that is no search, and one that the page takes for itself, draw nothing', () => inPage(async (page, finds) => {
    await page.keyboard.press('f')
    await page.keyboard.press('Control+b')
    await page.getByLabel('Own search').press('Control+f')
    for (const words of LAST) expect(await finds(words), words).toBe(false)
  }), 30_000)

  test('a part that comes again after the search waits for the next one', () => inPage(async (page, finds) => {
    await page.keyboard.press('F3')
    expect(await finds(LAST[0]!)).toBe(true)
    const button = page.getByRole('button', { name: 'In and out' })
    await button.click()
    await button.click()
    expect(await finds(LAST[0]!)).toBe(false)
    await page.keyboard.press('Control+g')
    expect(await finds(LAST[0]!)).toBe(true)
  }), 30_000)

  test('what was found stays found while the page scrolls to it: the same text, now with its empty cells', () => inPage(async (page, finds) => {
    await page.keyboard.press('Control+f')
    await page.evaluate(() => { (window as unknown as { cell: Node }).cell = document.querySelector('[data-cell="A1500"]')!.firstChild! })
    expect(await page.locator('[data-cell="B1500"]').count()).toBe(0)
    expect(await finds('Shade 1500')).toBe(true)
    await page.locator('[data-cell="A1500"]').scrollIntoViewIfNeeded()
    await page.locator('[data-cell="B1500"]').waitFor({ state: 'attached' })
    expect(await page.evaluate(() => (window as unknown as { cell: Node }).cell.isConnected)).toBe(true)
  }), 30_000)

  for (const [where, search] of [['the page', '?more'], ['a part of the page that scrolls', '?more=box']] as const)
    test(`a list with "Show more" shows all of its lines, and what the person reads below it stays where it is, in ${where}`, () => inPage(async (page, finds) => {
      // Safari does not hold the place by itself
      await page.addStyleTag({ content: '* { overflow-anchor: none }' })
      const below = page.locator('[data-below]')
      await below.evaluate((one) => one.scrollIntoView({ block: 'center' }))
      const at = async () => Math.round((await below.boundingBox())!.y)
      const before = await at()
      expect(await page.getByRole('listitem').count()).toBe(20)
      await page.keyboard.press('Control+f')
      expect(await page.getByRole('listitem').count()).toBe(400)
      expect(await page.getByRole('button', { name: 'Show more' }).count()).toBe(0)
      expect(await at()).toBe(before)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      expect(await at()).toBe(before)
      expect(await finds('Bulb 399')).toBe(true)
    }, search), 30_000)
})
