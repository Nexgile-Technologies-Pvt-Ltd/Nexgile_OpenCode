/** What agents did in any days and for whom, in the Console with the real Runtime (OBS-3, SEE-4): the page, its files, the key of a finance program, and the settings. */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const table = (page: Page) => main(page).getByRole('table')
const row = (page: Page, name: string) => table(page).getByRole('row').filter({ has: page.getByRole('rowheader').getByText(name, { exact: true }) })
/** One of the fields above the table: `Time`, `beside`, `by` or `then`. */
const field = (page: Page, name: string) => main(page).getByRole('combobox', { name, exact: true })
const choose = (page: Page, name: string, option: string) => field(page, name).selectOption({ label: option })
const chosen = (page: Page, name: string) => field(page, name).locator('option:checked')
const cell = (page: Page, name: string, column: string) => row(page, name).locator(`[data-column="${column}"]`)
const box = (page: Page) => main(page).getByRole('region', { name: 'For finance programs' })
/** `2026-12-25` in Tokyo, where these areas are, so many days ago. */
const dayAgo = (days: number) => new Date(Date.now() + 9 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10)
const thisMonth = () => dayAgo(0).slice(0, 7)
const monthsAgo = (months: number) => {
  const [year, month] = thisMonth().split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month - 1 - months, 1)).toISOString().slice(0, 7)
}
const longMonth = (month: string, language = 'en-GB') => new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15`))

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', asked = '' } = {}): Promise<{ page: Page; id: string }> {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/cost${asked}`)
  return { page, id }
}
const newPerson = async (bench: Bench, area: string, name: string, role = 'operator'): Promise<string> => (await bench.tell('person', { name, roles: { [area]: [role] } })).id
async function saved(page: Page, format = 'csv'): Promise<{ name: string; text: string; bytes: Uint8Array }> {
  const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: format === 'csv' ? /Save as CSV|Als CSV speichern/ : /Save as Excel|Als Excel speichern/ }).click()])
  const bytes = await readFile((await download.path())!)
  return { name: download.suggestedFilename(), text: bytes.toString('utf8'), bytes }
}
/** The amounts of a column that stand in the rows, without the last row. */
async function sumOf(page: Page): Promise<number> {
  const texts = await table(page).getByRole('row').filter({ has: page.getByRole('rowheader') }).locator('[data-column="cost"] > span:first-child').allTextContents()
  return texts.slice(0, -1).reduce((sum, text) => sum + Math.round(Number(text.replaceAll(',', '')) * 1e6), 0) / 1e6
}

