/** After an outage, an operator lets the runs that failed go on together: in the Console with the real Runtime (#1706). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const dialog = (page: Page) => page.getByRole('dialog')
const group = (page: Page, name: string | RegExp) => main(page).getByRole('region', { name })
const press = (page: Page, count: number) => main(page).getByRole('button', { name: count === 1 ? 'Let 1 run go on' : `Let ${count} runs go on` })
const invoices = (start: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${start}-${index + 1}`)

/** Each test has an area of its own. */
async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['operator'], name = 'Otto Meyer', path = 'problems/failed' } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
async function letGoOn(page: Page, count: number, reason: string): Promise<void> {
  await press(page, count).click()
  await expect(dialog(page).getByRole('heading')).toHaveText(count === 1 ? 'Let 1 run go on?' : `Let ${count} runs go on?`)
  await dialog(page).getByLabel('Why?').fill(reason)
  await dialog(page).getByRole('button', { name: 'Go on now' }).click()
}
const stateOf = async (page: Page, bench: Bench, area: string, runId: string): Promise<string> => (await (await page.request.get(`${bench.address}/api/v1/areas/${area}/runs/${runId}`)).json()).state

test('205 runs failed while a system was away: from the problems to the page, one is taken out, and two presses are enough', async ({ browser, bench }) => {
  test.setTimeout(150_000)
  await bench.tell('bookings', { area: 'fjord', sponsor: 'Paula Sponsor', looksOnce: true })
  const { runIds } = await bench.tell('outage', { area: 'fjord', invoices: invoices('INV', 205) })
  const [operator, auditor] = await Promise.all([browser.newContext(), browser.newContext()])
  const page = await open(bench, operator, 'fjord', { path: 'problems' })
  await main(page).getByRole('link', { name: 'Let many of them go on at once' }).click()
  await expect(h1(page)).toHaveText('Let failed runs go on')
  await expect(h1(page)).toBeFocused()
  const mine = group(page, '“Read it once” in “Look once”')
  await expect(mine).toContainText(/205 runs failed, (?:on|between .* and) \d/)
  await expect(mine).toContainText('The system was away.')
  await expect(mine).toContainText('The first 200 of 205 stand here. The others come when these are gone.')
  // the list is closed at first, because it is long
  await expect(mine.getByRole('checkbox')).toHaveCount(0)
  await mine.getByText('Show the 200 runs, or take some out').click()
  await expect(mine.getByRole('checkbox')).toHaveCount(200)
  await mine.getByRole('checkbox', { name: /^INV-3 / }).uncheck()
  await expectAccessible(page)

  // somebody who only looks
  const other = await open(bench, auditor, 'fjord', { roles: ['auditor', 'builder', 'approver'], name: 'Ada Auditor' })
  await expect(group(other, '“Read it once” in “Look once”')).toContainText('205 runs failed')
  await group(other, '“Read it once” in “Look once”').getByText('Show the 200 runs').click()
  await expect(main(other).getByRole('checkbox')).toHaveCount(0)
  await expect(main(other).getByRole('button', { name: /go on/ })).toHaveCount(0)
  await expect(main(other).getByRole('link', { name: 'To the run INV-3', exact: true })).toBeVisible()
  const refused = await auditor.request.post(`${bench.address}/api/v1/areas/fjord/runs/retry-steps`, { headers: { origin: new URL(bench.address).origin }, data: { runs: runIds.slice(0, 1), reason: 'x' } })
  expect(refused.status()).toBe(403)

  await press(page, 199).click()
  await expect(dialog(page)).toContainText('an action that has happened does not happen a second time')
  await expect(dialog(page)).toContainText('Has somebody done one of them by hand in the meantime?')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Go on now' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText('Write a reason first.')
  await dialog(page).getByLabel('Why?').fill('The finance system is back')
  // the answer takes its time, and the list below hears of them first. The question stays as it was answered
  const slow = Promise.withResolvers<void>()
  await page.route('**/runs/retry-steps', async (route) => {
    const response = await route.fetch()
    await slow.promise
    await route.fulfill({ response })
  }, { times: 1 })
  await dialog(page).getByRole('button', { name: 'Go on now' }).click()
  await expect(mine).toContainText('6 runs failed', { timeout: 30_000 })
  await expect(dialog(page).getByRole('heading')).toHaveText('Let 199 runs go on?')
  slow.resolve()
  await expect(dialog(page)).toHaveCount(0)
  await expect(h1(page)).toBeFocused()
  await expect(main(page).getByText('199 runs go on.')).toBeVisible()
  await expect(page.getByRole('status')).toContainText('199 runs go on.')
  // the one that was taken out stands there still, with those that had no room
  await expect(mine).toContainText('6 runs failed')
  await expect(mine.getByRole('checkbox', { name: /^INV-3 / })).not.toBeChecked()
  await letGoOn(page, 5, 'And the rest')
  await expect(main(page).getByText('5 runs go on.')).toBeVisible()
  await expect(mine).toContainText('1 run failed, on ')

  await page.goto(`${bench.address}/areas/fjord/runs/${runIds[0]}`)
  await expect(main(page).getByText('Otto Meyer let “Read it once” try again.')).toHaveCount(1)
  await expect(main(page).getByText('The finance system is back')).toBeVisible()
  await expect.poll(async () => (await Promise.all([0, 50, 204].map((index) => stateOf(page, bench, 'fjord', runIds[index])))).join(), { timeout: 30_000 }).toBe('done,done,done')
  expect(await stateOf(page, bench, 'fjord', runIds[2])).toBe('failed')
  await Promise.all([operator, auditor].map((context) => context.close()))
})

