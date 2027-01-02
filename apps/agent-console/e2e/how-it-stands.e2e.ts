/** "Good news, your lamp is on its way" (#2215), and at the order stands that it is packed: whoever decides reads both, and can change the text. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'baldric'
const SENTENCE = 'Good news: your lamp is on its way and arrives on Thursday.'
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })

test('whoever is asked reads what the text says, what the system says, and where to look', async ({ context, bench }) => {
  const role = `parcels-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await bench.tell('ask', {
    area: AREA, role, amount: null, limits: [], agent: 'desk', askedBy: 'state-check', because: null, caseKey: 'L-8201', title: 'Write to Ben Okafor',
    input: { to: 'ben@one.test', text: `Hello Ben Okafor,\n\n${SENTENCE}\n\nKind regards\nLamp House` },
    standsOtherwise: { all: [{ kind: 'on_its_way', written: SENTENCE, field: 'status', value: 'packed', readAt: new Date().toISOString() }], more: 0 },
  })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  const title = main.getByText('The text says one thing, and your systems say another', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.locator('blockquote').filter({ hasText: SENTENCE })).toBeVisible()
  await expect(main.getByText('status: packed', { exact: true })).toBeVisible()
  await expect(main.getByText('Look at the order, or ask those who send your parcels.', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Its text says how something stands, and a system says otherwise. So a person decides.')
  // it stands above the buttons, and nobody says yes before it is there
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: 'Write to Ben Okafor' }).boundingBox())!.y)
  await expect(main.getByText('An event from outside started')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/stands-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Im Text steht etwas anderes als in Ihren Systemen', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/stands-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await settled(page)

  await main.getByRole('button', { name: 'Change the text' }).click()
  const text = main.locator('textarea[name="text"]')
  await expect(text).toHaveValue(new RegExp(SENTENCE))
  await text.fill('Hello Ben Okafor,\n\nyour lamp is packed and leaves our warehouse next.\n\nKind regards\nLamp House')
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(title).toHaveCount(0)
})
