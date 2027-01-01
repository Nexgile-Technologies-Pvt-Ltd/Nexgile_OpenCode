/** Somebody who works in very many areas, such as whoever looks after a Runtime with one area for each plant. The bench has more than 300 of them. */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'

const LONG_NAME = 'Kundendienst und Ersatzteilversorgung Donaudampfschifffahrt Süd-Ost'
const FEW = ['finance', 'sales', 'purchasing', 'legal', 'support', 'logistics', 'personnel', 'quality', 'marketing', 'services', 'north', 'south']

const main = (page: Page) => page.getByRole('main')
const choice = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Area / })
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Choose an area' })
const namesIn = async (page: Page) => dialog(page).getByRole('list', { name: /areas|area fits/ }).getByRole('link').allTextContents()
const allAreas = async (bench: Bench): Promise<string[]> => (await bench.tell('areasOfBench')).areas

test('with more than 300 areas they stand in the order of their names, and a few letters lead to one', async ({ page, context, bench }) => {
  const ids = await allAreas(bench)
  expect(ids.length).toBeGreaterThan(300)
  await bench.signInAs(context, 'Ada', Object.fromEntries(ids.map((id) => [id, ['auditor']])))
  await page.goto(bench.address)
  await expect(page.getByRole('heading', { level: 1, name: 'Choose an area' })).toBeVisible()
  const names = await main(page).getByRole('link').allTextContents()
  expect(names).toHaveLength(ids.length)
  expect(names).toEqual(names.toSorted(new Intl.Collator('en', { numeric: true }).compare))

  const find = main(page).getByRole('searchbox', { name: 'Find an area' })
  await find.fill('sud donau')
  await expect(main(page).getByRole('link')).toHaveText([LONG_NAME])
  await expect(page.getByRole('status')).toContainText('1 area fits.')
  await find.fill('no such words')
  await expect(main(page)).toContainText('No area has these words in its name.')
  await expect(main(page).getByRole('link')).toHaveCount(0)
  // several fit, and then Enter goes nowhere
  await find.fill('s')
  await find.press('Enter')
  await expect(page).toHaveURL(bench.address)
  await find.fill('legal')
  await find.press('Enter')
  await expect(page).toHaveURL(`${bench.address}/areas/legal/overview`)
})

