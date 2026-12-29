/**
 * Light and dark on the pages of the shell: they follow the device while they are open, a person's own choice goes before it, and the pages
 * where a person signs in are always light.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { holds } from './support/waits.ts'

const theme = (page: Page) => page.evaluate(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'))
const device = (page: Page, colorScheme: 'light' | 'dark') => page.emulateMedia({ colorScheme })

test('a page follows the device at once, and keeps to what a person chose', async ({ page, org }) => {
  await device(page, 'light')
  await page.goto(`/o/${org.slug}/home`)
  await expect(page.locator('[data-home-box]')).toBeVisible()
  expect(await theme(page)).toBe('light')
  const ink = () => page.evaluate(() => getComputedStyle(document.body).color)
  const light = await ink()
  // The names of the products fade when the pointer comes. When the page turns dark nothing does: it would be half light for a moment
  // (A notice that comes at that moment, from what another test does with the same person, fades in and is not meant)
  await page.evaluate(() => document.addEventListener('transitionrun', ({ target, propertyName }) => {
    if ((target as Element).closest('[data-sonner-toaster]')) return
    document.documentElement.dataset.faded = `${propertyName} of ${(target as Element).outerHTML.slice(0, 200)}`
  }, true))
  const faded = () => page.evaluate(() => document.documentElement.dataset.faded)

  await device(page, 'dark')
  await expect.poll(() => theme(page)).toBe('dark')
  expect(await ink()).not.toBe(light)
  await holds(faded, undefined, 300, 'a part of the page that fades')
  await device(page, 'light')
  await expect.poll(() => theme(page)).toBe('light')
  expect(await ink()).toBe(light)
  await holds(faded, undefined, 300, 'a part of the page that fades')
  await page.locator('[data-product-link]:not([aria-current])').first().hover()
  await expect.poll(faded).toContain('data-product-link')

  for (const mode of ['light', 'dark'] as const) {
    await page.evaluate((chosen) => localStorage.setItem('craft-theme', JSON.stringify({ mode: chosen })), mode)
    await page.reload()
    await expect(page.locator('[data-home-box]')).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await device(page, colorScheme)
      expect(await theme(page)).toBe(mode)
    }
  }
})

test('the page where a person signs in stays light', async ({ browser }) => {
  const page = await browser.newPage({ colorScheme: 'dark' })
  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect(await theme(page)).toBe('light')
  await device(page, 'light')
  await device(page, 'dark')
  expect(await theme(page)).toBe('light')
  await page.close()
})
