/**
 * Somebody of the company has answered the customer already (#2215): whoever has to say yes reads that above the buttons. From the letter of the customer to
 * the yes after which nothing goes out it is tried in `customers.e2e.ts`; here are the other answers that there can be.
 */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, read, talking } from './support/talk.ts'

/** For the comment that closes an issue: `PICTURES=<folder>` keeps them. */
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` })
}

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const KIM = { message: '12', by: 'Kim <b>Example</b>', at: '2027-01-02T09:12:00.000Z', text: 'It is\non its way.' }
const answer = (role: string, number: string, more: object) =>
  ({ role, caseKey: number, title: `Answer letter ${number}`, input: { text: 'We look for it.' }, amount: null, limits: [], agent: 'writer', askedBy: 'answered-check', because: null, ...more })

test('whoever is asked reads who has answered, when and what, and nothing of what stands in the mailbox of a person', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const long = `Dear customer, ${'x'.repeat(400)}`
  const many = await bench.tell('ask', answer(role, 'L-1', { answered: [{ ...KIM, message: '14', by: 'Lee Sample', text: long }, { ...KIM, message: '13', by: null }, KIM] }))
  const theirs = await bench.tell('ask', answer(role, 'L-2', { answered: [{ ...KIM, by: null, text: '' }] }))
  const none = await bench.tell('ask', answer(role, 'L-3', { askedBy: 'action:answer' }))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${many.id}`)
  const title = main.getByText('Somebody has answered the customer already', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(/^Kim <b>Example<\/b>, 2 Jan 2027/)).toBeVisible()
  await expect(main.getByText('It is\non its way.')).toHaveCount(2)
  await expect(main.getByText(long)).toBeVisible()
  await expect(main.getByText('Say yes only if this still has to be said.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Somebody else has answered the customer already, so a person decides whether this still goes out.')
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: /^Answer letter L-1/ }).boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${theirs.id}`)
  await expect(title).toBeVisible()
  await expect(main.getByText('It stands in the mailbox of a person, so only they read it.')).toBeVisible()
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Jemand hat dem Kunden schon geantwortet', { exact: true })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${none.id}`)
  await expect(main.getByRole('button', { name: /^Answer letter L-3/ })).toBeVisible()
  await expect(main.getByText('answered the customer')).toHaveCount(0)
})

test('the card in a conversation says it too, and a system that cannot tell it is named as that', async ({ bench, context }) => {
  // a made-up refund goes to no customer, so the answers about this request have it from here
  let answered: object[] | null = null
  await context.route(/\/approvals\/[^/]+(\/now)?$/, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    await route.fulfill({ response, json: route.request().url().endsWith('/now') ? { ...body, answered } : { ...body, isAnswer: true } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.11 back for ${number}.`, { invoices: { [number]: '48.11' } })
  const mine = card('Book a refund: EUR 48.11')
  await expect(mine.getByText('The system does not say whether somebody has answered the customer already.')).toBeVisible()
  answered = [{ by: KIM.by, at: KIM.at, text: KIM.text }]
  await page.reload()
  await expect(mine.getByText('Kim <b>Example</b> has answered the customer already')).toBeVisible()
  await expect(mine.getByText('That was after this was asked.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  const yes = mine.getByRole('button', { name: 'Yes, do it' })
  await read(yes)
  await picture(page, 'answered-in-a-talk')
  await yes.click()
  await expect(mine).toContainText('Mia said yes.')
  await expect(mine.getByText('answered the customer')).toHaveCount(0)
})
