/** The page "Limits" of the Console with the real Runtime (ORG-2, BLD-10): made, used up, given more, changed and taken away, and what whoever starts a run reads of them. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { EMPTY_DRAFT, FOR_IN_FORM, newName, valueOf } from '../src/budgets/form.ts'
import { AT_END, PER, WHAT } from '../src/budgets/words.ts'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const budgets = (page: Page) => main(page).getByRole('region', { name: /^Limits$/ })
const row = (page: Page, name: string) => budgets(page).getByRole('row').filter({ has: page.getByRole('rowheader').getByRole('button', { name, exact: true }) })
/** What stands below a row that is open. */
const depth = (page: Page) => budgets(page).getByRole('row').filter({ has: page.locator('td[colspan]') })
const unfold = async (page: Page, name: string): Promise<void> => {
  const button = row(page, name).getByRole('button')
  // the one that was just made is open already
  if ((await button.getAttribute('aria-expanded')) === 'false') await button.click()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
}
/** Beside the page: a budget at its end, or one that gets more. */
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const hears = (page: Page, words: string) => expect(page.getByRole('status').first()).toContainText(words)
/** Beside the list: the one that nobody has kept yet. */
const box = (page: Page) => main(page).getByRole('region', { name: 'New limit', exact: true })
const limitsAt = (bench: Bench, area: string) => `${bench.address}/areas/${area}/limits`
/** `2026-12-25` in Tokyo, where these areas are. */
const today = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', address = limitsAt(bench, area) } = {}): Promise<{ page: Page; id: string }> {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(address)
  return { page, id }
}
const spend = async (bench: Bench, area: string, usd: string, more: object = {}): Promise<string> => {
  const { runId } = await bench.tell('book', { area, ...more })
  await bench.tell('called', { area, runId, calls: [{ day: today(), usd }] })
  return runId
}

