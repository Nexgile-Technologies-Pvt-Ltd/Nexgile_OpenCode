/**
 * The same invoice comes twice, once by email and once on paper (#2215). On the paper, a scanner has taken zeros for letters. The Runtime does not pay it a second time by
 * itself: a person reads that the same was done for a number that reads like this one, and gets to that run with one press.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, read, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }

test('a number that reads like one that was paid: the card and the page of the approval say what was done before, and after a no nothing goes out', async ({ bench, context }) => {
  const area = 'talk-two'
  const own = invoice().toUpperCase()
  const [email, paper] = [`${own}-0815`, `${own}_O8I5`]
  const { page, card, write } = await talking(bench, context, `Please pay 48.11 back for ${email}.`, { area, roles: ['employee', 'operator'], invoices: { [email]: '48.11', [paper]: '50.11' } })
  const title = 'Book a refund: EUR 48.11'
  const LOOKS = 'This looks like something that was done already'
  await expect(card(title)).not.toContainText(LOOKS)
  await read(card(title).getByRole('button', { name: 'Yes, do it' }))
  await card(title).getByRole('button', { name: 'Yes, do it' }).click()
  await expect(page.getByText(`EUR 48.11 for ${email} is on its way.`)).toBeVisible()

  // the reminder on paper has a fee on it
  await write(`Please pay 50.11 back for ${paper}.`)
  const second = card('Book a refund: EUR 50.11')
  await expect(second).toContainText(paper)
  await expect(second).toContainText(LOOKS)
  await expect(second).toContainText(new RegExp(`, for a number that reads like this one: ${email}, EUR\\s48\\.11 Open that run`))
  await expect(second.getByRole('button', { name: 'Yes, do it' })).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)

  const inbox = await context.newPage()
  const main = inbox.getByRole('main')
  await inbox.goto(`${bench.address}/areas/${area}/inbox`)
  await main.getByRole('listitem').filter({ hasText: /EUR\s50\.11/ }).getByRole('link').click()
  await expect(main.getByText(LOOKS)).toBeVisible()
  await expect(main.getByText('such as the paper of an invoice that came by email before', { exact: false })).toBeVisible()
  await expectAccessible(inbox)
  await inbox.setViewportSize(PHONE)
  await fits(inbox)
  await inbox.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Das sieht aus wie etwas, das schon ausgeführt wurde')).toBeVisible()
  await expect(main.getByText(new RegExp(`, für eine Nummer, die sich genauso liest: ${email}, 48,11\\sEUR Diesen Lauf öffnen$`))).toBeVisible()
  await fits(inbox)
  await inbox.getByLabel('Sprache').selectOption('en')
  await main.getByRole('link', { name: 'Open that run' }).click()
  await expect(inbox).toHaveURL(/\/runs\/[^/]+$/)
  await expect(main).toContainText(email)
  await inbox.close()

  await read(second.getByRole('button', { name: 'No', exact: true }))
  await second.getByRole('button', { name: 'No', exact: true }).click()
  await second.getByRole('textbox').fill('This is the paper of the same invoice.')
  await second.getByRole('button', { name: 'Say no' }).click()
  await expect(second).toContainText('Mia said no.')
  await expect(second).not.toContainText(LOOKS)
  const { refunds } = await bench.tell('booked', { invoices: [email, paper] })
  expect(refunds).toEqual([{ invoiceId: email, amount: '48.11' }])
})
