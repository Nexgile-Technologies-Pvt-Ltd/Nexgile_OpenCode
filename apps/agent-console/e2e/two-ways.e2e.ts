/**
 * "Deliver it on 03/04/2027" (#2215): whoever is asked for a yes reads above the buttons that this can be 3 April or 4 March, and gives the agent the other
 * one with one press. An administrator says once how people write here. And "at 3 pm" by the clock of Greenwich is at four.
 */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { invoice, read, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const picture = async (page: Page, name: string): Promise<void> => void (process.env.PICTURES && (await page.screenshot({ path: `${process.env.PICTURES}/${name}.png`, fullPage: true })))
const AREA = 'finance'
const DAY = { path: '/day', kind: 'day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' }
const WEIGHT = { path: '/parts/0/weight', kind: 'number', written: '1.234', took: '1234', other: '1.234', tells: 'text', by: '12,50' }
const delivery = (role: string, number: string, more: object) =>
  ({ role, caseKey: number, title: `Move the delivery ${number}`, input: { day: '2027-04-03', parts: [{ weight: '1234' }] }, amount: null, limits: [], agent: 'mover', twoWays: [DAY], ...more })

test('whoever is asked reads both days above the buttons, and gives the agent the other one', async ({ context, bench }) => {
  const role = `movers-${crypto.randomUUID().slice(0, 8)}`
  const asked = await bench.tell('ask', delivery(role, 'D-1', { askedBy: 'reading-check', because: null }))
  const other = await bench.tell('ask', delivery(role, 'D-2', { twoWays: [{ ...DAY, tells: 'area' }, WEIGHT] }))
  const plain = await bench.tell('ask', delivery(role, 'D-3', { twoWays: [] }))
  const french = await bench.tell('ask', delivery(role, 'D-4', { twoWays: [{ ...DAY, tells: 'language', by: 'fr' }] }))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('day: this can be read in two ways')
  await expect(title).toBeVisible()
  await expect(main.getByText('The text says “03/04/2027”. That can be 3 April 2027 or 4 March 2027. This request takes it as 3 April 2027. Nothing there says which one is meant. Look at the text, or ask whoever wrote it.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('A day, a time or a number in this request comes from a text where it can mean something else')
  const no = main.getByRole('button', { name: 'No, take 4 March 2027' })
  await expect(no).toBeVisible()
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Im Text steht „03/04/2027“. Das kann 3. April 2027 oder 4. März 2027 heißen. Diese Anfrage nimmt 3. April 2027.')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Nein, nehmen Sie 4. März 2027' })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await no.click()
  await expect(page.getByText('You said no to “Move the delivery D-1”.')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: '“03/04/2027” means 4 March 2027.', wanted: { day: '2027-03-04', parts: [{ weight: '1234' }] } }] })

  // a number in a list, with what speaks for the other one: it is changed below, where all of the list stands
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${other.id}`)
  await expect(main.getByText('The settings of this area say how people write here, and by them it is the other one.')).toBeVisible()
  await expect(main.getByText('parts › 1 › weight: this can be read in two ways')).toBeVisible()
  await expect(main.getByText('The text says “1.234”. That can be the whole number 1234, or 1.234 with three places behind the sign. This request takes the whole number. The same text says “12,50”, and that speaks for the other one.')).toBeVisible()
  await expect(main.getByRole('button', { name: /^No, take/ })).toHaveCount(1)
  await fits(page)
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${plain.id}`)
  await expect(main.getByRole('button', { name: /^Move the delivery D-3/ })).toBeVisible()
  await expect(main.getByText('in two ways')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${french.id}`)
  await expect(main.getByText('The text is in French, and there the day comes first. So it is the other one.')).toBeVisible()
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Der Text ist auf Französisch geschrieben, und da steht der Tag vorn. Gemeint ist also die andere Lesart.')).toBeVisible()
})

test('"tomorrow" in a letter of Friday: whoever is asked reads from when it is, and which day that makes', async ({ context, bench }) => {
  const role = `movers-${crypto.randomUUID().slice(0, 8)}`
  const TOMORROW = { path: '/day', kind: 'day', written: 'tomorrow', took: '2027-01-05', other: '2027-01-02', tells: 'text', writtenOn: '2027-01-01' }
  const asked = await bench.tell('ask', delivery(role, 'D-5', { title: 'Move the delivery D-5', askedBy: 'reading-check', because: null, input: { day: '2027-01-05', parts: [] }, twoWays: [TOMORROW] }))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText(/^The text says “tomorrow” and is from Friday,? 1 January 2027\. Counted from there it is Saturday,? 2 January 2027\. This request takes Tuesday,? 5 January 2027\.$/)).toBeVisible()
  await expect(main.getByText('The same text says')).toHaveCount(0)
  const no = main.getByRole('button', { name: 'No, take 2 January 2027' })
  await expect(no).toBeVisible()
  await settled(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    await picture(page, `tomorrow-${colorScheme}`)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await picture(page, 'tomorrow-phone')
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Im Text steht „tomorrow“, und er ist von Freitag, 1. Januar 2027. Von da an gezählt ist das Samstag, 2. Januar 2027. Diese Anfrage nimmt Dienstag, 5. Januar 2027.')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await no.click()
  await expect(page.getByText('You said no to “Move the delivery D-5”.')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: '“tomorrow” means 2 January 2027.', wanted: { day: '2027-01-02', parts: [] } }] })
})

test('"at 3 pm" by the clock of Greenwich: whoever is asked reads both hours, and the end of the appointment moves along', async ({ context, bench }) => {
  const role = `movers-${crypto.randomUUID().slice(0, 8)}`
  const FROM = { path: '/from', kind: 'moment', written: '3 pm', took: '2027-01-08T16:00:00+01:00', other: '2027-01-08T15:00:00+01:00', tells: 'text', timeZone: 'Europe/Berlin' }
  const call = { title: 'Call Kim Example', askedBy: 'reading-check', because: null, input: { who: 'Kim Example', from: '2027-01-08T15:00:00Z', until: '2027-01-08T15:30:00Z' }, twoWays: [FROM] }
  const asked = await bench.tell('ask', delivery(role, 'D-6', call))
  const whose = await bench.tell('ask', delivery(role, 'D-7', { ...call, input: { from: '2027-01-08T15:00:00+01:00' }, twoWays: [{ ...FROM, written: '3 pm my time', took: FROM.other }] }))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('from: this time may go by the wrong clock')).toBeVisible()
  await expect(main.getByText(/^The text says “3 pm”\. By the clock of Europe\/Berlin that is Friday,? 8 January 2027 at 15:00\. This request takes Friday,? 8 January 2027 at 16:00\.$/)).toBeVisible()
  const no = main.getByRole('button', { name: 'No, take 8 January 2027 at 15:00, and move along: until' })
  await expect(no).toBeVisible()
  await settled(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    await picture(page, `clock-${colorScheme}`)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await picture(page, 'clock-phone')
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Im Text steht „3 pm“. Nach der Uhr von Europe/Berlin ist das Freitag, 8. Januar 2027 um 15:00. Diese Anfrage nimmt Freitag, 8. Januar 2027 um 16:00.')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Nein, nehmen Sie 8. Januar 2027 um 15:00, und verschieben Sie mit: until' })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await no.click()
  await expect(page.getByText('You said no to “Call Kim Example”.')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({
    state: 'refused',
    decisions: [{ answer: 'no', reason: '“3 pm” means 8 January 2027 at 15:00.', wanted: { who: 'Kim Example', from: '2027-01-08T15:00:00+01:00', until: '2027-01-08T15:30:00+01:00' } }],
  })

  // nobody here knows where the writer is, so there is no other hour to take
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${whose.id}`)
  await expect(main.getByText(/^The text says “3 pm my time”, and nothing here says where its writer is\. This request takes Friday,? 8 January 2027 at 15:00, by the clock of Europe\/Berlin\. Look at the text, or ask whoever wrote it\.$/)).toBeVisible()
  await expect(main.getByRole('button', { name: /^No, take/ })).toHaveCount(0)
  await fits(page)
})