interface Fields {
  for?: string
  of?: [string, string]
  amount: string
  what?: string
  per?: string
  end?: string
  says?: string
  reason?: string
}
/** Fills the box for a new limit. */
async function fill(page: Page, fields: Fields): Promise<void> {
  await main(page).getByRole('link', { name: 'New limit' }).click()
  if (fields.for) await box(page).getByLabel('For', { exact: true }).selectOption({ label: fields.for })
  if (fields.of) await box(page).getByLabel(fields.of[0]).selectOption({ label: fields.of[1] })
  await box(page).getByLabel('At most').fill(fields.amount)
  if (fields.what) await box(page).getByLabel('Of what').selectOption({ label: fields.what })
  if (fields.per) await box(page).getByRole('group', { name: 'In', exact: true }).getByRole('radio', { name: fields.per, exact: true }).check()
  if (fields.end) await box(page).getByLabel('At the limit').selectOption({ label: fields.end })
  if (fields.says) await box(page).getByLabel('What people read then').fill(fields.says)
}
/** Presses "Keep" and writes the reason. */
async function keep(page: Page, reason = 'So that nobody is surprised'): Promise<void> {
  await settled(page)
  await box(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page)).toHaveCount(0)
}
async function make(page: Page, fields: Fields): Promise<void> {
  await fill(page, fields)
  await keep(page, fields.reason)
}
const REASON = 'Reason, for the record'
const newPerson = async (bench: Bench, area: string, name: string, role = 'operator'): Promise<string> => (await bench.tell('person', { name, roles: { [area]: [role] } })).id
const runsOf = async (page: Page, bench: Bench, area: string, state: string): Promise<number> => (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs?state=${state}`)).json()).runs.length
/** Uses up a budget and lets the Runtime see it. */
async function useUp(bench: Bench, area: string, usd: string, more: object = {}): Promise<void> {
  await spend(bench, area, usd, more)
  await bench.tell('budgetRound', { area })
}
const inEveryLook = async (page: Page, look: (width: number) => Promise<void>): Promise<void> => {
  for (const [scheme, width] of [['light', 1440], ['dark', 1280], ['light', 640], ['dark', 390], ['light', 320]] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await expectAccessible(page)
    await look(width)
  }
}
/** Gives more in a card. */
async function give(page: Page, stopped: Locator, amount: string, reason: string): Promise<void> {
  await stopped.getByLabel('Give more').fill(amount)
  await stopped.getByLabel('Why').fill(reason)
  await settled(page)
  await stopped.getByRole('button', { name: 'Give it' }).click()
}
/** Nothing in it is wider than its place. */
const nothingIsCut = async (place: Locator): Promise<void> =>
  expect(await place.evaluate((all) => [...all.querySelectorAll('*')].filter((one) => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== 'visible' && !one.matches('input, select, textarea, .sr-only, thead')).map((one) => one.outerHTML.slice(0, 120)))).toEqual([])

test('twenty dollars a day for the help desk: they are used up, 14 runs wait, and five more let them begin', async ({ context, bench }) => {
  test.slow()
  await bench.tell('bookings', { area: 'treasury', sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'treasury')
  await expect(budgets(page)).toContainText('There is no limit yet')
  await expect(budgets(page)).toContainText('Make a limit for the whole area first.')
  // where there is none, the box for the first one is there already
  await expect(box(page)).toBeVisible()
  await expectAccessible(page)
  await settled(page)
  await box(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(box(page).getByLabel('At most')).toBeFocused()
  await expect(box(page).getByLabel('At most')).toHaveAccessibleDescription('Write how much.')
  // with the keyboard alone, and what is wrong is said at its field
  await fill(page, { for: 'One agent', amount: '1.500' })
  await box(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(box(page).getByLabel('Which agent')).toBeFocused()
  await expect(box(page).getByLabel('Which agent')).toHaveAccessibleDescription('Choose an agent.')
  await expectAccessible(page)
  await box(page).getByLabel('Which agent').selectOption({ label: 'Books refunds (Bookings)' })
  await box(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(box(page).getByLabel('At most')).toBeFocused()
  await box(page).getByLabel('At most').fill('20')
  await expect(box(page)).toContainText(/That is USD\s20\.00 a day, by the clock of the area\./)
  // by the day and for starts alone, as every budget was before
  await box(page).getByLabel('Look before each question to a model too').uncheck()
  await expect(box(page)).toContainText('Only new runs are held back.')
  await box(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await expect(dialog(page)).toContainText(/USD\s20\.00 a day\. At the limit: Wait until there is room\./)
  await expectAccessible(page)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).press('Enter')
  await expect(dialog(page)).toContainText('Write a reason first.')
  await dialog(page).getByLabel(REASON).fill('So that nobody is surprised')
  await dialog(page).getByRole('button', { name: 'Keep it' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await hears(page, 'The limit is kept, and holds within five seconds.')
  await expect(box(page)).toHaveCount(0)
  await expect(row(page, 'Agent Books refunds')).toContainText(/Bookings.*USD\s20\.00.*each day.*USD\s0\.00.*wait/)
  // what was made is open, and its address leads to it
  await expect(page).toHaveURL(/\/limits\?open=bookings-refund-booker-day$/)
  await expect(depth(page)).toBeVisible()
  await make(page, { amount: '1500', per: 'month' })
  await make(page, { for: 'Each person', amount: '5', end: 'Refuse, and say why' })
  await make(page, { for: 'One package', of: ['Which package', 'Bookings'], amount: '400', per: 'month', end: 'Only warn' })
  await expect(budgets(page).getByRole('rowheader')).toHaveText([/Area Treasury/, /Package Bookings/, /Agent Books refunds/, /Each person/])

  await spend(bench, 'treasury', '1.55', { person: await newPerson(bench, 'treasury', 'Mia Member') })
  for (let i = 0; i < 4; i++) await spend(bench, 'treasury', '4.5', { person: await newPerson(bench, 'treasury', `Person ${i}`) })
  await useUp(bench, 'treasury', '0.45')
  const otto = await newPerson(bench, 'treasury', 'Otto Meyer')
  for (let i = 0; i < 14; i++) await bench.tell('book', { area: 'treasury', waits: true, person: otto })
  await page.reload()
  await expect(row(page, 'Agent Books refunds')).toContainText('14 runs wait')
  expect(await runsOf(page, bench, 'treasury', 'queued')).toBe(14)
  const stopped = card(page, 'Agent Books refunds is at its limit')
  await expect(stopped).toContainText('14 runs wait. They begin by themselves at 00:00, or when you give more.')
  await expect(stopped).toContainText('The step that runs is never cut. It never stops in the middle of a booking.')
  await expect(main(page).getByRole('region', { name: /is at its limit$/ })).toHaveCount(1)
  await expectAccessible(page)

  // what the page shows as used is what the page Cost shows of this day, to the last digit
  const { costUsd } = await bench.tell('spentSince', { area: 'treasury', since: `${today()}T00:00:00+09:00`, until: `${today()}T23:59:59.999+09:00` })
  const shown = async () => (await (await page.request.get(`${bench.address}/api/v1/areas/treasury/budgets`)).json()).budgets as Array<{ for: string; all: { used: string } | null; each: { those: Array<{ used: string }> } | null }>
  const usedOf = async (whom: string) => (await shown()).filter((one) => one.for === whom).flatMap(({ all, each }) => (all ? [all] : each!.those)).reduce((sum, { used }) => sum + Math.round(Number(used) * 1e6), 0) / 1e6
  for (const whom of ['area', 'package', 'agent', 'person']) expect(await usedOf(whom)).toBeCloseTo(costUsd, 6)

  await settled(page)
  // more, only for today: nothing is given without an amount and a reason
  await stopped.getByRole('button', { name: 'Give it' }).click()
  await expect(stopped.getByLabel('Give more')).toBeFocused()
  await expect(stopped.getByLabel('Give more')).toHaveAccessibleDescription(/Write how much\.|US dollars, only for today/)
  await stopped.getByLabel('Give more').fill('5')
  await stopped.getByRole('button', { name: 'Give it' }).click()
  await expect(stopped.getByLabel('Why')).toBeFocused()
  await page.keyboard.type('The Monday after Christmas <b>is</b> busy 🎄')
  await stopped.getByRole('button', { name: 'Give it' }).press('Enter')
  await hears(page, 'more, only for today. Runs that wait begin now, as far as it goes.')
  await expect(stopped).toHaveCount(0)
  await expect.poll(() => runsOf(page, bench, 'treasury', 'queued'), { timeout: 30_000 }).toBe(0)
  await expect.poll(() => runsOf(page, bench, 'treasury', 'done'), { timeout: 60_000 }).toBeGreaterThanOrEqual(20)
  await expect(row(page, 'Agent Books refunds')).toContainText(/USD\s25\.00/)
  await unfold(page, 'Agent Books refunds')
  await expect(depth(page)).toContainText(/USD\s5\.00 more until .*00:00, by Adam Admin, .*: The Monday after Christmas <b>is<\/b> busy 🎄/)
  await expectAccessible(page)
})

test('each person has five dollars a day: whoever has used them reads it when they start a run, and an administrator gives this one more', async ({ context, browser, bench }) => {
  await bench.tell('bookings', { area: 'exchequer', sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'exchequer')
  await make(page, { for: 'Each person', amount: '5', end: 'Refuse, and say why' })
  await expect(row(page, 'Each person')).toContainText('nothing used yet')
  const theirs = await browser.newContext()
  const { page: mia, id } = await open(bench, theirs, 'exchequer', { name: 'Mia Member', roles: ['operator'], address: `${bench.address}/areas/exchequer/starts` })
  await useUp(bench, 'exchequer', '5', { person: id })
  await spend(bench, 'exchequer', '1', { person: await newPerson(bench, 'exchequer', 'Otto Meyer') })
  await mia.getByRole('region', { name: /Refund by mail/ }).getByRole('link', { name: /^Start / }).click()
  await mia.getByLabel('invoiceId').fill('INV-1')
  await mia.getByLabel('amount').fill('10.00')
  const count = await runsOf(page, bench, 'exchequer', 'done')
  await settled(mia)
  await mia.getByRole('button', { name: 'Start the run' }).click()
  const refused = mia.getByRole('alert')
  await expect(refused).toContainText('Nothing was started.')
  // midnight in Tokyo, on the clock of this browser
  await expect(refused).toContainText(/Your budget for today is used up\. Start it again on \d+ \w+ \d{4} at 15:00 or later, or ask an administrator to give more\./)
  await expect(refused).not.toContainText('USD')
  await expectAccessible(mia)
  expect(await runsOf(page, bench, 'exchequer', 'done')).toBe(count)

  await page.reload()
  await expect(row(page, 'Each person')).toContainText(/highest: Mia Member USD\s5\.\d+ · used up/)
  const stopped = card(page, 'Mia Member is at its limit')
  await expect(stopped).toContainText('New runs are not started. That ends at 00:00, or when you give more.')
  await unfold(page, 'Each person')
  await expect(depth(page).getByRole('listitem')).toHaveText([/Mia Member/, /Otto Meyer/])
  await expectAccessible(page)
  // for somebody who is not at the end: the card is theirs, and the keyboard is in it
  await depth(page).getByRole('button', { name: 'Give more: Otto Meyer' }).click()
  await expect(card(page, 'Mia Member is at its limit').getByLabel('Give more')).toBeFocused()
  await expect(stopped.getByLabel('For whom').getByRole('option', { selected: true })).toHaveText('Otto Meyer')
  await stopped.getByLabel('For whom').selectOption({ label: 'Mia Member' })
  await give(page, stopped, '2,50', 'Quarter end')
  await hears(page, 'Mia Member has')
  await expect(stopped).toHaveCount(0)
  await expect(depth(page)).toContainText(/USD\s2\.50 more for Mia Member until .*, by Adam Admin/)
  await mia.getByRole('button', { name: 'Start the run' }).click()
  await expect(mia.getByRole('heading', { level: 1, name: /Refund by mail/ })).toBeVisible()
  await theirs.close()
})

test('a run that waits says why and until when on its page, without an amount, and it begins when the budget is taken away', async ({ context, browser, bench }) => {
  await bench.tell('bookings', { area: 'bursary', sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'bursary')
  await make(page, { amount: '3', per: 'month' })
  await useUp(bench, 'bursary', '3')
  const theirs = await browser.newContext()
  const { page: olga } = await open(bench, theirs, 'bursary', { name: 'Olga Operator', roles: ['operator'], address: `${bench.address}/areas/bursary/starts` })
  await olga.getByRole('region', { name: /Refund by mail/ }).getByRole('link', { name: /^Start / }).click()
  await olga.getByLabel('invoiceId').fill('INV-1')
  await olga.getByLabel('amount').fill('10.00')
  await settled(olga)
  await olga.getByRole('button', { name: 'Start the run' }).click()
  const since = Date.now()
  const says = 'The budget of this area for this month is used up. The run begins by itself on '
  await hears(olga, says)
  await expect(main(olga)).toContainText('It has not begun yet')
  await expect(main(olga).getByText('Started at', { exact: true })).toBeVisible()
  await expect(main(olga).getByText('Began', { exact: true })).toHaveCount(0)
  await expect(main(olga)).toContainText(says)
  await expect(main(olga)).toContainText('or when an administrator gives more.')
  await expect(main(olga)).not.toContainText(/USD\s3/)
  await expectAccessible(olga)

  // the page of the problems leads to it
  await page.goto(`${bench.address}/areas/bursary/problems`)
  await expect(main(page)).toContainText('A budget is used up')
  await main(page).getByRole('link', { name: 'To the limits' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Limits', exact: true })).toBeVisible()
  await expect(card(page, 'Area Bursary is at its limit')).toContainText(/1 run waits\. It begins by itself on 1 \w+ at 00:00, or when you give more\./)
  await unfold(page, 'Area Bursary')
  await depth(page).getByRole('button', { name: 'Take it away' }).click()
  await expect(dialog(page)).toContainText('It holds no run back any more. Runs that wait only for it begin.')
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('We watch it ourselves')
  // its page tells the two times apart when they lie more than five seconds apart
  await page.waitForTimeout(Math.max(0, 6000 - (Date.now() - since)))
  await dialog(page).getByRole('button', { name: 'Take the limit away' }).click()
  await hears(page, 'The limit is gone.')
  await expect(budgets(page)).toContainText('There is no limit yet')
  await expect(main(page).getByRole('region', { name: /is at its limit$/ })).toHaveCount(0)
  await expect(main(olga)).not.toContainText('It has not begun yet', { timeout: 40_000 })
  await expect(main(olga).getByText('Began', { exact: true })).toBeVisible()
  await expect(main(olga).getByText('Started at', { exact: true })).toBeVisible()
  // the next one of the same kind has a history of its own
  await make(page, { amount: '4', per: 'month' })
  const names = (await (await page.request.get(`${bench.address}/api/v1/areas/bursary/budgets`)).json()).budgets.map(({ id }: { id: string }) => id)
  expect(names).toEqual(['area-month-2'])
  await theirs.close()
})

test('two administrators change a budget at the same time: the second one reads what holds now, and changes that', async ({ context, browser, bench }) => {
  const { page } = await open(bench, context, 'purse')
  await make(page, { amount: '20', reason: 'The first one' })
  const second = await browser.newContext()
  const { page: other } = await open(bench, second, 'purse', { name: 'Berta Boss' })
  await unfold(other, 'Area Purse')
  await depth(other).getByRole('button', { name: 'Change', exact: true }).click()
  await expect(dialog(other).getByLabel('At most')).toHaveValue('20')
  await dialog(other).getByLabel('At most').fill('40')

  await unfold(page, 'Area Purse')
  await depth(page).getByRole('button', { name: 'Change', exact: true }).click()
  await dialog(page).getByLabel('At most').fill('30')
  await dialog(page).getByLabel('At the limit').selectOption({ label: 'Only warn' })
  await expectAccessible(page)
  await dialog(page).getByLabel(REASON).fill('More in winter')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await hears(page, 'It is changed, and holds within five seconds.')
  await expect(row(page, 'Area Purse')).toContainText(/USD\s30\.00.*each day.*only warn/)

  await dialog(other).getByLabel(REASON).fill('Much more in winter')
  await dialog(other).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(other).getByRole('alert').last()).toContainText('Adam Admin was faster, with change 2.')
  await expect(dialog(other).getByLabel(REASON)).toHaveValue('Much more in winter')
  await expect(row(page, 'Area Purse')).toContainText(/USD\s30\.00/)
  // each change stands on the page of the changes, in the words of the budget
  await page.goto(`${bench.address}/areas/purse/changes`)
  await expect(main(page).getByRole('region', { name: 'All changes' }).getByRole('listitem').first()).toContainText(/Limit “area-day”.*More in winter/)
  await second.close()
})

const EVERYBODY = [
  { role: 'administrator', sees: true, changes: true },
  { role: 'operator', sees: true, changes: false },
  { role: 'auditor', sees: true, changes: false },
  { role: 'builder', sees: true, changes: false },
  { role: 'approver', sees: false, changes: false },
] as const
test('only an administrator makes budgets and gives more; whoever does not see the cost sees no budget, and another area sees nothing', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'strongbox', sponsor: 'Paula Sponsor' })
  for (const { role, sees, changes } of EVERYBODY) {
    const context = await browser.newContext()
    const { page } = await open(bench, context, 'strongbox', { roles: [role], name: `One ${role}` })
    const at = `${bench.address}/api/v1/areas/strongbox`
    if (changes) {
      await make(page, { for: 'Each access key', amount: '30.000', what: 'Tokens' })
      await make(page, { amount: '1' })
      await useUp(bench, 'strongbox', '1.5')
      await page.reload()
    }
    if (sees) {
      await expect(row(page, 'Area Strongbox'), role).toContainText(/USD\s1\.00.*each day.*used up/)
      await expect(row(page, 'Each access key')).toContainText(/30,000 tokens.*each day/)
      await expect(card(page, 'Area Strongbox is at its limit')).toContainText(changes ? 'or when you give more' : 'or when an administrator gives more')
    } else await expect(budgets(page)).toHaveCount(0)
    await expect(main(page).getByRole('button', { name: 'Give it' }).or(main(page).getByRole('link', { name: 'New limit' }))).toHaveCount(changes ? 2 : 0)
    if (sees) {
      await unfold(page, 'Area Strongbox')
      await expect(depth(page)).toBeVisible()
      await expect(depth(page).getByRole('button')).toHaveCount(changes ? 3 : 0)
      await expectAccessible(page)
    }
    // the Runtime refuses it too, whatever the page shows
    const headers = { origin: new URL(bench.address).origin }
    const until = new Date(Date.now() + 86_400_000).toISOString()
    expect((await page.request.get(`${at}/budgets`)).status()).toBe(sees ? 200 : 403)
    if (!changes) expect((await page.request.post(`${at}/budgets/area-day/more`, { headers, data: { amount: '5', reason: 'For me', limit: '1', until } })).status()).toBe(403)
    if (!changes) expect((await page.request.put(`${at}/settings/budgets.mine`, { headers, data: { value: { for: 'area', per: 'day', runs: 1, atEnd: 'warn' }, replaces: null, reason: 'For me' } })).status()).toBe(403)
    await context.close()
  }
  const outside = await browser.newContext()
  const { page } = await open(bench, outside, 'purse')
  expect((await page.request.get(`${bench.address}/api/v1/areas/strongbox/budgets`)).status()).toBe(404)
  await outside.close()
})

test('where two people have to agree, a budget and its change wait for the second one, and nobody gives more alone', async ({ context, browser, bench }) => {
  await bench.tell('bookings', { area: 'abacus', sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'abacus')
  await fill(page, { for: 'Each person', amount: '5' })
  await settled(page)
  await box(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree')
  await dialog(page).getByLabel(REASON).fill('So that nobody is surprised')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(budgets(page).getByRole('link', { name: '1 new limit waits for another administrator' })).toBeVisible()
  await expect(row(page, 'Each person')).toHaveCount(0)

  await useUp(bench, 'abacus', '1500')
  await page.reload()
  const stopped = card(page, 'Area Abacus is at its limit')
  await expect(stopped).toContainText('Another administrator has to agree to each change of a limit here, so nobody gives more alone.')
  await expect(stopped.getByRole('button')).toHaveCount(0)
  await unfold(page, 'Area Abacus')
  await expect(depth(page)).toContainText('It stands in the settings file. It can be changed here, and taken away only there.')
  await expect(depth(page).getByRole('button', { name: 'Take it away' })).toHaveCount(0)
  await depth(page).getByRole('button', { name: 'Change', exact: true }).click()
  await dialog(page).getByLabel('At most').fill('2000')
  await dialog(page).getByLabel(REASON).fill('December is long')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(depth(page)).toContainText('To the changed settings')
  await expect(row(page, 'Area Abacus')).toContainText(/USD\s1,500\.00.*each month/)
  await expect(depth(page).getByRole('button', { name: 'Change', exact: true })).toBeDisabled()
  await expectAccessible(page)

  const second = await browser.newContext()
  const { page: other } = await open(bench, second, 'abacus', { name: 'Berta Boss', address: `${bench.address}/areas/abacus/changes` })
  for (const left of [2, 1]) {
    const waiting = main(other).getByRole('region', { name: 'Waits for another administrator' })
    await expect(waiting.getByRole('button', { name: 'Agree' })).toHaveCount(left)
    await waiting.getByRole('button', { name: 'Agree' }).first().click()
    await dialog(other).getByRole('button', { name: 'Agree now' }).click()
    await expect(dialog(other)).toHaveCount(0)
  }
  await page.reload()
  await expect(row(page, 'Area Abacus')).toContainText(/USD\s2,000\.00.*each month/)
  await expect(row(page, 'Each person')).toBeVisible()
  await expect(stopped).toHaveCount(0)
  await second.close()
})

test('a budget that the settings file holds is only shown, and without the part “Changes” the others can still get more', async ({ context, browser, bench }) => {
  await bench.asWritten('safe', 'till')
  for (const area of ['safe', 'till']) await bench.tell('bookings', { area, sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'safe')
  await bench.tell('book', { area: 'safe' })
  await bench.tell('budgetRound', { area: 'safe' })
  await page.reload()
  await expect(row(page, 'Area Safe')).toContainText(/1 run.*each day.*1 run · used up/)
  await expect(main(page).getByRole('button', { name: 'Give it' }).or(main(page).getByRole('link', { name: 'New limit' }))).toHaveCount(0)
  await expect(card(page, 'Area Safe is at its limit')).toContainText('The settings file holds this limit, so nobody gives more here.')
  await unfold(page, 'Area Safe')
  await expect(depth(page)).toContainText('Fixed in the settings file. No page changes it or gives more.')
  await expect(depth(page).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)

  const second = await browser.newContext()
  const { page: till } = await open(bench, second, 'till')
  for (let i = 0; i < 2; i++) await bench.tell('book', { area: 'till' })
  await bench.tell('book', { area: 'till', waits: true })
  await till.reload()
  await expect(main(till).getByRole('link', { name: 'New limit' })).toHaveCount(0)
  await expect(box(till)).toHaveCount(0)
  const stopped = card(till, 'Area Till is at its limit')
  await give(till, stopped, '1.5', 'One more')
  await expect(stopped.getByLabel('Give more')).toHaveAccessibleDescription(/Write a whole number of 1 or more\./)
  await give(till, stopped, '1', 'One more')
  await hears(till, 'You gave 1 run more, only for today.')
  await expect(row(till, 'Area Till')).toContainText('3 runs')
  await unfold(till, 'Area Till')
  await expect(depth(till).getByRole('button')).toHaveText(['Give more'])
  await second.close()
})

test('somebody else gives more at the same moment, or the day ends: nothing is given twice, and the person reads why', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'counter', sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'counter')
  await make(page, { amount: '2' })
  const runId = await spend(bench, 'counter', '2')
  await bench.tell('budgetRound', { area: 'counter' })
  await page.reload()
  const stopped = card(page, 'Area Counter is at its limit')
  await stopped.getByLabel('Give more').fill('1')
  await stopped.getByLabel('Why').fill('Two letters are left')
  const budget = async () => (await (await page.request.get(`${bench.address}/api/v1/areas/counter/budgets`)).json()).budgets[0]
  const { end } = await budget()
  const more = await page.request.post(`${bench.address}/api/v1/areas/counter/budgets/area-day/more`, { headers: { origin: new URL(bench.address).origin }, data: { amount: '0.5', reason: 'The other one', limit: '2', until: end } })
  expect(more.status()).toBe(200)
  await bench.tell('called', { area: 'counter', runId, calls: [{ day: today(), usd: '2' }, { day: today(), usd: '0.5' }] })
  await bench.tell('budgetRound', { area: 'counter' })
  await settled(page)
  await stopped.getByRole('button', { name: 'Give it' }).click()
  await expect(stopped.getByRole('alert').last()).toContainText(/Nothing was given: somebody else gave more, or changed the limit\. It is USD\s2\.50 a day now\./)
  await expect(stopped.getByLabel('Why')).toHaveValue('Two letters are left')
  expect(Number((await budget()).all.limit)).toBe(2.5)

  // the day of the page is over
  await page.route(/\/more$/, (route) => route.fallback({ postData: JSON.stringify({ ...route.request().postDataJSON(), until: new Date(Date.parse(end) - 86_400_000).toISOString() }) }))
  await stopped.getByRole('button', { name: 'Give it' }).click()
  await expect(stopped.getByRole('alert').last()).toContainText('Nothing was given: the time that you have seen is over, and a new one runs.')
  await page.unroute(/\/more$/)
  await stopped.getByRole('button', { name: 'Give it' }).click()
  await hears(page, 'more, only for today.')
  expect(Number((await budget()).all.limit)).toBe(3.5)
})

/** `10:14` in Tokyo, where these areas are. */
const inTokyo = (at: string | number): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(at))
/** As the field for a moment has it. */
const wallInTokyo = (at: number): string => new Date(at + 9 * 3_600_000).toISOString().slice(0, 16)

test('one key gets a limit of its own that rolls: its program reads how long to wait, the page when there is room again, and more until a time lets it go on', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'drachma', sponsor: 'Paula Sponsor', byProgram: true })
  const { page } = await open(bench, context, 'drachma')
  const headers = { origin: new URL(bench.address).origin }
  const keyOf = async (name: string): Promise<string> => (await (await page.request.post(`${bench.address}/api/v1/areas/drachma/access-keys`, { headers, data: { name, role: 'operator', endsAt: new Date(Date.now() + 86_400_000).toISOString() } })).json()).key
  const [shop, other] = [await keyOf('shop'), await keyOf('warehouse')]
  await page.reload()
  await make(page, { for: 'Each access key', amount: '1', what: 'Runs', per: 'any 60 minutes', end: 'Refuse, and say why' })
  await fill(page, { for: 'One access key', amount: '2', what: 'Runs', per: 'any 60 minutes', end: 'Refuse, and say why', says: 'Ask <b>Olivia</b>.' })
  await expect(box(page)).toContainText('That is 2 runs in any 60 minutes. What was used leaves it bit by bit, when it is that old.')
  // a question to a model is no run, so there is nothing to ask before one
  await expect(box(page).getByLabel('Look before each question to a model too')).toHaveCount(0)
  await box(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(box(page).getByLabel('Which access key')).toBeFocused()
  await expect(box(page).getByLabel('Which access key')).toHaveAccessibleDescription('Choose an access key.')
  await box(page).getByLabel('Which access key').selectOption({ label: await box(page).getByLabel('Which access key').getByRole('option', { name: /^shop/ }).innerText() })
  // whom it tells: nobody, a wrong address, and then one more person beside the administrators
  await box(page).getByText('Tell somebody by email when it is full').click()
  await box(page).getByLabel('And these people').fill('olivia')
  await box(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(box(page).getByLabel('And these people')).toBeFocused()
  await expectAccessible(page)
  await box(page).getByLabel('And these people').fill('olivia@example.test')
  await keep(page)
  await expect(row(page, 'Access key “shop”')).toContainText(/2 runs.*any 60 minutes.*0 runs.*refuse, tell Administrator and olivia@example\.test/)
  await expect(row(page, 'Each access key')).toContainText(/1 run.*any 60 minutes.*nothing used yet.*refuse/)

  // a program has no cookie of somebody
  const start = (key: string): Promise<Response> => fetch(`${bench.address}/api/v1/areas/drachma/workflows/mail/runs`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ input: { invoiceId: `INV-${crypto.randomUUID().slice(0, 8)}`, amount: '10.00' } }) })
  expect([(await start(shop)).status, (await start(shop)).status, (await start(other)).status, (await start(other)).status]).toEqual([201, 201, 201, 429])
  const refused = await start(shop)
  const said = (await refused.json()).error
  const [limit, remaining, reset, after] = ['ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'retry-after'].map((name) => refused.headers.get(name))
  expect([refused.status, limit, remaining, reset === after, said.reason, said.budget.per]).toEqual([429, '2', '0', true, 'budget_over', 'any_60_minutes'])
  // another limit of the area than its own is none of its business
  expect(JSON.stringify(said)).not.toContain('each')

  await bench.tell('budgetRound', { area: 'drachma' })
  await page.reload()
  const until = inTokyo(said.budget.until)
  await expect(row(page, 'Access key “shop”')).toContainText(new RegExp(`2 runs · used up, room again (at ${until}|on .* at ${until})`))
  const card = main(page).getByRole('region', { name: 'Access key “shop” is at its limit' })
  await expect(card).toContainText('People read: “Ask <b>Olivia</b>.”')
  // what the page says that a program hears is what this one heard
  const heard = main(page).getByRole('region', { name: 'What a program hears' })
  await expect(heard).toContainText('429 Too Many Requests')
  await expect(heard).toContainText('RateLimit-Limit: 2')
  await expect(heard).toContainText(said.budget.until)

  // more until a time: what rolls has no end, so the person says one
  await settled(page)
  await card.getByLabel('Give more').fill('1')
  await card.getByLabel('Until').fill('')
  await card.getByLabel('Why').fill('fair in Vienna')
  await card.getByRole('button', { name: 'Give it' }).click()
  await expect(card.getByLabel('Until')).toBeFocused()
  await expect(card.getByLabel('Until')).toHaveAccessibleDescription(/Write until when it is there\./)
  await card.getByLabel('Until').fill(wallInTokyo(Date.now() - 3_600_000))
  await card.getByRole('button', { name: 'Give it' }).click()
  await expect(card.getByLabel('Until')).toHaveAccessibleDescription(/Write a time that is still to come/)
  await expectAccessible(page)
  const ends = Math.floor(Date.now() / 60_000) * 60_000 + 2 * 3_600_000
  await card.getByLabel('Until').fill(wallInTokyo(ends))
  await card.getByRole('button', { name: 'Give it' }).click()
  await hears(page, `You gave 1 run more, until `)
  await expect(card).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'More for once' })).toContainText(new RegExp(`\\+ 1 run for Access key “shop” until (.*, )?${inTokyo(ends)}, by Adam Admin: “fair in Vienna”`))
  expect([(await start(shop)).status, (await start(shop)).status]).toEqual([201, 429])
  // the alert that stands in the limit leads to the limit
  await page.goto(`${bench.address}/areas/drachma/alerts`)
  await expect(main(page)).toContainText('Email to 2 people')
  await main(page).getByRole('link', { name: 'The budget “one-key-any-60-minutes” is used up' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('one-key-any-60-minutes')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'To the limits' }).click()
  await expect(page).toHaveURL(/\/limits\?open=one-key-any-60-minutes$/)
  await expect(depth(page)).toContainText(/1 run more until .*, by Adam Admin, .*: fair in Vienna/)
})

test('zero closes: nothing begins, whoever tries reads the reason, and the page does not ask to repair it', async ({ context, browser, bench }) => {
  await bench.tell('bookings', { area: 'obol', sponsor: 'Paula Sponsor' })
  const { page } = await open(bench, context, 'obol')
  await fill(page, { for: 'One package', of: ['Which package', 'Bookings'], amount: '0' })
  // there is nothing to choose any more, and somebody has to say why
  await expect(box(page)).toContainText('Zero closes it: nothing begins, and people read why.')
  await expect(box(page).getByLabel('At the limit')).toHaveCount(0)
  await settled(page)
  await box(page).getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(box(page).getByLabel('What people read then')).toBeFocused()
  await expect(box(page).getByLabel('What people read then')).toHaveAccessibleDescription(/Write why it is closed\./)
  await expectAccessible(page)
  await box(page).getByLabel('What people read then').fill('Ask your lead for a room of your own.')
  await keep(page)
  await expect(row(page, 'Package Bookings')).toContainText(/closed.*“Ask your lead for a room of your own\.”/)
  await expect(main(page).getByRole('region', { name: /is at its limit$/ })).toHaveCount(0)

  const theirs = await browser.newContext()
  const { page: mia, id } = await open(bench, theirs, 'obol', { name: 'Mia Member', roles: ['operator'], address: `${bench.address}/areas/obol/starts` })
  await mia.getByRole('region', { name: /Refund by mail/ }).getByRole('link', { name: /^Start / }).click()
  await mia.getByLabel('invoiceId').fill('INV-1')
  await mia.getByLabel('amount').fill('10.00')
  await settled(mia)
  await mia.getByRole('button', { name: 'Start the run' }).click()
  await expect(mia.getByRole('alert')).toContainText('Ask your lead for a room of your own.')
  await expect(mia.getByRole('alert')).not.toContainText(/used up|begins by itself/)
  await expectAccessible(mia)

  // a limit for one person stands in the place of the one for each
  await make(page, { for: 'Each person', amount: '200000', what: 'Tokens', per: 'any 24 hours', end: 'Slow down: one at a time' })
  await fill(page, { for: 'One person', amount: '500,000', what: 'Tokens', per: 'any 24 hours', end: 'Slow down: one at a time' })
  await expect(box(page)).toContainText('it stands in the place of the limit for each person')
  const option = await box(page).getByLabel('Which person').getByRole('option', { name: /^Mia Member/ }).innerText()
  await box(page).getByLabel('Which person').selectOption({ label: option })
  await keep(page)
  await expect(row(page, 'Person Mia Member')).toContainText(/500,000 tokens.*any 24 hours.*one at a time/)
  await expect(depth(page)).toContainText('It is looked at before each question to a model too')
  const all = (await (await page.request.get(`${bench.address}/api/v1/areas/obol/budgets`)).json()).budgets
  expect(all.filter((one: any) => one.for === 'person').map((one: any) => [one.whose?.id ?? null, one.asks, one.per])).toEqual(expect.arrayContaining([[null, 'calls', 'any_24_hours'], [id, 'calls', 'any_24_hours']]))
  await theirs.close()
})

const LONG = 'Rückerstattungsbearbeitungsprogramm <b>der</b> Buchhaltung 🧾 حساب'
test('long names in both languages, on every width, light and dark: nothing is cut or hangs over', async ({ browser, bench }) => {
  test.slow()
  await bench.tell('bookings', { area: 'wallet', title: LONG, sponsor: 'Paula Sponsor' })
  const context = await browser.newContext({ locale: 'de-DE', timezoneId: 'America/Los_Angeles' })
  const { page } = await open(bench, context, 'wallet')
  const name = 'Bartholomäus-Maximilian von und zu Hohenschwangau-Lichtenstein-Übermorgen 🦕'
  const whole = { reason: 'Damit niemand überrascht ist', replaces: null }
  const values = { 'area-month': { for: 'area', per: 'month', money: '1500', atEnd: 'wait' }, 'bookings-day': { for: 'package', package: 'bookings', per: 'day', money: '0.000001', atEnd: 'wait' }, 'each-person-day': { for: 'person', per: 'day', money: '5', atEnd: 'refuse' }, gone: { for: 'agent', package: 'package-that-nobody-has', agent: 'a'.repeat(60), per: 'week', tokens: 30_000, atEnd: 'warn' } }
  for (const [id, value] of Object.entries(values)) expect((await page.request.put(`${bench.address}/api/v1/areas/wallet/settings/budgets.${id}`, { headers: { origin: new URL(bench.address).origin }, data: { ...whole, value } })).status()).toBe(200)
  await useUp(bench, 'wallet', '1234.5', { person: await newPerson(bench, 'wallet', name) })
  await bench.tell('book', { area: 'wallet', waits: true })
  // the address that they had before leads to them
  await page.goto(`${bench.address}/areas/wallet/cost/budgets`)
  await expect(page).toHaveURL(/\/areas\/wallet\/limits$/)
  const all = main(page).getByRole('region', { name: /^Limits$/ })
  await expect(all.getByRole('rowheader')).toHaveText([/Bereich Wallet/, /Paket \u2068Rückerstattungsbearbeitungsprogramm <b>der<\/b> Buchhaltung 🧾 حساب/, /Agent a{60}.*package-that-nobody-has/, /Jede Person/])
  await expect(all.getByRole('row').nth(1)).toContainText(/1\.500,00\sUSD.*jedem Monat.*1\.234,5\d*\sUSD.*gewarnt am \d+\. \w+/)
  await expect(main(page)).toContainText(/1 Lauf wartet\. Er beginnt von selbst um 00:00 Uhr, oder wenn Sie mehr geben\./)
  await expect(main(page)).toContainText(/Bartholomäus-Maximilian .*: am Limit/)
  await all.getByRole('button', { name: 'Jede Person' }).click()
  await inEveryLook(page, async (width) => {
    await nothingIsCut(main(page))
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/de-${width}.png`, fullPage: true })
  })
  await main(page).getByRole('link', { name: 'Neues Limit' }).click()
  const form = main(page).getByRole('region', { name: 'Neues Limit', exact: true })
  await form.getByLabel('Für', { exact: true }).selectOption({ label: 'Ein Paket' })
  await expect(form.getByLabel('Welches Paket').getByRole('option')).toHaveCount(2)
  await settled(page)
  await form.getByRole('button', { name: 'Speichern', exact: true }).click()
  await expect(form.getByLabel('Welches Paket')).toBeFocused()
  await inEveryLook(page, async (width) => {
    await nothingIsCut(form)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/form-${width}.png`, fullPage: true })
  })
  await form.getByLabel('Welches Paket').selectOption({ index: 1 })
  await form.getByLabel('Höchstens').fill('1500')
  await settled(page)
  await form.getByRole('button', { name: 'Speichern', exact: true }).click()
  await expect(dialog(page)).toBeVisible()
  await inEveryLook(page, async (width) => {
    await nothingIsCut(dialog(page))
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/dialog-${width}.png` })
  })
  await context.close()
})

