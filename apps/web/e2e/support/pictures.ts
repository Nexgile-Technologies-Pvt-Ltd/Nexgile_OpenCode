/**
 * Pictures of one part of a page for a person to look at: light, dark and on a phone, each checked for accessibility and for a page that
 * would scroll sideways. They stand beside the results of the test, at twice the size of the screen.
 */
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { expectNoSeriousViolations } from './axe.ts'
import { animationsDone } from './waits.ts'

const LOOKS = [
  { look: 'light', colorScheme: 'light' },
  { look: 'dark', colorScheme: 'dark' },
  { look: 'phone', colorScheme: 'light', viewport: { width: 390, height: 844 } },
] as const

export async function pictures(page: Page, part: Locator, testInfo: TestInfo, name: string): Promise<void> {
  const before = page.viewportSize()!
  for (const { look, colorScheme, ...at } of LOOKS) {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize('viewport' in at ? at.viewport : before)
    await part.scrollIntoViewIfNeeded()
    await animationsDone(page)
    const path = testInfo.outputPath(`${name}-${look}.png`)
    await part.screenshot({ path })
    await testInfo.attach(`${name}-${look}`, { path, contentType: 'image/png' })
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${look}: the page does not scroll sideways`).toBeLessThanOrEqual(0)
  }
  await page.emulateMedia({ colorScheme: null })
  await page.setViewportSize(before)
}