test('the card in a conversation says it too', async ({ bench, context }) => {
  // a made-up refund has no day, so the answer about this request has it from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), twoWays: [{ ...DAY, path: ['day'], by: null, writtenOn: null, timeZone: null }] } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.09 back for ${number}.`, { invoices: { [number]: '48.09' } })
  const mine = card('Book a refund: EUR 48.09')
  await expect(mine.getByText('That can be 3 April 2027 or 4 March 2027.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  // the card is drawn anew in the narrow window, and a yes counts only after its first moment
  const yes = mine.getByRole('button', { name: 'Yes, do it' })
  await read(yes)
  await yes.click()
  await expect(mine).toContainText('Mia said yes.')
  await expect(mine.getByText('That can be')).toHaveCount(0)
})

test('an administrator says how people write here, and nobody else sees the card', async ({ page, context, bench, browser }) => {
  await bench.signInAs(context, 'Ada of the workweek', { workweek: ['administrator'] })
  await page.goto(`${bench.address}/areas/workweek/overview`)
  const part = page.getByRole('region', { name: 'How people write days and numbers here', exact: true })
  const days = part.getByRole('group', { name: 'What is 03/04/2027 here?' })
  await expect(days.getByRole('radio', { name: /^Nobody has said it/ })).toBeChecked()
  await days.getByRole('radio', { name: '3 April 2027: the day comes first' }).check()
  await part.getByRole('group', { name: 'What is 1.234 here?' }).getByRole('radio', { name: /^People write both here/ }).check()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await part.getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('listitem')).toHaveText(['What is 03/04/2027 here? 3 April 2027: the day comes first', 'What is 1.234 here? People write both here. A person decides where nothing else in the text says it.'])
  await dialog.getByRole('textbox').fill('Our customers sit in Dublin')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part).toContainText('Saved. It holds within five seconds.')
  await page.reload()
  await expect(days.getByRole('radio', { name: '3 April 2027: the day comes first' })).toBeChecked()
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.goto(`${bench.address}/areas/workweek/changes`)
  await expect(page.getByRole('main')).toContainText('How people write days and numbers here')

  const theirs = await browser.newContext()
  await bench.signInAs(theirs, 'Otto of the workweek', { workweek: ['auditor'] })
  const otto = await theirs.newPage()
  await otto.goto(`${bench.address}/areas/workweek/overview`)
  await expect(otto.getByRole('region', { name: 'What is looked for in texts' })).toBeVisible()
  await expect(otto.getByRole('region', { name: 'How people write days and numbers here' })).toHaveCount(0)
  await theirs.close()
})
