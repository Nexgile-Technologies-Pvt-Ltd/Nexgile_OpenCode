/**
 * Six numbers above the runs, each with the change against the time before (SEE-3, #2196): on the page of the runs, on the page of an agent and on the
 * overview of an area. The runs of these tests have numbers that a person can add up: `runsWithNumbers` of the bench.
 */
import type { BrowserContext, Locator, Page, Route } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'

const main = (page: Page): Locator => page.getByRole('main')
const cards = (page: Page): Locator => main(page).getByRole('region', { name: 'Numbers of these runs, beside the time before' })
const card = (page: Page, name: string): Locator => cards(page).locator(`[data-card="${name}"]`)
const names = (page: Page): Promise<Array<string | null>> => cards(page).locator('[data-card]').evaluateAll((all) => all.map((one) => one.getAttribute('data-card')))
const plain = (text: string): string => text.replaceAll('\u00A0', ' ')
/** What somebody hears who does not see the card. */
const heard = async (page: Page, name: string): Promise<string> => plain((await card(page, name).locator('.sr-only').textContent())!)
const seen = async (page: Page, name: string): Promise<string[]> => (await card(page, name).locator(':scope > span[aria-hidden]').allTextContents()).map(plain)
const asked = (page: Page): Record<string, string> => Object.fromEntries(new URL(page.url()).searchParams)
const count = (page: Page): Locator => main(page).getByText(/^[\d,]+ (of [\d,]+ )?runs?$/)
const chooser = (page: Page): Locator => page.getByRole('dialog', { name: /^Choose six of/ })

/**
 * Two weeks, of which the second one had more runs, more failures and a shorter time, and the week a year ago. The last 7 days begin at the midnight before the last six
 * times 24 hours, so what is not older than that is in them at each time of the day.
 */
