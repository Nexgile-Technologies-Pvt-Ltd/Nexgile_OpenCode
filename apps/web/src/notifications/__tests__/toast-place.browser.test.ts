/**
 * Where a notice stands (`ShellToaster.tsx`): at the lower right, and at the top in the middle where the box of an agent's chat is there, so that nobody
 * who writes to the agent presses a notice in place of **Send**. The foot of the map with **Download** counts as such a box.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/toast-place-entry.tsx'))
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 3_000 })

/** Waits until every notice stands in the upper or in the lower part of the window: they slide in. */
const stand = (page: Page, where: 'above' | 'below') => page.waitForFunction((isAbove) => {
  const all = [...document.querySelectorAll('[data-sonner-toast]')].map((one) => one.getBoundingClientRect())
  return all.length > 0 && all.every(({ top, bottom }) => (isAbove ? top >= 100 && bottom < innerHeight / 2 : bottom <= innerHeight && top > innerHeight / 2))
}, where === 'above', { timeout: 3_000 })

describe.skipIf(fixture.isMissing)('where a notice stands', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  for (const width of [1280, 390]) {
    test(`at ${width} pixels: three notices leave the box of the chat free, and Send sends`, () => fixture.open(async (page) => {
      await page.setViewportSize({ width, height: 800 })
      await press(page, 'Agent')
      for (let n = 0; n < 3; n++) await press(page, 'Notice')
      await page.locator('[data-sonner-toast]').nth(2).waitFor()
      await stand(page, 'above')
      await press(page, 'Send')
      expect(await page.locator('output').textContent()).toBe('1')
    }), 60_000)
  }

  test('it leaves the column over the chat free, where the cards say what comes next', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await press(page, 'Agent')
    await press(page, 'Notice')
    await stand(page, 'above')
    const [form, notice] = await Promise.all([page.locator('form').boundingBox(), page.locator('[data-sonner-toast]').boundingBox()])
    expect(notice!.x + notice!.width).toBeLessThanOrEqual(form!.x)
    // in the middle of the page
    expect(Math.abs(notice!.x + notice!.width / 2 - 640)).toBeLessThan(5)
  }), 60_000)

  test('it leaves the foot of the map with its button free as well', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await press(page, 'Agent')
    await page.locator('form').evaluate((box) => { box.removeAttribute('data-chat-form'); box.setAttribute('data-connections-evidence', '') })
    await press(page, 'Notice')
    await stand(page, 'above')
    await press(page, 'Send')
    expect(await page.locator('output').textContent()).toBe('1')
  }), 60_000)

  test('coming and going it never crosses the buttons and tabs above it', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addStyleTag({ path: join(import.meta.dir, '../toast-place.css') })
    await press(page, 'Agent')
    // the highest place that a notice had in any picture
    await page.evaluate(() => {
      const seen = Object.assign(window, { highest: Infinity, pictures: 0 })
      const look = () => {
        for (const one of document.querySelectorAll('[data-sonner-toast]')) {
          seen.highest = Math.min(seen.highest, one.getBoundingClientRect().top)
          seen.pictures++
        }
        requestAnimationFrame(look)
      }
      look()
    })
    for (let n = 0; n < 3; n++) await press(page, 'Notice')
    await page.locator('[data-sonner-toast]').nth(2).waitFor()
    await stand(page, 'above')
    for (let left = 2; left >= 0; left--) {
      await page.locator('[data-sonner-toast] [data-close-button]').first().click()
      await page.waitForFunction((n) => document.querySelectorAll('[data-sonner-toast]').length === n, left)
    }
    const { highest, pictures } = await page.evaluate(() => {
      const seen = window as unknown as { highest: number; pictures: number }
      return { highest: seen.highest, pictures: seen.pictures }
    })
    expect(pictures).toBeGreaterThan(10)
    expect(highest).toBeGreaterThanOrEqual(110)
  }), 60_000)

  test('without the box it stands at the lower right; opened while it stands there, the box is free once the person is in it', () => fixture.open(async (page) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await press(page, 'Notice')
    await stand(page, 'below')
    await press(page, 'Agent')
    await page.getByRole('textbox').focus()
    await stand(page, 'above')
    await press(page, 'Send')
    expect(await page.locator('output').textContent()).toBe('1')
    // closed again, the next one is where it was
    await press(page, 'Agent')
    await press(page, 'Notice')
    await stand(page, 'below')
  }), 60_000)
})
