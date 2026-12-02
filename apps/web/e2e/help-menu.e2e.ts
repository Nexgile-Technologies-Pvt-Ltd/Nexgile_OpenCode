/**
 * OPS-04 step 9: the Help menu in the shell's header (OPS-09 extends this file with "Report a problem").
 *
 * The menu always has OPS-14's "Terms and privacy" (legal.e2e.ts checks that item). "Service status" is there only
 * when the web build has `NEXGILE_WEB_PUBLIC_STATUS_URL`: the stack this suite starts gets `E2E_STATUS_URL`
 * (playwright.config.ts `webServer.env`; CI's "Start the local stack" step in web-e2e.yml sets the same), and it is then
 * the first item. Against a stack started without it the status cases skip and say why.
 *
 * Checked: Enter and Space open it with focus on the first item, the arrow keys, Home and End keep focus on its items,
 * Escape closes it and puts focus back on its button, the item opens the status page in a new tab with
 * `rel="noopener noreferrer"`, and axe finds no violation at the failing impacts with the menu open.
 */
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'

/** The status page address the suite's stack is started with (a placeholder: the tests never open it). */
export const E2E_STATUS_URL = 'http://127.0.0.1:5180/status-page-e2e'
const STATUS_URL = process.env.NEXGILE_WEB_PUBLIC_STATUS_URL || E2E_STATUS_URL

/**
 * Skips the case when the build has no status page (the menu then has OPS-14's item only). It reads the button's
 * `data-help-links` instead of opening the menu, so each case starts with the menu closed and focus untouched.
 */
async function skipWithoutStatus(page: import('@playwright/test').Page): Promise<void> {
  const ids = ((await page.locator('[data-help-menu]').getAttribute('data-help-links')) ?? '').split(' ')
  expect(ids).toContain('legal')
  test.skip(!ids.includes('status'), 'the web app was started without NEXGILE_WEB_PUBLIC_STATUS_URL (a reused stack): no status item to test')
}

test.describe('the Help menu @smoke', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-help-menu]')).toBeVisible()
  })

  for (const key of ['Enter', 'Space'] as const) {
    test(`${key} opens it with focus on its first item; Escape closes it and focus returns to its button`, async ({ page }) => {
      await skipWithoutStatus(page)
      const button = page.getByRole('button', { name: 'Help' })
      await button.focus()
      await page.keyboard.press(key)
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      const item = menu.getByRole('menuitem', { name: 'Service status' })
      await expect(item).toBeFocused()
      await expect(menu.getByRole('menuitem').nth(1)).toHaveText('Terms and privacy')
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      await expect(button).toBeFocused()
    })
  }

  test('the arrow keys, Home and End move between its items and never leave the menu', async ({ page }) => {
    const button = page.getByRole('button', { name: 'Help' })
    await button.focus()
    await page.keyboard.press('ArrowDown')
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const items = menu.getByRole('menuitem')
    const count = await items.count()
    expect(count).toBeGreaterThanOrEqual(1)
    await expect(items.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(items.last()).toBeFocused()
    await page.keyboard.press('Home')
    await expect(items.first()).toBeFocused()
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowDown']) {
      await page.keyboard.press(key)
      const focusedInMenu = await menu.evaluate(el => el.contains(document.activeElement) && document.activeElement?.getAttribute('role') === 'menuitem')
      expect([key, focusedInMenu]).toEqual([key, true])
    }
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  })

  test('"Service status" opens the status page in a new tab, with noopener noreferrer', async ({ page }) => {
    await skipWithoutStatus(page)
    await page.getByRole('button', { name: 'Help' }).click()
    const item = page.getByRole('menuitem', { name: 'Service status' })
    await expect(item).toHaveAttribute('href', new URL(STATUS_URL).href)
    await expect(item).toHaveAttribute('target', '_blank')
    const rel = (await item.getAttribute('rel')) ?? ''
    expect(rel.split(/\s+/).sort()).toEqual(['noopener', 'noreferrer'])
  })

  test('axe finds no violation at the failing impacts with the menu open', async ({ page }) => {
    await page.getByRole('button', { name: 'Help' }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})
