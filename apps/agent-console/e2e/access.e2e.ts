/** The page "People and keys": somebody has left (#1569), and an administrator lets the traces hold the values of the cases for a time (CNS-5). */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { saidIn } from './support/said.ts'

const part = (page: Page) => page.getByRole('region', { name: 'Values of the cases in traces' })

test('an administrator lets the values into the traces with a reason and for a time, and takes them out again', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Dora of access', { finance: ['administrator'], sales: ['administrator'] })
  await page.goto(`${bench.address}/areas/finance/access`)
  await expect(part(page)).toContainText('hold no values of the cases')
  await expectAccessible(page)
  const [reason, show] = [part(page).getByLabel('Why the values are needed'), part(page).getByRole('button', { name: 'Let the traces hold the values' })]
  // nothing goes out without words
  await reason.fill('   ')
  await show.click()
  await expect(part(page)).toContainText('hold no values of the cases')
  await reason.fill('A step is slow. رقم 发票 🧾')
  await page.keyboard.press('Tab')
  await expect(part(page).getByLabel('For how long')).toBeFocused()
  await part(page).getByLabel('For how long').selectOption('One day')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(part(page)).toContainText('The traces hold the values of the cases until')
  await expectAccessible(page)
  await page.reload()
  await expect(part(page)).toContainText('The traces hold the values of the cases until')
  // only there
  await page.goto(`${bench.address}/areas/sales/access`)
  await expect(part(page)).toContainText('hold no values of the cases')
  await page.setViewportSize({ width: 320, height: 640 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.goto(`${bench.address}/areas/finance/access`)
  await part(page).getByRole('button', { name: 'Take the values out again now' }).dblclick()
  await expect(reason).toBeVisible()
  await expect(reason).toHaveValue('')
})

test('an auditor sees how it is and changes nothing; without an answer the page says that nobody knows', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Rita of access', { legal: ['auditor'] })
  await page.goto(`${bench.address}/areas/legal/access`)
  await expect(part(page)).toContainText('hold no values of the cases')
  await expect(part(page).getByRole('button')).toHaveCount(0)
  await bench.signInAs(context, 'Dora of access', { legal: ['administrator'] })
  await page.reload()
  let isAway = false
  await page.route('**/telemetry/content', (route) => {
    if (route.request().method() === 'PUT') isAway = true
    return isAway ? route.abort() : route.continue()
  })
  await part(page).getByLabel('Why the values are needed').fill('A step is slow')
  await part(page).getByRole('button', { name: 'Let the traces hold the values' }).click()
  await expect(part(page)).toContainText('No answer came, so it is not known whether this was changed.')
  await expect(part(page)).toContainText('hold no values of the cases')
  // as soon as the page hears what holds, it says that nothing was changed
  isAway = false
  await expect(part(page)).toContainText('No answer came, and it was not done.')
  await expect(part(page)).toContainText('hold no values of the cases')
})

const people = (page: Page) => page.getByRole('region', { name: 'People', exact: true })

test('somebody has left: an administrator takes every role away, after a second look, with the keyboard alone', async ({ page, context, bench }) => {
  // they were here once
  await bench.signInAs(context, 'Gina who leaves', { services: ['operator', 'finance-lead'] })
  await bench.signInAs(context, 'Dora of the people', { services: ['administrator'] })
  await page.goto(`${bench.address}/areas/services/access`)
  const gina = people(page).getByRole('listitem').filter({ hasText: 'Gina who leaves' })
  await expect(gina).toContainText('Last here on')
  // nobody says it of themselves
  await expect(people(page).getByRole('listitem').filter({ hasText: 'Dora of the people' }).getByRole('button')).toHaveCount(0)
  const has = gina.getByRole('button', { name: 'Gina who leaves has left' })
  await has.focus()
  await page.keyboard.press('Enter')
  await expect(gina).toContainText('loses every role in this area at once')
  await expectAccessible(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(has).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(gina.getByRole('button', { name: 'Take every role away' })).toBeFocused()
  await page.setViewportSize({ width: 320, height: 640 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.keyboard.press('Enter')
  await expect(gina).toHaveCount(0)
  await expect(saidIn(people(page))).toContainText('Gina who leaves has no role in this area any more.')
  await expect(people(page).getByRole('heading')).toBeFocused()
  await expectAccessible(page)
  await page.reload()
  await expect(people(page)).toContainText('Dora of the people')
  await expect(gina).toHaveCount(0)
})

test('an auditor has no such button; without an answer the page says that nobody knows, and another one was faster', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Hugo who leaves', { services: ['operator'] })
  await bench.signInAs(context, 'Rita of the people', { services: ['auditor'] })
  await page.goto(`${bench.address}/areas/services/access`)
  await expect(people(page)).toContainText('Hugo who leaves')
  await expect(people(page).getByRole('button')).toHaveCount(0)
  await bench.signInAs(context, 'Dora of the people', { services: ['administrator'] })
  await page.reload()
  const hugo = people(page).getByRole('listitem').filter({ hasText: 'Hugo who leaves' })
  await page.route('**/people/*', (route) => (route.request().method() === 'DELETE' ? route.abort() : route.continue()))
  await hugo.getByRole('button').click()
  await hugo.getByRole('button', { name: 'Take every role away' }).click()
  await expect(hugo.getByRole('alert')).toContainText('No answer came')
  await page.unroute('**/people/*')
  // the answer got lost, and it was done all the same
  await page.route('**/people/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    await route.fetch()
    await route.continue()
  })
  await hugo.getByRole('button', { name: 'Take every role away' }).click()
  await expect(saidIn(people(page))).toContainText('Hugo who leaves has no role in this area any more.')
  await expect(hugo).toHaveCount(0)
})
