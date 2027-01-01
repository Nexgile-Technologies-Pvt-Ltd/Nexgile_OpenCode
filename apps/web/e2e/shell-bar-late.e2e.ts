/**
 * The bar at the top while its answers and its code come one after the other, as over a slow line: what somebody can see and press in it stays
 * where it is (#2500).
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'

const PARTS = { help: '[data-help-menu]', bell: '[data-notification-bell]', organisation: '[data-org-switcher]', search: '[data-header-search]' }
type Places = Record<string, [left: number, right: number][]>

/** Each place where a part of the bar was seen. */
const watchBar = (page: Page) => page.addInitScript((parts) => {
  const places: Record<string, [number, number][]> = {}
  Object.assign(window, { barPlaces: places })
  const look = () => {
    for (const [name, selector] of Object.entries(parts)) {
      const part = document.querySelector(selector)
      if (!part || getComputedStyle(part).visibility !== 'visible') continue
      const { left, right } = part.getBoundingClientRect()
      const all = (places[name] ??= [])
      if (all.at(-1)?.[0] !== left || all.at(-1)?.[1] !== right) all.push([left, right])
    }
    requestAnimationFrame(look)
  }
  look()
}, PARTS)
const places = (page: Page) => page.evaluate(() => (window as unknown as { barPlaces: Places }).barPlaces)
/** How far a part went to the side. The letters of the page may come a moment later and are a little wider or smaller. */
const far = (all: [number, number][]) => Math.max(...[0, 1].map((side) => Math.max(...all.map((one) => one[side]!)) - Math.min(...all.map((one) => one[side]!))))
const isMe = (url: URL) => url.pathname === '/api/v1/me'

for (const [size, width, height] of [['a computer', 1440, 900], ['a phone', 390, 844]] as const) {
  for (const part of ['home', 'specs'] as const) {
    test(`on ${size} nothing in the bar moves while ${part} opens`, async ({ page, org }) => {
      await page.setViewportSize({ width, height })
      await watchBar(page)
      const late = (ms: number) => new Promise((done) => setTimeout(done, ms))
      await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
        await late(isMe(new URL(route.request().url())) ? 1_000 : 500)
        await route.continue().catch(() => undefined)
      })
      await page.route(/\/assets\/(?:NotificationBell|header-search|routes)[^/]*\.js$/, async (route) => {
        await late(700)
        await route.continue().catch(() => undefined)
      })
      await page.goto(`/o/${org.slug}/${part}`)
      for (const [name, selector] of Object.entries(PARTS)) if (name !== 'search' || part === 'specs') await expect(page.locator(selector)).toBeVisible()
      const seen = await places(page)
      for (const [name, all] of Object.entries(seen)) expect(far(all), `where ${name} stood: ${JSON.stringify(all)}`).toBeLessThan(12)
    })
  }
}

test('Help is there after two seconds also when nobody says who is signed in', async ({ page, org }) => {
  await page.route(isMe, () => undefined)
  await page.goto(`/o/${org.slug}/home`)
  await page.locator(PARTS.help).click()
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(page.locator(PARTS.organisation)).toHaveCount(0)
})
