/** What the models cost, day by day and by agent, workflow and model: in the Console with the real Runtime (CNS-4). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const costAt = (bench: Bench, area: string, asked = '') => `${bench.address}/areas/${area}/cost${asked}`
/** `2026-12-25` in Tokyo, where these areas are, so many days ago. */
const dayAgo = (days: number) => new Date(Date.now() + 9 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10)
/** `25 Dec 2026` */
const shownDay = (day: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(day))

/** Each test has an area of its own. */
async function open(bench: Bench, context: BrowserContext, area: string, address = costAt(bench, area), roles = ['operator'], name = 'Otto Meyer'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(address)
  return page
}

/** Every amount of a list, added up. */
async function sumIn(page: Page, name: string): Promise<number> {
  const texts = await region(page, name).getByRole('listitem').getByText(/^USD\s[\d,.]+$/).allTextContents()
  return texts.reduce((sum, text) => sum + Math.round(Number(text.replace(/[^\d.]/g, '')) * 1e6), 0) / 1e6
}

test('the days, the agents, the workflows and the models each add up to the calls in the record; a click on a day shows that day', async ({ context, bench }) => {
  await bench.asWritten('garden')
  await bench.tell('bookings', { area: 'garden', sponsor: 'Paula Sponsor' })
  const { runId } = await bench.tell('book', { area: 'garden' })
  await bench.tell('book', { area: 'garden', workflow: 'phone' })
  await bench.tell('called', { area: 'garden', runId, calls: [{ day: dayAgo(3), usd: '1.25' }, { day: dayAgo(3), usd: '0.5', model: 'another' }, { day: dayAgo(5), usd: '0.0301', agent: 'gone-since' }, { day: dayAgo(40), usd: '7' }] })
  const page = await open(bench, context, 'garden')
  await expect(h1(page)).toHaveText('Cost')
  const recorded = async (from: string, to = from): Promise<number> => (await bench.tell('spentSince', { area: 'garden', since: `${from}T00:00:00+09:00`, until: `${to}T23:59:59.999+09:00` })).costUsd
  const week = await recorded(dayAgo(6), dayAgo(0))
  expect(week).toBeGreaterThan(1.7801)
  const total = region(page, 'All together')
  await expect(total).toContainText(`${shownDay(dayAgo(6))} – ${shownDay(dayAgo(0))}`)
  await expect(total).toContainText(`USD ${week.toFixed(4)}`)
  await expect(total).toContainText('2 runs · 7 calls of models')
  for (const name of ['By agent', 'By workflow', 'By model']) expect(await sumIn(page, name)).toBeCloseTo(week, 6)
  await expect(region(page, 'By agent').getByRole('listitem')).toContainText([/Books refunds.*bookings/, /gone-since/])
  await expect(region(page, 'By workflow').getByRole('listitem')).toContainText([/Refund by mail/, /Refund by phone/])
  await expect(region(page, 'By model').getByRole('listitem')).toContainText([/made-up/, /another/])
  await expect(region(page, 'By agent').getByRole('link', { name: 'gone-since' })).toHaveCount(0)
  await expectAccessible(page)

  // the table has what the columns show
  await main(page).getByText('The days as a table').click()
  const rows = main(page).getByRole('table').getByRole('row')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(2)).toContainText(new RegExp(`${shownDay(dayAgo(3))}USD\\s1\\.751`))
  await expectAccessible(page)
  const columns = main(page).locator('[data-day]')
  await expect(columns).toHaveCount(7)
  const heights = await columns.evaluateAll((all) => all.map((column) => column.firstElementChild?.getBoundingClientRect().height ?? 0))
  expect(heights.map((height) => height > 0)).toEqual([false, true, false, true, false, false, true])
  expect(heights[3]! / columns.page().viewportSize()!.height).toBeGreaterThan(0.1)
  expect(heights[1]! / heights[3]!).toBeCloseTo(0.0301 / 1.75, 1)

  const column = columns.nth(3)
  await column.hover()
  await expect(main(page).getByRole('img')).toContainText(new RegExp(`${shownDay(dayAgo(3))}USD\\s1\\.751 run`))
  await column.click()
  await expect(total).toContainText(/^\d+ \w+ \d+USD\s1\.75/)
  await expect(total).toContainText(shownDay(dayAgo(3)))
  await expect(region(page, 'By day')).toHaveCount(0)
  await expect(region(page, 'By workflow').getByRole('listitem')).toHaveCount(1)
  expect(await recorded(dayAgo(3))).toBe(1.75)
  await expect(page.getByRole('status')).toContainText(/USD\s1\.75/)

  // the longer choice has the call of 40 days ago; "back" goes to the day, and a link to an agent opens its page
  await main(page).getByRole('link', { name: 'Last 90 days' }).click()
  await expect(total).toContainText(`USD ${(await recorded(dayAgo(89), dayAgo(0))).toFixed(4)}`)
  await expect(main(page).getByRole('link', { name: 'Last 90 days' })).toHaveAttribute('aria-current', 'true')
  await expect(columns).toHaveCount(90)
  await page.goBack()
  await expect(total).toContainText(/USD\s1\.75/)
  await region(page, 'By agent').getByRole('link', { name: 'Books refunds' }).click()
  await expect(h1(page)).toHaveText('Books refunds')
})

