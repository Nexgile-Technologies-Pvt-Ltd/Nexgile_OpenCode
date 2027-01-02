/**
 * Where the notices of the shared app stand in the chat of a workspace (`@/components/ui/sonner`, `toast-place.ts`): in the corner above the message box, and beside
 * the buttons of a card that asks something there. With many threads at work one notice after the other lay over **Start** for half an hour.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/chat-toast-entry.tsx'))
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 3_000 })
const box = async (page: Page, of: string) => (await page.locator(of).first().boundingBox())!

/** Waits until the notices begin at so many pixels from the left. */
const beginAt = (page: Page, left: number) => page.waitForFunction((x) => Math.round(document.querySelector('[data-sonner-toaster]')!.getBoundingClientRect().left) === x, left, { timeout: 3_000 })

describe.skipIf(fixture.isMissing)('the notices in the chat of a workspace', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  for (const [name, search] of [['a wide chat', ''], ['a chat as narrow as a notice', '?narrow']] as const) {
    test(`${name}: Start is free with three of them, and when it has gone they stand in the corner again`, () => fixture.open(async (page) => {
      await page.setViewportSize({ width: 1280, height: 720 })
      if (search) await page.goto(`${page.url()}${search}`)
      for (let n = 0; n < 3; n++) await press(page, 'Notice')
      await page.locator('[data-sonner-toast]').nth(2).waitFor()
      const message = await box(page, '[data-message-box]')
      // at the right end of the message box, or above the button
      await beginAt(page, search ? 310 : message.x + message.width - 356)
      await press(page, 'Start')
      expect(await page.locator('output').textContent()).toBe('1')
      await beginAt(page, 310)
      await page.waitForFunction((top) => {
        const { bottom } = document.querySelector('[data-sonner-toast][data-front="true"]')!.getBoundingClientRect()
        return bottom <= top && bottom > top - 20
      }, message.y, { timeout: 3_000 })
    }), 60_000)
  }

  test('each button of a notice says which notice it belongs to', () => fixture.open(async (page) => {
    for (let n = 0; n < 2; n++) await press(page, 'Notice')
    await page.locator('[data-sonner-toast] button[aria-describedby]').nth(3).waitFor()
    const said = await page.locator('[data-sonner-toast] button').evaluateAll((all) => all.map((one) => `${one.getAttribute('aria-label') ?? one.textContent}: ${document.getElementById(one.getAttribute('aria-describedby')!)!.innerText.replace(/\s+/g, ' ')}`))
    const words = (count: number) => `The coordinator posted in the chat hello-world ${count}`
    expect(said.map((one) => one.replace(/^[^:]+/, '')).toSorted()).toEqual([1, 1, 2, 2].map((count) => `: ${words(count)}`))
    expect(said.filter((one) => one.startsWith('View: ')).toSorted()).toEqual([`View: ${words(1)}`, `View: ${words(2)}`])
  }), 60_000)
})