test('the Runtime takes every kind of budget that the form can make, under the name that the form gives it', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'kitty')
  const names = new Set<string>()
  const person = await newPerson(bench, 'kitty', 'Olivia Owner')
  const key = (await (await page.request.post(`${bench.address}/api/v1/areas/kitty/access-keys`, { headers: { origin: new URL(bench.address).origin }, data: { name: 'shop', role: 'operator', endsAt: new Date(Date.now() + 86_400_000).toISOString() } })).json()).id
  for (const whom of FOR_IN_FORM) for (const per of PER) for (const what of WHAT) for (const atEnd of AT_END) {
    const { value } = valueOf({ ...EMPTY_DRAFT, for: whom, per, what, atEnd, amount: '20', package: 'refunds', agent: 'refunds/clerk', whose: { id: whom === 'one_person' ? person : key, name: 'shop' } }) as { value: Parameters<typeof newName>[0] }
    const name = newName(value, names)
    names.add(name)
    const answer = await page.request.put(`${bench.address}/api/v1/areas/kitty/settings/budgets.${name}`, { headers: { origin: new URL(bench.address).origin }, data: { value, replaces: null, reason: 'Each kind once' } })
    expect([answer.status(), name, value]).toEqual([200, name, value])
  }
  expect((await (await page.request.get(`${bench.address}/api/v1/areas/kitty/budgets`)).json()).budgets).toHaveLength(names.size)
  await page.reload()
  await budgets(page).getByRole('button', { name: `Show all ${names.size}` }).click()
  await expect(budgets(page).getByRole('rowheader')).toHaveCount(names.size)
})