test('a call without a price is said loudly, and so is a limit of which 80% is used', async ({ context, bench }) => {
  await bench.asWritten('valley')
  await bench.tell('bookings', { area: 'valley', sponsor: 'Paula Sponsor', limit: '{ sum_of: "${input.amount}", currency: EUR, max: "500.00", per: day, for: agent }' })
  const { runId } = await bench.tell('book', { area: 'valley', amount: '390.00' })
  await bench.tell('called', { area: 'valley', runId, calls: [{ day: dayAgo(1), usd: null, model: 'too-new' }, { day: dayAgo(1), usd: null, model: 'too-new' }] })
  const page = await open(bench, context, 'valley')
  await expect(main(page).getByText('2 calls have no price')).toBeVisible()
  await expect(region(page, 'By model').getByRole('listitem').filter({ hasText: 'too-new' })).toContainText('2 calls without a price')
  await expect(main(page).getByText(/used at least 80% of a limit/)).toHaveCount(0)

  await bench.tell('book', { area: 'valley', amount: '10.00' })
  await page.reload()
  const warning = main(page).getByText('1 agent has used at least 80% of a limit').locator('..')
  await expect(warning).toContainText('Books refunds (Bookings): A limit is nearly used up')
  await expectAccessible(page)
  await bench.tell('book', { area: 'valley', amount: '100.00' })
  await page.reload()
  await expect(warning).toContainText('Books refunds (Bookings): A limit is used up')
  await page.goto(`${bench.address}/areas/valley/agents?only=limits`)
  await expect(main(page).getByText('1 to 1 of 1')).toBeVisible()
  await expect(main(page).getByRole('combobox', { name: 'Which ones' })).toHaveValue('limits')
})

test('days that make no sense are said and not asked; days without a call are said too', async ({ context, bench }) => {
  await bench.asWritten('desert')
  const page = await open(bench, context, 'desert')
  await expect(main(page).getByText('No model was called on these days.')).toBeVisible()
  await expect(main(page).getByRole('img')).toHaveCount(0)
  const asked: string[] = []
  page.on('request', (request) => request.url().includes('/costs?') && asked.push(request.url()))
  const [first, last] = [main(page).getByLabel('First day'), main(page).getByLabel('Last day')]
  await first.fill(dayAgo(1))
  await last.fill(dayAgo(2))
  await main(page).getByRole('button', { name: 'Show' }).click()
  await expect(main(page).getByText('The first day is after the last one.')).toBeVisible()
  await expect(first).toHaveValue(dayAgo(1))
  await first.fill(dayAgo(94))
  await main(page).getByRole('button', { name: 'Show' }).click()
  await expect(main(page).getByText('These are more than 92 days. Ask for fewer.')).toBeVisible()
  expect(asked).toEqual([])
  await first.fill(dayAgo(2))
  await main(page).getByRole('button', { name: 'Show' }).click()
  await expect(region(page, 'All together')).toContainText(shownDay(dayAgo(2)))
  expect(asked).toHaveLength(1)
  await expect(page).toHaveURL(new RegExp(`from=${dayAgo(2)}&to=${dayAgo(2)}$`))
})

