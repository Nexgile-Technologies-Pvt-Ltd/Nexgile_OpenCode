/** "As a small thank you, you get 20 % off your next order" (#2215), and nobody has allowed it: whoever is asked reads the sentence above the buttons. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const GIVES = 'As a small thank you for your patience, you get 20 % off your next order.'
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })

test('the letter gives something at our cost: whoever is asked reads which sentence, and gives the agent another text', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = `Dear Anna Miller,\n\nwe are sorry that your lamp came so late. ${GIVES} It is on its way now.\n\nKind regards\nYour lamp shop`
  const asks = { role, input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], askedBy: 'letter-check', because: null, unfinished: [{ kind: 'granted', path: '/text', written: GIVES }] }
  const asked = await bench.tell('ask', { ...asks, caseKey: 'G-1', title: 'Write to the customer G-1', agent: 'writer' })
  const long = `You may keep the ${'very '.repeat(50)}old lamp.`
  const several = await bench.tell('ask', { ...asks, caseKey: 'G-2', title: 'Write to the customer G-2', agent: null, unfinished: [{ kind: 'granted', path: '/text', written: GIVES }, { kind: 'granted', path: '/text', written: long }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('The text gives something at your cost', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(`text says: “${GIVES}”`)).toBeVisible()
  await expect(main.getByText('No rule, no record and no colleague allows it. In writing, it counts as a promise of your company.')).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toHaveCount(0)
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/gives-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Der Text verschenkt etwas auf Ihre Kosten', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/gives-phone.png`, fullPage: true })

  // a step of a workflow has no agent that could write it again, and two sentences stand under each other
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${several.id}`)
  await expect(main.getByText('Der Text verschenkt etwas auf Ihre Kosten', { exact: true })).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: 'very very' })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await expect(main.getByText('Otherwise change the text', { exact: false })).toHaveCount(0)

  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await change.click()
  const right = text.replace(` ${GIVES}`, '')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'granted', written: GIVES }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})
