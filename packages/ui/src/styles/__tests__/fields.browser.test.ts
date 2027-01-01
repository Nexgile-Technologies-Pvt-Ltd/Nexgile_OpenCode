/**
 * The edge of a field and the line of the focus (`.field-surface` and a field that names no colour in base.css, `ring-accent` in tokens.css), in Chromium, in light and in dark and on each
 * ground of the app: what has no words needs 3 to 1 (WCAG 1.4.11), and hundreds of places take their look from these two.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { compile } from 'tailwindcss'
import { palePartsOf } from '../../lib/pale-parts'

const read = (file: string) => readFileSync(join(import.meta.dir, '..', file), 'utf8')
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
const GROUNDS = ['bg-background', 'bg-raised', 'bg-sunken', 'bg-accent-tint']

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
if (typeof browser === 'string') console.warn(`[fields.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const body = GROUNDS.map((ground) => `<div class="${ground}"><input class="field-surface" aria-label="Field on ${ground}"><textarea class="border ${FOCUS}" aria-label="Border without a colour on ${ground}"></textarea><button class="${FOCUS}">${ground}</button></div>`).join('')
const styles = (await compile(`@layer theme, base, components, utilities; ${read('tokens.css')} ${read('base.css')} @tailwind utilities;`)).build([...GROUNDS, 'border', ...FOCUS.split(' ')])

describe.skipIf(typeof browser === 'string')('what has no words can be seen', () => {
  test.each(['light', 'dark'])('a field and the line of the focus have 3 to 1 on every ground, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} div { padding: 20px }</style></head><body class="bg-background">${body}</body></html>`)
      expect(await page.locator('.bg-sunken').evaluate((one) => getComputedStyle(one).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
      expect(await palePartsOf(page, { stops: 3 * GROUNDS.length })).toEqual([])
    } finally {
      await page.close()
    }
  })
})
