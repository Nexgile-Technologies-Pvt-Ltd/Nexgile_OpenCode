/**
 * The fields that this package draws itself, and those of the small windows that have colours of their own (the browser extension, the add-in for
 * Office), in Chromium, in light and in dark: the edge, the signs on the buttons and the line of the focus have 3 to 1 (WCAG 1.4.11, #2497). The
 * parts are the real ones (fixtures/fields-entry.tsx) with the real styles.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { compile } from 'tailwindcss'
import { palePartsOf } from '../../lib/pale-parts'

const SRC = join(import.meta.dir, '../..')
const WINDOWS = join(SRC, '../../../apps/electron/resources')
const read = (file: string) => readFileSync(join(SRC, file), 'utf8')
/** What Tailwind puts before every page: a button without the look of the browser. */
const BEFORE = readFileSync(Bun.resolveSync('tailwindcss/preflight.css', import.meta.dir), 'utf8')
const DRAWN = ['artifacts/sheet/SheetGrid', 'chat/UserMessageBubble', 'chat/turn/TurnIconButton', 'markdown/TiptapCodeBlockView', 'overlay/TurnReviewView', 'ui/BrowserControls', 'ui/FilterableSelectPopover', 'ui/Island', 'ui/IslandFollowUpContentView', 'ui/SimpleDropdown']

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
if (typeof browser === 'string') console.warn(`[own-fields.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

/** One that is fine in light and one in dark, the middle of grey, and a loud one. */
const COLORS = ['#ffffff', '#0f172a', '#777777', '#ffd400', '#1f6feb', 'rgb(200, 30, 90)']

describe.skipIf(typeof browser === 'string').each(['light', 'dark'] as const)('the fields that do not come from the app, in %s', (theme) => {
  const outDir = mkdtempSync(join(tmpdir(), 'ui-fields-'))
  let server: ReturnType<typeof Bun.serve>
  let styles = ''

  beforeAll(async () => {
    const child = Bun.spawn([process.execPath, 'run', join(import.meta.dir, 'fixtures/build-fields.ts'), outDir], { stderr: 'pipe' })
    const [code, said] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(said)
    const names = DRAWN.flatMap((file) => read(`components/${file}.tsx`).split(/[\s'"`]+/))
    styles = (await compile(`@layer theme, base, components, utilities; @layer base { ${BEFORE} } ${read('styles/tokens.css')} ${read('styles/base.css')} @tailwind utilities;`)).build(names)
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: ({ url }) => {
        const { pathname } = new URL(url)
        return pathname === '/' ? new Response(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} #root { padding: 60px }</style></head><body class="bg-background"><div id="root"></div><script type="module" src="/fields-entry.js"></script></body></html>`, { headers: { 'content-type': 'text/html' } }) : new Response(Bun.file(join(outDir, pathname)))
      },
    })
  }, 120_000)
  afterAll(() => {
    void server?.stop(true)
    rmSync(outDir, { recursive: true, force: true })
  })

  async function inPage(run: (page: Page) => Promise<void>): Promise<void> {
    const page = await (browser as Browser).newPage({ colorScheme: theme })
    page.setDefaultTimeout(8_000)
    try {
      await run(page)
    } finally {
      await page.close()
    }
  }
  const part = (name: string, open: (page: Page) => Promise<unknown>) => inPage(async (page) => {
    await page.goto(`${server.url}#${new URLSearchParams({ part: name, theme })}`)
    await open(page)
    expect(await palePartsOf(page, { stops: 8 })).toEqual([])
  })

  test('the address in the bar of the browser', () => part('bar', (page) => page.getByRole('textbox').waitFor()), 30_000)
  test.each(COLORS)('the address in a bar with the colour %s of its website', (color) => inPage(async (page) => {
    await page.goto(`${server.url}#${new URLSearchParams({ part: 'bar', color })}`)
    await page.locator('[data-themed]').waitFor()
    expect(await palePartsOf(page, { stops: 4 })).toEqual([])
  }), 30_000)
  test('the search in a list to choose from, and its entries', () => part('choice', async (page) => {
    await page.waitForFunction(() => document.activeElement?.matches('input'))
    // from before the field, so that it is looked at too
    await page.locator('button', { hasText: 'Label' }).focus()
  }), 30_000)
  test('a message that is written again', () => part('message', async (page) => {
    await page.getByTestId('chat-message-edit').click()
    await page.getByTestId('chat-edit-input').waitFor()
  }), 30_000)
  test('a question about a change', () => part('review', async (page) => {
    await page.getByRole('button', { name: 'turnReview.askAboutChangeAt' }).click()
    await page.getByRole('textbox').waitFor()
  }), 30_000)
  test('a cell of a sheet', () => part('sheet', async (page) => {
    await page.getByRole('gridcell').first().dblclick()
    await page.locator('[data-sheet-cell-editor]').waitFor()
  }), 30_000)
  test('a note beside an answer', () => part('note', (page) => page.getByRole('textbox').waitFor()), 30_000)

  test('a formula and a comment in the editor', () => inPage(async (page) => {
    await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} ${read('components/markdown/tiptap-editor.css')}</style></head><body class="bg-background">
      <input class="tiptap-bubble-math-input" aria-label="Formula"><div class="tiptap-bubble-textarea-shell"><textarea class="tiptap-bubble-textarea" aria-label="Code of a formula"></textarea></div></body></html>`)
    expect(await palePartsOf(page, { stops: 2 })).toEqual([])
  }), 30_000)

  test('the small window of the browser extension', () => inPage(async (page) => {
    await page.setContent(readFileSync(join(WINDOWS, 'chrome-extension/popup.html'), 'utf8').replace(/<script.*<\/script>/, ''))
    expect(await palePartsOf(page, { stops: 3 })).toEqual([])
  }), 30_000)

  test('the pane of the add-in for Office', () => inPage(async (page) => {
    const html = readFileSync(join(WINDOWS, 'office-addin/taskpane.html'), 'utf8').replace(/<script.*<\/script>/g, '').replaceAll(' hidden>', '>')
    await page.setContent(html.replace(/<link[^>]*>/, `<style>${readFileSync(join(WINDOWS, 'office-addin/taskpane.css'), 'utf8')}</style>`))
    expect(await page.locator('input, textarea').count()).toBe(2)
    expect(await palePartsOf(page, { stops: 6 })).toEqual([])
  }), 30_000)
})
