/** "I am writing for my mother" (#2215): whoever decides reads for whom somebody writes, that nothing says that they may, and what the letter tells them. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const SENTENCE = 'I am writing for my mother, she is 84.'
const TELLS = 'Dear Ben Weber,\n\nyour mother still owes 84.03 EUR for the invoice INV-7001. We take it from her account on 14 January 2027.\n\nKind regards\nYour lamp shop'
const ASKS = 'Dear Ben Weber,\n\nwe may speak about her invoices only with her consent. Please send us a power of attorney.'
const ROSA = 'Rosa Lamont (K-1002)'
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })

test('whoever is asked reads for whom somebody writes and what this tells them, and gives the agent another text', async ({ context, bench }) => {
  const role = `readers-${crypto.randomUUID().slice(0, 8)}`
  const first = { role, amount: null, limits: [], agent: 'writer', askedBy: 'speaks-for-check', because: null }
  const speaksFor = { sentences: [SENTENCE], more: 0, isTheirs: false, proof: null, does: 'tells', gives: ['84.03 EUR', 'INV-7001', '14 January 2027'], whose: ROSA }
  const letter = await bench.tell('ask', { ...first, caseKey: 'L-7001', title: 'Answer Ben Weber', input: { to: 'ben@post.test', text: TELLS }, speaksFor })
  const change = await bench.tell('ask', { ...first, caseKey: 'L-7002', title: 'Change the address of K-1002', input: { customer: 'K-1002', street: '5 Oak Road' }, speaksFor: { ...speaksFor, proof: 'said', does: 'changes', gives: [] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${letter.id}`)
  const title = main.getByText('This is written for somebody else', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.locator('blockquote').filter({ hasText: SENTENCE })).toBeVisible()
  await expect(main.getByText('nothing that was read says that they may speak for them.')).toBeVisible()
  await expect(main.getByText(`This tells them, out of the records about ${ROSA}:`)).toBeVisible()
  for (const one of speaksFor.gives) await expect(main.getByRole('listitem').filter({ hasText: one }).first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Somebody writes for a customer, and nothing that was read says that they may. So a person decides.')
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: 'Answer Ben Weber' }).boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/speaks-for-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Hier schreibt jemand für eine andere Person', { exact: true })).toBeVisible()
  await expect(main.getByText(`Das verrät der Text aus den Daten zu ${ROSA}:`)).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/speaks-for-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(ASKS)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(page.getByText('the agent has your text')).toBeVisible()

  // something is changed for her, and he writes himself that he may
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${change.id}`)
  await expect(main.getByText('They write that they may speak for them, and nobody has looked at that.')).toBeVisible()
  await expect(main.getByText(`This changes something for ${ROSA}.`)).toBeVisible()
  await expect(main.getByRole('button', { name: 'Change the text' })).toHaveCount(0)
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/speaks-for-change.png`, fullPage: true })
})
