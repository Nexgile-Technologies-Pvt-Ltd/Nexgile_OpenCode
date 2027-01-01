/**
 * LST (#2305): every guide that the app opens, on a wide window and on a phone, without an account: no word of a table is cut into two lines because its column
 * is narrow, and nothing reaches past the window.
 */
import { GUIDES } from '../src/guides/guides.ts'
import { expect, test } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'

test('the guides can be read: no word is cut, and nothing is wider than the window', async ({ page }) => {
  test.slow()
  const wrong: Record<string, unknown> = {}
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const id of GUIDES) {
      await page.goto(`/guides/${id}`, { waitUntil: 'domcontentloaded' })
      await expect(page.locator('[data-guide] h1')).toBeVisible()
      const found = await layoutProblems(page)
      if (found.length) wrong[`${id} at ${width}`] = found
    }
  }
  expect(wrong).toEqual({})
})
