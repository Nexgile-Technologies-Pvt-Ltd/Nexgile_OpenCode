/**
 * A laptop that is shut in the evening with a page open, and opened in the morning (#2215). On a Mac and on Linux `performance.now()` and the timers stand still in between, and only
 * the time of the day goes on, which the browser's made-up clock does here. What the page says about its age is right before anything was read again, and a conversation that is
 * followed is followed anew: its stream is dead, and nobody says so.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'

const NIGHT = 14 * 3_600_000

/** A page on a computer that can sleep. What was asked when the lid closed is lost, and for the Runtime the night passes too. */
async function onLaptop(page: Page): Promise<{ sleeps(): Promise<void>; hasNetwork(): void }> {
  const now = { isAway: false, late: 0 }
  await page.clock.install()
  await page.route(/\/api\/v1\//, async (route) => {
    const response = now.isAway ? null : await route.fetch().catch(() => null)
    if (!response || now.isAway) return route.abort().catch(() => {})
    await route.fulfill({ response, headers: { ...response.headers(), date: new Date(Date.now() + now.late).toUTCString() } }).catch(() => {})
  })
  return {
    async sleeps() {
      Object.assign(now, { isAway: true, late: NIGHT })
      await page.clock.setSystemTime(Date.now() + NIGHT)
    },
    hasNetwork: () => void (now.isAway = false),
  }
}

test('the next morning a page says how old it is before the network is back, and then reads everything again', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['administrator'] })
  const laptop = await onLaptop(page)
  await page.goto(`${bench.address}/areas/finance/access`)
  const ada = page.getByRole('main').getByText('Ada', { exact: true })
  await expect(ada).toBeVisible()
  await laptop.sleeps()
  const age = page.getByRole('main').getByText(/^This is from .+ \(.+ ago\)\.$/).first()
  await expect(age).toContainText('(14 hours ago)', { timeout: 5_000 })
  await expect(ada).toBeVisible()
  laptop.hasNetwork()
  await expect(age).toBeHidden({ timeout: 30_000 })
  await expect(ada).toBeVisible()
})
