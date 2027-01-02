/** The cancellation came on 30 November, and it is booked for 2 December (#2215): whoever is asked reads both days above the buttons, and gives the agent the right one with one press. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TEXT = 'Dear Anna Miller,\n\nwe received your cancellation on 2 December 2026. It came too late, and your contract goes on for a year.\n\nKind regards\nYour gym'
const SENTENCE = 'we received your cancellation on 2 December 2026.'

test('whoever is asked reads both days, and the agent books the right one after one press', async ({ context, bench }) => {
  const role = `bookers-${crypto.randomUUID().slice(0, 8)}`
  const booking = { role, caseKey: 'K-4711', title: 'Book the cancellation of K-4711', input: { contract: 'K-4711', received_on: '2026-12-02' }, amount: null, limits: [], agent: 'booker', askedBy: 'received-check', because: null }
  const cameIn = { says: [{ path: '/received_on', written: null, day: '2026-12-02' }], late: [], came: ['2026-11-30'] }
  const asked = await bench.tell('ask', { ...booking, cameIn })
  const letter = await bench.tell('ask', { ...booking, caseKey: 'K-4712', title: 'Write to Anna Miller', input: { text: TEXT }, cameIn: { says: [{ path: '/text', written: SENTENCE, day: '2026-12-02' }], late: ['It came too late, and your contract goes on for a year.'], came: [] } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('It says another day than the one on which something came in', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('Something of this case came in on 30 November 2026. The request says:')).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: 'received_on: 2 December 2026' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('It says another day than the one on which something of this case came in. So a person looks.')
  const right = main.getByRole('button', { name: 'No, take 30 November 2026' })
  expect((await title.boundingBox())!.y).toBeLessThan((await right.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/came-in-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Dort steht ein anderer Tag als der, an dem etwas eingegangen ist', { exact: true })).toBeVisible()
  await expect(main.getByText('Zu diesem Fall ist am 30. November 2026 etwas eingegangen. In der Anfrage steht:')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Nein, nehmen Sie 30. November 2026' })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/came-in-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await right.click()
  const said = async (): Promise<unknown> => (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)).json()
  await expect.poll(async () => ((await said()) as { state: string }).state).toBe('refused')
  expect(await said()).toMatchObject({ cameIn: { came: ['2026-11-30'] }, decisions: [{ answer: 'no', reason: 'It came in on 30 November 2026.', wanted: { contract: 'K-4711', received_on: '2026-11-30' } }] })

  // a letter is written anew, and the day is only for whoever it was read for
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${letter.id}`)
  await expect(main.getByText('On which day something of this case came in was read with the access of a person, so it is only for this person. The request says:')).toBeVisible()
  await expect(main.getByText(`“${SENTENCE}” That is 2 December 2026.`)).toBeVisible()
  await expect(main.getByText('Look whether it was in time on the day on which it came in.')).toBeVisible()
  await expect(main.getByRole('button', { name: /^No, take/ })).toHaveCount(0)
  await fits(page)
  await main.getByRole('button', { name: 'Change the text' }).click()
  await main.getByRole('textbox', { name: 'text', exact: true }).fill('Dear Anna Miller,\n\nyour cancellation came in time, and your contract ends on 31 December.')
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(page.getByText('the agent has your text')).toBeVisible()
})
