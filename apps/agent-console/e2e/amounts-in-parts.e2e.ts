/**
 * A person is asked from 500 euros on, and the money goes in parts of 499 (#2215). Small ones are added up, and whoever is asked for a small one reads why: on the page,
 * and in the card of a conversation. What is added up, and when, is tested with the real database (`amounts-in-parts.integration.ts`).
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const parts = (sum: string, count: number) => ({ before: { sum, count, since: '2026-12-28T10:00:00.000Z' }, over: '500.00', currency: 'EUR', same: ['cus-1001'] })

test('a small one says on its page why somebody is asked, in both languages, and the sentence stays after the yes', async ({ context, bench }) => {
  const role = `refunds-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await bench.tell('ask', {
    role, caseKey: 'INV-4711', hours: 30, title: 'Pay back INV-4711', input: { invoice_id: 'INV-4711', customer_id: 'cus-1001', amount: '499.00', currency: 'EUR' }, amount: { value: '499.00', currency: 'EUR' }, limits: [], because: null,
    inParts: { ...parts('498', 2), withinMs: 30 * 86_400_000 },
  })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText('Small ones are added up')).toBeVisible()
  const said = main.getByText(/Since 28 Dec 2026, 2 others for cus-1001 went out without a yes: EUR\s498\.00 together\. With this one it is more than EUR\s500\.00\./)
  await expect(said).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText(/Seit dem 28\. Dez\. 2026 .*cus-1001.*498,00\sEUR.*500,00\sEUR/)).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Pay back INV-4711: EUR 499.00' }).click()
  await expect(main).toContainText('You said yes to “Pay back INV-4711: EUR 499.00”.')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(said).toBeVisible()
})

test('the card in a conversation says it too', async ({ bench, context }) => {
  // how the Runtime adds them up is tested beside it, so the answer about this request has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), inParts: parts('499', 1) } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.07 back for ${number}.`, { invoices: { [number]: '48.07' } })
  const mine = card('Book a refund: EUR 48.07')
  await expect(mine.getByText('Small ones are added up')).toBeVisible()
  await expect(mine.getByText(/Since 28 Dec 2026, one other for cus-1001 went out without a yes: EUR\s499\.00\. With this one it is more than EUR\s500\.00\./)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
})