test('a month by agent, workflow, model, person and cost centre: each adds up to what the page of the days says, and the file has the same', async ({ context, bench }) => {
  const area = 'florin'
  await bench.tell('bookings', { area })
  const mia = await newPerson(bench, area, 'Mia Member')
  const { page } = await open(bench, context, area)
  await expect(main(page).getByText('No agent worked in these days')).toBeVisible()
  await expect(main(page).getByText('As soon as an agent works, its use stands here.')).toBeVisible()
  for (const name of ['Save as CSV', 'Save as Excel']) await expect(main(page).getByRole('button', { name })).toBeDisabled()
  await expectAccessible(page)
  const { runId } = await bench.tell('book', { area, person: mia })
  await bench.tell('called', { area, runId, calls: [{ day: dayAgo(0), usd: '1.25' }, { day: dayAgo(0), usd: '0.5', model: 'another' }, { day: dayAgo(0), usd: '0.0301', agent: 'gone-since' }] })
  await bench.tell('used', { area, month: monthsAgo(1), lines: [{ payer: mia, usd: '2.5', runs: 4 }, { kind: 'gone', payer: '41', usd: '0.4', runs: 2 }] })
  await page.reload()

  for (const [name, option] of [['Time', 'This month'], ['beside', 'the month before'], ['by', 'Agent'], ['then', 'nothing else']] as const) await expect(chosen(page, name)).toHaveText(option)
  await expect(row(page, 'Books refunds')).toContainText('bookings')
  await expect(row(page, 'Books refunds').getByRole('link', { name: 'Books refunds', exact: true })).toHaveAttribute('href', /\/areas\/florin\/agents\/bookings\/refund-booker$/)
  await expect(row(page, 'gone-since').getByRole('link', { name: 'gone-since', exact: true })).toHaveCount(0)
  await expect(main(page).getByText('A run that asked two of them stands in the line of each, and once in the total.')).toBeVisible()
  const { costUsd } = await bench.tell('spentSince', { area, since: `${thisMonth()}-01T00:00:00+09:00` })
  expect(costUsd).toBeGreaterThan(1.7801)
  for (const name of ['Agent', 'Workflow', 'Model', 'Person', 'Cost centre']) {
    await choose(page, 'by', name)
    await expect(table(page)).toHaveAccessibleName(`This month: ${name}`)
    await expect(cell(page, 'All together', 'cost')).toContainText(costUsd.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 }))
    // the days before are as many of the month before, and what was used there stands on its first day
    await expect(cell(page, 'All together', 'cost')).toContainText(/−\d+% \(2\.90 in 1 /)
    expect(await sumOf(page)).toBeCloseTo(costUsd, 3)
    await expectAccessible(page)
    // each number of runs opens the runs that it counts, and "back" leads to the numbers
    for (const line of [table(page).getByRole('row').nth(1), row(page, 'All together')]) {
      await line.getByRole('link', { name: /^1 run, .+: show these runs$/ }).click()
      await expect(main(page).getByText('1 run', { exact: true })).toBeVisible()
      await expect(main(page).locator(`a[href*="${runId}"]`).first()).toBeVisible()
      await page.goBack()
    }
  }
  await expect(main(page).getByText(/The number of runs opens their list\. A run counts in each month in which it asked a model\./)).toBeVisible()
  await expect(page.getByRole('status').first()).toContainText('This month, Cost centre: USD')

  // with the keyboard, which stays in the field
  await choose(page, 'by', 'Agent')
  await field(page, 'by').focus()
  await page.keyboard.press('w')
  await expect(table(page)).toHaveAccessibleName(/: Workflow$/)
  await expect(field(page, 'by')).toBeFocused()

  // a person, and the month before, which stands in the address
  await choose(page, 'by', 'Person')
  await expect(cell(page, 'Mia Member', 'cost')).toContainText('(2.50 in ')
  await choose(page, 'Time', longMonth(monthsAgo(1)))
  await expect(cell(page, 'Gone: person 41', 'cost')).toHaveText('0.40')
  await expect(page).toHaveURL(new RegExp(`month=${monthsAgo(1)}&by=person$`))
  await expect(main(page).getByText('0.40 in ')).toHaveCount(0)
  await page.goBack()
  await expect(cell(page, 'Mia Member', 'cost')).toContainText('(2.50 in ')
  await expect(row(page, 'Gone: person 41')).toHaveCount(0)

  const { name, text } = await saved(page)
  expect(name).toBe(`use-florin-${thisMonth()}-01-${dayAgo(0)}-by-person.csv`)
  const [head, line, ...rest] = text.split('\r\n')
  expect(head).toMatch(/Person or program,Email,Runs,"Runs, \S+ to \S+",Conversations,People,Tokens,Cost in USD,"Cost in USD, \S+ to \S+",Middle time in seconds,Failed in %,Asked a person in %$/)
  expect(line).toContain(',Mia Member,')
  const [cost, before] = line!.split(',').slice(-5)
  expect(Number(cost)).toBeCloseTo(costUsd, 6)
  expect(before).toBe('2.5')
  expect(rest).toEqual([''])

  // day by day is as it was, and leads back
  await main(page).getByRole('link', { name: 'The cost day by day' }).click()
  await expect(main(page).getByRole('region', { name: 'By day' })).toBeVisible()
  const byModel = main(page).getByRole('region', { name: 'By model' })
  await byModel.getByRole('listitem').filter({ hasText: 'another' }).getByRole('link', { name: '1 run, another: show these runs' }).click()
  await expect(main(page).getByText('1 run', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/model=own%2Fanother/)
  await page.goBack()
  await main(page).getByRole('link', { name: 'The use, also for whom and how fast' }).click()
  await expect(table(page)).toBeVisible()
})

test('the file for a spreadsheet is written as the computer of the person takes it: 0,5 and semicolons in France, 0.5 and semicolons in Zurich', async ({ browser, bench }) => {
  const area = 'centime'
  await bench.tell('used', { area, month: thisMonth(), lines: [{ payer: await newPerson(bench, area, 'Mia Member'), usd: '3.5' }] })
  for (const [locale, ends] of [['fr-FR', ';3,5'], ['en-GB', ',3.5'], ['de-CH', ';3.5'], ['de-DE', ';3,5']] as const) {
    const context = await browser.newContext({ locale })
    const { page } = await open(bench, context, area, { asked: '?by=person&beside=none&columns=runs,cost' })
    const [head, line] = (await saved(page)).text.split('\r\n')
    expect([locale, head!.split(ends[0]!).length, line!.slice(-4)]).toEqual([locale, 8, ends])
    await context.close()
  }
})

