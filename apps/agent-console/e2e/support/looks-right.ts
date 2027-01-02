import type { Page } from '@playwright/test'
import { expectAccessible } from './axe.ts'
import { fits } from './fits.ts'

/** On light and dark, on a wide screen and on two phones: nothing is cut off, and axe finds nothing. `within`: see `fits`. */
export async function looksRight(page: Page, within?: string): Promise<void> {
  const before = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await fits(page, within)
    await expectAccessible(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page, within)
  }
  await expectAccessible(page)
  await page.setViewportSize(before)
}
