/**
 * The pictures of the guide "Your first week" (docs/agents/guide/first-week.md) are made by the test that walks it, so that they show the real screens and can be made again after a
 * change: `PICTURES=<folder> bun run test:e2e:web -- studio/walk-first-week --project=chromium --trace off`. Without the folder nothing is made.
 */
import type { Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'

export async function guidePicture(page: Page, name: string, size = { width: 1280, height: 800 }): Promise<void> {
  if (!process.env.PICTURES) return
  const before = page.viewportSize()
  await page.setViewportSize(size)
  const cdp = await page.context().newCDPSession(page)
  // twice as sharp as the page is large: people read them. A picture that Playwright takes keeps the sharpness with which its page began
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 2, mobile: false })
  await page.waitForTimeout(500)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(`${process.env.PICTURES}/${name}.png`, data, 'base64')
  await cdp.detach()
  if (before) await page.setViewportSize(before)
}
