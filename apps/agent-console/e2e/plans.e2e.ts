/** A step that plans its own work (FLW-7, docs/agents/plans.md) in the Console: a person looks at the first plan, the plan as it grows, one worker is stopped, somebody says something to the planner, and what it has cost. */
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { read } from './support/talk.ts'

const main = (page: Page) => page.getByRole('main')
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const size = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(size)
  await page.emulateMedia({ colorScheme: 'light' })
}

const originOf = (bench: Bench) => ({ origin: new URL(bench.address).origin })
const job = (page: Page, id: string) => page.locator(`[data-job="${id}"]`)
/** Opens a job of the plan, to see its workers. */
async function open(page: Page, id: string): Promise<void> {
  if ((await job(page, id).getAttribute('open')) === null) await job(page, id).locator('summary').click()
  await expect(job(page, id)).toHaveAttribute('open', '')
}

interface Offer { number: string; parts: number; size: number; roles?: string[] }
/** An operator starts the workflow with a request for so many parts, and opens the plan of its run. */
async function offer(bench: Bench, context: BrowserContext, area: string, { number, parts, size, roles = ['operator', 'sales-lead'] }: Offer) {
  await bench.tell('partsOffer', { area })
  await bench.signInAs(context, 'Olga Operator', { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}`
  const started = await context.request.post(`${api}/workflows/offer/runs`, { headers: originOf(bench), data: { input: { number, request: `${number}: ${parts} parts, ${size} for a worker` } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  return { run, api, address: `${bench.address}/areas/${area}/runs/${run}` }
}
const stateOf = async (request: APIRequestContext, api: string, run: string): Promise<string> => (await (await request.get(`${api}/runs/${run}`)).json()).state
/** The person who has to look at the plan first answers in the inbox. */
async function answerPlan(page: Page, bench: Bench, area: string, answer: string, words?: string): Promise<void> {
  await page.goto(`${bench.address}/areas/${area}/inbox`)
  await main(page).getByRole('link', { name: /Work out the offer/ }).first().click()
  await main(page).getByRole('radio', { name: answer }).check({ timeout: 5_000 })
  if (words !== undefined) await main(page).getByRole('textbox').first().fill(words)
  const send = main(page).getByRole('button', { name: 'Send the answer' })
  await read(send)
  await send.click()
}

test('a plan as it grows: a person looks at it, eight workers do it, one is stopped, somebody says something, and the plan changes', async ({ bench, context }) => {
  test.slow()
  const area = 'parts-one'
  const number = `R-${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('partsHeld', { request: number, shares: ['P-1 to', 'P-6 to', 'P-11 to'] })
  const { run, api, address } = await offer(bench, context, area, { number, parts: 40, size: 5 })
  const page = await context.newPage()
  await page.goto(address)
  await main(page).getByRole('link', { name: 'Plan', exact: true }).click()
  await expect(main(page)).toContainText('Waits until a person has looked at the plan')
  for (const words of ['at most 40 workers, 8 at the same time', 'at most EUR 2.00', 'at most 3 plans', 'at most 30 min', 'Prices of 40 parts', 'Rules for the discount', 'First plan']) await expect(main(page)).toContainText(words)
  await expect(page.getByRole('textbox', { name: 'Say something to the planner' })).toHaveCount(0)
  await looksRight(page)

  const inbox = await context.newPage()
  await answerPlan(inbox, bench, area, 'Begin with it')
  await inbox.close()

  // seven of the eight shares and the day of delivery are through, or wait for the test
  await expect(job(page, 'days')).toContainText('done · 1 worker', { timeout: 30_000 })
  await expect(main(page)).toContainText('3 workers are at work, 9 of at most 40 have begun')
  await expect(job(page, 'prices')).toContainText('at work · 8 workers')
  await expect(job(page, 'discount')).toContainText('waits')
  await open(page, 'prices')
  await expect(job(page, 'prices').locator('[data-worker]')).toHaveCount(8)
  await expect(job(page, 'prices').locator('[data-worker="4"]')).toContainText('P-16: 16.50 EUR')
  await looksRight(page)

  // one worker is stopped, and the others go on
  const second = job(page, 'prices').locator('[data-worker="2"]')
  await second.getByRole('button', { name: 'Stop Worker 2' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('The others go on, and the planner hears that a person has stopped it.')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(second).toContainText('stopped')
  await expect(second.getByRole('button')).toHaveCount(0)
  await expect(main(page)).toContainText('2 workers are at work')

  // somebody says something to the planner. An empty field says so
  const field = main(page).getByRole('textbox', { name: 'Say something to the planner' })
  const say = main(page).getByRole('button', { name: 'Say it' })
  await say.click()
  await expect(main(page)).toContainText('Write what the planner should know.')
  await field.fill('The customer wants to know the packing too.')
  await say.click()
  await expect(field).toHaveValue('')
  await expect(main(page)).toContainText('The customer wants to know the packing too.')
  await bench.tell('partsHeld', { request: number, shares: [] })

  // the planner has read it: there is another job, and what nobody had done is done
  await expect(main(page)).toContainText('changed once', { timeout: 30_000 })
  await expect(job(page, 'packing')).toContainText('done · 1 worker', { timeout: 30_000 })
  await expect(main(page)).toContainText('The planner says that nothing more has to be done.')
  await expect(main(page)).toContainText('Prices of 40 parts, P-6 to P-10: nobody could find it out.')
  await expect(field).toHaveCount(0)
  await expect(main(page).getByRole('region', { name: 'What it has cost so far' })).toContainText('The workers')
  await looksRight(page)
  await expect.poll(() => stateOf(context.request, api, run), { timeout: 30_000 }).toBe('waiting')

  // the same in the story, and in German
  await main(page).getByRole('link', { name: 'What happened' }).click()
  await main(page).getByText('“Work out the offer”: 10 workers are through, 1 was stopped.').click()
  for (const words of ['the plan for the work is made', 'Olga Operator stopped Worker 2. The others go on.', 'Olga Operator said something to the planner of “Work out the offer”.', 'the plan was changed. This is version 2.']) await expect(main(page)).toContainText(words)
  await looksRight(page)
  await main(page).getByRole('link', { name: 'Plan', exact: true }).click()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  for (const words of ['einmal geändert', 'Olga Operator sagte', 'Was es bisher gekostet hat', 'Der Planer sagt, dass nichts mehr zu tun ist.']) await expect(main(page)).toContainText(words)
  await looksRight(page)
})

test('a plan that a person wants otherwise is written anew before anybody begins, and one that nobody wants ends the run', async ({ bench, context }) => {
  const area = 'parts-two'
  const number = `R-${crypto.randomUUID().slice(0, 8)}`
  const { run, api, address } = await offer(bench, context, area, { number, parts: 4, size: 2 })
  const page = await context.newPage()
  await page.goto(`${address}/plan`)
  await expect(main(page)).toContainText('Waits until a person has looked at the plan')
  const inbox = await context.newPage()
  await answerPlan(inbox, bench, area, 'Change it first', 'The packing has to be in it.')
  // the plan is another one, and it waits for a person again
  await expect(main(page)).toContainText('changed once', { timeout: 20_000 })
  await expect(main(page)).toContainText('A person wants it otherwise: The packing has to be in it.')
  await expect(main(page)).toContainText('Waits until a person has looked at the plan')
  await expect(page.locator('[data-worker]')).toHaveCount(0)
  await answerPlan(inbox, bench, area, 'Do not do this work', 'The customer has bought elsewhere.')
  await expect.poll(() => stateOf(context.request, api, run), { timeout: 20_000 }).toBe('failed')
  await expect(main(page)).toContainText('Failed')
  await expect(main(page)).toContainText('The customer has bought elsewhere.')
  await expect(page.getByRole('textbox', { name: 'Say something to the planner' })).toHaveCount(0)
  await looksRight(page)
})

test('whoever only reads runs sees the plan and can neither stop a worker nor say something', async ({ bench, context, browser }) => {
  const area = 'parts-two'
  const number = `R-${crypto.randomUUID().slice(0, 8)}`
  await bench.tell('partsHeld', { request: number, shares: ['P-1'] })
  const { run, api, address } = await offer(bench, context, area, { number, parts: 2, size: 1 })
  const own = await context.newPage()
  await answerPlan(own, bench, area, 'Begin with it')
  const others = await browser.newContext()
  try {
    await bench.signInAs(others, 'Vera Viewer', { [area]: ['auditor'] })
    const page = await others.newPage()
    await page.goto(`${address}/plan`)
    await expect(job(page, 'prices')).toContainText('at work · 2 workers', { timeout: 20_000 })
    await open(page, 'prices')
    await expect(page.locator('[data-worker]').first()).toBeVisible()
    await expect(main(page).getByRole('button', { name: /^Stop/ })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Say something to the planner' })).toHaveCount(0)
    await looksRight(page)
    const headers = originOf(bench)
    expect((await others.request.post(`${api}/runs/${run}/plan/stop-worker`, { headers, data: { step: 'work-out/workers/1' } })).status()).toBe(403)
    expect((await others.request.post(`${api}/runs/${run}/plan/words`, { headers: { ...headers, 'idempotency-key': crypto.randomUUID() }, data: { step: 'work-out', words: 'Stop all of it.' } })).status()).toBe(403)
  } finally {
    await others.close()
  }
  // somebody opens the question, and the worker is through before they press the button
  await own.goto(`${address}/plan`)
  await open(own, 'prices')
  await job(own, 'prices').getByRole('button', { name: /^Stop Worker/ }).click()
  await expect(own.getByRole('dialog')).toBeVisible()
  await bench.tell('partsHeld', { request: number, shares: [] })
  await expect(job(own, 'prices')).toContainText('done · 2 workers', { timeout: 20_000 })
  await expect(own.getByRole('dialog')).toHaveCount(0)
})

test('two hundred workers: the page stands within a second, and each entry of the record is there', async ({ bench, context }) => {
  test.slow()
  const number = `R-${crypto.randomUUID().slice(0, 8)}`
  const { run, api, address } = await offer(bench, context, 'parts-large', { number, parts: 198, size: 1 })
  await expect.poll(() => stateOf(context.request, api, run), { timeout: 120_000 }).toBe('done')
  // the entry behind the first thousand is there
  expect((await (await context.request.get(`${api}/runs/${run}/events?after=1000`)).json()).events.length).toBeGreaterThan(0)
  const page = await context.newPage()
  const times: number[] = []
  for (let time = 0; time < 21; time++) {
    const from = performance.now()
    await page.goto(`${address}/plan`)
    await expect(job(page, 'prices')).toContainText('done · 198 workers')
    times.push(performance.now() - from)
  }
  // the first one fills the store of the browser
  const p95 = times.slice(1).toSorted((a, b) => a - b)[18]!
  expect(p95).toBeLessThan(1000)
  await open(page, 'prices')
  await expect(job(page, 'prices').locator('[data-worker]')).toHaveCount(198)
  await expect(job(page, 'prices').locator('[data-worker="198"]')).toContainText('P-198: 198.50 EUR')
})