test('in the frame a button opens the same search, the page stays, and the last areas stand first', async ({ page, context, bench }) => {
  const ids = await allAreas(bench)
  await bench.signInAs(context, 'Ada', Object.fromEntries(ids.map((id) => [id, ['auditor']])))
  for (const id of ['finance', 'sales', 'legal']) {
    await page.goto(`${bench.address}/areas/${id}/access`)
    await expect(page.getByRole('heading', { level: 1, name: 'People and keys' })).toBeVisible()
  }
  await expect(choice(page)).toHaveAccessibleName('Area Legal')
  await choice(page).click()
  await expect(dialog(page).getByRole('searchbox')).toBeFocused()
  await expect(dialog(page).getByRole('list', { name: 'Where you were last' }).getByRole('link')).toHaveText(['Sales', 'Finance'])
  await expect(dialog(page).locator('a[aria-current]')).toHaveText(['Legal'])
  await expectAccessible(page)
  // Escape leaves everything as it was, and the keyboard is where it was
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(choice(page)).toBeFocused()
  await expect(page).toHaveURL(`${bench.address}/areas/legal/access`)

  await choice(page).press('Enter')
  await page.keyboard.type('purch')
  await expect.poll(() => namesIn(page)).toEqual(['Purchasing'])
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${bench.address}/areas/purchasing/access`)
  await expect(dialog(page)).toHaveCount(0)
  await expect(choice(page)).toHaveAccessibleName('Area Purchasing')
  await choice(page).click()
  await dialog(page).getByRole('list', { name: 'Where you were last' }).getByRole('link', { name: 'Finance' }).click()
  await expect(page).toHaveURL(`${bench.address}/areas/finance/access`)
  await expect(dialog(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(`${bench.address}/areas/purchasing/access`)
  // the next time it begins where the person was last
  await page.goto(bench.address)
  await expect(page).toHaveURL(`${bench.address}/areas/purchasing/overview`)
})

test('somebody left who had roles in several of more than 300 areas: each of them is named, and no more than six are asked at once', async ({ page, context, bench }) => {
  const ids = await allAreas(bench)
  const email = 'left.of.many@acme.test'
  await bench.signInAs(context, 'Left Of Many', { legal: ['operator'], north: ['auditor'], marketing: ['auditor'] }, { email })
  await bench.signInAs(context, 'Ada', Object.fromEntries(ids.map((id) => [id, ['administrator']])))
  await page.goto(`${bench.address}/areas/legal/access`)
  await expect(main(page).getByText('Left Of Many').first()).toBeVisible()
  const now = { asked: 0, most: 0, all: 0 }
  await page.route(/\/api\/v1\/areas\/[^/]+\/people\?.*search=/, async (route) => {
    now.all++
    now.most = Math.max(now.most, ++now.asked)
    const answer = await route.fetch()
    now.asked--
    await route.fulfill({ response: answer })
  })
  await main(page).getByRole('button', { name: 'Left Of Many has left' }).click()
  await main(page).getByRole('button', { name: 'Take every role away' }).click()
  await expect(main(page).getByRole('link', { name: 'Marketing' })).toBeVisible({ timeout: 30_000 })
  await expect(main(page).getByRole('link', { name: 'North' })).toBeVisible()
  expect(now.all).toBeGreaterThanOrEqual(ids.length - 1)
  expect(now.most).toBeLessThanOrEqual(6)
})

test('no agent here, and a role in more than 300 other areas: some of them are asked, and the page leads to the choice', async ({ page, context, bench }) => {
  const ids = await allAreas(bench)
  await bench.signInAs(context, 'Ada', Object.fromEntries(ids.map((id) => [id, ['helper']])))
  const asked = new Set<string>()
  page.on('request', (request) => {
    const area = /\/areas\/([^/]+)\/conversations\/agents/.exec(request.url())?.[1]
    if (area !== undefined) asked.add(area)
  })
  const { areas } = (await (await context.request.get(`${bench.address}/api/v1/me`)).json()) as { areas: Array<{ id: string; features?: string[] }> }
  const withChat = areas.filter(({ features }) => features?.includes('chat')).map(({ id }) => id)
  await page.goto(`${bench.address}/work/${withChat.at(-1)}/chat`)
  await expect(page.getByRole('heading', { level: 1, name: 'There is no agent for you yet' })).toBeVisible()
  await expect(main(page)).toContainText(`You can work in ${withChat.length - 13} more areas. Choose one at the top.`)
  expect(asked.size).toBeLessThanOrEqual(13)
  await expectAccessible(page)
})

test('twelve areas are a list as before, and in the order of their names', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', Object.fromEntries(FEW.map((id) => [id, ['auditor']])))
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(page.getByRole('combobox', { name: 'Area' }).locator('option')).toHaveText(['Finance', LONG_NAME, 'Legal', 'Logistics', 'Marketing', 'North', 'Personnel', 'Purchasing', 'Quality', 'Sales', 'South', 'Support'])
  await page.goto(`${bench.address}/areas/nowhere`)
  await expect(main(page).getByRole('link')).toHaveCount(12)
  await expect(main(page).getByRole('searchbox')).toHaveCount(0)
})

for (const where of ['a phone', 'a low window'] as const) {
  test(`on ${where} the search has room, in German too`, async ({ browser, browserName, bench }) => {
    const context = await browser.newContext(where === 'a phone' ? phone(browserName) : { viewport: { width: 800, height: 320 } })
    const ids = await allAreas(bench)
    await bench.signInAs(context, 'Ada', Object.fromEntries(ids.map((id) => [id, ['auditor']])))
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/services/access`)
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
    await page.getByRole('banner').getByRole('button', { name: /^Bereich / }).click()
    const box = page.getByRole('dialog', { name: 'Bereich wählen' })
    await box.getByRole('searchbox', { name: 'Bereich suchen' }).fill('süd')
    await expect(box.getByRole('link', { name: LONG_NAME })).toBeInViewport()
    await expect(box.getByRole('button', { name: 'Schließen' })).toBeInViewport()
    await fits(page)
    await context.close()
  })
}
