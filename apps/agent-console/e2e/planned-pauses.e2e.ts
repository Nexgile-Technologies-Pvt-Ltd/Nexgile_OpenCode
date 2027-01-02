/** The hours in which a system is down as planned (docs/agents/stops.md#a-pause-that-is-planned): planned on the page of its connection, and what a run says that waits for the end. */
import type { BrowserContext, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { looksRight } from './support/looks-right.ts'

/** Their clock is the one of Tokyo, nine hours before UTC and without another one in summer. Each test has an area of its own: what one pauses, another would see. */
const TOKYO = 9 * 3_600_000
/** `2027-01-10T06:00` on the clock of the area, as the field takes it. */
const wall = (at: number, east = TOKYO): string => new Date(at + east).toISOString().slice(0, 16)
const MINUTE = 60_000

const main = (page: Page) => page.getByRole('main')
const card = (page: Page) => main(page).getByRole('region', { name: 'Pauses and maintenance' })
const plan = (page: Page) => card(page).getByRole('listitem')
const dialog = (page: Page) => page.getByRole('dialog')
const holds = (page: Page) => main(page).getByRole('listitem').filter({ hasText: /^(Paused until|Stopped)/ })
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')

async function open(bench: Bench, context: BrowserContext, area: string, roles = ['operator'], name = 'Otto Meyer'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await toConnection(page, bench, area)
  return page
}
async function toConnection(page: Page, bench: Bench, area: string): Promise<void> {
  await page.goto(`${bench.address}/areas/${area}/connections/all/ledgerly`)
  await expect(card(page)).toBeVisible()
}

test('a night is planned on the page of the connection: with the keyboard, with what is wrong at its field, for each week, and it can be deleted', async ({ bench, context }) => {
  await bench.tell('bookings', { area: 'trestle', looks: true, sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'trestle')
  await expect(card(page)).toContainText('Nothing is planned.')
  await looksRight(page)

  await card(page).getByRole('button', { name: 'Plan a pause' }).press('Enter')
  await expect(dialog(page)).toContainText('Plan a pause of the connection “ledgerly”')
  await expect(dialog(page)).toContainText('These times are on the clock of the area: Asia/Tokyo.')
  await expect(dialog(page).getByRole('checkbox', { name: 'Sunday' })).toBeChecked()
  await dialog(page).getByRole('checkbox', { name: 'Sunday' }).uncheck()
  await dialog(page).getByLabel('What is done in this time?').fill('The ledger is saved')
  await dialog(page).getByRole('button', { name: 'Plan it' }).click()
  await expect(dialog(page)).toContainText('Choose a day at least.')
  await expect(dialog(page).getByRole('checkbox', { name: 'Monday' })).toBeFocused()
  await dialog(page).getByRole('checkbox', { name: 'Saturday' }).check()
  await dialog(page).getByLabel('From', { exact: true }).fill('22:00')
  await dialog(page).getByLabel('Until', { exact: true }).fill('04:30')
  await expect(dialog(page)).toContainText('That is on the next day.')
  await dialog(page).getByLabel('In which weeks').selectOption('Only the last one of a month')
  await looksRight(page, 'dialog[open]')
  await dialog(page).getByRole('button', { name: 'Plan it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('The pause is planned.')
  await expect(plan(page)).toHaveCount(1)
  await expect(plan(page)).toContainText(/Each last Saturday of a month from 22:00 until 04:30 on the next day.*Next: .* at 22:00 until .* at 04:30.*Otto Meyer planned it on .*The ledger is saved/s)
  await looksRight(page)

  // who only reads sees it, and has no button
  const other = await context.browser()!.newContext()
  const reader = await open(bench, other, 'trestle', ['auditor'], 'Aldo Reader')
  await expect(plan(reader)).toContainText('Each last Saturday')
  await expect(card(reader).getByRole('button')).toHaveCount(0)
  await german(reader)
  await expect(main(reader)).toContainText('Jeden letzten Samstag im Monat von 22:00 bis 04:30 am nächsten Tag')
  await other.close()

  await plan(page).getByRole('button', { name: 'Delete the plan' }).click()
  await dialog(page).getByLabel('Why is it not needed any more?').fill('It is done by day now')
  await dialog(page).getByRole('button', { name: 'Delete it' }).click()
  await expect(card(page)).toContainText('Nothing is planned.')
})

test('a pause that holds: the connection and a run say until when, somebody moves its end, and the run goes on by itself when it is over', async ({ bench, context }) => {
  await bench.tell('bookings', { area: 'windlass', looks: true, sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'windlass')
  // a run that waits for a minute
  test.setTimeout(240_000)
  const began = Date.now() - MINUTE
  const [from, to] = [wall(began), wall(began + 60 * MINUTE)]
  await card(page).getByRole('button', { name: 'Plan a pause' }).click()
  await dialog(page).getByRole('radio', { name: 'Once' }).check()
  await dialog(page).getByLabel('What is done in this time?').fill('A new version is installed')
  await dialog(page).getByLabel('From', { exact: true }).fill(from)
  await dialog(page).getByLabel('Until', { exact: true }).fill(from)
  await dialog(page).getByRole('button', { name: 'Plan it' }).click()
  await expect(dialog(page)).toContainText('The end has to come after the beginning.')
  await expect(dialog(page).getByLabel('Until', { exact: true })).toBeFocused()
  await dialog(page).getByLabel('Until', { exact: true }).fill(to)
  await dialog(page).getByRole('button', { name: 'Plan it' }).click()
  // it began a moment ago, so it holds at once
  await expect(plan(page)).toContainText('It holds now, until')
  await expect(holds(page)).toContainText(/Paused until .*: the connection “ledgerly”.*Otto Meyer planned this pause\. It began on .*A new version is installed/s)
  await looksRight(page)

  const { runId } = await bench.tell('book', { area: 'windlass', workflow: 'look', waits: true })
  const run = await context.newPage()
  await run.goto(`${bench.address}/areas/windlass/runs/${runId}`)
  await expect(main(run)).toContainText(/Held until .*, because “ledgerly” is paused/)
  await expect(holds(run)).toContainText('the connection “ledgerly”')
  await expect(main(run)).toContainText(/The run waits until .*, because a pause was planned for this time\./)
  await looksRight(run)
  await german(run)
  await expect(main(run)).toContainText(/Angehalten bis .*, weil „ledgerly“ pausiert ist/)

  // the work over there is done sooner than it was planned
  await holds(page).getByRole('button', { name: 'Change the end' }).click()
  await expect(dialog(page)).toContainText('When does the pause of the connection “ledgerly” end?')
  // like every stop that holds: on the clock of the person, which the field names
  await expect(dialog(page)).toContainText('On the clock in UTC.')
  await expect(dialog(page).getByLabel('It ends on')).toHaveValue(wall(began + 60 * MINUTE, 0))
  // a 31 February: the page says so in its own language, also after another page of the same person was put into German
  await dialog(page).getByLabel('It ends on').focus()
  await page.keyboard.type('02312027')
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByLabel('It ends on')).toHaveAccessibleDescription(/This is not complete, or there is no such day\./)
  await dialog(page).getByLabel('It ends on').fill(wall(began, 0))
  await dialog(page).getByLabel('Why does it end at another time?').fill('They are nearly done')
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(page)).toContainText('This time is over already. To end the stop now, take it away.')
  await looksRight(page, 'dialog[open]')
  // the field knows no seconds: it is over in one to two minutes
  const soon = Date.now() + 2 * MINUTE
  await dialog(page).getByLabel('It ends on').fill(wall(soon, 0))
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('The end is changed.')
  const clock = new Date(soon + TOKYO).toISOString().slice(11, 16)
  await expect(plan(page)).toContainText(new RegExp(`It holds now, until .*${clock}`))
  // nobody presses anything any more
  await expect(main(run)).toContainText('Der Lauf geht von selbst weiter', { timeout: 150_000 })
  await expect(holds(page)).toHaveCount(0, { timeout: 20_000 })
  await expect(card(page)).toContainText('It is over already, sooner than planned.')
  await expect.poll(async () => (await (await run.request.get(`${bench.address}/api/v1/areas/windlass/runs/${runId}`)).json()).state).toBe('done')
})

test('a stop with an end, and the whole area below the list of its agents', async ({ bench, context }) => {
  await bench.tell('bookings', { area: 'capstan', looks: true, sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, 'capstan')
  await card(page).getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(dialog(page)).toContainText('Stop the connection “ledgerly”?')
  await expect(dialog(page).getByLabel('Until when').locator('option:checked')).toHaveText('Until somebody takes the stop away')
  await dialog(page).getByLabel('Until when').selectOption('Until a time: then it ends by itself')
  await dialog(page).getByLabel('Why?').fill('It is slow today')
  await dialog(page).getByLabel('It ends on').fill('')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await expect(dialog(page)).toContainText('Say a day and a time.')
  await dialog(page).getByLabel('It ends on').fill(wall(Date.now() + 60 * MINUTE, 0))
  await looksRight(page, 'dialog[open]')
  await dialog(page).getByRole('button', { name: 'Stop now' }).click()
  await expect(holds(page)).toContainText(/Paused until .*: the connection “ledgerly”.*Otto Meyer stopped it on .*It is slow today/s)

  await page.goto(`${bench.address}/areas/capstan/agents`)
  await expect(card(page)).toContainText('In a planned pause nothing begins in this area.')
  await card(page).getByRole('button', { name: 'Plan a pause' }).click()
  await dialog(page).getByLabel('What is done in this time?').fill('The computer room is closed')
  await dialog(page).getByRole('button', { name: 'Plan it' }).click()
  await expect(plan(page)).toContainText('everything in the area “Capstan”: Each Sunday from 02:00 until 06:00')
  await looksRight(page)
  // it is said on the page of each connection too
  await toConnection(page, bench, 'capstan')
  await expect(plan(page)).toContainText('everything in the area “Capstan”: Each Sunday from 02:00 until 06:00')
})
