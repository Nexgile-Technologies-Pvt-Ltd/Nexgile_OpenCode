/**
 * How long a notice stays on the page (`packages/app-ui/src/renderer/lib/toast-time.ts`), with a clock that the test moves on.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/toast-place-entry.tsx'))
/** A press that the page takes for one of a person. */
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 3_000 })
const notices = (page: Page) => page.locator('[data-sonner-toast]:not([data-removed="true"])')
/** The page draws by a clock that the test does not move, and a little late (`drawLate`). */
const drawn = () => Bun.sleep(250)
/** The page lives on for so many seconds, second by second. */
const seconds = async (page: Page, count: number) => {
  for (let at = 0; at < count; at++) await page.clock.runFor(1_000)
  await drawn()
}
const open = (work: (page: Page) => Promise<void>) => fixture.open(async (page) => {
  await page.clock.install()
  await page.goto(page.url())
  await page.clock.runFor(1_000)
  await work(page)
})
const come = async (page: Page, name: string, count = 1) => {
  await press(page, name)
  await page.clock.runFor(200)
  await page.locator('[data-sonner-toast][data-mounted="true"]').nth(count - 1).waitFor()
  // the pointer rests on nothing that is read
  await page.mouse.move(5, 300)
  await drawn()
}

describe.skipIf(fixture.isMissing)('how long a notice stays', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('a short one goes by itself, and not before it can be read', () => open(async (page) => {
    await come(page, 'Notice')
    await seconds(page, 4)
    expect(await notices(page).count()).toBe(1)
    await seconds(page, 2)
    expect(await notices(page).count()).toBe(0)
  }), 60_000)

  test('what went wrong is there after an hour, and goes when the person goes on', () => open(async (page) => {
    await come(page, 'Trouble')
    // at once after it came: that is not yet "has read it"
    await page.keyboard.press('Shift')
    await seconds(page, 9)
    expect(await notices(page).count()).toBe(1)
    await page.clock.fastForward(3_600_000)
    await seconds(page, 5)
    expect(await notices(page).count()).toBe(1)
    await page.keyboard.press('Shift')
    await seconds(page, 1)
    expect(await notices(page).count()).toBe(0)
  }), 60_000)

  test('nothing goes while the keyboard is on its button, or the pointer on it', () => open(async (page) => {
    await come(page, 'Answer')
    await page.getByRole('button', { name: 'View' }).focus()
    await seconds(page, 30)
    expect(await notices(page).count()).toBe(1)
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('View')
    await page.getByRole('button', { name: 'Agent' }).focus()
    await notices(page).hover()
    await drawn()
    await seconds(page, 30)
    expect(await notices(page).count()).toBe(1)
    await page.mouse.move(5, 300)
    await drawn()
    await seconds(page, 12)
    expect(await notices(page).count()).toBe(0)
  }), 60_000)

  test('what went wrong waits behind the one that came after it, and has all its time then', () => open(async (page) => {
    await come(page, 'Trouble')
    await come(page, 'Notice', 2)
    await seconds(page, 6)
    expect(await notices(page).count()).toBe(1)
    await page.keyboard.press('Shift')
    await seconds(page, 8)
    expect(await notices(page).getAttribute('data-type')).toBe('error')
    await seconds(page, 4)
    await page.keyboard.press('Shift')
    await seconds(page, 1)
    expect(await notices(page).count()).toBe(0)
  }), 60_000)

  test('two hundred at once are three notices at most, and they go as any others do', () => open(async (page) => {
    // with those that are just on their way out
    await page.evaluate(() => {
      const most = { notices: 0 }
      Object.assign(window, { most })
      new MutationObserver(() => { most.notices = Math.max(most.notices, document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])').length) }).observe(document.body, { childList: true, subtree: true })
    })
    await come(page, 'Many', 2)
    await page.clock.runFor(1_000)
    await drawn()
    expect(await notices(page).allInnerTexts().then((all) => all.map((text) => text.split('\n')[0]))).toEqual(['A thread is done', '199 unread notifications'])
    expect(await page.evaluate(() => (window as unknown as { most: { notices: number } }).most.notices)).toBeLessThanOrEqual(6)
    await seconds(page, 30)
    expect(await notices(page).count()).toBe(0)
  }), 60_000)

  test('the notice for all comes again with the next two hundred after it was closed', () => open(async (page) => {
    await come(page, 'Many', 2)
    const all = notices(page).filter({ hasText: '199 unread' })
    await all.locator('[data-close-button]').dispatchEvent('click')
    // it is gone when it has faded out
    await seconds(page, 1)
    expect(await all.count()).toBe(0)
    await press(page, 'Many')
    await page.clock.runFor(1_000)
    await drawn()
    expect(await all.count()).toBe(1)
  }), 60_000)
})
