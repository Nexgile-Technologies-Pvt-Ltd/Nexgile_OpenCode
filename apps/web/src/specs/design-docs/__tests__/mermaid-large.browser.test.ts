/**
 * A diagram that is far wider than its place beside the source (a design of ten or more boxes) can be read: **Show
 * large** opens the same drawing in its own size, over the page, in Chromium with the editor's own styles. And a diagram
 * whose code did not arrive says so, and is drawn after the next change.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const WIDTH = 2_800
const TEXTS = { 'common.close': 'Close', 'specs.designDocs.mermaid.errorUnknown': 'This diagram could not be drawn.', 'specs.designDocs.mermaid.preview': 'Diagram preview', 'specs.designDocs.mermaid.showLarge': 'Show large', 'specs.designDocs.mermaid.showCode': 'Show code', 'specs.designDocs.mermaid.hideCode': 'Hide code' }

/** The node view with a drawing of 2,800 by 700 pixels; `window.show(text)` shows another source, `window.type(text)` changes it, and `window.missing` is how often the code does not arrive. */
const ENTRY = `
import { MermaidBlockView } from ${JSON.stringify(join(import.meta.dir, '../MermaidNodeView.ts'))}
import { createDiagramDrawer } from ${JSON.stringify(join(import.meta.dir, '../diagram-drawer.ts'))}
import { previewOf } from ${JSON.stringify(join(import.meta.dir, '../mermaid-preview.ts'))}
const texts = ${JSON.stringify(TEXTS)}
const type = {}
const node = (text) => ({ type, attrs: { info: 'mermaid' }, textContent: text })
window.missing = 0
window.asked = 0
window.unhandled = []
window.addEventListener('unhandledrejection', (event) => window.unhandled.push(String(event.reason)))
const start = () => {
  window.asked++
  const worker = { postMessage: ({ id, source }) => setTimeout(() => worker.onmessage?.({ data: { id, preview: previewOf(source, draw) } })), terminate() {} }
  setTimeout(window.missing-- > 0 ? () => worker.onerror(new Event('error')) : () => worker.onmessage({ data: { isReady: true } }))
  return worker
}
const drawer = createDiagramDrawer({ start, loadCleaning: async () => (svg) => svg })
const draw = (code) => {
  if (code.includes('broken')) throw new Error('Parse error')
  return '<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="700" viewBox="0 0 ${WIDTH} 700"><text id="last" x="${WIDTH - 200}" y="600" font-size="16">OmsPortalOrder 下单</text></svg>'
}
window.show = (text) => {
  const view = new MermaidBlockView(node(text), (key) => texts[key] ?? key, drawer)
  document.querySelector('.spec-editor').replaceChildren(view.dom)
  window.type = (changed) => view.update(node(changed))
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
      const css = ['../../editor/editor.css', '../diagram.css'].map((file) => readFileSync(join(import.meta.dir, file), 'utf8')).join('\n')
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
      // the drawing has the whole line of 710 px; with its code beside it, half of it
      const alone = await width(page, '.spec-mermaid-drawing svg')
      expect(alone).toBeGreaterThan(600)
      expect(alone).toBeLessThanOrEqual(710)
      await page.getByRole('button', { name: 'Show code' }).click()
      expect(await width(page, '.spec-mermaid-drawing svg')).toBeLessThan(400)
      await page.getByRole('button', { name: 'Hide code' }).click()
      expect(await width(page, '.spec-mermaid-drawing svg')).toBe(alone)

      await large.click()
      const dialog = page.getByRole('dialog', { name: 'Diagram preview' })
      await dialog.waitFor()
      expect(await width(page, 'dialog svg')).toBe(WIDTH)
      const box = (await dialog.boundingBox())!
      expect(box.width).toBeLessThanOrEqual(1_360)
      await dialog.getByText('OmsPortalOrder').scrollIntoViewIfNeeded()
      const word = (await dialog.getByText('OmsPortalOrder').boundingBox())!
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

  test('a double press copies once, also when the text was copied before its second half came; the next press copies again', async () => {
    const page = await open()
    try {
      await page.evaluate(`window.copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => void window.copied.push(text) } })`)
      await page.evaluate('window.show("flowchart LR\\n A --> B")')
      await page.getByRole('button', { name: 'Show large' }).click()
      const box = (await page.locator('[data-diagram-action="copy"]').boundingBox())!
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await page.getByRole('status').getByText('specs.designDocs.mermaid.copied').waitFor()
      const copied = () => page.evaluate<number>('window.copied.length')
      expect(await copied()).toBe(1)
      await page.mouse.down({ clickCount: 2 })
      await page.mouse.up({ clickCount: 2 })
      expect(await copied()).toBe(1)
      await page.mouse.down()
      await page.mouse.up()
      expect(await copied()).toBe(2)
      await page.locator('[data-diagram-action="copy"]').press('Enter')
      expect(await copied()).toBe(3)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('without a drawing there is nothing to show large; while a mistake is typed the last drawing stays', async () => {
    const page = await open()
    try {
      await page.evaluate('window.show("flowchart LR\\n broken")')
      await page.locator('[data-mermaid-state="error"]').waitFor()
      expect(await page.getByRole('button', { name: 'Show large' }).count()).toBe(0)
      await page.evaluate('window.type("flowchart LR\\n A --> B")')
      await page.locator('[data-mermaid-state="drawn"]').waitFor()
      await page.evaluate('window.type("flowchart LR\\n A --> broken")')
      await page.locator('[data-mermaid-state="error"]').waitFor()
      expect(await page.locator('.spec-mermaid-drawing svg').count()).toBe(1)
      expect(await page.locator('figcaption').textContent()).toBe('specs.designDocs.mermaid.error')
      await page.evaluate('window.type("gantt\\n title Plan")')
      await page.locator('[data-mermaid-state="notDrawn"]').waitFor()
      expect(await page.locator('.spec-mermaid-drawing svg').count()).toBe(0)
      expect(await page.getByRole('button', { name: 'Show large' }).count()).toBe(0)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('when the code that draws does not arrive, the block says so, and the next change asks for it again', async () => {
    const page = await open()
    try {
      await page.evaluate('window.missing = 1; window.show("flowchart LR\\n A --> B")')
      await page.locator('[data-mermaid-state="error"]').waitFor()
      expect(await page.locator('figcaption').textContent()).toBe('This diagram could not be drawn.')
      expect(await page.locator('.spec-mermaid-source').isVisible()).toBe(true)

      await page.evaluate('window.type("flowchart LR\\n A --> C")')
      await page.locator('[data-mermaid-state="drawn"]').waitFor()
      expect(await page.locator('figcaption').textContent()).toBe('')
      await page.evaluate('window.show("flowchart LR\\n B --> C")')
      await page.locator('[data-mermaid-state="drawn"]').waitFor()
      expect(await page.evaluate<unknown>('[window.asked, window.unhandled]')).toEqual([2, []])
    } finally {
      await page.close()
    }
  }, 60_000)
})
