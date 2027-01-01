/**
 * A laptop that is shut in the evening with a page open, and opened in the morning (#2215). On a Mac and on Linux `performance.now()` and the timers stand still in between, and only
 * the time of the day goes on, which the browser's made-up clock does here. The network comes some seconds after the page:
 *
 * - The page says how old everything is, before it has read anything.
 * - What could not be read says so, and is read again without a press as soon as somebody answers. What a colleague did in the evening is there then.
 */
import type { Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { makeJudge } from './support/judges.ts'
import { example, makeProject } from './support/projects.ts'
import { leaveStudio, openStudio, othersAreDeleted } from './support/studio.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  othersAreDeleted(consoleGuard, org)
  // no network for some seconds
  consoleGuard.allow(/ERR_FAILED|ERR_INTERNET_DISCONNECTED/)
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const NIGHT = 14 * 3_600_000
const AWAY = en('cloud.common.offline')

/** A page on a computer that can sleep. What was asked when the lid closed is lost, and for the service the night passes too. */
async function onLaptop(page: Page): Promise<{ sleeps(): Promise<void>; hasNetwork(): void }> {
  const now = { isAway: false, late: 0 }
  await page.clock.install()
  await page.route(/\/api\/v1\//, async (route) => {
    if (!now.isAway && route.request().headers().accept?.includes('text/event-stream')) return route.continue()
    const response = now.isAway ? null : await route.fetch().catch(() => null)
    if (!response || now.isAway) return route.abort().catch(() => {})
    await route.fulfill({ response, headers: { ...response.headers(), date: new Date(Date.now() + now.late).toUTCString() } }).catch(() => {})
  })
  return {
    async sleeps() {
      Object.assign(now, { isAway: true, late: now.late + NIGHT })
      await page.clock.setSystemTime(Date.now() + now.late)
    },
    hasNetwork: () => void (now.isAway = false),
  }
}

test('the next morning a page says how old everything is, asks again by itself once somebody answers, and shows what came in the night', async ({ page, org }) => {
  await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const laptop = await onLaptop(page)
  const main = page.locator('main')
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await expect(main).toContainText('Changed now')
  await laptop.sleeps()
  await expect(main).toContainText('Changed 14 hours ago')
  await expect(main).not.toContainText('Changed now')
  await makeProject(page.request, org, 'Answer a letter', example('bills'))
  laptop.hasNetwork()
  await expect(main).toContainText('Answer a letter')
  await expect(main).not.toContainText(AWAY)
})

const PAGES = ['/skills', '/agents', '/all-runtimes/use', '/findings/audit']
test('a part that could not be read in the first seconds says so, and is read again without a press', async ({ page, org }) => {
  await makeJudge(page.request, org)
  const laptop = await onLaptop(page)
  for (const path of PAGES) await test.step(path, async () => {
    await page.goto(`/o/${org.slug}/studio${path}`)
    const main = page.locator('main')
    await expect(main.locator('h1')).toBeVisible()
    await expect(main.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect(main).not.toContainText(AWAY)
    await laptop.sleeps()
    await expect(main).toContainText(AWAY)
    laptop.hasNetwork()
    await expect(main).not.toContainText(AWAY, { timeout: 15_000 })
    await expect(main.locator('h1')).toBeVisible()
  })
})
