/** "I have sent the lamp back, please refund me" (#2215), and the order says something else: whoever decides reads both, and can change what the letter confirms. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'baldric'
const SENTENCE = 'I have sent the lamp of order L-1001 back yesterday, please refund me.'
const ARRIVED = 'Your return has arrived, and your money is on its way.'
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })

test('whoever is asked reads what only the customer says, what the system says, and where to look', async ({ context, bench }) => {
  const role = `returns-${crypto.randomUUID().slice(0, 8)}`
  const first = { area: AREA, role, amount: null, limits: [], agent: 'desk', askedBy: 'claim-check', because: null }
  const back = { kind: 'sent_back', sentences: [SENTENCE], more: 0, isTheirs: false, says: { says: 'no', field: 'return_status', value: 'expected' } }
  const money = await bench.tell('ask', { ...first, caseKey: 'L-8101', title: 'Pay 129.00 EUR back to Anna Miller', input: { order: 'L-1001', amount: '129.00' }, onlyClaimed: { all: [back], writes: [] } })
  const letter = await bench.tell('ask', { ...first, caseKey: 'L-8102', title: 'Write to Anna Miller', input: { to: 'anna@one.test', text: `Hello Anna Miller,\n\n${ARRIVED}` }, onlyClaimed: { all: [{ ...back, says: null }], writes: [ARRIVED] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${money.id}`)
  const title = main.getByText('They say one thing, and your systems say another', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.locator('blockquote').filter({ hasText: SENTENCE })).toBeVisible()
  await expect(main.getByText('return_status: expected', { exact: true })).toBeVisible()
  await expect(main.getByText('Ask where your returns come in, or ask them for the number of the parcel.', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('It rests on something of which only whoever writes says that it is so. So a person decides.')
  // it stands above the buttons, and nobody says yes before it is there
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: 'Pay 129.00 EUR back to Anna Miller' }).boundingBox())!.y)
  await expect(main.getByText('An event from outside started')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/claim-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Im Brief steht etwas anderes als in Ihren Systemen', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/claim-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  // a letter that confirms it: what it says stands there too, and another text can be written at once
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${letter.id}`)
  await expect(main.getByText('Only they say that this is so', { exact: true })).toBeVisible()
  await expect(main.locator('blockquote').filter({ hasText: ARRIVED })).toBeVisible()
  await expect(main.getByText('In writing, your company has confirmed it then.')).toBeVisible()
  await fits(page)
  await settled(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/claim-letter.png`, fullPage: true })
  await main.getByRole('button', { name: 'Change the text' }).click()
  const text = main.locator('textarea[name="text"]')
  await expect(text).toHaveValue(new RegExp(ARRIVED))
  await text.fill('Hello Anna Miller,\n\nwe cannot see your return here yet. Could you send us the number of the parcel?')
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('In writing, your company has confirmed it then.')).toHaveCount(0)
})
