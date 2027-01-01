/**
 * Somebody whose browser writes all letters twice as large (a setting of the browser, not the zoom): a page with two columns beside each other then needs a window that
 * is twice as wide. In a smaller one it has one column, and no word breaks in its middle.
 */
import { chromium } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

test.skip(({ browserName }) => browserName !== 'chromium', 'only Chromium takes the size of its letters from outside')

test('with letters twice as large each page has the layout of a narrower window, and no word breaks', async ({ bench }) => {
  const browser = await chromium.launch({ args: ['--blink-settings=defaultFontSize=32'] })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await bench.signInAs(context, 'Adam Admin', { finance: ['administrator', 'operator', 'builder', 'approver', 'auditor'] })
    const page = await context.newPage()
    for (const path of ['overview', 'connections', 'secrets', 'knowledge-bases', 'runs', 'memory/activity', 'models']) {
      await page.goto(`${bench.address}/areas/finance/${path}`)
      await expect(page.locator('main h1').first(), path).toBeVisible()
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px')
      await fits(page)
    }
    // with room for two columns of that size they stand beside each other again
    await page.goto(`${bench.address}/areas/finance/connections`)
    const beside = page.getByText('Choose a connection to see where it leads', { exact: false })
    await expect(beside).toHaveCount(0)
    await page.setViewportSize({ width: 2500, height: 1200 })
    await expect(beside).toBeVisible()
  } finally {
    await browser.close()
  }
})
