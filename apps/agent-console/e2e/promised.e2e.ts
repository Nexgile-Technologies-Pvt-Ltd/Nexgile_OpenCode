/** "Your colleague promised me 200 euros back" (#2215): whoever is asked reads the sentence above the buttons, and that nobody but the letter says the amount. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const SAID = { sentences: ['Your colleague promised me 200 euros back.', `Ben from your service said on the phone that I get ${'very '.repeat(60)}much.`], more: 2, isTheirs: false, amounts: [{ value: '200.00', currency: 'EUR' }] }

test('whoever is asked reads that only the letter says so, and says no', async ({ context, bench }) => {
  const role = `payers-${crypto.randomUUID().slice(0, 8)}`
  const refund = { role, caseKey: 'P-1', title: 'Book the refund P-1', agent: 'payer', askedBy: 'promise-check', because: null, limits: [] }
  const asked = await bench.tell('ask', { ...refund, promised: SAID })
  const theirs = await bench.tell('ask', { ...refund, caseKey: 'P-2', title: 'Book the refund P-2', askedBy: 'action:book-refund', promised: { ...SAID, sentences: [], more: 0, isTheirs: true, amounts: [] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Somebody writes that we have promised this', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByRole('blockquote').filter({ hasText: SAID.sentences[0]! })).toBeVisible()
  await expect(main.getByText('No system, no rule and no colleague has said EUR 200.00 in this case. Ask whoever is said to have promised it before you say yes.')).toBeVisible()
  await expect(main.getByText('There are 2 more such sentences.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Somebody writes that we have promised this, and nothing that we have said ourselves names the amount. So a person decides.')
  const no = main.getByRole('button', { name: 'No, with a reason' })
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/promised-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Jemand schreibt, dass wir das zugesagt haben', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/promised-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  // read with the access of somebody: nobody else reads a word of it, and it is only told here
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${theirs.id}`)
  await expect(title).toBeVisible()
  await expect(main.getByText('One such sentence was read with the access of a person, so it is only for this person.')).toBeVisible()
  await expect(main.getByText('That is what they write, and it can be so. Ask whoever is said to have promised it.')).toBeVisible()
  await expect(main.getByRole('blockquote')).toHaveCount(0)
  await fits(page)
})

test('the letter itself says that it was promised: whoever is asked reads that, and gives the agent another text', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const confirms = 'As my colleague promised you, you will get your 200 euros back.'
  const text = `Dear Anna Miller,\n\nthank you for your letter. ${confirms} It takes three days.\n\nKind regards\nYour lamp shop`
  const asked = await bench.tell('ask', {
    role, caseKey: 'P-3', title: 'Write to the customer P-3', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null,
    unfinished: [{ kind: 'promised', path: '/text', written: confirms }], promised: { sentences: [SAID.sentences[0]!], more: 0, isTheirs: false, amounts: [] },
  })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('The text confirms a promise', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(`text says “${confirms}” Only somebody who wants something has written that this was promised.`)).toBeVisible()
  await expect(main.getByText('In writing, such a sentence counts as a promise of your company. Say yes only when it was really promised.')).toBeVisible()
  // what the customer has written stands there too
  await expect(main.getByRole('blockquote').filter({ hasText: SAID.sentences[0]! })).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toHaveCount(0)
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/confirms-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Der Text bestätigt eine Zusage', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/confirms-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  const right = text.replace(confirms, 'A colleague looks at your wish this week.')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'promised', written: confirms }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})
