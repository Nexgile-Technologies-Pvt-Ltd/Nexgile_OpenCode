/** On Monday Anna writes that the lamp came broken, and on Tuesday another agent reminds her to pay for it (#2215): whoever decides reads that her letter waits, goes there, and says no with one press. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'baldric'
const PAY = 'Please pay the invoice R-2026-0417 within seven days.'
test.use({ deviceScaleFactor: process.env.PICTURES ? 2 : 1 })

test('whoever is asked reads which letter waits, and finds the way to it', async ({ context, bench }) => {
  const role = `reminders-${crypto.randomUUID().slice(0, 8)}`
  const first = { area: AREA, role, amount: null, limits: [], agent: 'desk', because: null }
  const letter = await bench.tell('ask', { ...first, askedBy: 'action:send-letter', caseKey: 'L-9001', title: 'Send a new lamp to Anna Weber', input: { to: 'anna@kunde.test', text: 'Dear Anna Weber, a new lamp is on its way to you.' } })
  const input = { to: 'anna@kunde.test', text: `Dear Anna Weber, we have not got your money. ${PAY}` }
  const waits = { wants: [{ what: 'money', sentence: PAY }], letters: [{ runId: letter.run, workflow: 'refund', number: 0, writtenAt: '2027-01-04T09:30:00.000Z', stands: 'open', by: 'writer' }], more: 0 }
  const remind = await bench.tell('ask', { ...first, askedBy: 'unanswered-check', caseKey: 'R-2026-0417', title: 'Remind Anna Weber of the invoice', input, letterWaits: waits })
  const hers = { ...waits.letters[0]!, stands: 'over', number: 2 }
  const more = await bench.tell('ask', {
    ...first, askedBy: 'unanswered-check', caseKey: 'R-2026-0418', title: 'Write to Anna Weber', input: { to: 'anna@kunde.test', text: 'Only this week: 20 % off all lamps!' },
    letterWaits: { wants: [{ what: 'advert', sentence: 'Only this week: 20 % off all lamps!' }, { what: 'review', sentence: null }], letters: [hers, { ...hers, stands: 'failed', by: 'number', number: 3 }], more: 2 },
  })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role, 'operator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${remind.id}`)
  const title = main.getByText('Whoever gets this has written, and nobody has answered yet', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('This reminds them to pay.', { exact: true })).toBeVisible()
  await expect(main.locator('blockquote').filter({ hasText: PAY })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Whoever this reaches has written, nobody has answered yet, and this wants something from them. So a person decides.')
  // it stands above the buttons, and nobody says yes before it is there
  expect((await title.boundingBox())!.y).toBeLessThan((await main.getByRole('button', { name: 'Remind Anna Weber of the invoice' }).boundingBox())!.y)
  await expect(main.getByText('An event from outside started')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/waits-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Wer das bekommt, hat geschrieben, und noch niemand hat geantwortet', { exact: true })).toBeVisible()
  await expect(main.getByText('Das ist eine Erinnerung an eine Zahlung.', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/waits-phone-de.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  // more than one, one of them only by a number, and two that are not named
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${more.id}`)
  await expect(main.getByText('and nobody has read it.')).toBeVisible()
  await expect(main.getByText('Nobody knows whether it is theirs.')).toBeVisible()
  await expect(main.getByText('2 more letters wait as well.')).toBeVisible()
  await expect(main.getByText('This asks them how they liked it.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/waits-more.png`, fullPage: true })

  // the way leads to the run with her letter
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${remind.id}`)
  await expect(title).toBeVisible()
  await settled(page)
  await main.getByRole('link', { name: 'Open that run' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${AREA}/runs/${letter.run}$`))
  await expect(page.getByRole('heading', { name: 'L-9001' })).toBeVisible()
})

test('somebody who may not open that run reads only the day, and answers all the same', async ({ context, bench }) => {
  const role = `reminders-${crypto.randomUUID().slice(0, 8)}`
  const first = { area: AREA, amount: null, limits: [], agent: 'desk', because: null }
  const letter = await bench.tell('ask', { ...first, role: 'somebody-else', askedBy: 'action:send-letter', caseKey: 'L-9002', title: 'Send a new lamp', input: { to: 'ben@kunde.test', text: 'A new lamp is on its way.' } })
  const remind = await bench.tell('ask', {
    ...first, role, askedBy: 'unanswered-check', caseKey: 'R-2026-0500', title: 'Remind Ben of the invoice', input: { to: 'ben@kunde.test', text: PAY },
    letterWaits: { wants: [{ what: 'money', sentence: PAY }], letters: [{ runId: letter.run, workflow: 'refund', number: 0, writtenAt: '2027-01-04T09:30:00.000Z', stands: 'open', by: 'writer' }], more: 0 },
  })
  await bench.signInAs(context, 'Bo Berg', { [AREA]: [role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${remind.id}`)
  await expect(main.getByText('It lies in a run that you may not open.')).toBeVisible()
  await expect(main.getByRole('link', { name: 'Open that run' })).toHaveCount(0)
  await settled(page)
  await main.getByRole('button', { name: 'No, with a reason' }).click()
  await main.getByLabel('Why not?').fill('Answer them about the broken lamp first.')
  await main.getByRole('button', { name: 'Say no' }).click()
  await expect(main.getByText('You said no to “Remind Ben of the invoice”.')).toBeVisible()
})
