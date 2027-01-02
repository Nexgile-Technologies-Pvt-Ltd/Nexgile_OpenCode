/** New terms hold from 1 January, and the order is of December (#2215): whoever is asked reads both days above the buttons, and writes what held then. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TEXT = 'Dear Anna Miller,\n\nwe are sorry, you can send a lamp back for 14 days, and your order is older.\n\nKind regards\nYour lamp shop'
const TERMS = { title: 'Terms of sale', address: 'https://docs.acme.test/terms-of-sale', from: '2027-01-01', until: null }
const OTHER_DAY = { says: ['14 days'], documents: [TERMS], of: { kind: 'order', day: '2026-12-28' }, day: '2027-01-20' }

test('whoever is asked reads both days, and gives the agent the number that held then', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const letter = { role, caseKey: 'L-1', title: 'Write to the customer L-1', input: { text: TEXT, order: '4711' }, amount: null, limits: [], agent: 'writer', askedBy: 'day-check', because: null }
  const asked = await bench.tell('ask', { ...letter, otherDay: OTHER_DAY })
  const long = { ...TERMS, title: `Terms of sale for ${'very '.repeat(50)}large lamps`, address: 'documents/terms.md', until: '2027-06-30' }
  const theirs = await bench.tell('ask', { ...letter, caseKey: 'L-2', title: 'Write to the customer L-2', otherDay: { says: ['14 days', '20 %'], documents: [long, { ...TERMS, title: null, address: null }], of: { kind: 'order', day: null }, day: '2027-01-20' } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('It rests on a text that holds on other days', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('The day of the order is 28 December 2026. This text does not hold on that day:')).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: 'Terms of sale, holds from 1 January 2027 on' })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Terms of sale' })).toHaveAttribute('href', TERMS.address)
  await expect(main.getByText('“14 days” stands there, and in nothing else that was read for this case. Look what held on that day before you say yes.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('It takes something from a document that holds on other days than the one that this case is of. So a person looks.')
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/which-day-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Es stützt sich auf einen Text, der an anderen Tagen gilt', { exact: true })).toBeVisible()
  await expect(main.getByText('Der Tag der Bestellung ist der 28. Dezember 2026. An diesem Tag gilt dieser Text nicht:')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/which-day-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  // read with the access of somebody: nobody else reads the day or the title, a long title breaks, and a path is no link
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${theirs.id}`)
  await expect(title).toBeVisible()
  await expect(main.getByText('The day of what this case is about was read with the access of a person, so it is only for this person.')).toBeVisible()
  await expect(main.getByText('A document that was read with the access of a person')).toBeVisible()
  await expect(main.getByText('“14 days” and “20 %” stand there, and in nothing else that was read for this case.')).toBeVisible()
  await expect(main.getByRole('link', { name: /^Terms of sale/ })).toHaveCount(0)
  await fits(page)

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await change.click()
  const right = TEXT.replace('we are sorry, you can send a lamp back for 14 days, and your order is older', 'you can send the lamp back for 30 days after your order')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', otherDay: { says: ['14 days'], of: { kind: 'order', day: '2026-12-28' } }, decisions: [{ answer: 'no', wanted: { text: right, order: '4711' } }] })
})
