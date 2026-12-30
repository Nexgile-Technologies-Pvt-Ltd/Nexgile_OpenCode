/** What a month cost and for whom, in the Console with the real Runtime (OBS-3): the page, the file for finance, the key of its program, and the settings. */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const table = (page: Page) => main(page).getByRole('table', { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}: / })
const row = (page: Page, name: string) => table(page).getByRole('row').filter({ has: page.getByRole('rowheader').getByText(name, { exact: true }) })
const by = (page: Page, name: string) => main(page).getByRole('radio', { name, exact: true })
const box = (page: Page) => main(page).getByRole('region', { name: 'For finance programs' })
/** `2026-12-25` in Tokyo, where these areas are, so many days ago. */
const dayAgo = (days: number) => new Date(Date.now() + 9 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10)
const thisMonth = () => dayAgo(0).slice(0, 7)
const monthsAgo = (months: number) => {
  const [year, month] = thisMonth().split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month - 1 - months, 1)).toISOString().slice(0, 7)
}
const longMonth = (month: string, language = 'en-GB') => new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15`))
const shortMonth = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${month}-15`))

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', asked = '' } = {}): Promise<{ page: Page; id: string }> {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/cost${asked}`)
  return { page, id }
}
const newPerson = async (bench: Bench, area: string, name: string, role = 'operator'): Promise<string> => (await bench.tell('person', { name, roles: { [area]: [role] } })).id
async function saved(page: Page): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: /Save as CSV|Als CSV speichern/ }).click()])
  return { name: download.suggestedFilename(), text: await readFile((await download.path())!, 'utf8') }
}
/** The amounts of a column that stand in the rows, without the last row. */
async function sumOf(page: Page): Promise<number> {
  const texts = await table(page).getByRole('row').filter({ has: page.getByRole('rowheader') }).locator('td:nth-of-type(3) span.font-semibold').allTextContents()
  return texts.slice(0, -1).reduce((sum, text) => sum + Math.round(Number(text.replaceAll(',', '')) * 1e6), 0) / 1e6
}

test('a month by agent, workflow, model, person and cost centre: each adds up to what the page of the days says, and the file has the same', async ({ context, bench }) => {
  const area = 'florin'
  await bench.tell('bookings', { area })
  const mia = await newPerson(bench, area, 'Mia Member')
  const { page } = await open(bench, context, area)
  await expect(main(page).getByText(`No model was called in ${longMonth(thisMonth())}`)).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Save as CSV' })).toBeDisabled()
  await expectAccessible(page)
  const { runId } = await bench.tell('book', { area, person: mia })
  await bench.tell('called', { area, runId, calls: [{ day: dayAgo(0), usd: '1.25' }, { day: dayAgo(0), usd: '0.5', model: 'another' }, { day: dayAgo(0), usd: '0.0301', agent: 'gone-since' }] })
  await bench.tell('used', { area, month: monthsAgo(1), lines: [{ payer: mia, usd: '2.5', runs: 4 }, { kind: 'gone', payer: '41', usd: '0.4', runs: 2 }] })
  await page.reload()

  await expect(by(page, 'Agent')).toBeChecked()
  await expect(row(page, 'Books refunds')).toContainText('bookings')
  await expect(row(page, 'Books refunds').getByRole('link', { name: 'Books refunds', exact: true })).toHaveAttribute('href', /\/areas\/florin\/agents\/bookings\/refund-booker$/)
  await expect(row(page, 'gone-since').getByRole('link', { name: 'gone-since', exact: true })).toHaveCount(0)
  await expect(main(page).getByText('A run that asked two of them stands in the line of each, and once in the total.')).toBeVisible()
  const { costUsd } = await bench.tell('spentSince', { area, since: `${thisMonth()}-01T00:00:00+09:00` })
  expect(costUsd).toBeGreaterThan(1.7801)
  for (const name of ['Agent', 'Workflow', 'Model', 'Person', 'Cost centre']) {
    await by(page, name).check()
    await expect(table(page)).toHaveAccessibleName(`${longMonth(thisMonth())}: ${name}`)
    await expect(row(page, 'All together')).toContainText(costUsd.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 }))
    await expect(row(page, 'All together')).toContainText(`${shortMonth(monthsAgo(1))}: 2.90`)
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
  await expect(main(page).getByText('The number of runs opens their list.')).toBeVisible()
  await expect(page.getByRole('status').first()).toContainText(`${longMonth(thisMonth())}, Cost centre: USD`)

  // with the keyboard, which stays in the row of choices
  await by(page, 'Agent').check()
  await page.keyboard.press('ArrowRight')
  await expect(table(page)).toHaveAccessibleName(/: Workflow$/)
  await expect(by(page, 'Workflow')).toBeFocused()

  // a person, and the month before, which stands in the address
  await by(page, 'Person').check()
  await expect(row(page, 'Mia Member')).toContainText(`${shortMonth(monthsAgo(1))}: 2.50`)
  await main(page).getByRole('combobox', { name: 'Month' }).selectOption({ label: longMonth(monthsAgo(1)) })
  await expect(row(page, 'Gone: person 41')).toContainText('0.40')
  // what one run costs on average, wherever there were several
  await expect(row(page, 'Gone: person 41')).toContainText('0.20 a run')
  await expect(row(page, 'Mia Member')).toContainText('0.625 a run')
  await expect(page).toHaveURL(new RegExp(`month=${monthsAgo(1)}&by=person$`))
  await expect(table(page).getByText(shortMonth(monthsAgo(2)))).toHaveCount(0)
  await page.goBack()
  await expect(row(page, 'Mia Member')).toContainText(`${shortMonth(monthsAgo(1))}: 2.50`)
  await expect(row(page, 'Gone: person 41')).toHaveCount(0)

  const { name, text } = await saved(page)
  expect(name).toBe(`usage-florin-${thisMonth()}-by-person.csv`)
  const [head, line, ...rest] = text.split('\r\n')
  expect(head).toContain('Person or program,Email,Cost centre,')
  expect(line).toContain(',Mia Member,')
  expect(Number(line!.split(',').at(-1))).toBeCloseTo(costUsd, 6)
  expect(rest).toEqual([''])

  // day by day is as it was, and leads back
  await main(page).getByRole('link', { name: 'The cost day by day' }).click()
  await expect(main(page).getByRole('region', { name: 'By day' })).toBeVisible()
  const byModel = main(page).getByRole('region', { name: 'By model' })
  await byModel.getByRole('listitem').filter({ hasText: 'another' }).getByRole('link', { name: '1 run, another: show these runs' }).click()
  await expect(main(page).getByText('1 run', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/model=own%2Fanother/)
  await page.goBack()
  await main(page).getByRole('link', { name: 'The cost by the month, also for whom' }).click()
  await expect(table(page)).toBeVisible()
})