test('what has to wait: a run around another one, a no of a person, a result that nobody knows, and those that never go on', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'fen', sponsor: 'Paula Sponsor', looksOnce: true, pays: true, late: '1s' })
  const { runIds: [around] } = await bench.tell('outage', { area: 'fen', workflow: 'pair', invoices: ['INV-fen'], others: [] })
  const { runIds: [late] } = await bench.tell('outage', { area: 'fen', invoices: ['INV-late'] })
  await bench.tell('isLate', { runId: late })
  // somebody says no
  const { runId: asks } = await bench.tell('book', { area: 'fen', workflow: 'pay', invoiceId: 'INV-much', amount: '600.00', waits: true })
  const lead = await browser.newContext()
  await bench.signInAs(lead, 'Lea Lead', { fen: ['finance-lead'] })
  const api = `${bench.address}/api/v1/areas/fen`
  const waiting = async () => (await (await lead.request.get(`${api}/inbox`)).json()).entries as Array<{ id: string }>
  await expect.poll(async () => (await waiting()).length).toBe(1)
  const [{ id: approval }] = (await waiting()) as [{ id: string }]
  expect((await lead.request.post(`${api}/approvals/${approval}/decide`, { headers: { origin: new URL(bench.address).origin }, data: { answer: 'no', reason: 'It is too much.' } })).ok()).toBe(true)
  await bench.tell('ends', { area: 'fen', runId: asks })
  // it is away, and nobody can tell whether it has taken the payment
  await bench.tell('financeSays', { status: 503 })
  await bench.tell('book', { area: 'fen', workflow: 'pay', invoiceId: 'INV-lost', amount: '1.00' })
  await bench.tell('financeSays')

  const context = await browser.newContext()
  const page = await open(bench, context, 'fen')
  const outer = group(page, '“Look in a run of its own” in “Look at several”')
  await expect(outer).toContainText('A run that the step had started failed.')
  await expect(outer).toContainText('It waits for “Look once”, a run that its step has started.')
  await expect(outer).toContainText('Each of them has to wait for something else first.')
  await expect(outer.getByRole('checkbox')).toHaveCount(0)
  await expect(outer.getByRole('button')).toHaveCount(0)
  const pays = main(page).getByRole('region', { name: '“Pay it” in “Pay once”' })
  await expect(pays).toHaveCount(2)
  const no = pays.filter({ hasText: 'Somebody has said no to these.' })
  await expect(no.getByRole('button')).toHaveCount(0)
  await expect(no.getByRole('link', { name: 'To the run INV-much' })).toBeVisible()
  const lost = pays.filter({ hasText: 'Nobody knows yet whether its action has happened.' })
  await expect(lost.getByRole('button')).toHaveCount(0)
  await expect(main(page)).toContainText('1 more run of this time cannot go on: its time is over, its data was deleted, it was repeated already, nothing is left to do there, or it ended so by itself.')
  await expectAccessible(page)

  // the one inside goes on, and then the page offers the one around it by itself
  await letGoOn(page, 1, 'It is back')
  await expect(main(page).getByText('1 run goes on.')).toBeVisible()
  await expect(outer.getByRole('checkbox')).toHaveCount(1, { timeout: 20_000 })
  await letGoOn(page, 1, 'The one inside is done')
  await expect.poll(() => stateOf(page, bench, 'fen', around)).toBe('done')
  await expect(outer).toHaveCount(0)

  // somebody says what became of the payment
  await lost.getByRole('link').filter({ hasText: /^To/ }).first().click()
  await page.goto(`${bench.address}/areas/fen/inbox/unknown`)
  await main(page).getByRole('link', { name: /INV-lost/ }).click()
  await main(page).getByRole('radio', { name: 'It did not happen' }).check()
  await main(page).getByLabel('Where did you look?').fill('The list of refunds')
  await main(page).getByLabel('What did you see there?').fill('It is not there.')
  await settled(page)
  await main(page).getByRole('button', { name: /^Send/ }).click()
  await expect(main(page)).toContainText('Your answer stands in the record')
  await page.goto(`${bench.address}/areas/fen/problems/failed`)
  await letGoOn(page, 1, 'It was not paid')
  await expect(main(page).getByText('1 run goes on.')).toBeVisible()
  await expect(pays).toHaveCount(1)
  await Promise.all([context, lead].map((one) => one.close()))
})

