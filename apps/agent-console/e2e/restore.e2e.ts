/** After the database came back from a backup: what everybody sees, and the operator who opens the area again (SHP-2, docs/agents/restore.md). */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { saidByFrame } from './support/said.ts'

const BANNER = 'After a restore, no action leaves this area'

test('an operator reads what waits, says what was compared, and opens the area', async ({ context, bench }) => {
  await bench.tell('restored', { area: 'finance', notThere: 2, unclear: 1 })
  await bench.signInAs(context, 'Olga', { finance: ['operator'], sales: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  await expect(banner).toContainText('The database came back from a backup. It is as it was on 24 December 2026 at')
  await expect(banner).toContainText('2 actions wait that their business systems do not show.')
  await expect(banner).toContainText('Of 1 action nobody can tell whether it happened.')
  await expectAccessible(page)

  // it stands over every page of the area, and not over those of another one
  await banner.getByRole('link', { name: 'See them in the inbox' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()
  await expect(page.getByText('"book-refund" waits after the restore')).toHaveCount(2)
  await expect(page.getByText('Was "book-refund" done before the restore?')).toHaveCount(1)
  await expect(banner).toBeVisible()
  await page.getByRole('combobox', { name: 'Area' }).selectOption('Sales')
  await expect(page).toHaveURL(/areas\/sales/)
  await expect(banner).toBeHidden()
  await page.goBack()

  await banner.getByRole('button', { name: 'Open the area…' }).click()
  const field = banner.getByRole('textbox', { name: 'What did you compare, and with what result?' })
  await expect(field).toBeFocused()
  await banner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(banner).toContainText('Write a sentence')
  await expect(field).toHaveAccessibleDescription(/Write a sentence/)
  await expectAccessible(page)
  await field.fill('Compared the list of refunds of 24 December: two are missing.')
  await banner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(saidByFrame(page).getByText('The area is open again.')).toBeVisible()
  await expect(banner).toBeHidden()
  // what waited for the area alone goes on, and what nobody can tell still waits. The list itself asks again after half a minute
  await page.reload()
  await expect(page.getByText('"book-refund" waits after the restore')).toHaveCount(0)
  await expect(page.getByText('Was "book-refund" done before the restore?')).toHaveCount(1)
  await expectAccessible(page)
})

test('others only read it, on a phone and in German too', async ({ browser, bench }) => {
  await bench.tell('restored', { area: 'legal', unclear: 2 })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  await bench.signInAs(context, 'Ada', { legal: ['auditor', 'approver', 'administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/legal/overview`)
  const banner = page.getByRole('region', { name: 'Nach einer Wiederherstellung verlässt keine Aktion diesen Bereich' })
  await expect(banner).toContainText('Bei 2 Aktionen kann niemand sagen, ob sie geschehen sind.')
  await expect(banner.getByRole('button')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectAccessible(page)
  await context.close()
})

test('while the other Runtime works nobody can open it, and when somebody was faster the page says so', async ({ context, bench }) => {
  await bench.signInAs(context, 'Otto', { support: ['operator'] })
  await bench.tell('restored', { area: 'support', notThere: 1 })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/support/overview`)
  const banner = page.getByRole('region', { name: BANNER })
  await banner.getByRole('button', { name: 'Open the area…' }).click()
  await banner.getByRole('textbox').fill('Compared it.')
  const other = await context.newPage()
  await other.goto(`${bench.address}/areas/support/overview`)
  const itsBanner = other.getByRole('region', { name: BANNER })
  await itsBanner.getByRole('button', { name: 'Open the area…' }).click()
  await itsBanner.getByRole('textbox').fill('Compared it first.')
  await itsBanner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(saidByFrame(other).getByText('The area is open again.')).toBeVisible()
  await banner.getByRole('button', { name: 'Open the area now' }).click()
  await expect(banner).toBeHidden()

  await bench.tell('restored', { area: 'support', otherRuns: true })
  await page.reload()
  await expect(banner).toContainText('The Runtime from which this database was copied still works. Stop it first')
  await expect(banner.getByRole('button')).toHaveCount(0)
})
