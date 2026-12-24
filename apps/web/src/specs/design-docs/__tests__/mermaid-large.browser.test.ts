/**
 * A diagram that is far wider than its place beside the source (a design of ten or more boxes) can be read: **Show
 * large** opens the same drawing in its own size, over the page, in Chromium with the editor's own styles.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const WIDTH = 2_800
const TEXTS = { 'common.close': 'Close', 'specs.designDocs.mermaid.preview': 'Diagram preview', 'specs.designDocs.mermaid.showLarge': 'Show large' }

/** The node view with a drawing of 2,800 by 700 pixels; `window.show(text)` types another source. */
const ENTRY = `
import { MermaidBlockView } from ${JSON.stringify(join(import.meta.dir, '../MermaidNodeView.ts'))}
const texts = ${JSON.stringify(TEXTS)}
const type = {}
const node = (text) => ({ type, attrs: { info: 'mermaid' }, textContent: text })
const render = async () => (code) => {
  if (code.includes('broken')) throw new Error('Parse error')
  return '<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="700" viewBox="0 0 ${WIDTH} 700"><text id="last" x="${WIDTH - 200}" y="600" font-size="16">OmsPortalOrder 下单</text></svg>'
}
window.show = (text) => {
  const view = new MermaidBlockView(node(text), (key) => texts[key] ?? key, render)
  document.querySelector('.spec-editor').replaceChildren(view.dom)
}
`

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
if (typeof browser === 'string') console.warn(`[mermaid-large.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a diagram wider than its place', () => {
  async function open(): Promise<Page> {
    const dir = mkdtempSync(join(tmpdir(), 'mermaid-large-'))
    try {
      writeFileSync(join(dir, 'entry.ts'), ENTRY)
      const built = await Bun.build({ entrypoints: [join(dir, 'entry.ts')], target: 'browser', external: ['@nexgile/ui/*'] })
      const page = await (browser as Browser).newPage({ viewport: { width: 1_360, height: 800 } })
      const css = readFileSync(join(import.meta.dir, '../../editor/editor.css'), 'utf8')
      await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><div class="spec-editor" style="width:710px"></div></body></html>`)
      await page.addScriptTag({ content: await built.outputs[0]!.text(), type: 'module' })
      await page.waitForFunction('typeof window.show === "function"')
      return page
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const width = (page: Page, selector: string) => page.locator(selector).evaluate(svg => Math.round(svg.getBoundingClientRect().width))

  test('Show large opens the drawing in its own size; what does not fit is scrolled to; Escape gives the focus back', async () => {
    const page = await open()
    try {
      await page.evaluate('window.show("flowchart LR\\n A --> B")')
      const large = page.getByRole('button', { name: 'Show large' })
      await large.waitFor()
      expect(await width(page, '.spec-mermaid-drawing svg')).toBeLessThan(400)

      await large.click()
      const dialog = page.getByRole('dialog', { name: 'Diagram preview' })
      await dialog.waitFor()
      expect(await width(page, 'dialog svg')).toBe(WIDTH)
      const box = (await dialog.boundingBox())!
      expect(box.width).toBeLessThanOrEqual(1_360)
      await dialog.locator('text#last').scrollIntoViewIfNeeded()
      const word = (await dialog.locator('text#last').boundingBox())!
      expect(word.x).toBeGreaterThanOrEqual(box.x)
      expect(word.x).toBeLessThan(box.x + box.width)

      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      expect(await page.evaluate(() => document.activeElement!.textContent)).toBe('Show large')
      await large.click()
      await dialog.getByRole('button', { name: 'Close' }).click()
      await dialog.waitFor({ state: 'detached' })
    } finally {
      await page.close()
    }
  }, 60_000)

  test('without a drawing there is nothing to show large', async () => {
    const page = await open()
    try {
      await page.evaluate('window.show("flowchart LR\\n broken")')
      await page.locator('[data-mermaid-state="error"]').waitFor()
      expect(await page.getByRole('button', { name: 'Show large' }).count()).toBe(0)
    } finally {
      await page.close()
    }
  }, 60_000)
})