const WEEKS = [
  { name: 'now', count: 40, from: 5.9, to: 0.01, failed: 12, workedMs: 3_000, firstWordMs: 900, tokens: 1_500, costUsd: '0.05', personMs: 90_000, calls: 3, savedUsd: '0.01', talks: 10, scores: [5, 4, 4, 5, 4, 5, 4, 5, 4, 5, 5, 4] },
  { name: 'before', count: 32, from: 12.9, to: 7.1, failed: 8, workedMs: 4_000, firstWordMs: 900, tokens: 1_000, costUsd: '0.05', personMs: 60_000, calls: 3, savedUsd: '0.01', talks: 8, scores: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4] },
  { name: 'year', count: 20, from: 370.9, to: 365.1, failed: 0, workedMs: 6_000, tokens: 500, costUsd: '0.01' },
]
async function filled(bench: Bench, area: string, groups: readonly object[] = WEEKS): Promise<void> {
  const { releaseId } = await bench.tell('bookings', { area, looks: true, pays: true })
  await bench.tell('runsWithNumbers', { area, release: releaseId, groups })
}
async function open(bench: Bench, context: BrowserContext, area: string, roles: string[], path = '/runs', name = 'Olga'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}${path}`)
  await expect(cards(page).locator('[data-card]').first()).toBeVisible()
  return page
}
const broken = (route: Route): Promise<void> => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-1' } }) })
const ofBefore = (url: URL): boolean => url.pathname.endsWith('/runs/numbers') && url.searchParams.has('against')

test('the last 7 days beside the 7 before, a press on “Failed”, other cards, a year ago, and one agent', async ({ bench, context, browser }) => {
  await filled(bench, 'barometer')
  const page = await open(bench, context, 'barometer', ['operator'])
  await expect(cards(page)).toContainText('Last 7 days')
  await expect(cards(page)).toContainText('beside the 7 days before')
  expect(await names(page)).toEqual(['runs', 'failed', 'time', 'first_word', 'tokens', 'cost'])
  await expect.poll(() => heard(page, 'failed')).toBe('Failed: 12, 4 more than in the 7 days before, worse')
  expect(await heard(page, 'runs')).toBe('Runs: 40, 8 more than in the 7 days before, 25%')
  expect(await seen(page, 'runs')).toEqual(['Runs', '40', '', '+ 8 (25%) · more'])
  expect(await seen(page, 'failed')).toEqual(['Failed', '30%', '12 of 40', '▲ + 5 points · worse'])
  expect(await seen(page, 'time')).toEqual(['Middle time', '3 s', '95% under 3 s', '▼ − 1 s (25%) · better'])
  expect(await seen(page, 'first_word')).toEqual(['First word', '900 ms', '95% under 900 ms', 'the same'])
  expect(await seen(page, 'tokens')).toEqual(['Tokens', '60,000', '', '+ 28,000 (88%) · more'])
  expect(await seen(page, 'cost')).toEqual(['Cost', 'USD 2.00', '', '+ USD 0.40 (25%) · more'])
  await expectAccessible(page)

  await card(page, 'failed').click()
  await expect(count(page)).toHaveText('12 of 40 runs')
  expect(asked(page)).toEqual({ last: '7d', state: 'failed,overdue' })
  // whoever asks for failed runs reads how many there are, and not that all of them failed
  await expect.poll(() => seen(page, 'failed')).toEqual(['Failed', '12', '', 'too few before'])
  await page.goBack()
  await expect(count(page)).toHaveText('40 runs')

  await cards(page).getByRole('button', { name: 'Choose six of twelve' }).click()
  await expectAccessible(page)
  for (const name of [/^First word/, /^Tokens/, /^Runs/]) await chooser(page).getByRole('checkbox', { name }).uncheck()
  for (const name of [/^Conversations/, /^Scores/, /^Waited for a person/]) await chooser(page).getByRole('checkbox', { name }).check()
  await expect(chooser(page).getByText('6 chosen')).toBeVisible()
  await chooser(page).getByRole('button', { name: 'Show these' }).click()
  await expect(chooser(page)).toBeHidden()
  await expect.poll(() => names(page)).toEqual(['failed', 'time', 'cost', 'talks', 'scores', 'waited'])
  await expect.poll(() => heard(page, 'talks')).toBe('Conversations: 10, 2 more than in the 7 days before')
  expect(await seen(page, 'scores')).toEqual(['Scores', '4.5 of 5', '12 judged', '▲ + 0.5 · better'])
  expect(await seen(page, 'waited')).toEqual(['Waited for a person', '1 min 30 s', '95% under 1 min 30 s', '▲ + 30 s (50%) · worse'])
  // another browser of the same person shows them too, and nobody else
  const second = await browser.newContext({ storageState: await context.storageState() })
  const elsewhere = await second.newPage()
  await elsewhere.goto(`${bench.address}/areas/barometer/runs`)
  await expect.poll(() => names(elsewhere)).toEqual(['failed', 'time', 'cost', 'talks', 'scores', 'waited'])
  await second.close()
  const third = await browser.newContext()
  const other = await open(bench, third, 'barometer', ['auditor'], '/runs', 'Rita')
  await expect.poll(() => names(other)).toEqual(['runs', 'failed', 'time', 'first_word', 'tokens', 'cost'])
  await third.close()

  await cards(page).getByRole('button', { name: 'Same days a year ago' }).click()
  await expect(cards(page).getByRole('button', { name: 'Same days a year ago' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => heard(page, 'failed')).toBe('Failed: 12, 12 more than in the same days a year ago, worse')
  expect(asked(page)).toMatchObject({ against: 'year_ago' })
  await expect(cards(page)).toContainText('beside the same days a year ago')
  expect(await seen(page, 'scores')).toEqual(['Scores', '4.5 of 5', '12 judged', 'too few before'])
  await page.reload()
  await expect.poll(() => heard(page, 'time')).toBe('Middle time: 3 s, 3 s less than in the same days a year ago, 50%, better')

  // the agent of these runs, with a time of its own
  await page.goto(`${bench.address}/areas/barometer/agents/bookings/refund-booker`)
  await expect.poll(() => heard(page, 'failed')).toBe('Failed: 12, 4 more than in the 7 days before, worse')
  await expectAccessible(page)
  await cards(page).getByRole('combobox', { name: 'Time' }).selectOption('24h')
  await expect(cards(page)).toContainText('beside the 24 hours before')
  await cards(page).getByRole('combobox', { name: 'Time' }).selectOption('7d')
  await card(page, 'failed').click()
  await expect(main(page).getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  expect(asked(page)).toMatchObject({ last: '7d', state: 'failed,overdue', package: 'bookings', agent: 'refund-booker' })
  await expect(count(page)).toHaveText('12 of 40 runs')
})

test('each of the twelve cards opens the runs that it counts, and the list has as many', async ({ bench, context }) => {
  await filled(bench, 'altimeter', [
    { name: 'plain', count: 14, from: 6, to: 0.01, tokens: 0 },
    { name: 'failed', count: 3, from: 6, to: 0.01, failed: 3, costUsd: '0.02' },
    { name: 'word', count: 5, from: 6, to: 0.01, firstWordMs: 700, tokens: 90 },
    { name: 'person', count: 4, from: 6, to: 0.01, personMs: 5_000 },
    { name: 'tool', count: 6, from: 6, to: 0.01, calls: 2 },
    { name: 'talk', count: 8, from: 6, to: 0.01, talks: 4, savedUsd: '0.5' },
    { name: 'judged', count: 7, from: 6, to: 0.01, scores: [1, 2, 3] },
  ])
  const page = await open(bench, context, 'altimeter', ['administrator'])
  const found: Record<string, string | null> = {}
  for (const chosen of [['runs', 'failed', 'time', 'first_word', 'tokens', 'cost'], ['talks', 'people', 'scores', 'waited', 'tool_calls', 'saved']]) {
    const kept = await context.request.put(`${bench.address}/api/v1/areas/altimeter/run-look`, { headers: { origin: new URL(bench.address).origin }, data: { cards: chosen } })
    expect(kept.status()).toBe(200)
    for (const name of chosen) {
      await page.goto(`${bench.address}/areas/altimeter/runs`)
      await expect.poll(() => names(page)).toEqual(chosen)
      await card(page, name).click()
      if (name !== 'runs') await expect(count(page)).toHaveText(/ of 47 runs$|^47 runs$/)
      found[name] = await count(page).textContent()
      if (name === 'people') await expect(main(page).getByRole('region', { name: 'List of runs' }).locator('[data-row]')).toHaveCount(0)
    }
  }
  expect(found).toEqual({
    runs: '47 runs', failed: '3 of 47 runs', time: '47 runs', first_word: '5 of 47 runs', tokens: '5 of 47 runs', cost: '3 of 47 runs',
    talks: '8 of 47 runs', people: '0 of 47 runs', scores: '3 of 47 runs', waited: '4 of 47 runs', tool_calls: '6 of 47 runs', saved: '8 of 47 runs',
  })
})

test('the choice: none and seven are not taken, a second window sees it, and with the keyboard alone it goes too', async ({ bench, context }) => {
  await filled(bench, 'tachometer')
  const page = await open(bench, context, 'tachometer', ['operator'])
  const second = await context.newPage()
  await second.goto(`${bench.address}/areas/tachometer/runs`)
  const button = cards(page).getByRole('button', { name: 'Choose six of twelve' })
  await button.focus()
  await page.keyboard.press('Enter')
  const show = chooser(page).getByRole('button', { name: 'Show these' })
  await chooser(page).getByRole('checkbox', { name: /^Calls of tools/ }).check()
  await expect(chooser(page).getByRole('alert')).toHaveText('7 chosen. Six at most: take one off first.')
  await show.click()
  await expect(chooser(page)).toBeVisible()
  for (const box of await chooser(page).getByRole('checkbox', { checked: true }).all().then((all) => all.toReversed())) await box.uncheck()
  await expect(chooser(page).getByRole('alert')).toHaveText('Choose at least one.')
  // nothing was kept, and Escape takes the choice back
  await page.keyboard.press('Escape')
  await expect(chooser(page)).toBeHidden()
  await expect(button).toBeFocused()
  expect(await names(page)).toEqual(['runs', 'failed', 'time', 'first_word', 'tokens', 'cost'])
  await page.keyboard.press('Enter')
  await expect(chooser(page).getByRole('checkbox', { checked: true })).toHaveCount(6)
  for (const name of [/^Runs/, /^Failed/, /^Middle time/, /^First word/, /^Tokens/]) {
    await chooser(page).getByRole('checkbox', { name }).focus()
    await page.keyboard.press('Space')
  }
  await page.keyboard.press('Enter')
  await expect(chooser(page)).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: 'Your choice is kept.' })).toHaveCount(1)
  await expect.poll(() => names(page)).toEqual(['cost'])
  await expect(button).toBeFocused()
  // one card keeps no room for six, also on a phone, where these would stand in three rows
  for (const [width, height] of [[390, 800], [900, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => { const [all, one] = [(await cards(page).boundingBox())!, (await card(page, 'cost').boundingBox())!]; return all.y + all.height - one.y - one.height }).toBeLessThan(30)
  }
  await second.bringToFront()
  await second.reload()
  await expect.poll(() => names(second)).toEqual(['cost'])
  // a card is a link: the keyboard opens it
  await card(second, 'cost').focus()
  await second.keyboard.press('Enter')
  await expect.poll(() => asked(second)).toMatchObject({ has: 'cost' })
  await expect(main(second).getByRole('combobox', { name: 'Runs with' })).toHaveValue('cost')
})

test('the numbers of now stand there while those of before are on their way, and when they do not come a button asks again', async ({ bench, context }) => {
  await filled(bench, 'manometer')
  await bench.signInAs(context, 'Olga', { manometer: ['operator'] })
  const page = await context.newPage()
  let isLate = true
  await page.route(ofBefore, async (route) => {
    while (isLate) await new Promise((done) => setTimeout(done, 50))
    await broken(route)
  })
  await page.goto(`${bench.address}/areas/manometer/runs`)
  await expect.poll(() => heard(page, 'failed').catch(() => null)).toBe('Failed: 12. coming')
  await expect(main(page).getByRole('img')).toHaveCount(3)
  await expect(count(page)).toHaveText('40 runs')
  await expectAccessible(page)
  isLate = false
  await expect(cards(page).getByText('The numbers of the time before did not come.')).toBeVisible()
  expect(await heard(page, 'failed')).toBe('Failed: 12. not known now')
  await expectAccessible(page)
  await page.unroute(ofBefore)
  await cards(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => heard(page, 'failed')).toBe('Failed: 12, 4 more than in the 7 days before, worse')
  await expect(cards(page).getByText('The numbers of the time before did not come.')).toBeHidden()

  // the choice of the person is not known: the usual six stand there
  await page.route('**/run-look', broken)
  await page.reload()
  await expect.poll(() => names(page)).toEqual(['runs', 'failed', 'time', 'first_word', 'tokens', 'cost'])
  // and what somebody chose stays in the dialog when nobody could keep it
  await cards(page).getByRole('button', { name: 'Choose six of twelve' }).click()
  await chooser(page).getByRole('checkbox', { name: /^Tokens/ }).uncheck()
  await chooser(page).getByRole('button', { name: 'Show these' }).click()
  await expect(chooser(page).getByRole('alert')).toBeVisible()
  await expect(chooser(page).getByRole('checkbox', { name: /^Tokens/ })).not.toBeChecked()
  await page.unroute('**/run-look')
  await chooser(page).getByRole('button', { name: 'Show these' }).click()
  await expect.poll(() => names(page)).toEqual(['runs', 'failed', 'time', 'first_word', 'cost'])
})

test('few runs, none before, and a time without a beginning: the card says so and no percent stands there', async ({ bench, context }) => {
  // the area is three days old
  await filled(bench, 'voltmeter', [{ name: 'young', count: 30, from: 3, to: 0.01, failed: 3, costUsd: '0.05' }])
  const page = await open(bench, context, 'voltmeter', ['operator'])
  await expect.poll(() => heard(page, 'runs')).toBe('Runs: 30. There were too few in the 7 days before to compare')
  expect(await seen(page, 'failed')).toEqual(['Failed', '10%', '3 of 30', 'too few before'])
  expect(await seen(page, 'first_word')).toEqual(['First word', '–', '', 'nothing to count'])
  await expect(cards(page)).not.toContainText('Infinity')
  await expect(cards(page).getByText(/\(\d+%\)/)).toHaveCount(0)
  const filter = main(page).getByRole('combobox', { name: 'Time', exact: true })
  await filter.selectOption('')
  await expect(cards(page).getByText('A change needs a time that has begun on a certain day, such as the last 7 days.')).toBeVisible()
  await expect(cards(page).getByRole('button', { name: 'Same days a year ago' })).toHaveCount(0)
  expect(await heard(page, 'runs')).toBe('Runs: 30')
  // days that are still to come
  await page.goto(`${bench.address}/areas/voltmeter/runs?from=2031-01-01&to=2031-01-07`)
  await expect.poll(() => heard(page, 'runs')).toBe('Runs: 0')
  await expect(cards(page).getByText(/A change needs a time that has begun/)).toBeVisible()
  await expect(cards(page)).not.toContainText('NaN')
  await expectAccessible(page)
})

test('the charts show the time before as a pale line, and the table has its numbers', async ({ bench, context }) => {
  await filled(bench, 'manometer')
  const page = await open(bench, context, 'manometer', ['operator'])
  const pale = main(page).locator('svg[data-pale]')
  await expect(main(page).getByRole('img')).toHaveCount(3)
  await expect(pale).toHaveCount(0)
  await main(page).getByRole('checkbox', { name: 'Show the time before as a pale line' }).check()
  await expect(pale).toHaveCount(3)
  await expect(main(page).getByText('the 7 days before', { exact: true })).toHaveCount(2)
  expect(asked(page)).toEqual({ lines: 'both' })
  await main(page).getByRole('button', { name: 'The numbers as a table' }).click()
  await expect(main(page).getByRole('columnheader', { name: 'Runs before' })).toBeVisible()
  await expectAccessible(page)
  // the mouse goes through the line, to the bar behind it
  await main(page).getByRole('img', { name: /^Runs with an error/ }).locator('[data-bar="5"]').hover()
  await expect(main(page).getByText(/^before: \d+ of \d+/).first()).toBeVisible()
  await main(page).getByRole('img', { name: /^Runs with an error/ }).locator('[data-bar="5"]').click()
  // a day beside the day before it
  await expect(cards(page)).toContainText('beside the day before')
  await expect(pale).toHaveCount(3)
})

test('the overview of the area has them too, and leads into the list', async ({ bench, context }) => {
  await filled(bench, 'manometer')
  const page = await open(bench, context, 'manometer', ['auditor'], '', 'Rita')
  await expect(main(page).getByRole('heading', { level: 2, name: 'Runs' })).toBeVisible()
  await expect.poll(() => heard(page, 'failed')).toBe('Failed: 12, 4 more than in the 7 days before, worse')
  await expectAccessible(page)
  await cards(page).getByRole('combobox', { name: 'Time' }).selectOption('30d')
  await expect.poll(() => heard(page, 'runs')).toBe('Runs: 72. There were too few in the 30 days before to compare')
  expect(asked(page)).toEqual({ last: '30d' })
  await cards(page).getByRole('link', { name: 'Open the runs' }).click()
  await expect(count(page)).toHaveText('72 runs')
  await page.goBack()
  await expect(cards(page).getByRole('combobox', { name: 'Time' })).toHaveValue('30d')
})

test('who sees only their own runs counts only those, and has no scores to choose', async ({ bench, context }) => {
  await bench.asWritten('altimeter')
  const { id: lea } = await bench.signInAs(context, 'Lea', { altimeter: ['finance-lead'] })
  await filled(bench, 'altimeter', [{ name: 'lea', count: 11, from: 6, to: 0.01, person: lea, failed: 2, costUsd: '0.01' }])
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/altimeter/runs`)
  await expect.poll(() => heard(page, 'runs').catch(() => null)).toMatch(/^Runs: 11\. /)
  await expect.poll(() => seen(page, 'failed')).toEqual(['Failed', '18.2%', '2 of 11', 'too few before'])
  await cards(page).getByRole('button', { name: 'Choose six of eleven' }).click()
  await expect(chooser(page).getByRole('checkbox')).toHaveCount(11)
  await expect(chooser(page).getByRole('checkbox', { name: /^Scores/ })).toHaveCount(0)
})