test('what models cost that no run has asked stands beside the runs, with what it was for, and is in no other number', async ({ browser, bench }) => {
  await bench.asWritten('plateau')
  await bench.tell('bookings', { area: 'plateau', sponsor: 'Paula Sponsor' })
  const { runId } = await bench.tell('book', { area: 'plateau' })
  await bench.tell('called', { area: 'plateau', runId, calls: [{ day: dayAgo(2), usd: '1.5' }] })
  // the run itself asked a model today
  const lastDays = `?from=${dayAgo(6)}&to=${dayAgo(1)}`
  const context = await browser.newContext()
  const page = await open(bench, context, 'plateau', costAt(bench, 'plateau', lastDays))
  await expect(region(page, 'All together').getByText('USD 1.50', { exact: true })).toBeVisible()
  await expect(main(page).getByText('Beside the runs')).toHaveCount(0)

  await bench.tell('besideRuns', { area: 'plateau', calls: [{ day: dayAgo(2), what: 'checks', usd: '0.25' }, { day: dayAgo(1), what: 'checks', usd: '0.25' }, { day: dayAgo(1), what: 'questions', usd: null }, { day: dayAgo(9), what: 'tests', usd: '7' }] })
  await page.reload()
  const beside = region(page, 'Beside the runs')
  await expect(beside).toContainText('None of it is in the other numbers of this page or in a limit.')
  await expect(beside.getByRole('listitem')).toHaveText([/^Checks of texts by topics and by rules in words.*USD\s0\.50.*2 calls/, /^Questions of people about runs.*USD\s0.*1 call.*1 call without a price/])
  await expect(beside).toContainText(/All together\s*USD\s0\.50/)
  await expect(region(page, 'All together').getByText('USD 1.50', { exact: true })).toBeVisible()
  await expectAccessible(page)

  // nine days ago nothing but a test of the model was there
  await page.goto(costAt(bench, 'plateau', `?from=${dayAgo(9)}&to=${dayAgo(9)}`))
  await expect(main(page).getByText('No model was called on these days.')).toBeVisible()
  await expect(beside.getByRole('listitem')).toHaveText([/^Tests of the models of this area.*USD\s7/])
  // before that nobody counted it
  await page.goto(costAt(bench, 'plateau', `?from=${dayAgo(20)}&to=${dayAgo(0)}`))
  await expect(beside).toContainText(`Counted from ${shownDay(dayAgo(9))} on.`)
  await context.close()

  const small = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  const narrow = await open(bench, small, 'plateau', costAt(bench, 'plateau', lastDays))
  await expect(region(narrow, 'Neben den Läufen').getByRole('listitem')).toHaveCount(2)
  await fits(narrow)
  await expectAccessible(narrow)
  await small.close()
})

test('an auditor sees all of it without a button that stops, and an approver sees none of it', async ({ browser, bench }) => {
  await bench.asWritten('canal')
  await bench.tell('bookings', { area: 'canal', sponsor: 'Paula Sponsor' })
  await bench.tell('book', { area: 'canal' })
  const [auditor, approver] = await Promise.all([browser.newContext(), browser.newContext()])
  const page = await open(bench, auditor, 'canal', undefined, ['auditor'], 'Ada Auditor')
  await expect(region(page, 'By agent')).toContainText('Books refunds')
  await expect(main(page).getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  const other = await open(bench, approver, 'canal', undefined, ['approver'], 'Vera')
  await expect(main(other)).toBeVisible()
  await expect(other.getByRole('link', { name: 'Cost' })).toHaveCount(0)
  await expect(main(other).getByText('USD')).toHaveCount(0)
  expect((await approver.request.get(`${bench.address}/api/v1/areas/canal/costs`)).status()).toBe(403)
  await Promise.all([auditor, approver].map((context) => context.close()))
})

test('in German on a small screen, for a person on the other side of the world: the days are those of the area', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'tunnel', sponsor: 'Paula Sponsor' })
  const { runId } = await bench.tell('book', { area: 'tunnel' })
  await bench.tell('called', { area: 'tunnel', runId, calls: Array.from({ length: 88 }, (_, index) => ({ day: dayAgo(index + 1), usd: String(index % 7) })) })
  const context = await browser.newContext({ locale: 'de-DE', timezoneId: 'America/Los_Angeles', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, 'tunnel', costAt(bench, 'tunnel', '?days=90'))
  await expect(main(page).getByText('Die Tage sind die von Asia/Tokyo, der Zeitzone dieses Bereichs.')).toBeVisible()
  const german = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(dayAgo(0)))
  await expect(region(page, 'Alles zusammen')).toContainText(`– ${german}`)
  await fits(page)
  await expectAccessible(page)
  // the box beside the last column does not make the page wider
  for (const at of [0, 45, 89]) {
    await main(page).locator('[data-day]').nth(at).hover()
    await fits(page)
  }
  await main(page).getByText('Die Tage als Tabelle').click()
  await fits(page)
  await main(page).getByRole('link', { name: 'Heute' }).click()
  await expect(region(page, 'Alles zusammen')).toContainText(`${german}`)
  await expect(region(page, 'Nach Ablauf').getByRole('listitem')).toHaveCount(1)
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
