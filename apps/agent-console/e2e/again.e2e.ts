/** An operator lets the failed step of a run run again, and the run goes on: in the Console with the real Runtime (#1476). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { saidIn } from './support/said.ts'

const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const dialog = (page: Page) => page.getByRole('dialog')
const again = (page: Page) => main(page).getByRole('button', { name: 'Try the step again' })
const state = (page: Page) => main(page).locator('dl > div').filter({ hasText: 'State' }).locator('dd')
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

/** Each test has an area of its own. */
async function open(bench: Bench, context: BrowserContext, area: string, runId: string, roles = ['operator'], name = 'Otto Meyer'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${runId}`)
  return page
}

async function tryAgain(page: Page, reason: string): Promise<void> {
  await again(page).click()
  await dialog(page).getByLabel('Why?').fill(reason)
  await dialog(page).getByRole('button', { name: 'Try again now' }).click()
}

test('a run that failed goes on from its own page: with a reason, as often as it takes, and nothing is booked twice', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'grove', sponsor: 'Paula Sponsor' })
  const { runId } = await bench.tell('book', { area: 'grove', invoiceId: 'INV-grove', isHeld: true })
  const booked = await bench.tell('arrived')
  const [operator, auditor] = await Promise.all([browser.newContext(), browser.newContext()])
  const page = await open(bench, operator, 'grove', runId)
  await expect(state(page)).toHaveText('Under way')
  await expect(again(page)).toHaveCount(0)
  // the refund is booked, and then the vendor has the model no more
  await bench.tell('refuses', { invoiceId: 'INV-grove', status: 404, isModel: true })
  await bench.tell('letAnswer')
  await expect(state(page)).toHaveText('Failed', { timeout: 20_000 })
  await expect(again(page)).toBeVisible()

  const other = await open(bench, auditor, 'grove', runId, ['auditor', 'builder', 'approver'], 'Ada Auditor')
  await expect(state(other)).toHaveText('Failed')
  await expect(again(other)).toHaveCount(0)
  const route = `${bench.address}/api/v1/areas/grove/runs/${runId}/retry-step`
  expect((await auditor.request.post(route, { headers: { origin: new URL(bench.address).origin }, data: { step: 'book', reason: 'x' } })).status()).toBe(403)

  await again(page).click()
  await expect(dialog(page).getByRole('heading')).toHaveText('Try “Book it” again?')
  await expect(dialog(page)).toContainText('an action that has happened does not happen a second time')
  await expect(dialog(page)).toContainText('The agent begins its task from the start.')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Try again now' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText('Write a reason first.')
  await dialog(page).getByLabel('Why?').fill('Perhaps it works again')
  await dialog(page).getByRole('button', { name: 'Try again now' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(h1(page)).toBeFocused()
  // it does not: the story says so, and the button is there once more
  await expect(main(page).getByText('Otto Meyer let “Book it” try again.')).toHaveCount(1)
  await expect(main(page).getByText(/^The run failed\./)).toHaveCount(2, { timeout: 20_000 })
  await expect(state(page)).toHaveText('Failed')
  await bench.tell('refuses', { invoiceId: 'INV-grove', isModel: true })
  await tryAgain(page, 'The key is a new one')
  await expect(state(page)).toHaveText('Done', { timeout: 20_000 })
  await expect(main(page).getByText('Otto Meyer let “Book it” try again.')).toHaveCount(2)
  await expect(main(page).getByText('The key is a new one')).toBeVisible()
  await expect(again(page)).toHaveCount(0)
  expect(await bench.tell('arrived')).toEqual(booked)
  await page.goto(`${bench.address}/areas/grove/runs/${runId}/steps`)
  await expect(main(page).getByText(/tried again 2 times/)).toBeVisible()
  await Promise.all([operator, auditor].map((context) => context.close()))
})

test('two operators at the same moment: the step runs once more, and the second one reads that somebody was faster', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'marsh', sponsor: 'Paula Sponsor', looksOnce: true })
  await bench.tell('refuses', { invoiceId: 'INV-marsh', status: 404 })
  const { runId } = await bench.tell('book', { area: 'marsh', workflow: 'peek', invoiceId: 'INV-marsh' })
  await bench.tell('refuses', { invoiceId: 'INV-marsh' })
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  const first = await open(bench, contexts[0]!, 'marsh', runId)
  const second = await open(bench, contexts[1]!, 'marsh', runId, ['operator'], 'Berta Beier')
  for (const page of [first, second]) {
    await again(page).click()
    await dialog(page).getByLabel('Why?').fill('It is back')
  }
  await dialog(first).getByRole('button', { name: 'Try again now' }).click()
  await expect(state(first)).toHaveText('Done', { timeout: 20_000 })
  await dialog(second).getByRole('button', { name: 'Try again now' }).click()
  await expect(dialog(second)).toHaveCount(0)
  await expect(saidIn(main(second)).filter({ hasText: 'Somebody else was faster' })).toBeVisible()
  await expect(state(second)).toHaveText('Done')
  await expect(main(second).getByText(/ let “Read it once” try again\.$/)).toHaveText('Otto Meyer let “Read it once” try again.')
  await expectAccessible(second)
  await Promise.all(contexts.map((context) => context.close()))
})

test('no answer comes: when nothing arrived the dialog stays and says so, and when it did, the page finds out', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'delta', sponsor: 'Paula Sponsor', looksOnce: true })
  await bench.tell('refuses', { invoiceId: 'INV-delta', status: 404 })
  const { runId } = await bench.tell('book', { area: 'delta', workflow: 'peek', invoiceId: 'INV-delta' })
  await bench.tell('refuses', { invoiceId: 'INV-delta' })
  const page = await open(bench, context, 'delta', runId)
  let isLost = true
  let isSent = false
  await page.route('**/retry-step', async (route) => {
    isSent = true
    if (!isLost) await route.fetch()
    await route.abort()
  })
  // the page asks at once what holds. A slow computer that draws both answers together never shows the sentence of the time between them
  const asked = Promise.withResolvers<void>()
  await page.route(`**/api/v1/areas/delta/runs/${runId}`, async (route) => {
    if (isSent) await asked.promise
    await route.continue()
  })
  await tryAgain(page, 'It is back')
  await expect(dialog(page).getByRole('alert')).toContainText('nobody knows whether the step runs again')
  asked.resolve()
  await expect(dialog(page).getByRole('alert')).toContainText('it was not done')
  await expect(dialog(page).getByLabel('Why?')).toHaveValue('It is back')
  await expect(state(page)).toHaveText('Failed')
  isLost = false
  await dialog(page).getByRole('button', { name: 'Try again now' }).click()
  await expect(state(page)).toHaveText('Done', { timeout: 20_000 })
  await expect(dialog(page)).toHaveCount(0)
  await expect(h1(page)).toBeFocused()
  await expect(main(page).getByText('Otto Meyer let “Read it once” try again.')).toHaveCount(1)
})

test('a run inside a run: the page says which one comes first, and offers its own step once that one is done', async ({ context, bench }) => {
  await bench.tell('bookings', { area: 'glade', sponsor: 'Paula Sponsor', looksOnce: true })
  await bench.tell('refuses', { invoiceId: 'INV-glade', status: 404 })
  const { runId } = await bench.tell('book', { area: 'glade', workflow: 'pair', invoiceId: 'INV-glade', others: ['INV-more'] })
  await bench.tell('refuses', { invoiceId: 'INV-glade' })
  const around = await open(bench, context, 'glade', runId)
  await expect(main(around)).toContainText('“Look in a run of its own” has started “Look once” as a run of its own, and that one has failed too. Let that one go on first.')
  await expect(again(around)).toHaveCount(0)
  // by its title, not by its id, and in the list too
  await expect(main(around).locator('dl').first()).toContainText('Look once')
  await expectAccessible(around)
  const list = await context.newPage()
  await list.goto(`${bench.address}/areas/glade/runs`)
  await expect(main(list).getByRole('listitem').filter({ hasText: 'INV-glade' })).toContainText(['Look once · bookings', 'Look at several · bookings'])
  await list.close()

  const inside = await context.newPage()
  await inside.goto((await main(around).getByRole('link', { name: 'To that run' }).evaluate((link: HTMLAnchorElement) => link.href)))
  await again(inside).click()
  await expect(dialog(inside)).toContainText('Another run has started this one.')
  await dialog(inside).getByLabel('Why?').fill('It is back')
  await dialog(inside).getByRole('button', { name: 'Try again now' }).click()
  await expect(state(inside)).toHaveText('Done', { timeout: 20_000 })

  // by itself, without a reload
  await expect(again(around)).toBeVisible({ timeout: 15_000 })
  await expect(main(around).getByRole('link', { name: 'To that run' })).toHaveCount(0)
  await tryAgain(around, 'The one inside is done')
  await expect(state(around)).toHaveText('Done', { timeout: 20_000 })

  // five steps inside of each other on the narrowest phone: nothing is beside the page, and a sentence has room for its words
  await around.setViewportSize({ width: 320, height: 800 })
  const read = main(around).getByText('“Read an invoice” was read.').last()
  await expect.poll(() => read.evaluate((words) => words.getClientRects().length <= 2 && words.getBoundingClientRect().height < 60)).toBe(true)
  await expect.poll(() => around.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})

test('the last day of what a step needs was over: the page says what helps, and a run goes on with the later day of a new version (#1680)', async ({ context, bench }) => {
  const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
  await bench.tell('bookings', { area: 'creek', sponsor: 'Paula Sponsor', looksOnce: true, until: yesterday })
  const { runId } = await bench.tell('book', { area: 'creek', workflow: 'peek', invoiceId: 'INV-creek' })
  const page = await open(bench, context, 'creek', runId)
  await expect(state(page)).toHaveText('Failed')
  await expect(main(page)).toContainText(`It held until ${yesterday}, and it is `)
  await again(page).click()
  await expect(dialog(page)).toContainText('It goes on when the owner has confirmed it, or when the active version names a later day for the same. Until then it fails again.')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await tryAgain(page, 'Perhaps it holds again')
  await expect(main(page).getByText('Otto Meyer let “Read it once” try again.')).toHaveCount(1)
  await expect(state(page)).toHaveText('Failed')

  await bench.tell('bookings', { area: 'creek', looksOnce: true })
  await tryAgain(page, 'The owner has named a later day')
  await expect(state(page)).toHaveText('Done', { timeout: 20_000 })
})

test('in German on a small screen with the keyboard alone, while the area is stopped; and where trying again does not help', async ({ browser, bench }) => {
  await bench.tell('bookings', { area: 'reef', sponsor: 'Paula Sponsor', looksOnce: true })
  for (const invoiceId of ['INV-reef', 'INV-late']) await bench.tell('refuses', { invoiceId, status: 404 })
  const { runId } = await bench.tell('book', { area: 'reef', workflow: 'peek', invoiceId: 'INV-reef' })
  const { runId: late } = await bench.tell('book', { area: 'reef', workflow: 'peek', invoiceId: 'INV-late' })
  await bench.tell('refuses', { invoiceId: 'INV-reef' })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const page = await open(bench, context, 'reef', runId)
  const stand = main(page).locator('dl > div').filter({ hasText: 'Stand' }).locator('dd')
  await expect(stand).toHaveText('Fehlgeschlagen')
  await bench.tell('stopArea', { area: 'reef', isOn: true })
  await main(page).getByRole('button', { name: 'Den Schritt noch einmal versuchen' }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('heading')).toHaveText('„Read it once“ noch einmal versuchen?')
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.type('Das System ist wieder da: שלום 你好 🙂')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(stand).toHaveText('Angehalten', { timeout: 20_000 })
  await expect(main(page).getByText('Gestoppt: alles im Bereich „Reef“')).toBeVisible()
  await fits(page)
  await bench.tell('stopArea', { area: 'reef', isOn: false })
  await expect(stand).toHaveText('Fertig', { timeout: 20_000 })
  await expect(main(page).getByText('Das System ist wieder da: שלום 你好 🙂')).toBeVisible()

  await bench.tell('isLate', { runId: late })
  await page.goto(`${bench.address}/areas/reef/runs/${late}`)
  await expect(main(page)).toContainText('Die Zeit, die der Ablauf einem Lauf gibt, ist um.')
  await expect(main(page).getByRole('button', { name: 'Den Schritt noch einmal versuchen' })).toHaveCount(0)
  // it said no, and that is no failure of a step
  const { runId: refused } = await bench.tell('book', { area: 'reef', workflow: 'refuse', invoiceId: 'INV-no' })
  await page.goto(`${bench.address}/areas/reef/runs/${refused}`)
  await expect(stand).toHaveText('Fehlgeschlagen')
  await expect(main(page).getByRole('button', { name: 'Den Schritt noch einmal versuchen' })).toHaveCount(0)
  await fits(page)
  await context.close()
})