test('the file for a spreadsheet is written as the computer of the person takes it: 0,5 and semicolons in France, 0.5 and semicolons in Zurich', async ({ browser, bench }) => {
  const area = 'centime'
  await bench.tell('used', { area, month: thisMonth(), lines: [{ payer: await newPerson(bench, area, 'Mia Member'), usd: '3.5' }] })
  for (const [locale, ends] of [['fr-FR', ';3,5'], ['en-GB', ',3.5'], ['de-CH', ';3.5'], ['de-DE', ';3,5']] as const) {
    const context = await browser.newContext({ locale })
    const { page } = await open(bench, context, area, { asked: '?by=person' })
    const [head, line] = (await saved(page)).text.split('\r\n')
    expect([locale, head!.split(ends[0]!).length > 8, line!.slice(-4)]).toEqual([locale, true, ends])
    await context.close()
  }
})

test('who builds agents sees no person, also not by the address; an auditor sees all; whoever has only a role of a package sees nothing', async ({ browser, bench }) => {
  const area = 'farthing'
  const mia = await newPerson(bench, area, 'Mia Member')
  await bench.tell('used', { area, month: thisMonth(), lines: [{ payer: mia, usd: '3.5' }] })
  const as = async (role: string, asked = '') => (await open(bench, await browser.newContext(), area, { roles: [role], name: role, asked })).page
  const page = await as('builder')
  await expect(row(page, 'All together')).toContainText('3.50')
  // this area has no page to open them
  await expect(main(page).getByRole('link', { name: /show these runs/ })).toHaveCount(0)
  await expect(by(page, 'Person')).toHaveCount(0)
  await expect(by(page, 'Cost centre')).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Make such a key' })).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'Limits' })).toHaveCount(0)
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/${area}/cost?by=person`)
  await expect(main(page)).toContainText('What each person has used is shown to administrators and auditors of the area.')
  await expect(main(page)).not.toContainText('Mia')
  // the way back is there
  await by(page, 'Agent').check()
  await expect(row(page, 'All together')).toContainText('3.50')

  const auditor = await as('auditor', '?by=person')
  await expect(row(auditor, 'Mia Member')).toContainText('3.50')
  await by(auditor, 'Cost centre').check()
  await expect(main(auditor)).toContainText('This area has no cost centres. An administrator can write them into its settings.')
  const employee = await as('employee')
  await expect(main(employee)).not.toContainText('3.50')
  const answer = await employee.request.get(`${bench.address}/api/v1/areas/${area}/usage`)
  expect(answer.status()).toBe(403)
  for (const one of [page, auditor, employee]) await one.context().close()
})

test('the address for a finance program, and a key that opens it and nothing else', async ({ context, bench }) => {
  const area = 'florin'
  const { page } = await open(bench, context, area, { asked: '?by=person' })
  await main(page).getByRole('button', { name: 'For programs' }).click()
  await expect(box(page).getByRole('heading')).toBeFocused()
  const address = `${bench.address}/api/v1/areas/${area}/usage?month=${thisMonth()}&by=person&format=csv`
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
  expect(await answer.text()).toMatch(/^month,payer_kind,payer_id,payer,email,cost_centre,/)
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
  for (const [name, of] of [['Service', '4711'], ['Accounts', '4712'], ['99', ''], ['No cost centre', '']] as const) await expect(row(page, name)).toContainText(of)
  await by(page, 'Person').check()
  await expect(row(page, 'Mia Member')).toContainText('Service, 99')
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

test('a limit that is reached stands beside the month, and leads to the page with all of them', async ({ context, bench }) => {
  const area = 'shilling'
  await bench.tell('bookings', { area })
  const { page, id } = await open(bench, context, area)
  await bench.tell('settings', { area, by: id, changes: [{ name: 'budgets.day', value: { for: 'area', per: 'day', runs: 1, atEnd: 'wait' }, reason: 'For a test' }] })
  await bench.tell('book', { area, person: id })
  await bench.tell('budgetRound', { area })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${bench.address}/areas/${area}/cost?by=person`)
  await expect(row(page, 'Adam Admin')).toBeVisible()
  const card = main(page).getByRole('region', { name: 'Limits', exact: true })
  await expect(card).toContainText(/1 run a day.*1 run · used up/)
  const [atEnd, programs, month] = [(await card.boundingBox())!, (await box(page).boundingBox())!, (await table(page).boundingBox())!]
  expect([atEnd.x > month.x + month.width, programs.x === atEnd.x, programs.y > atEnd.y + atEnd.height, Math.abs(atEnd.y - month.y) < 2]).toEqual([true, true, true, true])
  await expectAccessible(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const [small, below, first] = [(await table(page).boundingBox())!, (await box(page).boundingBox())!, (await card.boundingBox())!]
  expect(first.y < small.y && small.y < below.y).toBe(true)
  await fits(page)
  await card.getByRole('link', { name: 'Area Shilling' }).click()
  await expect(page).toHaveURL(/\/areas\/shilling\/limits\?open=day$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Limits' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Area Shilling', exact: true })).toHaveAttribute('aria-expanded', 'true')
})