test('two operators at the same moment, and the answer that gets lost: nothing runs twice, and each page says what holds', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'tundra', sponsor: 'Paula Sponsor', looksOnce: true })
  const { runIds } = await bench.tell('outage', { area: 'tundra', invoices: invoices('BOTH', 3) })
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  const first = await open(bench, contexts[0]!, 'tundra')
  const second = await open(bench, contexts[1]!, 'tundra', { name: 'Berta Beier' })
  // the second page hears nothing new while the dialog is open, as in the same second
  await expect(press(second, 3)).toBeVisible()
  const later = Promise.withResolvers<void>()
  await second.route('**/runs/failed?*', async (route) => {
    await later.promise
    await route.continue()
  })
  await press(second, 3).click()
  await dialog(second).getByLabel('Why?').fill('It is back')
  await letGoOn(first, 3, 'It is back')
  await expect(main(first).getByText('3 runs go on.')).toBeVisible()
  await dialog(second).getByRole('button', { name: 'Go on now' }).click()
  await expect(dialog(second)).toHaveCount(0)
  await expect(main(second).getByText('None of them goes on.')).toBeVisible()
  await expect(main(second).getByText('3 were no failed runs any more: somebody else was faster.')).toBeVisible()
  for (const name of invoices('BOTH', 3)) await expect(main(second).getByRole('listitem').getByRole('link', { name, exact: true })).toBeVisible()
  await expect(second.getByRole('status')).toContainText('somebody else was faster')
  later.resolve()
  await expect(press(second, 3)).toHaveCount(0, { timeout: 15_000 })
  await expect(main(second)).toContainText('No run that failed in this time waits for somebody who lets it go on.', { timeout: 15_000 })
  await expectAccessible(second)
  const events = (await (await second.request.get(`${bench.address}/api/v1/areas/tundra/runs/${runIds[0]}/events`)).json()).events as Array<{ event: { type: string } }>
  expect(events.filter(({ event }) => event.type === 'step.retried')).toHaveLength(1)

  // the answer gets lost, and one of them fails again at once: the page says that they go on, and shows the one that failed
  await bench.tell('outage', { area: 'tundra', invoices: ['LOST-1', 'LOST-2'] })
  await bench.tell('refuses', { invoiceId: 'LOST-2', status: 503 })
  await first.route('**/runs/retry-steps', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await letGoOn(first, 2, 'It is back again')
  await expect(main(first).getByText('No answer came, but they go on.')).toBeVisible({ timeout: 15_000 })
  await expect(dialog(first)).toHaveCount(0)
  await expect(group(first, '“Read it once” in “Look once”')).toContainText('1 run failed', { timeout: 15_000 })
  await expect(main(first).getByRole('checkbox', { name: /^LOST-2 / })).toBeVisible()
  await bench.tell('refuses', { invoiceId: 'LOST-2' })
  await Promise.all(contexts.map((context) => context.close()))
})

test('in German on a small screen with the keyboard alone, with a name of the longest kind', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'ledge', sponsor: 'Paula Sponsor', looksOnce: true })
  await bench.tell('outage', { area: 'ledge', invoices: ['שלום-你好-Rückerstattungsvorgang-123456789', 'INV-2'] })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, 'ledge', { path: 'runs?state=failed%2Coverdue' })
  await main(page).getByRole('link', { name: 'Viele davon auf einmal weitergehen lassen' }).focus()
  await page.keyboard.press('Enter')
  await expect(h1(page)).toHaveText('Fehlgeschlagene Läufe weitergehen lassen')
  await fits(page)
  await expectAccessible(page)
  await main(page).getByRole('checkbox', { name: /^INV-2 / }).focus()
  await page.keyboard.press('Space')
  await main(page).getByRole('button', { name: '1 Lauf weitergehen lassen' }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('heading')).toHaveText('1 Lauf weitergehen lassen?')
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.type('Das System ist wieder da')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('1 Lauf geht weiter.')).toBeVisible()
  await expect(h1(page)).toBeFocused()
  await expect(main(page).getByRole('checkbox')).toHaveCount(1)
  await fits(page)
  // of the last 7 days
  await main(page).getByRole('link', { name: 'In den letzten 7 Tagen' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/within=168$/)
  await expect(main(page).getByRole('link', { name: 'In den letzten 7 Tagen' })).toHaveAttribute('aria-current', 'true')
  await expect(main(page).getByRole('checkbox', { name: /^INV-2 / })).toBeVisible()
  await context.close()
})
