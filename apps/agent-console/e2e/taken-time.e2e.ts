/** Two customers must not get the same appointment (#2215): whoever is asked reads who is busy then, and gives the agent a free time with one press. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const at = (from: string, until: string, day = 13) => ({ from: `2027-01-${day}T${from}:00.000Z`, until: `2027-01-${day}T${until}:00.000Z` })
const INPUT = { title: 'Consultation for Anna Miller', from: '2027-01-13T11:00:00+01:00', until: '2027-01-13T12:00:00+01:00', guests: ['anna@hill.test'] }
const TAKEN = {
  ...at('10:00', '11:00'), isSeries: false, timeZone: 'Europe/Berlin', more: 0, isPast: false,
  taken: [{ of: 'mia@acme.test', kind: 'calendar', ...at('10:30', '11:30') }, { of: null, kind: 'calendar', ...at('10:00', '11:00'), isOurs: true }],
  free: [at('08:30', '09:30'), at('11:30', '12:30'), at('14:00', '15:00'), at('10:00', '11:00', 14), at('10:00', '11:00', 15)],
}

test('whoever is asked reads who is busy then, and gives the agent a free time', async ({ context, bench }) => {
  const role = `calendar-${crypto.randomUUID().slice(0, 8)}`
  const visit = { role, title: 'Make an appointment', input: INPUT, amount: null, limits: [], agent: 'desk', askedBy: 'time-check', because: null }
  const [first, second, past] = [
    await bench.tell('ask', { ...visit, caseKey: 'V-1', appointment: TAKEN }), await bench.tell('ask', { ...visit, caseKey: 'V-2', appointment: TAKEN }),
    await bench.tell('ask', { ...visit, caseKey: 'V-3', input: { ...INPUT, from: '2026-01-13T11:00:00+01:00', until: '2026-01-13T12:00:00+01:00' }, appointment: { ...TAKEN, from: '2026-01-13T10:00:00.000Z', until: '2026-01-13T11:00:00.000Z', isPast: true, taken: [], free: [] } }),
  ]
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  const open = (id: unknown) => page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  const said = async (id: unknown) => (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${id}`)).json()
  await open(first.id)
  const title = main.getByText('Something else stands in the calendar at this time', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('The appointment would be on Wednesday, 13 January 2027, 11:00–12:00.')).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: 'mia@acme.test: Wednesday, 13 January 2027, 11:30–12:30' })).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: 'This calendar: Wednesday, 13 January 2027, 11:00–12:00 (another agent takes it in this moment)' })).toBeVisible()
  await expect(main.getByText('Nobody has read what stands there. Look into the calendar before you say yes.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Something else stands in the calendar at the time of this appointment, or that time is over. So a person looks.')
  // the three nearest have a button, and the other two stand in the form
  const other = main.getByRole('button', { name: /^No, take / })
  await expect(other).toHaveText(['No, take Wednesday, 13 January 2027 at 09:30', 'No, take Wednesday, 13 January 2027 at 12:30', 'No, take Wednesday, 13 January 2027 at 15:00'])
  expect((await title.boundingBox())!.y).toBeLessThan((await other.first().boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/taken-time-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Zu dieser Zeit steht schon etwas anderes im Kalender', { exact: true })).toBeVisible()
  await expect(main.getByText('Der Termin wäre am Mittwoch, 13. Januar 2027, 11:00–12:00 Uhr.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/taken-time-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')
  await other.nth(1).click()
  await expect(page.getByText('the agent has your text').or(page.getByText('You said no')).first()).toBeVisible()
  expect(await said(first.id)).toMatchObject({
    state: 'refused', appointment: { from: '2027-01-13T11:00:00+01:00', taken: [{ of: 'mia@acme.test', isOurs: false }, { of: null, isOurs: true }] },
    decisions: [{ answer: 'no', reason: 'Take Wednesday, 13 January 2027 at 12:30 in place of Wednesday, 13 January 2027 at 11:00, and change it in the texts too.', wanted: { ...INPUT, from: '2027-01-13T12:30:00+01:00', until: '2027-01-13T13:30:00+01:00' } }],
  })

  // one of the next days stands in the form
  await open(second.id)
  await main.getByRole('button', { name: 'No, and put it right' }).click()
  await main.getByLabel('In place of Wednesday, 13 January 2027 at 11:00').selectOption('Thursday, 14 January 2027 at 11:00')
  await expectAccessible(page)
  await main.getByRole('button', { name: 'Say no, and give it this' }).click()
  await expect.poll(async () => (await said(second.id)).state).toBe('refused')
  expect(await said(second.id)).toMatchObject({ decisions: [{ wanted: { from: '2027-01-14T11:00:00+01:00', until: '2027-01-14T12:00:00+01:00' } }] })

  await open(past.id)
  await expect(main.getByText('The time of this appointment is over', { exact: true })).toBeVisible()
  await expect(other).toHaveCount(0)
  await fits(page)
})
