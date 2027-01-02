/**
 * An email says that it comes from Anna, and nothing proves it (#2215): whoever is asked for a yes reads that above the buttons, in the list and on the card in a
 * conversation, and such a request is none of the "others like this one" that somebody ticks off together.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const change = (role: string, number: string, mailSender?: 'not_proven' | 'failed') => ({
  role, caseKey: number, hours: 30, title: `Change the bank account of ${number}`, input: { supplier_id: number }, amount: null, limits: [], together: 'Changes are alike.', ...(mailSender && { mailSender }),
})

test('whoever is asked reads above the buttons that nothing proves the sender, and the request waits alone', async ({ context, bench }) => {
  const role = `accounts-${crypto.randomUUID().slice(0, 8)}`
  const [plain, other, open, failed] = [
    await bench.tell('ask', change(role, 'SUP-1')), await bench.tell('ask', change(role, 'SUP-2')), await bench.tell('ask', change(role, 'SUP-3', 'not_proven')), await bench.tell('ask', change(role, 'SUP-4', 'failed')),
  ]
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')

  await page.goto(`${bench.address}/areas/${AREA}/inbox`)
  const line = (number: string) => main.getByRole('listitem').filter({ hasText: number })
  await expect(line('SUP-3')).toContainText('Sender of the email not proven')
  await expect(line('SUP-4')).toContainText('Check of the email’s sender failed')
  await expect(line('SUP-1')).not.toContainText('ender')
  await expectAccessible(page)

  await line('SUP-3').getByRole('link').click()
  const title = main.getByText('Nothing proves who sent the email behind this')
  await expect(title).toBeVisible()
  await expect(main.getByText(/^Anybody can write any address into an email\. Before you say yes .+ telephone number that you know already\.$/)).toBeVisible()
  const yes = main.getByRole('button', { name: /^Change the bank account of SUP-3/ })
  await expect(yes).toBeVisible()
  expect((await title.boundingBox())!.y).toBeLessThan((await yes.boundingBox())!.y)
  await expect(page.getByRole('region', { name: 'Others like this one' })).toHaveCount(0)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Nichts belegt, wer die E-Mail dahinter gesendet hat')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${failed.id}`)
  await expect(main.getByText('The email behind this does not seem to come from its sender')).toBeVisible()
  await fits(page)

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${plain.id}`)
  const others = page.getByRole('region', { name: 'Others like this one' })
  await expect(others.getByRole('checkbox')).toHaveCount(2)
  await expect(others.getByRole('checkbox', { name: 'SUP-2' })).toBeVisible()
  await expect(main.getByText('behind this')).toHaveCount(0)
  // one that is sent all the same, by a page that is older, is not taken with the others
  const answer = await page.request.post(`${bench.address}/api/v1/areas/${AREA}/approvals/decide-together`, { data: { approvals: [plain.id, open.id, other.id], answer: 'yes' }, headers: { origin: new URL(bench.address).origin } })
  expect((await answer.json()).results.map(({ outcome }: { outcome: string }) => outcome)).toEqual(['taken', 'not_together', 'taken'])
})

test('the card in a conversation says it too', async ({ bench, context }) => {
  // an agent that reads mails in a conversation needs a mailbox, so the answer about this request has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), mailSender: 'not_proven' } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.07 back for ${number}.`, { invoices: { [number]: '48.07' } })
  const mine = card('Book a refund: EUR 48.07')
  await expect(mine.getByText('Nothing proves who sent the email behind this')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await mine.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(mine).toContainText('Mia said yes.')
  await expect(mine.getByText('behind this')).toHaveCount(0)
})
