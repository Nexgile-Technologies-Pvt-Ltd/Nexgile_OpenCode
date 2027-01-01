/**
 * A list to choose from whose chosen name is longer than its field (select.css), where the browser draws the list by our rules: one line high,
 * the field shows three dots and its arrow; free to grow, it shows the whole name. Nothing of the name stands outside the border.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

/** The closed field, and the open list, which comes behind it. */
const RULES = ['select.css', 'select-list.css'].map((name) => readFileSync(join(import.meta.dir, '..', name), 'utf8')).join('\n')
/** On the pages of Specs a finger gets 44 pixels, whatever height the field says itself. */
const THUMB = readFileSync(join(import.meta.dir, '../../specs/components/thumb.css'), 'utf8')
const LONG = 'Send a reminder when a delivery is late and the parcel has not left'

/** What Tailwind makes of the names of the classes. */
const CLASSES = `
  .h-7 { height: 28px } .h-8 { height: 32px } .h-9 { height: 36px } .h-10 { height: 40px } .h-11 { height: 44px } .h-auto { height: auto }
  .min-h-8 { min-height: 32px } .min-h-9 { min-height: 36px } .min-h-11 { min-height: 44px }
  .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
  @media (width < 40rem) { .max-sm\\:h-11 { height: 44px } }
  @media (pointer: coarse) { .pointer-coarse\\:h-11 { height: 44px } .pointer-coarse\\:min-h-11 { min-height: 44px } }`

const html = (body: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>${CLASSES}
  :root { --text-tertiary: #777; --focus-ring: teal } body { margin: 20px; font: 12px/16px sans-serif; background: #fff }
  select { box-sizing: border-box; border: 1px solid #999; border-radius: 6px; padding: 0 8px; font: inherit; background: #fff }
</style><style>${RULES}</style><style>${THUMB}</style></head><body><div data-shell-frame>${body}</div></body></html>`
const field = (classes: string, name: string, style = '', isCell = false) => `<select class="${classes}" style="${style}"${isCell ? ' data-cell-edit tabindex="-1"' : ''}><option>${name}</option></select>`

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
if (typeof browser === 'string') console.warn(`[select.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('a name that is longer than its field', () => {
  async function on<T>(options: { width?: number; isPhone?: boolean }, run: (page: Page) => Promise<T>): Promise<T> {
    const context = await (browser as Browser).newContext({ viewport: { width: options.width ?? 1280, height: 400 }, isMobile: options.isPhone, hasTouch: options.isPhone })
    try {
      return await run(await context.newPage())
    } finally {
      await context.close()
    }
  }

  /** The field with this name: its height, and pictures of what is above it, below it, and where its arrow is. */
  async function drawn(page: Page, classes: string, name: string, around = '', isCell = false) {
    await page.setContent(html(`<div class="${around}" style="display: flex; margin-top: 30px">${field(classes, name, 'width: 180px', isCell)}</div>`))
    const { x, y, width, height } = (await page.locator('select').boundingBox())!
    const picture = async (clip: { x: number; y: number; width: number; height: number }) => (await page.screenshot({ clip })).toString('base64')
    return {
      height: Math.round(height),
      around: [await picture({ x: x - 10, y: y - 25, width: width + 20, height: 25 }), await picture({ x: x - 10, y: y + height, width: width + 20, height: 25 }), await picture({ x: x + width, y, width: 40, height })],
      arrow: await picture({ x: x + width - 25, y, width: 25, height }),
      line: await page.locator('select').evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight) - el.clientHeight),
    }
  }

  const heights: [string, number, { width?: number; isPhone?: boolean }?][] = [
    ['h-7', 28], ['h-8', 32], ['h-9', 36], ['h-10', 40], ['h-11', 44], ['min-h-11 truncate', 44], ['h-7 truncate', 28], ['h-8 min-h-11', 44],
    ['h-9 pointer-coarse:h-11', 36], ['h-9 pointer-coarse:h-11', 44, { width: 390, isPhone: true }], ['h-8 pointer-coarse:min-h-11', 44, { width: 390, isPhone: true }],
    ['h-8 max-sm:h-11', 32], ['h-8 max-sm:h-11', 44, { width: 390 }],
  ]
  for (const [classes, high, where = {}] of heights) {
    test(`${classes}, ${where.width ?? 1280} px${where.isPhone ? ', with a finger' : ''}: nothing outside the border, the arrow where it is for a short name`, async () => {
      const [long, short] = await on(where, async (page) => [await drawn(page, classes, LONG), await drawn(page, classes, 'Late')] as const)
      expect([long.height, short.height, long.line]).toEqual([high, high, 0])
      expect(long.around).toEqual(short.around)
      expect(long.arrow).toBe(short.arrow)
    }, 20_000)
  }

  for (const [classes, isCell] of [['h-8', false], ['h-9', false], ['min-h-9 truncate', false], ['h-10', false], ['h-11', false], ['h-8', true]] as const) {
    test(`${classes}${isCell ? ' in a cell of a table' : ''} on a page of Specs, with a finger: 44 pixels high with the name in the middle, and nothing of a second line`, async () => {
      const at = (isPhone: boolean) => on({ width: 390, isPhone }, async (page) => [await drawn(page, classes, LONG, 'specs-thumb', isCell), await drawn(page, classes, 'Late', 'specs-thumb', isCell)] as const)
      const [long, short] = await at(true)
      expect([long.height, short.height, long.line, short.line]).toEqual([44, 44, 0, 0])
      expect(long.arrow).toBe(short.arrow)
      expect((await at(false))[0].line).toBe(0)
    }, 20_000)
  }

  test('a field that may grow does so, and shows the whole name', async () => {
    const [long, short] = await on({}, async (page) => [await drawn(page, 'min-h-11', LONG), await drawn(page, 'min-h-11', 'Late')] as const)
    expect(short.height).toBe(44)
    expect(long.height).toBeGreaterThan(44)
    expect(long.around.slice(0, 2)).toEqual(short.around.slice(0, 2))
  }, 20_000)

  test('beside a long title in a full row the field stays as wide as its word, and in a sentence it stands on the line of its words', async () => {
    const { alone, inRow, off } = await on({ width: 340 }, async (page) => {
      await page.setContent(html(`<p style="display: flex"><span class="truncate" style="min-width: 0">${LONG} ${LONG}</span>${field('h-9', 'Late')}</p><p>In a line <b id="b">x</b> ${field('h-9', 'Late')}</p>`))
      return page.evaluate(() => {
        const [inRow, alone] = [...document.querySelectorAll('select')].map((el) => el.getBoundingClientRect()) as [DOMRect, DOMRect]
        const text = document.getElementById('b')!.getBoundingClientRect()
        return { alone: alone.width, inRow: inRow.width, off: Math.abs((alone.top + alone.bottom) / 2 - (text.top + text.bottom) / 2) }
      })
    })
    expect(inRow).toBeCloseTo(alone, 0)
    expect(off).toBeLessThanOrEqual(2)
  }, 20_000)
})