test('in an area without the part, the page is as it was: no budget is shown and none is asked for', async ({ context, bench }) => {
  await bench.asWritten('garden')
  const { id } = await bench.signInAs(context, 'Adam Admin', { garden: ['administrator'] })
  expect(id).toBeTruthy()
  const page = await context.newPage()
  const asked: string[] = []
  page.on('request', (request) => asked.push(request.url()))
  await page.goto(`${bench.address}/areas/garden/cost`)
  await expect(main(page)).toContainText('Last 7 days')
  await expect(main(page)).not.toContainText(/budget|limit/i)
  expect(asked.filter((url) => url.includes('/budgets'))).toEqual([])
  expect((await page.request.get(`${bench.address}/api/v1/areas/garden/budgets`)).status()).toBe(404)
})

test('a thousand limits: the page opens as quickly as with one, shows the first ones, and finds the others', { tag: '@speed' }, async ({ context, bench }) => {
  const { page } = await open(bench, context, 'coffer')
  await expect(budgets(page).getByRole('rowheader')).toHaveCount(20)
  await expectAccessible(page)
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = Date.now()
    await page.reload({ waitUntil: 'commit' })
    await expect(budgets(page).getByRole('rowheader')).toHaveCount(20)
    took.push(Date.now() - from)
  }
  expect(took.sort((a, b) => a - b)[18]).toBeLessThan(1000)
  const search = budgets(page).getByLabel('Look for a limit')
  await search.fill('package-0777')
  await expect(budgets(page).getByRole('rowheader')).toHaveText([/Package package-0777/])
  await hears(page, '1 limit fits.')
  await search.fill('nothing like this')
  await expect(budgets(page)).toContainText('0 limits fit.')
  await search.fill('')
  await budgets(page).getByRole('button', { name: 'Show all 1,000' }).click()
  await expect(budgets(page).getByRole('rowheader')).toHaveCount(1000)
})
