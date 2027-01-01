/**
 * Somebody whose browser writes all letters twice as large (a setting of the browser, not the zoom): a page with two columns beside each other then needs a window that
 * is twice as wide. In a smaller one it has one column, and no word breaks in its middle.
 */
import { chromium } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

/** In areas that have these pages also when not every part is on. */
const PAGES = [['finance', 'overview'], ['chandlery', 'connections'], ['keybox', 'secrets'], ['bindery', 'knowledge-bases'], ['finance', 'runs'], ['logbook-room', 'memory/activity'], ['trellis', 'models']] as const
const ROLES = ['administrator', 'operator', 'builder', 'approver', 'auditor']

test.skip(({ browserName }) => browserName !== 'chromium', 'only Chromium takes the size of its letters from outside')

test('with letters twice as large each page has the layout of a narrower window, and no word breaks', async ({ bench }) => {
  const browser = await chromium.launch({ args: ['--blink-settings=defaultFontSize=32'] })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await bench.signInAs(context, 'Adam Admin', Object.fromEntries(PAGES.map(([area]) => [area, ROLES])))
    const page = await context.newPage()
    for (const [area, path] of PAGES) {
      await page.goto(`${bench.address}/areas/${area}/${path}`)
      await expect(page.locator('main h1').first(), path).toBeVisible()
      await expect(page.getByRole('heading', { name: 'There is no such page' }), path).toHaveCount(0)
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px')
      await fits(page)
    }
    // with room for two columns of that size they stand beside each other again
    await page.goto(`${bench.address}/areas/chandlery/connections`)
    const beside = page.getByText('Choose a connection to see where it leads', { exact: false })
    await expect(beside).toHaveCount(0)
    await page.setViewportSize({ width: 2500, height: 1200 })
    await expect(beside).toBeVisible()
  } finally {
    await browser.close()
  }
})
