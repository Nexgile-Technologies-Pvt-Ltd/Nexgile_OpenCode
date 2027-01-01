/**
 * A page that stands open all day asks the Runtime again and again by itself. A hundred screens that somebody left must not ask as much as a hundred people at work, and
 * whoever comes back to one sees at once what holds. An hour passes here in a moment: the browser has a clock of its own.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'

/** What the page asks for, without what is in the address of the question. */
function asksOf(page: Page) {
  const asked: string[] = []
  page.on('request', (one) => {
    const path = new URL(one.url()).pathname.split('/api/v1/areas/finance/')[1]
    if (path) asked.push(path)
  })
  return (path: string) => asked.filter((one) => one === path).length
}

/** `seconds` by the clock of the page, in steps in which each answer comes. */
async function passes(page: Page, seconds: number, step = 1.5): Promise<void> {
  for (let left = seconds; left > 0; left -= step) {
    await page.clock.runFor(step * 1000)
    await page.waitForTimeout(25)
  }
}

async function open(page: Page, url: string): Promise<(path: string) => number> {
  const asks = asksOf(page)
  await page.clock.install()
  await page.goto(url)
  await expect(page.locator('main h1')).toBeVisible()
  await expect(page.locator('main [data-not-yet]')).toHaveCount(0)
  return asks
}

test.beforeEach(({ bench, context }) => bench.signInAs(context, 'Adam Admin', { finance: ['administrator', 'operator', 'builder', 'approver', 'auditor'] }))

test('the inbox that nobody has touched for ten minutes asks every 30 seconds, and at once when somebody is there again', async ({ bench, page }) => {
  const asks = await open(page, `${bench.address}/areas/finance/inbox`)
  await expect.poll(() => asks('inbox/count')).toBeGreaterThan(0)
  await page.mouse.move(200, 200)

  const first = asks('inbox')
  await passes(page, 30)
  // somebody at work sees within a few seconds what comes
  expect(asks('inbox') - first).toBeGreaterThan(8)

  await passes(page, 600, 30)
  const left = { list: asks('inbox'), count: asks('inbox/count') }
  await passes(page, 300)
  const since = { list: asks('inbox') - left.list, count: asks('inbox/count') - left.count }
  expect(since.list).toBeGreaterThan(7)
  expect(since.list).toBeLessThan(13)
  expect(since.count).toBeLessThan(13)

  await passes(page, 9)
  const back = asks('inbox')
  await page.mouse.move(300, 300)
  await expect.poll(() => asks('inbox')).toBe(back + 1)
  await passes(page, 30)
  expect(asks('inbox') - back).toBeGreaterThan(8)
})

test('however many parts of a page show the same answer, one of them asks', async ({ bench, page }) => {
  const asks = await open(page, `${bench.address}/areas/finance/files`)
  await expect.poll(() => asks('settings')).toBeGreaterThan(0)
  await passes(page, 31)
  const first = asks('settings')
  await passes(page, 300, 2)
  expect(asks('settings') - first).toBeGreaterThan(7)
  expect(asks('settings') - first).toBeLessThan(12)
})
