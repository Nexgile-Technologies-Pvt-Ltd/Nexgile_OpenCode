/** Somebody who works in several areas: what waits in the others, in which one each tab is, and the way from one to the next (#2215). */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'

const banner = (page: Page) => page.getByRole('banner')
const main = (page: Page) => page.getByRole('main')
const choice = (page: Page) => banner(page).getByRole('combobox', { name: 'Area', exact: true })

// With every part on, whoever only has work to do in an area gets the pages for employees there. These are about the frame of the Console, and about the areas that have those pages
test.beforeEach(({ bench }) => bench.asWritten('finance', 'sales', 'purchasing', 'legal', 'support', 'logistics', 'personnel', 'quality', 'marketing', 'services', 'north', 'south', 'west', 'desk-three', 'desk-four'))

test('the frame says that something waits in another area, and leads to it; the tab names the area', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Wim in Areas', { finance: ['waiter-1'], purchasing: ['waiter-1'], legal: ['waiter-1', 'auditor'] })
  await page.goto(`${bench.address}/areas/finance/inbox`)
  await expect(page).toHaveTitle(/^Inbox · Finance · Nexgile Console$/)
  await expect(main(page)).toContainText('Nothing waits for you')
  await expect(page.getByText(/in other areas|in another area|Also waiting/)).toHaveCount(0)

  await bench.tell('question', { area: 'purchasing', role: 'waiter-1', caseKey: 'P-1' })
  await page.reload()
  const menu = banner(page).getByText('1 waits in another area')
  await expect(menu).toBeVisible()
  await expect(main(page)).toContainText('Also waiting for you:')
  await expect(main(page).getByRole('link', { name: 'Purchasing 1 waiting' })).toBeVisible()
  await bench.tell('ask', { area: 'purchasing', role: 'waiter-1', caseKey: 'P-2' })
  await bench.tell('question', { area: 'legal', role: 'waiter-1', caseKey: 'L-1' })
  // it comes by itself, on every page
  await page.goto(`${bench.address}/areas/legal/runs`)
  const two = banner(page).getByText('2 wait in other areas')
  await two.click()
  await expect(banner(page).getByRole('link').filter({ hasText: 'waiting' })).toHaveText([/^Purchasing\s*2 waiting$/])
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(two).toBeFocused()
  await page.keyboard.press('Enter')
  await banner(page).getByRole('link', { name: 'Purchasing 2 waiting' }).press('Enter')
  await expect(page).toHaveURL(`${bench.address}/areas/purchasing/inbox`)
  await expect(page).toHaveTitle('Inbox · Purchasing · Nexgile Console')
  await expect(main(page)).toContainText('2 wait for you.')
  await expect(banner(page).getByText('1 waits in another area')).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Legal 1 waiting' })).toBeVisible()
})

test('a page that the other area does not have: the person begins at its first page', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada in Areas', { finance: ['administrator', 'auditor'], sales: ['auditor'], legal: ['waiter-2'] })
  await page.goto(`${bench.address}/areas/finance/limits`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await choice(page).selectOption({ label: 'Legal' })
  await expect(page).toHaveURL(new RegExp(`^${bench.address}/areas/legal/(inbox|runs|starts)$`))
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/no such page|does not show/)
  await page.goBack()
  await expect(page).toHaveURL(`${bench.address}/areas/finance/limits`)
  // one that is in both stays open
  await page.goto(`${bench.address}/areas/finance/access`)
  await choice(page).selectOption({ label: 'Sales' })
  await expect(page).toHaveURL(`${bench.address}/areas/sales/access`)
  await expect(page).toHaveTitle('People and keys · Sales · Nexgile Console')
})

test('with one area nobody asks for the others, and the tab is as it was', async ({ page, context, bench }) => {
  const asked: string[] = []
  page.on('request', (request) => void (request.url().endsWith('/me/waiting') && asked.push(request.url())))
  await bench.signInAs(context, 'Otto in One', { finance: ['approver'] })
  await page.goto(`${bench.address}/areas/finance/inbox`)
  await expect(page).toHaveTitle('Inbox · Nexgile Console')
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(asked).toEqual([])
})

