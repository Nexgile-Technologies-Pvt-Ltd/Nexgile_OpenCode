/** The calls that a system takes in a day are there for the whole company (docs/agents/connections.md#the-calls-of-a-day): the page of a connection counts them, and has the limit. */
import type { BrowserContext, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const card = (page: Page) => main(page).getByRole('region', { name: 'Calls in a day' })
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const rows = (page: Page) => card(page).getByRole('table', { name: 'The last two weeks' }).locator('tbody').getByRole('row')
const TODAY = 'Calls of today, of those allowed'

async function open(bench: Bench, context: BrowserContext, { area, connection = 'ledgerly', name = 'Adam Admin', roles = ['administrator'] }: { area: string; connection?: string; name?: string; roles?: string[] }): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/connections/all/${connection}`)
  await expect(card(page)).toBeVisible()
  return page
}

test('the page of a connection counts the calls of today and of the days before, and a limit that is reached holds the next run until the day is over', async ({ bench, context }) => {
  // the page asks for new numbers twice in a minute, and this waits for them three times
  test.setTimeout(240_000)
  const area = 'coinage'
  await bench.tell('bookings', { area, looks: true, sponsor: 'Paula Sponsor' })
  const page = await open(bench, context, { area })
  page.setDefaultTimeout(15_000)
  await expect(card(page)).toContainText('Today: 0 calls.')
  await expect(card(page)).toContainText('No limit is set for a day.')
  await expect(card(page).getByRole('progressbar')).toHaveCount(0)

  // a run asks once, and the page says which workflow it was
  await bench.tell('book', { area, workflow: 'look' })
  await expect(card(page)).toContainText('Today: 1 call.', { timeout: 60_000 })
  const who = card(page).getByRole('list', { name: 'Who made the calls of today' }).getByRole('listitem')
  await expect(who).toHaveCount(1)
  await bench.tell('dayCalls', { area, connection: 'ledgerly', days: [0, 1_240, 0, 17] })
  await page.reload()
  await button(page, 'The last two weeks').click()
  await expect(rows(page)).toHaveCount(14)
  await expect(rows(page).nth(1)).toContainText('1,240')
  await expect(rows(page).nth(2).getByRole('cell')).toHaveText('0')
  await expect(card(page).getByRole('columnheader')).toHaveText(['Day', 'Calls from here'])
  await looksRight(page)

  // whoever looks after it says how many calls are for this Runtime
  await button(page, 'Take it over').click()
  await dialog(page).getByLabel('Reason, for the record').fill('The shop needs its calls too')
  await dialog(page).getByRole('button', { name: 'Take it over' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await settled(page)
  await main(page).getByText('Its own authority, a description and limits').click()
  const limit = main(page).getByLabel('Most calls in a day')
  await expect(limit).toHaveAccessibleDescription(/What comes after that waits for the next day\./)
  for (const wrong of ['0', '2.5', 'many']) {
    await limit.fill(wrong)
    await button(page, 'Save').click()
    await expect(limit).toHaveAttribute('aria-invalid', 'true')
    await expect(limit).toBeFocused()
  }
  await limit.fill('1')
  await button(page, 'Save').click()
  await dialog(page).getByLabel('Reason, for the record').fill('The shop needs its calls too')
  await dialog(page).getByRole('button', { name: 'Save now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page).getByRole('progressbar', { name: TODAY })).toBeVisible({ timeout: 60_000 })

  // what comes after that waits, and says for what
  const { runId } = await bench.tell('book', { area, workflow: 'look', waits: true })
  await expect(card(page)).toContainText('The calls of today are used up', { timeout: 60_000 })
  await expect(card(page)).toContainText('Runs that need this system wait. They go on by themselves when the next day begins.')
  await looksRight(page)
  const run = await context.newPage()
  await run.goto(`${bench.address}/areas/${area}/runs/${runId}`)
  await expect(main(run)).toContainText(/Waits since .+, because the calls that the system takes in a day are used up\. It is asked again on /)
  await expect(main(run)).toContainText('“Read an invoice” could not be read. What the system allows in a day is used up.')
  await looksRight(run)
})

test('where a system says how many calls the whole company has used, the page says it, and from when on the rest stays for the others', async ({ bench, context }) => {
  const area = 'salesroom'
  await bench.tell('dayCalls', { area, connection: 'salesforce', days: [420, 1_800, 950], company: { used: 86_000, all: 100_000 } })
  const page = await open(bench, context, { area, connection: 'salesforce', name: 'Aldo Reader', roles: ['auditor'] })
  await expect(card(page)).toContainText('Without a run: documents for knowledge bases, tests and looks for something new')
  await expect(card(page)).toContainText(/The whole company has used [\d,]+ of its 100,000 calls of a day over there\. The system said so on /)
  await expect(card(page)).toContainText('From 90,000 on, the rest stays for the other programs, and runs here wait.')
  await expect(card(page)).not.toContainText('What is left today stays for the other programs')
  await looksRight(page)

  await bench.tell('dayCalls', { area, connection: 'salesforce', days: [10], company: { used: 91_500, all: 100_000 } })
  await expect(card(page)).toContainText('What is left today stays for the other programs', { timeout: 60_000 })
  await expect(card(page)).toContainText('91,500 of its 100,000')
  await button(page, 'The last two weeks').press('Enter')
  await expect(card(page).getByRole('columnheader')).toHaveText(['Day', 'Calls from here', 'The whole company'])
  await expect(rows(page).first()).toContainText('91,500 of 100,000')
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const german = main(page).getByRole('region', { name: 'Aufrufe an einem Tag' })
  await expect(german).toContainText('Was heute übrig ist, bleibt für die anderen Programme')
  await expect(german).toContainText('91.500 von 100.000')
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
})