test('who builds agents sees no person, also not by the address; an auditor sees all; whoever has only a role of a package sees nothing', async ({ browser, bench }) => {
  await bench.asWritten('farthing')
  const area = 'farthing'
  const mia = await newPerson(bench, area, 'Mia Member')
  await bench.tell('used', { area, month: thisMonth(), lines: [{ payer: mia, usd: '3.5' }] })
  const as = async (role: string, asked = '') => (await open(bench, await browser.newContext(), area, { roles: [role], name: role, asked })).page
  const page = await as('builder')
  await expect(row(page, 'All together')).toContainText('3.50')
  // this area has no page to open them
  await expect(main(page).getByRole('link', { name: /show these runs/ })).toHaveCount(0)
  for (const name of ['by', 'then']) expect([name, (await field(page, name).locator('option').allTextContents()).filter((one) => ['Person', 'Cost centre'].includes(one))]).toEqual([name, ['Cost centre']])
  await expect(main(page).getByRole('link', { name: 'Make such a key' })).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'Limits' })).toHaveCount(0)
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/${area}/cost?by=person`)
  await expect(main(page)).toContainText('What each person has used is shown to administrators and auditors of the area.')
  await expect(main(page)).not.toContainText('Mia')
  // the way back is there
  await choose(page, 'by', 'Agent')
  await expect(row(page, 'All together')).toContainText('3.50')
  await page.goto(`${bench.address}/areas/${area}/cost?by=package&then=person`)
  await expect(main(page)).toContainText('What each person has used is shown to administrators and auditors of the area.')
  for (const query of ['by=person', 'by=package&then=person', 'by=person&format=csv&language=en', 'by=person&format=xlsx&language=en']) expect([query, (await page.request.get(`${bench.address}/api/v1/areas/${area}/usage/report?${query}`)).status()]).toEqual([query, 403])

  const auditor = await as('auditor', '?by=person')
  await expect(row(auditor, 'Mia Member')).toContainText('3.50')
  await choose(auditor, 'by', 'Cost centre')
  await expect(main(auditor)).toContainText('This area has no cost centres. An administrator can write them into its settings.')
  const employee = await as('employee')
  await expect(main(employee)).not.toContainText('3.50')
  for (const path of ['usage', 'usage/report']) expect((await employee.request.get(`${bench.address}/api/v1/areas/${area}/${path}`)).status()).toBe(403)
  for (const one of [page, auditor, employee]) await one.context().close()
})

test('the address for a finance program, and a key that opens it and nothing else', async ({ context, bench }) => {
  await bench.asWritten('florin', 'garden')
  const area = 'florin'
  const { page } = await open(bench, context, area, { asked: '?time=last_month&by=person' })
  await main(page).getByRole('button', { name: 'For programs' }).click()
  await expect(box(page).getByRole('heading')).toBeFocused()
  const address = `${bench.address}/api/v1/areas/${area}/usage/report?time=last_month&by=person&format=csv`
  await expect(box(page).getByRole('group', { name: 'The address of this report' })).toHaveText(address)
  await box(page).getByRole('link', { name: 'Make such a key' }).click()
  await main(page).getByRole('button', { name: 'Make an access key' }).click()
  await main(page).getByLabel('What is the program called?').fill('SAP')
  await main(page).getByRole('radio', { name: /^Program of finance/ }).check()
  await expectAccessible(page)
  await settled(page)
  await main(page).getByRole('button', { name: 'Make the key' }).click()
  const key = (await main(page).getByText(/^nxc_[\w-]{20,}$/).first().textContent())!
  const get = (url: string) => fetch(url, { headers: { authorization: `Bearer ${key}` } })
  const answer = await get(address)
  expect(answer.status).toBe(200)
  expect(await answer.text()).toMatch(/^from,to,payer_kind,payer_id,payer,email,runs,/)
  // the address from before is still one
  expect(await (await get(`${bench.address}/api/v1/areas/${area}/usage?by=person&format=csv`)).text()).toMatch(/^month,payer_kind,payer_id,payer,email,cost_centre,/)
  for (const path of ['runs', 'people', 'costs', 'budgets']) expect([path, (await get(`${bench.address}/api/v1/areas/${area}/${path}`)).status]).toEqual([path, 403])
  expect((await get(address.replace(area, 'guinea'))).status).toBe(404)
  // in an area without the reports nobody is offered such a key
  await bench.signInAs(context, 'Adam Admin', { garden: ['administrator'] })
  await page.goto(`${bench.address}/areas/garden/access`)
  await main(page).getByRole('button', { name: 'Make an access key' }).click()
  await expect(main(page).getByRole('radio', { name: /^Action worker/ })).toBeVisible()
  await expect(main(page).getByRole('radio', { name: /^Program of finance/ })).toHaveCount(0)
})

test('cost centres of the settings have their names; when the area names nobody, all people are one line and the page says so', async ({ context, bench }) => {
  const area = 'guinea'
  const mia = await newPerson(bench, area, 'Mia Member')
  const { page, id } = await open(bench, context, area, { asked: '?by=cost_centre' })
  await bench.tell('used', { area, month: thisMonth(), lines: [{ payer: mia, centre: '4711', usd: '3' }, { payer: id, centre: '4712', usd: '2' }, { payer: mia, centre: '99', usd: '1' }, { kind: 'nobody', usd: '0.5' }] })
  await page.reload()
  for (const name of ['4711 Service', '4712 Accounts', '99', 'No cost centre']) await expect(row(page, name)).toBeVisible()
  await choose(page, 'by', 'Person')
  await choose(page, 'then', 'Cost centre')
  await expect(cell(page, '99', 'cost')).toHaveText(/^1\.00/)
  await expect(row(page, 'Times, events and tests')).toContainText('0.50')
  await bench.tell('settings', { area, by: id, changes: [{ name: 'usage', value: { byPerson: false, costCentres: [{ id: '4711' }] }, reason: 'The works council asks for it' }] })
  await expect(async () => {
    await page.reload()
    await expect(row(page, 'All people')).toContainText('6.00', { timeout: 2_000 })
  }).toPass()
  await expect(main(page).getByText('This area does not say what one person has used.')).toBeVisible()
  await expect(main(page)).not.toContainText('Mia')
  await expectAccessible(page)
  expect((await saved(page)).text).not.toContain('Mia')
})

test('what models cost that no run has asked stands below the report of the same days, and in no row of it', async ({ context, bench }) => {
  const area = 'sestertius'
  await bench.tell('besideRuns', { area, calls: [{ day: dayAgo(0), what: 'quality', usd: '0.4' }, { day: dayAgo(0), what: 'pages', usd: '0.1' }, { day: `${monthsAgo(2)}-15`, what: 'memory', usd: '3' }] })
  const { page, id } = await open(bench, context, area)
  await bench.tell('used', { area, month: thisMonth(), lines: [{ payer: id, usd: '2' }] })
  await page.reload()
  const beside = main(page).getByRole('region', { name: 'Beside the runs' })
  await expect(beside.getByRole('listitem')).toHaveText([/^Judges of the quality of runs.*USD\s0\.40/, /^Pages of scans and photos that a model has read.*USD\s0\.10/])
  await expect(beside).toContainText(/All together\s*USD\s0\.50/)
  await expect(row(page, 'All together')).toContainText('2.00')
  await choose(page, 'Time', longMonth(monthsAgo(2)))
  await expect(beside.getByRole('listitem')).toHaveText([/^What agents remember: entries that say the same or something else.*USD\s3/])
  await expectAccessible(page)
})

test('a limit that is reached stands above the report, and one that is not below it; both lead to the page with all of them', async ({ context, bench }) => {
  const area = 'shilling'
  await bench.tell('bookings', { area })
  const { page, id } = await open(bench, context, area)
  await bench.tell('settings', { area, by: id, changes: [{ name: 'budgets.day', value: { for: 'area', per: 'day', runs: 1, atEnd: 'wait' }, reason: 'For a test' }] })
  const card = main(page).getByRole('region', { name: 'Limits', exact: true })
  const top = async (part: ReturnType<typeof main>) => (await part.boundingBox())!.y
  await page.reload()
  await expect(card).toContainText('1 run a day')
  expect(await top(card)).toBeGreaterThan(await top(main(page).getByText('No agent worked in these days')))
  await bench.tell('book', { area, person: id })
  await bench.tell('budgetRound', { area })
  await page.goto(`${bench.address}/areas/${area}/cost?by=person`)
  await expect(row(page, 'Adam Admin')).toBeVisible()
  await expect(card).toContainText(/1 run a day.*1 run · used up/)
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    const [atEnd, report, programs] = [await top(card), await top(table(page)), await top(box(page))]
    expect(atEnd < report && report < programs).toBe(true)
    await expectAccessible(page)
  }
  await fits(page)
  await card.getByRole('link', { name: 'Area Shilling' }).click()
  await expect(page).toHaveURL(/\/areas\/shilling\/limits\?open=day$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Limits' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Area Shilling', exact: true })).toHaveAttribute('aria-expanded', 'true')
})

test('a thousand people are there in less than a second, and one of them is found; a name is shown as somebody typed it', { tag: '@speed' }, async ({ context, bench }) => {
  const area = 'crown'
  await bench.tell('crowd', { area, people: 1_000 })
  const strange = [`${'Ünal-Straße '.repeat(16)}Ende`.slice(0, 200), 'שלום עולם', '<b>Zoë</b> 👩‍🚀']
  const ids = await Promise.all(strange.map((name) => newPerson(bench, area, name)))
  await bench.tell('used', { area, month: thisMonth(), lines: [...ids.map((payer) => ({ payer, usd: '9' })), ...Array.from({ length: 1_000 }, (_, i) => ({ payer: `${area}-${i + 1}`, usd: String((1_000 - i) / 1_000) }))] })
  const { page } = await open(bench, context, area, { asked: '?by=person' })
  // a name that is written from right to left keeps its place in the line with two signs that nobody sees
  for (const name of strange) await expect(row(page, name === strange[1] ? `\u2068${name}\u2069` : name)).toBeVisible()
  await expect(table(page).getByRole('row')).toHaveCount(22)
  await expect(row(page, 'All together')).toContainText('1,003')
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    const begun = Date.now()
    await page.goto(`${bench.address}/areas/${area}/cost?by=person`)
    await row(page, 'All together').waitFor()
    took.push(Date.now() - begun)
  }
  took.sort((a, b) => a - b)
  console.log(`A report with 1,003 people: ${took[10]} ms, p95 ${took[18]} ms`)
  expect(took[18]).toBeLessThan(1_000)
  await main(page).getByLabel('Find in this list').fill('0777')
  await expect(table(page).getByRole('row')).toHaveCount(3)
  await expect(row(page, 'Person 0777')).toBeVisible()
  await main(page).getByLabel('Find in this list').fill('PERSON777@acme')
  await expect(row(page, 'Person 0777')).toBeVisible()
  await main(page).getByLabel('Find in this list').fill('nobody at all')
  await expect(main(page).getByText('Nothing in this list has these letters.')).toBeVisible()
  await main(page).getByLabel('Find in this list').fill('')
  await main(page).getByRole('button', { name: 'Show all 1,003' }).click()
  await expect(table(page).getByRole('row')).toHaveCount(1_005)
  for (const width of [1440, 640, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
  }
})

test('while the old record is counted the page says so and gives no file; while the Runtime does not answer, what was chosen stays', async ({ context, bench }) => {
  const area = 'farthing'
  await bench.tell('used', { area, month: thisMonth(), lines: [{ kind: 'nobody', usd: '2' }], counting: thisMonth() })
  const { page } = await open(bench, context, area)
  await expect(main(page).getByText('The runs from before are still being counted')).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Save as CSV' })).toBeDisabled()
  await expectAccessible(page)
  await bench.tell('used', { area, counting: null })
  await page.reload()
  await expect(main(page).getByRole('link', { name: 'Save as CSV' })).toBeVisible()

  // a moment after the area got its reports: nothing is wrong, and nobody has to press anything
  let isBeginning = true
  await page.route('**/usage/report?*by=workflow*', (route) => (isBeginning ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', reason: 'still_counting', message: 'The Runtime is only beginning to count.', requestId: 'made up' } }) }) : route.continue()))
  await choose(page, 'by', 'Workflow')
  await expect(main(page).getByText('The Runtime is only beginning to count')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'The Runtime is only beginning to count' })).toBeAttached()
  await expect(main(page).getByText('This is not possible now.')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expectAccessible(page)
  isBeginning = false
  await expect(table(page)).toHaveAccessibleName(/: Workflow$/)

  let isAway = true
  await page.route('**/usage/report?*by=model*', (route) => (isAway ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong here.', requestId: 'made up' } }) }) : route.continue()))
  await field(page, 'by').focus()
  await choose(page, 'by', 'Model')
  await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(chosen(page, 'by')).toHaveText('Model')
  await expect(field(page, 'by')).toBeFocused()
  isAway = false
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(table(page)).toHaveAccessibleName(/: Model$/)
})

test('in German, on small and large screens, light and dark', async ({ browser, bench }) => {
  const area = 'shilling'
  const context = await browser.newContext({ locale: 'de-DE' })
  await bench.tell('used', { area, month: monthsAgo(2), lines: [{ kind: 'gone', payer: '41', centre: '4711', usd: '1234.5', runs: 2104, tokensIn: 31_200_000, tokensOut: 2_200_000, cached: 12_400_000 }] })
  const { page } = await open(bench, context, area, { asked: `?month=${monthsAgo(2)}&by=person&then=cost_centre&columns=runs,tokens_in,tokens_cached,tokens_out,cost,cost_per_run,failed` })
  const german = main(page).getByRole('table', { name: `${longMonth(monthsAgo(2), 'de-DE')}: Person, dann Kostenstelle` })
  await expect(german.getByRole('row').nth(1)).toContainText(/Nicht mehr da: Person 41.*2\.104.*31,2\sMio\..*12,4\sMio\..*2,2\sMio\..*1\.234,50.*0,5867/)
  await expect(german.getByRole('row').nth(2)).toContainText(/^4711 Service/)
  const { text } = await saved(page)
  expect(text.split('\r\n')[1]).toMatch(/;Nicht mehr da: Person 41;;4711;Service;2104;.*;1234,5;0,58674;$/)
  for (const [colorScheme, width] of [['light', 1440], ['dark', 1280], ['light', 1024], ['dark', 768], ['light', 640], ['dark', 390], ['light', 320]] as const) {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await expectAccessible(page)
    // nothing in the table is cut
    expect([width, await german.evaluate((all) => Math.max(all.parentElement!.scrollWidth - all.parentElement!.clientWidth, 0))]).toEqual([width, 0])
  }
  await context.close()
})

test('the last ninety days by cost centre and then by agent: what adds up does, columns are chosen and remembered, and both files have the same', async ({ browser, bench }) => {
  const area = 'batzen'
  const context = await browser.newContext({ locale: 'en-GB' })
  await bench.tell('crowd', { area, people: 40 })
  const people = (from: number, count: number) => Array.from({ length: count }, (_, i) => `${area}-${from + i}`)
  const { page, id } = await open(bench, context, area, { asked: '?time=90_days&by=cost_centre&then=agent' })
  await bench.tell('settings', { area, by: id, changes: [{ name: 'usage', value: { costCentres: [{ id: '4100', title: 'Service' }, { id: '4200', title: 'Finance' }], saves: [{ package: 'bookings', workflow: 'mail', minutes: 5 }] }, reason: 'We measured it' }] })
  const lines = [
    { payers: people(1, 30), centre: '4100', agent: 'writes', runs: 120, talks: 60, failed: 3, waited: 12, middle: 2_800, usd: '1.2', tokensIn: 240_000, tokensOut: 24_000 },
    { payers: people(26, 10), centre: '4100', workflow: 'pay', agent: 'checks', runs: 40, failed: 1, middle: 90_000, usd: '0.4' },
    { payers: people(34, 6), centre: '4200', workflow: 'pay', agent: 'checks', runs: 10, middle: 4_000, usd: '0.05' },
  ]
  await bench.tell('worked', { area, day: dayAgo(50), lines })
  await bench.tell('worked', { area, day: dayAgo(120), lines: [{ ...lines[0]!, runs: 100, usd: '1.5' }, { ...lines[1]!, runs: 20, usd: '0.2' }] })
  await expect(async () => {
    await page.reload()
    await expect(cell(page, '4100 Service', 'time_saved')).toHaveText('9.8 h', { timeout: 2_000 })
  }).toPass()

  // the first one is open, and each of them opens with the keyboard
  await expect(table(page)).toHaveAccessibleName('Last 90 days: Cost centre, then Agent')
  // an older browser sets the dash between narrow spaces
  await expect(main(page).getByText(/^\d+ \w+( \d+)?\s–\s\d+ \w+ \d+, beside \d+ \w+( \d+)?\s–\s\d+ \w+ \d+$/)).toBeVisible()
  await expect(table(page).getByRole('rowheader')).toHaveText(['▶4100 Service', 'writes · bookings', 'checks · bookings', '▶4200 Finance', 'All together'])
  const second = main(page).getByRole('button', { name: '4200 Finance: show what is in it' })
  await expect(second).toHaveAttribute('aria-expanded', 'false')
  await second.press('Enter')
  await expect(second).toHaveAttribute('aria-expanded', 'true')
  await expect(second).toBeFocused()
  await expect(table(page).getByRole('row')).toHaveCount(7)
  // what was opened is open after a look at the runs of one of its lines
  const runsOfIt = table(page).getByRole('row').nth(5).getByRole('link').first()
  await runsOfIt.click()
  await expect(page).toHaveURL(/\/runs\?/)
  await page.goBack()
  await expect(table(page).getByRole('row')).toHaveCount(7)
  await expect(runsOfIt).toBeFocused()
  const numbers = async (column: string) => (await table(page).locator(`tbody [data-column="${column}"] ${column === 'runs' ? 'a > [aria-hidden]' : '> span:first-child'}`).allTextContents()).map((text) => Math.round(Number(text) * 1e6))
  for (const column of ['runs', 'cost', 'talks']) {
    const [service, writes, checks, finance, own, all] = await numbers(column)
    expect([column, service, finance, all]).toEqual([column, writes! + checks!, own, service! + finance!])
  }
  // people do not add up: some are in both, and who is in both agents of one cost centre is once in it
  await expect(cell(page, '4100 Service', 'people')).toHaveText('35')
  await expect(cell(page, 'All together', 'people')).toHaveText('39 2 are in both')
  await expect(cell(page, '4100 Service', 'runs')).toHaveText(/^160.*\+33% \(120 in /)
  await expect(cell(page, '4100 Service', 'cost')).toHaveText(/^1\.60 −6% \(1\.70 in /)
  await expect(cell(page, '4200 Finance', 'cost')).toHaveText(/^0\.05 new \(0\.00 in /)
  await expect(cell(page, '4100 Service', 'failed')).toHaveText('2.5%')
  await expect(cell(page, '4100 Service', 'waited')).toHaveText('7.5%')
  await expectAccessible(page)

  // the usual columns fit beside the menu on a small computer, in German too
  await page.setViewportSize({ width: 1280, height: 800 })
  const language = page.getByRole('banner').getByRole('combobox')
  for (const [name, words] of [['Deutsch', '2 sind in beiden'], ['English', '2 are in both']] as const) {
    await language.selectOption({ label: name })
    await expect(main(page).getByText(words)).toBeVisible()
    expect([name, await main(page).getByRole('table').first().evaluate((all) => Math.max(all.parentElement!.scrollWidth - all.parentElement!.clientWidth, 0))]).toEqual([name, 0])
  }

  // the runs of a line within a line
  await expect(table(page).getByRole('link', { name: '40 runs, 4100 Service, checks: show these runs' })).toHaveAttribute('href', /runs\?.*package=bookings&agent=checks.*costCentre=4100/)

  // columns
  const button = main(page).getByRole('button', { name: 'Columns 9 of 20' })
  await button.click()
  const dialog = page.getByRole('dialog', { name: 'Which columns?' })
  await settled(page)
  await expectAccessible(page)
  for (const name of ['Runs', 'Conversations', 'People', 'Tokens', 'Cost', 'Middle time', 'Failed', 'Asked a person', 'Time saved']) await dialog.getByRole('checkbox', { name: new RegExp(`^${name}`) }).first().uncheck()
  await dialog.getByRole('button', { name: 'Show these columns' }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: 'Choose at least one column.' })).toBeVisible()
  for (const name of ['95 of 100 within', 'First word after', 'Runs those', 'Of the cost']) await dialog.getByRole('checkbox', { name: new RegExp(`^${name}`) }).check()
  await dialog.getByRole('button', { name: 'Show these columns' }).click()
  await expect(table(page).getByRole('columnheader')).toHaveText(['Cost centre, then Agent', 'Runs', 'Of the cost', '95 of 100 within', 'First word after'])
  await expect(main(page).getByRole('button', { name: 'Columns 4 of 20' })).toBeFocused()
  await expect(cell(page, '4200 Finance', 'cost_share')).toHaveText('3%')
  await expect(cell(page, '4200 Finance', 'first_word')).toHaveText('–not known')
  await expect(page).toHaveURL(/time=90_days&by=cost_centre&then=agent&columns=runs,cost_share,p95_time,first_word$/)

  // the files have these columns, the time before too, and a line for each of the finest
  const { name, text } = await saved(page)
  expect(name).toBe(`use-${area}-${dayAgo(89)}-${dayAgo(0)}-by-cost-centre-agent.csv`)
  const rows = text.trim().split('\r\n').map((line) => line.split(','))
  expect(rows).toHaveLength(4)
  expect(rows.slice(1).reduce((sum, row) => sum + Number(row.at(-5)), 0)).toBe(170)
  const excel = await saved(page, 'xlsx')
  expect(excel.name).toBe(name.replace('.csv', '.xlsx'))
  // a file of Excel is a zip
  expect(new TextDecoder().decode(excel.bytes.subarray(0, 2))).toBe('PK')

  // another page in this browser has the columns without an address, and "back" and a link have those of their address
  await page.goto(`${bench.address}/areas/${area}/cost?time=90_days&by=agent`)
  await expect(table(page).getByRole('columnheader')).toHaveCount(5)
  await expect(cell(page, 'checks', 'runs')).toHaveText(/^50/)
  await main(page).getByRole('button', { name: 'Columns 4 of 20' }).click()
  await dialog.getByRole('button', { name: 'The usual ones' }).click()
  await dialog.getByRole('button', { name: 'Show these columns' }).click()
  await expect(table(page).getByRole('columnheader')).toHaveCount(10)
  await choose(page, 'then', 'Model')
  await expect(page).toHaveURL(/time=90_days&by=agent&then=model$/)
  await page.goBack()
  await expect(chosen(page, 'then')).toHaveText('nothing else')
  await expect(table(page)).toHaveAccessibleName('Last 90 days: Agent')
  // the other way round: what was the first is the second one
  await page.goForward()
  await choose(page, 'by', 'Model')
  await expect(chosen(page, 'then')).toHaveText('Agent')
  await context.close()
})

test('any two days, a year ago, by week: what is asked for is said in words, and what is not kept any more too', async ({ context, bench }) => {
  await bench.asWritten('kreuzer')
  const area = 'kreuzer'
  const mia = await newPerson(bench, area, 'Mia Member')
  for (const [day, runs] of [['2025-12-24', 2], ['2026-12-23', 3], ['2026-12-28', 1]] as const) await bench.tell('worked', { area, day, lines: [{ payers: [mia], runs, usd: String(runs) }] })
  const { page } = await open(bench, context, area, { asked: '?time=days&from=2026-12-28&to=2026-12-21&beside=year_ago&by=week&then=day' })
  // the first day is the first one, whichever somebody names first
  await expect(main(page).getByLabel('First day')).toHaveValue('2026-12-21')
  await expect(main(page).getByLabel('Last day')).toHaveValue('2026-12-28')
  // Safari writes a span of days without room around its line
  await expect(main(page).getByText(/^21\s?–\s?28 Dec 2026, beside 21\s?–\s?28 Dec 2025$/)).toBeVisible()
  await expect(table(page).getByRole('rowheader')).toHaveText(['▶Week 52 · from 21 Dec 2026', 'Wed, 23 Dec 2026', '▶Week 53 · from 28 Dec 2026', 'All together'])
  await expect(cell(page, 'All together', 'runs')).toHaveText(/^4 \+100% \(2 in 21\s?–\s?28 Dec 2025\)$/)
  await expectAccessible(page)
  await main(page).getByLabel('First day').fill('2026-12-24')
  await main(page).getByRole('button', { name: 'Show', exact: true }).click()
  await expect(page).toHaveURL(/time=days&from=2026-12-24&to=2026-12-28&beside=year_ago&by=week&then=day$/)
  await expect(cell(page, 'All together', 'runs')).toHaveText(/^1/)
  await choose(page, 'Time', 'Yesterday')
  await expect(main(page).getByLabel('First day')).toHaveCount(0)
  await expect(main(page).getByText('No agent worked in these days')).toBeVisible()
  // two days begin with those that stood there
  await choose(page, 'Time', 'Two days…')
  await expect(main(page).getByLabel('First day')).toHaveValue(dayAgo(1))

  await page.goto(`${bench.address}/areas/${area}/cost?time=days&from=2020-01-01&to=2026-12-28&by=month`)
  // sums are kept for 24 months, so this day moves with the month in which the test runs
  const kept = `${monthsAgo(24)}-01`
  const begins = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(kept))
  await expect(main(page).getByText(`The report begins on ${begins}. This area keeps no sums from before.`, { exact: true })).toBeVisible()
  await expect(cell(page, 'December 2025', 'runs')).toHaveText('2')
  await expect(main(page).getByText(/^Nothing stands beside it: this area has not kept or not counted /)).toBeVisible()
  expect((await saved(page)).name).toBe(`use-kreuzer-${kept}-2026-12-28-by-month.csv`)
  // this month has work of its own, whichever month it is
  await bench.tell('worked', { area, day: dayAgo(0), lines: [{ payers: [mia], runs: 1, usd: '1' }] })
  await page.goto(`${bench.address}/areas/${area}/cost?month=2020-01`)
  await expect(main(page).getByText('The sums of these days are gone')).toBeVisible()
  await expectAccessible(page)
  await choose(page, 'Time', 'This month')
  await expect(row(page, 'All together')).toBeVisible()
  await page.goto(`${bench.address}/areas/${area}/cost?time=days`)
  await expect(main(page).getByText('Choose the first and the last day of the report.')).toBeVisible()
})

test('a report that takes a while says so and comes by itself, and its file is made before the browser saves it', async ({ context, bench }) => {
  await bench.asWritten('centime')
  const area = 'centime'
  await bench.tell('worked', { area, day: dayAgo(3), lines: [{ payers: [await newPerson(bench, area, 'Mia Member')], runs: 7 }] })
  const being = { status: 202, headers: { 'retry-after': '3' }, contentType: 'application/json', body: JSON.stringify({ isBeingMade: true, since: new Date().toISOString(), message: 'It is being made.' }) }
  let waits = 1
  await context.route('**/usage/report?*', (route) => (waits-- > 0 && !route.request().url().includes('format=') ? route.fulfill(being) : route.continue()))
  const { page } = await open(bench, context, area, { asked: '?time=12_months' })
  await expect(main(page).getByText('The report is being made')).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Save as CSV' })).toBeDisabled()
  await expectAccessible(page)
  await expect(cell(page, 'All together', 'runs')).toHaveText('7')
  // it was not kept until somebody saves it
  waits = 1
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
    await main(page).getByRole('button', { name: 'Save as CSV' }).click()
    await expect(main(page).getByText('The file is being made. It comes by itself.')).toBeVisible()
    await expectAccessible(page)
  })()])
  expect(download.suggestedFilename()).toMatch(/^use-centime-.*-by-agent\.csv$/)
  await expect(main(page).getByText('The file is being made. It comes by itself.')).toHaveCount(0)
  await context.unroute('**/usage/report?*')
  await context.route('**/usage/report?*', (route) => route.abort())
  await main(page).getByRole('button', { name: 'Save as Excel' }).click()
  await expect(main(page).getByText('The file could not be made. Try again.')).toBeVisible()
  await context.unroute('**/usage/report?*')
})
