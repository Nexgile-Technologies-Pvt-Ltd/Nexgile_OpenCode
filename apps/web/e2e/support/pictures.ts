/**
 * Pictures of one part of a page for a person to look at: light, dark and on a phone, each checked for accessibility and for a page that
 * would scroll sideways. They stand beside the results of the test. The window is as high as a long card needs. `open` brings the part back
 * into the state to show: a phone's page is another one, which starts closed.
 */
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { expectNoSeriousViolations } from './axe.ts'
import { animationsDone } from './waits.ts'

const LOOKS = [
  { look: 'light', colorScheme: 'light', width: 1280 },
  { look: 'dark', colorScheme: 'dark', width: 1280 },
  { look: 'phone', colorScheme: 'light', width: 390 },
] as const

export async function pictures(page: Page, part: Locator, testInfo: TestInfo, name: string, open?: () => Promise<unknown>): Promise<void> {
  const before = page.viewportSize()!
  for (const { look, colorScheme, width } of LOOKS) {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width, height: 1400 })
    await open?.()
    await part.scrollIntoViewIfNeeded()
    await animationsDone(page)
    const path = testInfo.outputPath(`${name}-${look}.png`)
    await part.screenshot({ path, style: '[data-sonner-toaster] { visibility: hidden }' })
    await testInfo.attach(`${name}-${look}`, { path, contentType: 'image/png' })
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${look}: the page does not scroll sideways`).toBeLessThanOrEqual(0)
  }
  await page.emulateMedia({ colorScheme: null })
  await page.setViewportSize(before)
}
