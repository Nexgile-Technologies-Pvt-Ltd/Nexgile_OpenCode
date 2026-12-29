/**
 * An agent on a computer of its own (SBX-4, docs/agents/computer.md) in the Console, with a real browser on the made-up portal of a supplier: a person watches
 * it, stops it and lets it go on, says yes to an order with the page before their eyes, signs in with their own hands, and enters a password on the page of the
 * connection.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { ACCOUNT, PORTAL } from '../../../infra/dev/fake-web/portal.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'
import { read } from './support/talk.ts'

const main = (page: Page) => page.getByRole('main')
const fits = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [size.width, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
      await expectAccessible(page)
    }
    await page.setViewportSize(size)
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

const pill = (page: Page) => page.locator('[data-computer]').getByText(/^(Works|Waits|Waits for a person|Stopped|Over|Arbeitet|.+ works on it), \d+:\d\d$/)
const picture = (page: Page) => main(page).locator('figure').first().getByRole('img')

interface Prices { portal?: { isClosed?: boolean; asksForCode?: boolean }; area?: string; order?: { article: string; pieces: number }; roles?: string[]; name?: string; waitsFrom?: number | null }
/** Somebody starts the workflow and opens the computer of its run. */
async function prices(bench: Bench, context: BrowserContext, { area = 'suppliers-one', order, roles = ['operator', 'purchasing'], name = 'Olga Operator', waitsFrom = null, portal = {} }: Prices = {}) {
  await bench.tell('suppliers', { area, waitsFrom, portal })
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const api = `${bench.address}/api/v1/areas/${area}`
  const started = await context.request.post(`${api}/workflows/prices/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { number: crypto.randomUUID().slice(0, 8), ...(order && { order }) } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  const get = async (path: string): Promise<any> => (await context.request.get(`${api}/${path}`)).json()
  const letGo = () => bench.tell('suppliers', { area, portal })
  return { id, area, run, get, letGo, address: `${bench.address}/areas/${area}/runs/${run}`, stateOf: async (): Promise<string> => (await get(`runs/${run}`)).state, events: async (type: string): Promise<any[]> => (await get(`runs/${run}/events?limit=500`)).events.map(({ event }: any) => event).filter((event: any) => event.type === type) }
}
const openComputer = async (page: Page, address: string): Promise<void> => {
  await page.goto(address)
  await main(page).getByRole('link', { name: 'Computer', exact: true }).click()
  await expect(main(page).getByRole('heading', { name: 'Fetch prices from the portal' })).toBeVisible()
}

test('a person watches the agent, stops it, lets it go on, and has the list of prices at the end', async ({ bench, context }) => {
  test.slow()
  const { address, letGo, stateOf, events, area, run } = await prices(bench, context, { waitsFrom: 3 })
  const page = await context.newPage()
  await openComputer(page, address)
  // what it does and why, with its limits
  await expect(pill(page)).toContainText('Works')
  await expect(page.locator('[data-doing]')).toContainText('Press “Next page” · There are more prices on the next page.')
  for (const words of [`Only ${PORTAL}`, 'of at most 15 min', 'of at most USD 1.00', '4 acts']) await expect(main(page).getByRole('list', { name: 'What it may use' })).toContainText(words)
  await expect(picture(page)).toBeVisible()
  await expect.poll(() => picture(page).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(500)
  await looksRight(page)
  // the clock goes on without a new act
  const clock = async () => (await pill(page).textContent())!
  const before = await clock()
  await expect.poll(clock).not.toBe(before)

  // it is stopped: nothing more is pressed, and the same page is there when it goes on
  await main(page).getByRole('button', { name: 'Stop', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('I want to look at this first')
  await read(dialog)
  await dialog.getByRole('button', { name: /Stop|Pause|Hold/ }).last().click()
  await expect(main(page)).toContainText('I want to look at this first')
  await expect(pill(page)).toContainText('Stopped')
  await expect(main(page).getByRole('button', { name: 'I do this step myself' })).toHaveCount(0)
  // the model says after that what comes next, and it is not done
  const acts = (await events('computer.acted')).length
  await letGo()
  await expect.poll(stateOf).toBe('paused')
  await page.waitForTimeout(1500)
  expect((await events('computer.acted')).length).toBe(acts)
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Let it go on' }).click()
  await dialog.getByRole('textbox').first().fill('It is right')
  await dialog.getByRole('button', { name: 'Take the stop away' }).click()

  await expect(pill(page)).toContainText('Over', { timeout: 60_000 })
  await expect.poll(stateOf).toBe('done')
  const files = main(page).getByRole('link', { name: 'prices.csv', exact: true }).first()
  await expect(files).toBeVisible()
  // each act with its picture, the newest first
  const last = page.locator('[data-act]').first()
  await last.locator('summary').click()
  await expect(last.getByRole('img').first()).toBeVisible()
  await looksRight(page)
  await files.click()
  await expect(page).toHaveURL(new RegExp(`/areas/${area}/runs/${run}/files/`))
  await expect(main(page)).toContainText('NW-1001')
  expect((await events('run.finished'))[0].output.prices).toHaveLength(40)

  // who is asked and may not read the values watches it, reads no name, and the way to the file has words all the same
  await bench.signInAs(context, 'Vera Values', { [area]: ['administrator', 'purchasing'] })
  await openComputer(page, address)
  await expect(main(page)).toContainText('Your role reads what happened, but not the values of the case.')
  await expect(main(page).getByRole('link', { name: 'file 1', exact: true })).toBeVisible()
  await expect(main(page)).not.toContainText('There are more prices on the next page.')
})

test('an order waits for a yes with the page before the eyes of a person, and is sent once', async ({ bench, context }) => {
  test.slow()
  const order = { article: 'NW-1007', pieces: 12 }
  const { address, area, stateOf, events } = await prices(bench, context, { area: 'suppliers-two', order })
  const { orders: before } = (await bench.tell('suppliers', { area })) as { orders: unknown[] }
  const page = await context.newPage()
  await openComputer(page, address)
  await expect(pill(page)).toContainText('Waits for a person', { timeout: 60_000 })
  // whoever started it does not say yes to it themselves
  await main(page).getByRole('link', { name: 'Say yes or no' }).click()
  await expect(main(page)).toContainText('Another person has to decide.')
  // whoever only watches is not told to say yes or no
  await bench.signInAs(context, 'Audrey Auditor', { [area]: ['auditor'] })
  await openComputer(page, address)
  await expect(main(page)).toContainText('It wants to press “Order”')
  await expect(main(page).getByRole('link', { name: 'Look at the question' })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Say yes or no' })).toHaveCount(0)
  await bench.signInAs(context, 'Paula Purchasing', { [area]: ['purchasing', 'operator'] })
  await openComputer(page, address)
  await expect(main(page)).toContainText('It wants to press “Order”')
  await expect(main(page)).toContainText('That costs money, so a person says yes or no first.')
  await expect(main(page).locator('dd', { hasText: /^12$/ })).toBeVisible()
  // the mark is at the very button
  const mark = page.locator('[data-mark]').first()
  await expect(mark).toBeVisible()
  await looksRight(page)
  await main(page).getByRole('link', { name: 'Say yes or no' }).click()
  await expect(main(page)).toContainText('It wants to press “Order”')
  await expect(main(page)).toContainText('An agent on a computer never sends, buys, deletes or accepts anything by itself.')
  await expect(page.locator('[data-mark]')).toBeVisible()
  await expect(main(page).getByRole('img', { name: 'The page with a mark at “Order”' })).toBeVisible()
  await looksRight(page)
  expect((await bench.tell('suppliers', { area }) as { orders: unknown[] }).orders).toHaveLength(before.length)
  const yes = main(page).getByRole('button', { name: 'Yes, press “Order”' })
  await read(yes)
  await yes.click()
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  const { orders } = (await bench.tell('suppliers', { area })) as { orders: unknown[] }
  expect(orders.slice(before.length)).toMatchObject([{ article: order.article, amount: order.pieces }])
  // who said yes stands at the act, and the record says the same
  await page.goto(address)
  await expect(main(page)).toContainText('wants to do this on the computer, and a person says yes or no first')
  expect((await events('computer.acted')).filter(({ on, end }) => on === 'Order' && end === 'done')).toHaveLength(1)
})

test('whoever changes the page themselves after the agent has asked: the page says so, the first yes sends nothing, and the agent asks again', async ({ bench, context }) => {
  test.slow()
  const { address, area, stateOf } = await prices(bench, context, { area: 'suppliers-two', order: { article: 'NW-1010', pieces: 3 } })
  const ordered = async () => ((await bench.tell('suppliers', { area })) as { orders: Array<{ article: string; amount: number }> }).orders.filter(({ article }) => article === 'NW-1010')
  await bench.signInAs(context, 'Paula Purchasing', { [area]: ['purchasing', 'operator'] })
  const page = await context.newPage()
  await openComputer(page, address)
  await expect(main(page)).toContainText('It wants to press “Order”', { timeout: 60_000 })
  await main(page).getByRole('button', { name: 'I do this step myself' }).click()
  await main(page).getByLabel('Type into the page').fill('4')
  await main(page).getByRole('button', { name: 'Type it' }).click()
  await expect(main(page)).toContainText('by Paula Purchasing')
  await main(page).getByRole('button', { name: 'Give it back to the agent' }).click()
  await expect(main(page)).toContainText('It still waits for a yes or a no')
  await expect(main(page)).toContainText('The page has changed since the agent asked.')
  await looksRight(page)
  const sayYes = async () => {
    await main(page).getByRole('link', { name: 'Say yes or no' }).click()
    const yes = main(page).getByRole('button', { name: 'Yes, press “Order”' })
    await read(yes)
    await yes.click()
    await expect(yes).toHaveCount(0)
    await openComputer(page, address)
  }
  await sayYes()
  await expect(main(page)).toContainText('The page is not any more as it was when a person said yes, so nothing was pressed.', { timeout: 60_000 })
  await expect(main(page).locator('dd', { hasText: /^4$/ })).toBeVisible()
  expect(await ordered()).toHaveLength(0)
  await sayYes()
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  expect(await ordered()).toMatchObject([{ amount: 4 }])
})

test('a person signs in with their own hands: the password shows as dots, stands in no picture and no record, and the agent goes on', async ({ bench, context }) => {
  test.slow()
  const { address, area, run, stateOf, get, events } = await prices(bench, context, { area: 'suppliers-hands', portal: { isClosed: true, asksForCode: true } })
  const page = await context.newPage()
  await openComputer(page, address)
  await expect(main(page)).toContainText('The site asks for a sign-in', { timeout: 60_000 })
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Sign in myself' }).click()
  await expect(pill(page)).toContainText('Olga Operator works on it')
  const hands = page.locator('[data-hands]')
  await expect(hands).toContainText('Press on a field of the page first.')
  const field = hands.locator('input')
  const isAt = (name: string) => expect(hands).toContainText(`It goes into the field “${name}”`)
  const press = async (name: string) => {
    await hands.getByRole('button', { name }).click()
    await expect(hands.getByRole('button', { name })).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 })
  }
  const type = async (text: string) => {
    await field.fill(text)
    await press('Type it')
    await expect(field).toHaveValue('')
  }
  // from field to field without a mouse
  for (let i = 0; i < 12 && !(await hands.textContent())!.includes('“E-mail”'); i++) await press('Next field')
  await isAt('E-mail')
  await type(ACCOUNT.name)
  await press('Next field')
  await isAt('Password')
  await expect(field).toHaveAttribute('type', 'password')
  await type(ACCOUNT.password)
  await looksRight(page)
  await press('Enter')
  // the second step: a code that only a person gets. Their own press reaches the field too
  await expect(main(page).locator('figure').first()).toContainText('Your code')
  const screen = main(page).getByRole('button', { name: /^Press on a place of it/ })
  const { width, height } = (await screen.boundingBox())!
  // the field for the code, as a share of the page
  await screen.click({ position: { x: width * 0.16, y: height * 0.27 } })
  await isAt('Code')
  await type(ACCOUNT.code)
  await press('Enter')
  await expect(main(page).locator('figure').first()).toContainText('Your account')
  // what the agent does is not done meanwhile
  expect(await stateOf()).toBe('waiting')
  await main(page).getByRole('button', { name: 'Give it back to the agent' }).click()
  await expect(hands).toHaveCount(0)
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  expect((await events('run.finished'))[0].output.prices).toHaveLength(40)
  const mine = (await get(`runs/${run}/events?limit=500`)).events.filter(({ event, actor }: any) => event.type === 'computer.acted' && actor.kind === 'person')
  expect(mine.map(({ event }: any) => event.act)).toContain('point')
  for (const text of [JSON.stringify(await get(`runs/${run}/events?limit=500`)), await page.content()]) for (const secret of [ACCOUNT.password, ACCOUNT.code]) expect(text).not.toContain(secret)
  // the question is answered too, so nobody is asked any more
  await page.goto(`${bench.address}/areas/${area}/inbox`)
  await expect(main(page)).not.toContainText('Fetch prices from the portal')
})

test('whoever is asked and may open no run signs in at the question itself, and two people do not work on one computer', async ({ bench, browser }) => {
  test.slow()
  const area = 'suppliers-hands'
  const [olga, paul, paula] = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()])
  try {
    const { run, stateOf, events } = await prices(bench, olga, { area, roles: ['operator'], portal: { isClosed: true } })
    const opened = async (context: BrowserContext, name: string): Promise<Page> => {
      await bench.signInAs(context, name, { [area]: ['purchasing'] })
      const page = await context.newPage()
      const api = `${bench.address}/api/v1/areas/${area}`
      let id: string | undefined
      await expect.poll(async () => (id = (await (await context.request.get(`${api}/inbox`)).json()).entries.find((one: any) => one.run === run)?.id), { timeout: 60_000 }).toBeDefined()
      await page.goto(`${bench.address}/areas/${area}/inbox/${id}`)
      await expect(main(page)).toContainText('The site asks for a sign-in')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText(`Fetch prices from the portal: a sign-in on ${PORTAL}`)
      // each word of it is in the language of the reader, so the sentence of the Runtime is not there once more
      await expect(main(page)).not.toContainText('Open its computer')
      for (const name of ['It is done', 'It cannot be done']) await expect(main(page).getByRole('radio', { name, exact: true })).toBeVisible()
      return page
    }
    const [first, second] = [await opened(paul, 'Paul Purchasing'), await opened(paula, 'Paula Purchasing')]
    // the run itself is not for them
    expect((await paul.request.get(`${bench.address}/api/v1/areas/${area}/runs/${run}`)).status()).toBe(404)
    await looksRight(first)
    const take = (page: Page) => main(page).getByRole('button', { name: 'Sign in myself' })
    await expect(take(second)).toBeVisible()
    await take(first).click()
    await expect(pill(first)).toContainText('Paul Purchasing works on it')
    await looksRight(first)
    // the other one sees who has it, and cannot take it away from them
    await expect(pill(second)).toContainText('Paul Purchasing works on it')
    await expect(take(second)).toHaveCount(0)
    await expect(second.locator('[data-hands]')).toHaveCount(0)
    expect((await paula.request.post(`${bench.address}/api/v1/areas/${area}/runs/${run}/computers/take`, { headers: { origin: new URL(bench.address).origin }, data: { step: 'fetch' } })).status()).toBe(409)
    // a reload keeps it
    await first.reload()
    const hands = first.locator('[data-hands]')
    await expect(hands).toBeVisible()
    const press = async (name: string) => {
      await hands.getByRole('button', { name }).click()
      await expect(hands.getByRole('button', { name })).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 })
    }
    for (const [field, text] of [['E-mail', ACCOUNT.name], ['Password', ACCOUNT.password]] as const) {
      for (let i = 0; i < 12 && !(await hands.textContent())!.includes(`“${field}”`); i++) await press('Next field')
      await hands.locator('input').fill(text)
      await press('Type it')
    }
    await press('Enter')
    await expect(main(first).locator('figure').first()).toContainText('Your account')
    await main(first).getByRole('button', { name: 'Give it back to the agent' }).click()
    await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
    expect((await events('run.finished'))[0].output.prices).toHaveLength(40)
    await expect(first.locator('[data-computer]')).toHaveCount(0)
  } finally {
    await Promise.all([olga, paul, paula].map((one) => one.close()))
  }
})

test('a thousand acts: the page is there in a second, in German too, and another area hears of nothing', async ({ bench, context }) => {
  test.slow()
  const { address, area, run, get } = await prices(bench, context, { area: 'suppliers-many', waitsFrom: 2 })
  const page = await context.newPage()
  await openComputer(page, address)
  await expect(main(page).getByRole('list', { name: 'What it may use' })).toContainText('3 acts')
  await bench.tell('manyActs', { area, run, count: 1000 })
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const before = performance.now()
    await page.goto(`${address}/computer`)
    await expect(page.locator('[data-act="1000"]')).toBeVisible()
    times.push(performance.now() - before)
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  console.log(`The page with a thousand acts: ${Math.round(p95)} ms (p95 of 20)`)
  // a test machine beside others is slower than a computer of its own, where it has to be 1,000
  expect(p95).toBeLessThan(3000)
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('Alles, was er getan hat')
  await expect(pill(page)).toContainText('Arbeitet')
  await looksRight(page)

  for (const [other, roles] of [[area, { finance: ['administrator'] }], ['finance', { [area]: ['operator'] }]] as Array<[string, Record<string, string[]>]>) {
    await bench.signInAs(context, 'Nils Nowhere', roles)
    expect((await context.request.get(`${bench.address}/api/v1/areas/${other}/runs/${run}/computers`)).status()).toBe(404)
  }
  expect((await get(`runs/${run}`)).state ?? null).not.toBe('done')
})

test('the page of the connection takes the account and the password of a site, and never shows the password again', async ({ bench, context }) => {
  test.slow()
  const area = 'suppliers-page'
  await bench.signInAs(context, 'Adam Admin', { [area]: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/connections?list=ready`)
  await main(page).getByRole('list', { name: 'Ready connections' }).getByRole('link', { name: /Web search / }).click()
  await expect(page.getByRole('heading', { name: 'New connection: The web, on allowed sites' })).toBeVisible()
  await settled(page)
  const field = (label: string) => main(page).getByLabel(label, { exact: true })
  await field('Name of the connection').fill('portal')
  await field('Allowed sites').fill(PORTAL)
  await main(page).getByText('More, which few need').click()
  await main(page).getByRole('checkbox', { name: 'Pages may be opened in a browser' }).check()
  await field('Sites where it may send a form').fill(PORTAL)
  await field('Site 1').fill(PORTAL)
  await field('Account').fill(ACCOUNT.name)
  const password = field(`Password for ${PORTAL}, never shown again`)
  await expect(password).toHaveAttribute('type', 'password')
  await password.fill(ACCOUNT.password)
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Connect it' }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The buyer fetches prices there')
  await page.getByRole('dialog').getByRole('button', { name: 'Save now' }).click()
  await expect(page.getByRole('heading', { name: 'portal', exact: true })).toBeVisible()
  await settled(page)
  // it is there, and nobody reads it again
  await expect(main(page)).toContainText(`Password for ${PORTAL}`)
  await looksRight(page)
  const connection = await (await context.request.get(`${bench.address}/api/v1/areas/${area}/connections/portal`)).json()
  expect(connection).toMatchObject({ kind: 'web', secret: 'kept', missing: [], settings: { sites: [PORTAL], browser: true, forms: [PORTAL], sign_ins: { [PORTAL]: { name: ACCOUNT.name } } } })
  for (const text of [await page.content(), JSON.stringify(connection)]) expect(text).not.toContain(ACCOUNT.password)
  await page.screenshot({ path: '/tmp/sbx/form.png', fullPage: true })

  // with it, the agent works there
  const { stateOf, events } = await prices(bench, context, { area, portal: { isClosed: true } })
  await expect.poll(stateOf, { timeout: 60_000 }).toBe('done')
  expect((await events('run.finished'))[0].output.prices).toHaveLength(40)
  expect((await events('computer.acted')).map(({ act }) => act)).toContain('sign_in')
})
