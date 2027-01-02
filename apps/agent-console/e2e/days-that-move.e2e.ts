/**
 * "We come tomorrow" was written on Monday, and whoever decides reads it on Wednesday (#2215, docs/agents/days-that-move.md): above the buttons stands what it
 * meant and what it means now, and beside a later time what is no longer right by then.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const DAY = 86_400_000
/** So many days from today, by the clock of the area. */
const day = (days: number): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now() + days * DAY)
const long = (days: number, locale = 'en-GB'): string => new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' }).format(Date.parse(day(days)))
const TEXT = 'Dear Ada,\n\nyour new lamp has come. We bring it tomorrow between 9 and 11, and put it up for you. Please be at home then.\n\nKind regards\nYour lamp shop'
const tomorrow = (written: number) => ({ path: '/text', written: 'tomorrow', says: 'day', shift: 1, writtenOn: day(written), meant: day(written + 1), rightUntil: day(written) })
const letter = { title: 'Write to the customer', input: { text: TEXT, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', because: null }

test('whoever decides two days later reads what "tomorrow" meant and what it means now, and writes the day itself', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const moving = { words: [tomorrow(-2), { path: '/text', written: 'next week', says: 'week', shift: 1, writtenOn: day(-9), meant: day(-7), rightUntil: day(-3) }], timeZone: 'Europe/Berlin' }
  const asked = await bench.tell('ask', { ...letter, role, caseKey: 'M-1', askedBy: 'days-check', moving })
  const fresh = await bench.tell('ask', { ...letter, role, caseKey: 'M-2', askedBy: 'action:write-letter', moving: { words: [tomorrow(0)], timeZone: 'Europe/Berlin' } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('A day in the text means another one by now', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText(`text: “tomorrow” was written on ${long(-2)} and meant ${long(-1)}. Whoever reads it on ${long(0)} takes it for ${long(1)}.`)).toBeVisible()
  await expect(main.getByText(/text: “next week” was written on .+ and meant the week from .+ takes it for the week from .+\./)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('It was written on another day than the one on which it goes out')
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Ein Tag im Text ist inzwischen ein anderer', { exact: true })).toBeVisible()
  await expect(main.getByText(`Wer es am ${long(0, 'de-DE')} liest, versteht ${long(1, 'de-DE')}.`)).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  await expect(main.getByText('Nobody is asked again when every day in it is right.')).toBeVisible()
  const right = TEXT.replace('tomorrow', `on ${long(2)}`)
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(page.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', moving: { on: day(0) }, decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })

  // what was written today is right today, and nothing is said
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${fresh.id}`)
  await expect(main.getByRole('button', { name: /^Write to the customer/ })).toBeVisible()
  await expect(main.getByText('means another one')).toHaveCount(0)
})

test('beside a later time stands what is no longer right by then, and after the yes the page counts from that day', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const shows = { parts: [{ to: 'Ada', title: 'Your lamp', text: TEXT }], others: [], people: 1, records: null, leftOut: [], facts: [] }
  const asked = await bench.tell('ask', { ...letter, role, hours: 400, caseKey: 'M-3', askedBy: 'action:write-letter', shows, waitsUntil: null, moving: { words: [tomorrow(0)], timeZone: 'Europe/Berlin' } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const when = main.getByLabel('When', { exact: true })
  await expect(when).toBeVisible()
  const warning = main.getByText('At this time, something in it is not right any more:')
  await expect(warning).toHaveCount(0)
  await when.selectOption('at')
  await expect(warning).toHaveCount(0)
  await main.getByLabel('Day and time').fill(`${day(3)}T10:00`)
  await expect(page.getByRole('status').first()).toContainText('At this time, something in it is not right any more:')
  await expect(warning).toBeVisible()
  await expect(main.getByText(`text: “tomorrow” was written on ${long(0)} and meant ${long(1)}. Whoever reads it on ${long(3)} takes it for ${long(4)}.`)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Zu dieser Zeit stimmt etwas darin nicht mehr:')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await when.selectOption('now')
  await expect(warning).toHaveCount(0)
  await when.selectOption('tomorrow')
  await expect(main.getByText(`Whoever reads it on ${long(1)} takes it for ${long(2)}.`)).toBeVisible()
  await main.getByRole('button', { name: /^Write to the customer/ }).click()
  await expect(page.getByText(/^You said yes to “Write to the customer”\. It goes out on /).first()).toBeAttached()
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('When it goes out, a day in the text means another one', { exact: true })).toBeVisible()
  // sent at once, it is right
  await main.getByRole('button', { name: 'Another time' }).click()
  await when.selectOption('at')
  await main.getByLabel('Day and time').fill(`${day(4)}T10:00`)
  await expect(main.getByText(`Whoever reads it on ${long(4)} takes it for ${long(5)}.`)).toBeVisible()
  await when.selectOption('now')
  await expect(warning).toHaveCount(0)
})
