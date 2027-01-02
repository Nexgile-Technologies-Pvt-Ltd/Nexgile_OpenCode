/**
 * The money for a supplier goes to another bank account than before, and it is a small one (#2215). Whoever is asked reads that on the page and in the card of a conversation,
 * with both accounts beside each other. Which place is known, and for how long, is tested with the real database (`known-places.integration.ts`).
 */
import type { BrowserContext } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const [OLD, NEW] = ['DE89370400440532013000', 'GB29NWBK60161331926819']
const another = { kind: 'another', to: [NEW], for: ['K-1042'], count: 12, since: '2026-03-03T10:00:00.000Z', last: '2026-11-12T10:00:00.000Z', was: [OLD], isHidden: false }
/** Where the last one went stands in another case, which the Runtime reads (`known-places.integration.ts`), so the answer about this request has it from here. */
const say = (context: BrowserContext, elsewhere: object) =>
  context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), elsewhere } })
  })

test('a payment of 84 euros to another account says so on its page, in both languages and on a telephone', async ({ context, bench }) => {
  const role = `payments-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await bench.tell('ask', {
    role, caseKey: 'RE-2291', hours: 30, title: 'Pay the invoice RE-2291', input: { invoice_id: 'RE-2291', supplier: 'K-1042', amount: '84.00', currency: 'EUR' }, amount: { value: '84.00', currency: 'EUR' }, limits: [], because: null,
  })
  await say(context, another)
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText('Goes somewhere else than before')).toBeVisible()
  await expect(main.getByText('For K-1042, 12 went to other places since 3 Mar 2026, the last one on 12 Nov 2026.')).toBeVisible()
  for (const iban of [OLD, NEW]) await expect(main.getByText(iban, { exact: true })).toBeVisible()
  await expect(main.getByText(/Before you say yes, ask them in a way that you knew before/)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Geht woandershin als bisher')).toBeVisible()
  await expect(main.getByText(/Fragen Sie dort nach, bevor Sie Ja sagen/)).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Pay the invoice RE-2291: EUR 84.00' }).click()
  await expect(main).toContainText('You said yes to “Pay the invoice RE-2291: EUR 84.00”.')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText('Goes somewhere else than before')).toBeVisible()
  await expect(main.getByText(/Before you say yes/)).toHaveCount(0)
})

test('the card in a conversation says it too, and that the account is hidden where the area hides it', async ({ bench, context }) => {
  await say(context, { ...another, to: ['[iban 1 xhwrc]'], count: 1, was: null, isHidden: true })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.07 back for ${number}.`, { invoices: { [number]: '48.07' } })
  const mine = card('Book a refund: EUR 48.07')
  await expect(mine.getByText('Goes somewhere else than before')).toBeVisible()
  await expect(mine.getByText('For K-1042, one went to another place on 12 Nov 2026.')).toBeVisible()
  await expect(mine.getByText(/Where it goes is hidden here, so you cannot compare the two/)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
})