test('on the pages for employees, from one area to the cases of another one and to the Console of a third', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Eva in Areas', { 'desk-three': ['waiter-3'], 'desk-four': ['waiter-3'], legal: ['waiter-3'] })
  await bench.tell('question', { area: 'desk-four', role: 'waiter-3', caseKey: 'D-1' })
  await bench.tell('question', { area: 'legal', role: 'waiter-3', caseKey: 'L-3' })
  await page.goto(`${bench.address}/work/desk-three/cases`)
  await banner(page).getByText('2 wait in other areas').click()
  const links = banner(page).getByRole('link').filter({ hasText: 'waiting' })
  await expect(links).toHaveCount(2)
  await expectAccessible(page)
  await links.filter({ hasText: 'esk' }).click()
  await expect(page).toHaveURL(`${bench.address}/work/desk-four/cases`)
  await banner(page).getByText('1 waits in another area').click()
  await banner(page).getByRole('link', { name: 'Legal 1 waiting' }).click()
  await expect(page).toHaveURL(`${bench.address}/areas/legal/inbox`)
})

test('on a phone and in German, and with more than twelve areas beside the names in the list', async ({ browser, browserName, bench }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE' })
  const roles = Object.fromEntries(['finance', 'sales', 'purchasing', 'legal', 'support', 'logistics', 'personnel', 'quality', 'marketing', 'services', 'north', 'south', 'west'].map((id) => [id, ['waiter-4']]))
  await bench.signInAs(context, 'Ida in Areas', roles)
  for (const area of ['north', 'purchasing', 'sales', 'legal', 'support', 'quality', 'services']) await bench.tell('question', { area, role: 'waiter-4', caseKey: `X-${area}` })
  const page = await context.newPage()
  await page.goto(bench.address)
  await expect(main(page).getByRole('link', { name: 'North 1 offen' })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'South' })).toHaveAccessibleName('South')
  await page.goto(`${bench.address}/areas/finance/inbox`)
  const menu = banner(page).getByText('7 warten in anderen Bereichen')
  await expect(menu).toBeVisible()
  await expect(main(page)).toContainText('Auch das wartet auf Sie:')
  await expect(main(page)).toContainText('und in 2 weiteren Bereichen')
  await fits(page)
  await menu.click()
  await expect(banner(page).getByRole('link').filter({ hasText: 'offen' })).toHaveCount(7)
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('whoever loses the role in an area while it is open reads that, and where else they can go', async ({ page, context, bench }) => {
  const { id } = await bench.signInAs(context, 'Lou in Areas', { finance: ['waiter-5'], sales: ['waiter-5'], 'desk-three': ['waiter-5'], 'desk-four': ['waiter-5'] })
  await page.clock.install()
  await page.goto(`${bench.address}/areas/sales/inbox`)
  await expect(page).toHaveTitle(/^Inbox · Sales/)
  const takes = async (area: string) => {
    await bench.tell('onlyRoles', { of: [{ area, person: id, roles: [] }] })
    await page.clock.fastForward(61_000)
  }
  await takes('sales')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You have no role in Sales any more')
  await expect(main(page)).toContainText('Ask an administrator of that area')
  await expect(main(page)).not.toContainText('There is no such area')
  await expect(main(page).getByRole('link')).toHaveCount(3)
  await expectAccessible(page)
  // the address alone says nothing of what was there
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no such area, or you have no role in it')

  await page.goto(`${bench.address}/work/desk-three/cases`)
  const name = (await banner(page).getByRole('link').first().innerText()).trim()
  await takes('desk-three')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^You have no role in .+ any more$/)
  expect(name).not.toBe('')
  await main(page).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`^${bench.address}/work/desk-four/`))
})