test('an area without the part has none of it, on no page', async ({ bench, context }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Olga', { finance: ['operator'] })
  const page = await context.newPage()
  for (const path of ['', '/runs', '/agents/refunds/refund-clerk']) {
    await page.goto(`${bench.address}/areas/finance${path}`)
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-card]')).toHaveCount(0)
  }
  for (const path of ['runs/numbers?last=7d&against=before', 'run-look']) expect((await context.request.get(`${bench.address}/api/v1/areas/finance/${path}`)).status()).toBe(404)
})

test('light and dark, wide and on a phone, in both languages, and within a second with a thousand runs', { tag: '@speed' }, async ({ bench, context, browserName }) => {
  await filled(bench, 'hygrometer', [{ name: 'many', count: 600, from: 6, to: 0.02, failed: 30, tokens: 12_345_678, costUsd: '1234.5', personMs: 400_000_000, talks: 200 }, { name: 'old', count: 400, from: 13, to: 7.1, failed: 33, tokens: 2_345_678, costUsd: '2.5', personMs: 4_000 }])
  const page = await open(bench, context, 'hygrometer', ['operator'], '/runs', 'Nora')
  const took: number[] = []
  for (let time = 0; time < 5; time += 1) {
    await page.reload({ waitUntil: 'commit' })
    await expect(cards(page).locator('[data-card]')).toHaveCount(6)
    took.push(await page.evaluate(() => performance.now()))
  }
  test.info().annotations.push({ type: 'opened in ms', description: took.map(Math.round).join(', ') })
  expect(Math.min(...took)).toBeLessThan(1000)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(cards(page)).toContainText('beside the 7 days before')
    await expectAccessible(page)
    if (browserName !== 'webkit') expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
  }
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const german = main(page).getByRole('region', { name: /Läufe/ }).filter({ has: page.locator('[data-card]') })
  await expect(german.locator('[data-card="failed"] .sr-only')).toHaveText(/^Fehlgeschlagen: 30/)
  // 640: as a window of 1280 at a zoom of 200 %
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await expectAccessible(page)
})
