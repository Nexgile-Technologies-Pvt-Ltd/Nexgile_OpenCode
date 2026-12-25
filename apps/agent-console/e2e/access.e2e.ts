/** The page "People and keys": an administrator lets the traces hold the values of the cases for a time (CNS-5). */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'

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
  await page.route('**/telemetry/content', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()))
  await part(page).getByLabel('Why the values are needed').fill('A step is slow')
  await part(page).getByRole('button', { name: 'Let the traces hold the values' }).click()
  await expect(part(page)).toContainText('No answer came, so it is not known whether this was changed.')
  await expect(part(page)).toContainText('hold no values of the cases')
})
