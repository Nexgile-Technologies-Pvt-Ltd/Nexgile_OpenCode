/**
 * Who gets this email, and who sees whom (#2215): whoever is asked for a yes reads above the buttons which address the agent has read nowhere, and gives it
 * the right one with one press.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, read, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const WRONG = { path: '/to/1', address: 'mara@hil.test', near: ['mara@hill.test'] }
const mail = (role: string, number: string, more: object) =>
  ({ role, caseKey: number, title: `Send the letter ${number}`, input: { to: ['bo@hill.test', 'Mara Hill <mara@hil.test>'], subject: 'Your lamps' }, amount: null, limits: [], agent: 'writer', ...more })

test('whoever is asked reads which address stands nowhere, and gives the agent the one that it has read', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const asked = await bench.tell('ask', mail(role, 'L-1', { askedBy: 'address-check', because: null, unread: [WRONG] }))
  const both = await bench.tell('ask', mail(role, 'L-2', { askedBy: 'system-check', because: null, asksFirst: ['strangers'], unread: [{ ...WRONG, near: [] }] }))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('to › 2: the agent has read this address nowhere')
  await expect(title).toBeVisible()
  await expect(main.getByText('“mara@hil.test” stands in nothing that the agent had for this work. It has read mara@hill.test.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('An address in this request stands in nothing that the agent has read')
  const no = main.getByRole('button', { name: 'No, take mara@hill.test' })
  await expect(no).toBeVisible()
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('to › 2: Diese Adresse hat der Agent nirgends gelesen')).toBeVisible()
  await expect(main.getByText('„mara@hil.test“ steht in nichts, was der Agent für diese Arbeit hatte. Gelesen hat er mara@hill.test.')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Nein, nehmen Sie mara@hill.test' })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await no.click()
  await expect(page.getByText('You said no to “Send the letter L-1”.')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({
    state: 'refused',
    decisions: [{ answer: 'no', reason: 'The address is mara@hill.test, not mara@hil.test.', wanted: { to: ['bo@hill.test', 'Mara Hill <mara@hill.test>'], subject: 'Your lamps' } }],
  })

  // one that is like none, in a mail to people of different companies
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${both.id}`)
  await expect(main.getByText('If it is wrong, what is sent to it reaches somebody else. Look it up before you say yes.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('This goes to people of different companies at once, and each of them sees the addresses of the others')
  await expect(main.getByRole('button', { name: /^No, take/ })).toHaveCount(0)
  await expectAccessible(page)
  await fits(page)
})

test('the card in a conversation says it too', async ({ bench, context }) => {
  // a made-up refund has no address, so the answer about this request has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), unread: [{ ...WRONG, path: ['to', '1'], phone: null }] } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.09 back for ${number}.`, { invoices: { [number]: '48.09' } })
  const mine = card('Book a refund: EUR 48.09')
  await expect(mine.getByText('It has read mara@hill.test.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  // the card is drawn anew in the narrow window, and a yes counts only after its first moment
  const yes = mine.getByRole('button', { name: 'Yes, do it' })
  await read(yes)
  await yes.click()
  await expect(mine).toContainText('Mia said yes.')
  await expect(mine.getByText('It has read')).toHaveCount(0)
})