test('a thousand people are there in less than a second, and one of them is found; a name is shown as somebody typed it', async ({ context, bench }) => {
  const area = 'crown'
  await bench.tell('crowd', { area, people: 1_000 })
  const strange = [`${'Ünal-Straße '.repeat(16)}Ende`.slice(0, 200), 'שלום עולם', '<b>Zoë</b> 👩‍🚀']
  const ids = await Promise.all(strange.map((name) => newPerson(bench, area, name)))
  await bench.tell('used', { area, month: thisMonth(), lines: [...ids.map((payer) => ({ payer, usd: '9' })), ...Array.from({ length: 1_000 }, (_, i) => ({ payer: `${area}-${i + 1}`, usd: String((1_000 - i) / 1_000) }))] })
  const { page } = await open(bench, context, area, { asked: '?by=person' })
  for (const name of strange) await expect(row(page, name)).toBeVisible()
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

  let isAway = true
  await page.route('**/usage?*by=model*', (route) => (isAway ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong here.', requestId: 'made up' } }) }) : route.continue()))
  await by(page, 'Model').check()
  await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(by(page, 'Model')).toBeChecked()
  await expect(by(page, 'Model')).toBeFocused()
  isAway = false
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(table(page)).toHaveAccessibleName(/: Model$/)
})

test('in German, on small and large screens, light and dark', async ({ browser, bench }) => {
  const area = 'shilling'
  const context = await browser.newContext({ locale: 'de-DE' })
  await bench.tell('used', { area, month: monthsAgo(2), lines: [{ kind: 'gone', payer: '41', centre: '4711', usd: '1234.5', runs: 2104, tokensIn: 31_200_000, tokensOut: 2_200_000, cached: 12_400_000 }] })
  const { page } = await open(bench, context, area, { asked: `?month=${monthsAgo(2)}&by=person` })
  const german = main(page).getByRole('table', { name: `${longMonth(monthsAgo(2), 'de-DE')}: Person` })
  await expect(german.getByRole('row').nth(1)).toContainText(/Nicht mehr da: Person 41 · Service.*2\.104.*31,2\sMio\. \/ 2,2\sMio\..*1\.234,50/)
  const { text } = await saved(page)
  expect(text.split('\r\n')[1]).toMatch(/;Nicht mehr da: Person 41;.*;1234,5$/)
  for (const [colorScheme, width] of [['light', 1440], ['dark', 1280], ['light', 1024], ['dark', 768], ['light', 640], ['dark', 390], ['light', 320]] as const) {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await expectAccessible(page)
    // nothing in the table is cut
    expect(await german.evaluate((all) => all.parentElement!.scrollWidth - all.parentElement!.clientWidth)).toBeLessThanOrEqual(0)
  }
  await context.close()
})
