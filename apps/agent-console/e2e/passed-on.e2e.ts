/** Eddie has passed Anna's letter on, and the answer to her goes to him (#2215): whoever is asked reads it above the buttons, and gives the agent her address with one press. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TEXT = 'Dear Anna Miller,\n\nwe have got your letter of 30 November. Your contract ends on 31 December.\n\nKind regards\nYour shop'

test('whoever is asked reads that the answer would go to a colleague, and the agent writes to the customer after one press', async ({ context, bench }) => {
  const role = `answerers-${crypto.randomUUID().slice(0, 8)}`
  const answer = { role, caseKey: 'K-4711', title: 'Answer Anna Miller about her contract', input: { to: ['eddie@shop.test'], subject: 'Your contract', text: TEXT }, amount: null, limits: [], agent: 'writer', askedBy: 'passed-on-check', because: null, mailSender: 'through_colleague' }
  const colleague = { path: '/to/0', address: 'eddie@shop.test', why: 'colleague', written: null, near: ['anna@hill.test'], isHidden: false }
  const asked = await bench.tell('ask', { ...answer, nobodyReads: [colleague] })
  const both = await bench.tell('ask', { ...answer, caseKey: 'K-4712', input: { ...answer.input, cc: ['noreply@shop.test'] }, nobodyReads: [colleague, { ...colleague, path: '/cc/0', address: 'noreply@shop.test', why: 'name', near: [] }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox`)
  await expect(main.getByText('Passed on by a colleague').first()).toBeVisible()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('What is written for the customer would go to a colleague', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('to: “eddie@shop.test” is a colleague who has only passed the letter on. Most likely anna@hill.test waits for the answer.')).toBeVisible()
  await expect(main.getByText('A colleague has passed on the letter behind this', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('What is written for the customer goes to a colleague. So a person looks.')
  const right = main.getByRole('button', { name: 'No, take anna@hill.test' })
  expect((await title.boundingBox())!.y).toBeLessThan((await right.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/passed-on-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Was für den Kunden geschrieben ist, ginge an jemanden im Unternehmen', { exact: true })).toBeVisible()
  await expect(main.getByText('Auf die Antwort wartet höchstwahrscheinlich anna@hill.test.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/passed-on-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await right.focus()
  await page.keyboard.press('Enter')
  const said = async (id: string): Promise<unknown> => (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${id}`)).json()
  await expect.poll(async () => ((await said(asked.id)) as { state: string }).state).toBe('refused')
  expect(await said(asked.id)).toMatchObject({ mailSender: 'through_colleague', nobodyReads: [{ ...colleague, path: ['to', '0'] }], decisions: [{ answer: 'no', reason: 'eddie@shop.test has only passed the letter on. Write to anna@hill.test.', wanted: { to: ['anna@hill.test'], text: TEXT } }] })

  // a copy goes to a mailbox that nobody opens as well: two things, and each of them says what it is
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${both.id}`)
  await expect(main.getByText('Nobody would read this', { exact: true })).toBeVisible()
  await expect(title).toBeVisible()
  await fits(page)
})
