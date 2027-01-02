/**
 * An email is written to somebody else, and our mailbox stands only in its copy (#2215): whoever is asked for a yes reads that above the buttons, in the list
 * and on the card in a conversation, and such a request is none of the "others like this one" that somebody ticks off together.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TITLE = 'The email behind this is written to somebody else'
const cancel = (role: string, number: string, more: object = {}) => ({
  role, caseKey: number, hours: 30, title: `Cancel the order ${number}`, input: { order_id: number }, amount: null, limits: [], together: 'Orders are alike.', ...more,
})

test('whoever is asked reads above the buttons that the email is written to somebody else, and the request waits alone', async ({ context, bench }) => {
  const role = `orders-${crypto.randomUUID().slice(0, 8)}`
  const [plain, other, copy, both] = [
    await bench.tell('ask', cancel(role, 'O-1')), await bench.tell('ask', cancel(role, 'O-2')), await bench.tell('ask', cancel(role, 'O-3', { mailInCopy: true })),
    await bench.tell('ask', cancel(role, 'O-4', { mailInCopy: true, mailSender: 'not_proven' })),
  ]
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')

  await page.goto(`${bench.address}/areas/${AREA}/inbox`)
  const line = (number: string) => main.getByRole('listitem').filter({ hasText: number })
  await expect(line('O-3')).toContainText('Only in the copy of the email')
  await expect(line('O-4')).toContainText('Only in the copy of the email')
  await expect(line('O-1')).not.toContainText('copy')
  await expectAccessible(page)

  await line('O-3').getByRole('link').click()
  const title = main.getByText(TITLE)
  await expect(title).toBeVisible()
  await expect(main.getByText(/^The mailbox that it came into stands only in its copy\. .+ Ask them before you say yes, or say no\.$/)).toBeVisible()
  const yes = main.getByRole('button', { name: /^Cancel the order O-3/ })
  await expect(yes).toBeVisible()
  expect((await title.boundingBox())!.y).toBeLessThan((await yes.boundingBox())!.y)
  await expect(page.getByRole('region', { name: 'Others like this one' })).toHaveCount(0)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Die E-Mail dahinter ist an jemand anderen gerichtet')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  // and beside it that nobody knows who has sent it
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${both.id}`)
  await expect(main.getByText('Nothing proves who sent the email behind this')).toBeVisible()
  await expect(title).toBeVisible()
  await fits(page)

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${plain.id}`)
  const others = page.getByRole('region', { name: 'Others like this one' })
  await expect(others.getByRole('checkbox')).toHaveCount(2)
  await expect(others.getByRole('checkbox', { name: 'O-2' })).toBeVisible()
  await expect(title).toHaveCount(0)
  // one that is sent all the same, by a page that is older, is not taken with the others
  const answer = await page.request.post(`${bench.address}/api/v1/areas/${AREA}/approvals/decide-together`, { data: { approvals: [plain.id, copy.id, other.id], answer: 'yes' }, headers: { origin: new URL(bench.address).origin } })
  expect((await answer.json()).results.map(({ outcome }: { outcome: string }) => outcome)).toEqual(['taken', 'not_together', 'taken'])
})

test('the card in a conversation says it too', async ({ bench, context }) => {
  // a conversation begins with no email, so the answer about this request has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), mailInCopy: true } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.07 back for ${number}.`, { invoices: { [number]: '48.07' } })
  const mine = card('Book a refund: EUR 48.07')
  await expect(mine.getByText(TITLE)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await mine.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(mine).toContainText('Mia said yes.')
  await expect(mine.getByText(TITLE)).toHaveCount(0)
})
