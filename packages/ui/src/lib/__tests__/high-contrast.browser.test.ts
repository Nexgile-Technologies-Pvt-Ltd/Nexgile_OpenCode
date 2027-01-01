/**
 * What `lostInHighContrast` (../high-contrast.ts) says of what is chosen in a drawing and of words, in Chromium, with a contrast theme of the system.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { lostInHighContrast } from '../high-contrast'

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
if (typeof browser === 'string') console.warn(`[high-contrast.browser.test] skipped: Chromium is not installed (${browser})`)

describe.skipIf(typeof browser === 'string')('what a contrast theme leaves of a page', () => {
  afterAll(() => (browser as Browser).close())
  const lost = async (body: string): Promise<string[]> => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><main>${body}</main>`)
      return await lostInHighContrast(page, { stops: 0 })
    } finally {
      await page.close()
    }
  }

  test('a box of a drawing has a wide line in the colour of what is chosen: each other one has a line too', async () => {
    const boxes = (line: string) => `<svg width="200" height="60" style="forced-color-adjust: none"><g role="button" aria-current="true" aria-label="Orders"><rect x="5" y="5" width="60" height="40" style="fill: Canvas; ${line}"/></g><g role="button" aria-label="Basket"><rect x="90" y="5" width="60" height="40" style="fill: Canvas; stroke: CanvasText"/></g></svg>`
    expect(await lost(boxes('stroke: Highlight; stroke-width: 3.5'))).toEqual([])
    expect(await lost(boxes('stroke: CanvasText; stroke-width: 3.5'))).toEqual(['does not look chosen: g "Orders" (.) in '])
    expect(await lost(boxes('stroke: Highlight'))).toEqual(['does not look chosen: g "Orders" (.) in '])
    expect(await lost(boxes('fill: Highlight; stroke: CanvasText'))).toEqual([])
  })

  test('words are read, and the clear ones over the picture of a PDF page need not be', async () => {
    const words = (kind: string) => `<div class="${kind}" style="forced-color-adjust: none"><span style="color: transparent">The way of a return</span></div>`
    expect(await lost(words('textLayer'))).toEqual([])
    expect(await lost(words('note'))).toEqual(['words cannot be read (1.0): span "The way of a return" (.) in '])
  })

  test('a button shows it with its area or a line around it', async () => {
    const button = (look: string) => `<button aria-pressed="true" style="${look}">All</button>`
    expect(await lost(button('border: 0; outline: 2px solid Highlight'))).toEqual([])
    expect(await lost(button('forced-color-adjust: none; border: 0; background: Canvas; color: CanvasText'))).toEqual(['does not look chosen: button "All" (.) in '])
  })
})
