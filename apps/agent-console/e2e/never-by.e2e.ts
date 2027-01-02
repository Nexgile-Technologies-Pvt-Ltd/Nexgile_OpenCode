/**
 * An expense report is about Anna, and Anna is one of those who may say yes to it (#2215). Who is asked in her place reads whom it is about, she finds nothing of it, and
 * where the package says nothing she reads that her own address stands there. Who is kept out, and when, is tested with the real database (`never-by.integration.ts`).
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const newRole = () => `reports-${crypto.randomUUID().slice(0, 8)}`
/** Nobody of another test has this address. */
const address = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}@acme.test`
const report = (role: string, employee: string) => ({
  role, caseKey: 'REP-2291', hours: 30, title: 'Pay the report REP-2291', input: { invoice_id: 'REP-2291', employee, amount: '840.00', currency: 'EUR' }, amount: { value: '840.00', currency: 'EUR' }, limits: [], because: null,
})

test('a report of Anna: Ben reads whom it is about, in both languages, and Anna finds nothing of it', async ({ browser, context, bench }) => {
  const [role, anna] = [newRole(), address('anna')]
  const { id } = await bench.tell('ask', { ...report(role, anna), never: [anna] })
  await bench.signInAs(context, 'Ben Becker', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText(`Not asked, because it is about this person: ${anna}.`)).toBeVisible()
  await expect(main.getByText('This may be about you')).toHaveCount(0)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText(`Nicht gefragt, weil es um diese Person geht: ${anna}.`)).toBeVisible()
  await fits(page)

  const hers = await browser.newContext()
  await bench.signInAs(hers, 'Anna Albers', { [AREA]: ['approver', role] }, { email: anna })
  const her = await hers.newPage()
  await her.goto(`${bench.address}/areas/${AREA}/inbox?role=${role}`)
  await expect(her.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  await expect(her.getByRole('main').getByText('REP-2291')).toHaveCount(0)
  await her.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(her.getByRole('main').getByRole('button', { name: /REP-2291/ })).toHaveCount(0)
  await expect(her.getByText('840.00')).toHaveCount(0)
  await hers.close()
})

test('whoever sees every case of the area reads why they cannot decide about themselves', async ({ context, bench }) => {
  const [role, olga] = [newRole(), address('olga')]
  const { id } = await bench.tell('ask', { ...report(role, olga), never: [olga] })
  await bench.signInAs(context, 'Olga Operator', { [AREA]: ['operator', role] }, { email: olga })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByText('This is about you, so another person has to decide.')).toBeVisible()
  await expect(main.getByRole('button', { name: /^Pay the report/ })).toHaveCount(0)
  await expectAccessible(page)
})

test('a package that says nothing: Anna reads that her own address stands there, and everybody reads it beside her yes', async ({ context, bench }) => {
  const [role, anna] = [newRole(), address('anna')]
  const { id } = await bench.tell('ask', report(role, anna))
  await bench.signInAs(context, 'Anna Albers', { [AREA]: ['approver', role] }, { email: anna })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText('This may be about you')).toBeVisible()
  await expect(main.getByText('Your own email address stands in this request.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Das kann Sie selbst betreffen')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: /^Pay the report REP-2291/ }).click()
  await expect(main).toContainText('You said yes to')
  await bench.signInAs(context, 'Ben Becker', { [AREA]: ['approver', role] })
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText('Their own email address stood in the request.')).toBeVisible()
  await expect(main.getByText('This may be about you')).toHaveCount(0)
  await expectAccessible(page)
})

test('a question says whom it is about too', async ({ context, bench }) => {
  const [role, anna] = [newRole(), address('anna')]
  const { id } = await bench.tell('question', { role, title: 'Are these receipts all right?', never: [anna, address('kim')] })
  await bench.signInAs(context, 'Ben Becker', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(page.getByRole('main').getByText(`Not asked, because it is about them: ${anna} and kim-`)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
})

test('the card in a conversation says both', async ({ bench, context }) => {
  // whom the Runtime keeps out is tested beside it, so the answer about this request has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), neverBy: ['anna@acme.test'], isAboutYou: true } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.07 back for ${number}.`, { invoices: { [number]: '48.07' } })
  const mine = card('Book a refund: EUR 48.07')
  await expect(mine.getByText('Not asked, because it is about this person: anna@acme.test.')).toBeVisible()
  await expect(mine.getByText('This may be about you')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
})
