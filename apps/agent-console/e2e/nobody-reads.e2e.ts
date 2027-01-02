/** The answer goes to `noreply@`, and nobody ever reads it (#2215): whoever is asked reads who waits for it above the buttons, and gives the agent the right address with one press. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TEXT = 'Dear Anna Miller,\n\nthank you for your letter about the lamp. A new one is on its way to you.\n\nKind regards\nYour shop'

test('whoever is asked reads that nobody opens the mailbox, and the agent writes to the right address after one press', async ({ context, bench }) => {
  const role = `answerers-${crypto.randomUUID().slice(0, 8)}`
  const answer = { role, caseKey: 'L-4711', title: 'Answer Anna Miller about her lamp', input: { to: ['noreply@shop.test'], subject: 'Your lamp', text: TEXT }, amount: null, limits: [], agent: 'writer', askedBy: 'no-reply-check', because: null, mailSender: 'passed_on' }
  const nobody = { path: '/to/0', address: 'noreply@shop.test', why: 'name', written: null, near: ['anna@hill.test'], isHidden: false }
  const asked = await bench.tell('ask', { ...answer, nobodyReads: [nobody] })
  const says = { ...nobody, address: 'billing@lamps.test', why: 'says', written: 'Please do not reply to this email, this mailbox is not monitored.' }
  const unclear = await bench.tell('ask', { ...answer, caseKey: 'L-4712', input: { ...answer.input, to: ['billing@lamps.test'] }, mailSender: undefined, nobodyReads: [{ ...says, near: ['ben@lamps.test', 'eva@lamps.test'] }, { ...nobody, path: null, near: [], isHidden: true }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Nobody would read this', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('to: nobody opens the mailbox “noreply@shop.test”. Most likely anna@hill.test waits for the answer.')).toBeVisible()
  await expect(main.getByText('The letter behind this came through a form of a website', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('It goes to an address that nobody reads. So a person looks.')
  const right = main.getByRole('button', { name: 'No, take anna@hill.test' })
  expect((await title.boundingBox())!.y).toBeLessThan((await right.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/nobody-reads-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Das würde niemand lesen', { exact: true })).toBeVisible()
  await expect(main.getByText('Auf die Antwort wartet höchstwahrscheinlich anna@hill.test.')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Nein, nehmen Sie anna@hill.test' })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/nobody-reads-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await right.focus()
  await page.keyboard.press('Enter')
  const said = async (): Promise<unknown> => (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)).json()
  await expect.poll(async () => ((await said()) as { state: string }).state).toBe('refused')
  expect(await said()).toMatchObject({ nobodyReads: [{ ...nobody, path: ['to', '0'] }], decisions: [{ answer: 'no', reason: 'Nobody reads noreply@shop.test. Write to anna@hill.test.', wanted: { to: ['anna@hill.test'], text: TEXT } }] })

  // two addresses stand in the email, and a record with the same form behind it was read with the access of a person
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${unclear.id}`)
  await expect(main.getByText('to: the email from “billing@lamps.test” says itself that nobody reads an answer. It says: “Please do not reply to this email, this mailbox is not monitored.” Most likely one of these waits for the answer: ben@lamps.test or eva@lamps.test.')).toBeVisible()
  await expect(main.getByText('This answers something from “noreply@shop.test”, and nobody opens that mailbox. The email names who waits for the answer.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/nobody-reads-two.png`, fullPage: true })
  // a press in the first moment does not count, because nobody can have read it
  const other = main.getByRole('button', { name: 'No, take eva@lamps.test' })
  await expect(async () => {
    await other.click({ timeout: 1_000 })
    await expect(other).toHaveCount(0, { timeout: 2_000 })
  }).toPass()
  await expect.poll(async () => ((await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${unclear.id}`)).json()) as { decisions: { wanted: unknown }[] }).decisions.map(({ wanted }) => wanted)).toEqual([{ to: ['eva@lamps.test'], subject: 'Your lamp', text: TEXT }])
})
