/**
 * A row, an option and a line of the editor's menu count when they are let go (WCAG 2.5.2): whoever has hit the wrong one goes off it, and nothing has
 * happened. `scripts/__tests__/press-when-let-go.test.ts` reads that all others are written like these.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/press-let-go-entry.tsx'))
/** What the page has heard, once it is drawn (`drawLate`). */
const heard = async (page: Page): Promise<string> => {
  await Bun.sleep(250)
  return page.locator('[data-heard]').innerText()
}
/** Pressed there, and let go somewhere else. */
async function slipOff(page: Page, one: Locator): Promise<void> {
  const { x, y, width, height } = (await one.boundingBox())!
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  expect(await heard(page)).toBe('')
  await page.mouse.move(600, 560, { steps: 3 })
  await page.mouse.up()
  expect(await heard(page)).toBe('')
}

describe.skipIf(fixture.isMissing)('whoever has hit the wrong thing goes off it before they let go', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('a row of a list', () => fixture.open(async (page) => {
    const row = page.getByRole('button', { name: 'Chat with Ben' })
    await slipOff(page, row)
    await row.click()
    expect(await heard(page)).toBe('row Ben')
    await row.click({ modifiers: ['Shift'] })
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('')
    // the second button counts at once: the menu that opens is about this row
    await page.mouse.down({ button: 'right' })
    expect(await heard(page)).toBe('row Ben, row Ben shift, row Ben menu')
    await page.mouse.up({ button: 'right' })
    await row.press('Enter')
    expect(await heard(page)).toBe('row Ben, row Ben shift, row Ben menu, row Ben')
  }), 30_000)

  test('an option beside a field, also with the second button', () => fixture.open(async (page) => {
    const field = page.getByRole('combobox', { name: 'Who' })
    const option = page.getByRole('option', { name: 'Cleo' })
    await field.click()
    await option.waitFor()
    await option.click({ button: 'right' })
    expect(await heard(page)).toBe('')
    await slipOff(page, option)
    await option.click()
    expect(await heard(page)).toBe('field Cleo')
  }), 30_000)

  test('a line of the menu of the editor', () => fixture.open(async (page) => {
    await page.getByRole('button', { name: 'Menu' }).click()
    const line = page.locator('.item', { hasText: 'Table' })
    await slipOff(page, line)
    await line.click()
    expect(await heard(page)).toBe('menu Table')
  }), 30_000)
})
