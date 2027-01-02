import type { Page } from '@playwright/test'

/**
 * The size of the letters that somebody has set in their browser (Chrome: Settings, Appearance, Font size), 16 by default. Unlike a size that a
 * test writes on `<html>`, the browser counts the widths of the style sheets in it too, as it does for a person: a window of 390 pixels
 * is as narrow with letters of 32 as one of 195 is with letters of 16. Only Chromium lets a test set it.
 */
export async function setLetters(page: Page, pixels: number): Promise<void> {
  const session = await page.context().newCDPSession(page)
  await session.send('Page.setFontSizes', { fontSizes: { standard: pixels, fixed: Math.round(pixels * 0.8125) } })
  await session.detach()
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}
