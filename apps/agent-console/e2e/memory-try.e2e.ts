/** Trying what an agent gets from its memory (REM-3, #2167): from the card and on the page of its own, in which order and why, what is left out, and that nothing is kept by it. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'

const [MEANT, WORDS] = ['asking-room', 'asking-by-words']
const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const given = (page: Page) => main(page).getByRole('table', { name: 'What the agent gets, the first one first' }).locator('tbody').getByRole('row')
const about = (page: Page) => main(page).getByLabel(/^About/)
const sentence = (page: Page) => main(page).getByLabel('What the agent wants to know')
const go = (page: Page) => main(page).getByRole('button', { name: 'Try it' })
const OF_WRITER = { name: 'letters', agent: 'writer', field: 'customer' }
const TEXTS = ['The delivery goes to the back door.', 'Pays within 30 days.', 'Two years of warranty.', 'Wants letters on paper.', 'Pays a price of 12 EUR.', 'Our strategy is to sell more.']
const KINDS = [null, null, 'warranty', null, 'price', 'strategy']

async function open(bench: Bench, context: BrowserContext, { path = 'memory/try', area = MEANT, roles = ['operator'], name = 'Olga' }: { path?: string; area?: string; roles?: string[]; name?: string } = {}): Promise<Page> {
  await bench.tell('withWriter', { area })
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return page
}
/** A customer about whom the agent, another agent and a program have written. */
async function filled(bench: Bench, area: string): Promise<string> {
  return (await filledAs(bench, area)).customer
}
async function filledAs(bench: Bench, area: string): Promise<{ customer: string; id: string }> {
  const customer = unique('C')
  const { id } = await bench.tell('remembered', { area, ...OF_WRITER, value: customer, texts: TEXTS, kinds: KINDS })
  await bench.tell('sentByProgram', { area, entries: [{ owner: { customer }, text: 'Has a credit limit of 5,000 EUR.', source: 'CRM' }] })
  return { customer, id }
}

test('with the keyboard alone, from the card: the agent, whom it is about, a sentence, and then the entries in the order in which the agent gets them', async ({ context, bench }) => {
  await listen(context)
  const customer = await filled(bench, MEANT)
  const page = await open(bench, context, { path: 'memory' })
  const card = main(page).getByRole('region', { name: 'Try it' })
  await expect(card.getByRole('combobox', { name: 'Agent', exact: true })).toHaveValue('letters/writer')
  // without the customer nothing is asked, and the field says why
  await card.getByRole('button', { name: 'Try it' }).focus()
  await page.keyboard.press('Enter')
  await expect(card.getByRole('alert')).toHaveText('Write whose memory it is: this agent has one for each customer.')
  await expect(card.getByLabel(/^About/)).toBeFocused()
  await page.keyboard.type(customer)
  await page.keyboard.press('Tab')
  await page.keyboard.type('Where does the delivery go?')
  await page.keyboard.press('Enter')
  await expect(given(page).first()).toContainText('The delivery goes to the back door.')
  await expect(card.getByRole('alert')).toHaveCount(0)
  // what it got is what an agent gets a second later
  const texts = (await given(page).getByRole('rowheader').allInnerTexts()).map((text) => text.split('\n')[0])
  const { texts: got } = await bench.tell('looked', { area: MEANT, ...OF_WRITER, value: customer, words: 'Where does the delivery go?' })
  expect(texts).toEqual(got)
  expect(got).toHaveLength(5)
  await expect(given(page).first()).toContainText(/^.*\d\.\d\d\s*(meaning) \d\.\d\d · weight \d\.\d\d · age 1\.00$/s)
  await expect(card).toContainText('1 left out: this agent may not read “price”.')
  await expect(card).toContainText('1 left out: this agent may not read “strategy”.')
  await expect(card).toContainText('Nothing is kept by a try.')
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toContain('The agent gets 5 entries.')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  // the number of a customer stands in no address
  expect(page.url()).toMatch(/\/memory$/)
  // whoever looks at an entry comes back to what they have found
  await given(page).first().getByRole('link').click()
  await expect(page).toHaveURL(/\/memory\/memory-/)
  await page.goBack()
  await expect(given(page).first()).toContainText('The delivery goes to the back door.')
  await expect(card.getByLabel(/^About/)).toHaveValue(customer)
})

test('nothing is kept by a try, and no entry counts as read', async ({ context, bench }) => {
  const { customer, id } = await filledAs(bench, MEANT)
  const page = await open(bench, context)
  const get = async (path: string) => (await page.request.get(`${bench.address}/api/v1/areas/${MEANT}/${path}`)).json()
  /** What the memory says of itself, with when an agent has read each entry, and what was done with it. */
  const state = async (): Promise<unknown> => {
    const { calls } = (await get('memory-calls')) as { calls: Array<{ entries: Array<{ about: { value: string } | null }> }> }
    // its weight goes down with every second
    const memory = JSON.parse(JSON.stringify(await get(`memory/${id}`), (name, value) => (name === 'weight' ? undefined : value)))
    return [memory, calls.filter(({ entries }) => entries.some((one) => one.about?.value === customer))]
  }
  const before = await state()
  expect(JSON.stringify(before)).toContain('Pays within 30 days.')
  await about(page).fill(customer)
  await sentence(page).fill('What about the warranty?')
  await go(page).click()
  await expect(given(page)).toHaveCount(5)
  await expect(main(page)).toContainText(`What letters/writer gets about customer ${customer}`)
  await expect(main(page)).toContainText('For “What about the warranty?”')
  expect(await state()).toEqual(before)
})

test('what has faded comes behind what is fresh and fits as well, and the numbers say why', async ({ context, bench }) => {
  const customer = unique('C')
  const { id } = await bench.tell('remembered', { area: MEANT, ...OF_WRITER, value: customer, texts: ['Wants invoices by mail.'] })
  await bench.tell('longAgo', { memory: id, days: 60 })
  await bench.tell('remembered', { area: MEANT, ...OF_WRITER, value: customer, texts: ['Wants invoices by mail!'] })
  const page = await open(bench, context)
  await about(page).fill(customer)
  await sentence(page).fill('invoices by mail')
  await go(page).click()
  await expect(given(page)).toHaveCount(2)
  await expect(given(page).first()).toContainText('Wants invoices by mail!')
  await expect(given(page).first()).toContainText('age 1.00')
  // half of it is left after each month
  await expect(given(page).last()).toContainText('age 0.25')
})

test('without a model for the meaning, the page explains the order all the same', async ({ context, bench }) => {
  const customer = await filled(bench, WORDS)
  const page = await open(bench, context, { area: WORDS })
  await about(page).fill(customer)
  await go(page).click()
  await expect(given(page)).toHaveCount(5)
  // a warranty is important here
  await expect(given(page).first()).toContainText('Two years of warranty.')
  await expect(given(page).first()).not.toContainText('meaning')
  await expect(main(page)).toContainText('Without a sentence, what counts the most today comes first, and of what counts the same, the newest.')
  await sentence(page).fill('Where does the delivery go?')
  await go(page).click()
  await expect(main(page)).toContainText('Only words were compared. The settings of this area name no model for the search by meaning.')
  await expect(main(page)).toContainText('There is room for all of them, so the agent gets them all.')
  await about(page).fill(unique('nobody'))
  await go(page).click()
  await expect(main(page)).toContainText('The agent gets nothing: nothing is remembered here for it.')
})

test('an auditor learns that there is something of a kind that they do not see, and not what', async ({ context, bench }) => {
  const customer = await filled(bench, WORDS)
  const page = await open(bench, context, { area: WORDS, roles: ['auditor'], name: 'Aldo' })
  await about(page).fill(customer)
  await go(page).click()
  await expect(given(page)).toHaveCount(5)
  await expect(given(page).filter({ hasText: 'An entry of a kind that your roles do not show you. The agent gets it.' })).toHaveCount(1)
  await expect(main(page)).toContainText('1 left out: this agent may not read “price”.')
  await expect(main(page)).toContainText('1 left out: of a kind that neither this agent nor you may see.')
  await expect(main(page)).not.toContainText('warranty')
  await expect(main(page)).not.toContainText('strategy')
})

test('no answer, a mistake of the Runtime and a second press leave the page as it was, and somebody asks again', async ({ context, bench }) => {
  const customer = await filled(bench, WORDS)
  const page = await open(bench, context, { area: WORDS })
  let asked = 0
  let does: 'lost' | 'slow' | 500 | 'usual' = 'lost'
  await page.route('**/memory-try', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    asked++
    if (does === 'lost') return route.abort()
    if (does === 500) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'server_error', message: 'x', requestId: 'r-1' } }) })
    if (does === 'slow') await new Promise((resolve) => setTimeout(resolve, 1_500))
    return route.continue()
  })
  await about(page).fill(customer)
  await go(page).click()
  await expect(main(page).getByRole('alert')).toContainText('No answer came. A try changes nothing, so you can ask again.')
  does = 500
  await main(page).getByRole('button', { name: 'Try again' }).or(main(page).getByRole('alert').getByRole('button')).first().click()
  await expect(main(page).getByRole('alert')).toContainText('r-1')
  await expect(about(page)).toHaveValue(customer)
  does = 'slow'
  asked = 0
  await go(page).dblclick()
  await about(page).press('Enter')
  await expect(given(page)).toHaveCount(5)
  expect(asked).toBeLessThanOrEqual(2)
})

test('whoever does not look after the area cannot try, an area without such an agent says so, and the page fits a phone in German', async ({ browser, context, bench }) => {
  const customer = await filled(bench, WORDS)
  const german = await browser.newContext({ locale: 'de-DE' })
  const small = await open(bench, german, { area: WORDS })
  await main(small).getByRole('textbox').first().fill(customer)
  await main(small).getByRole('button', { name: 'Ausprobieren' }).click()
  for (const width of [390, 320]) {
    await small.setViewportSize({ width, height: 844 })
    await expect(main(small)).toContainText('Durch Ausprobieren wird nichts behalten.')
    await fits(small)
    await expectAccessible(small)
  }
  await german.close()
  await bench.signInAs(context, 'Olga', { 'logbook-still': ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/logbook-still/memory/try`)
  await expect(main(page)).toContainText('No agent of the active packages has a memory.')
  await bench.signInAs(context, 'Anna', { [WORDS]: ['approver'] })
  const post = () => page.request.post(`${bench.address}/api/v1/areas/${WORDS}/memory-try`, { data: { package: 'letters', agent: 'writer', about: customer }, headers: { origin: bench.address } })
  expect((await post()).status()).toBe(403)
  await bench.signInAs(context, 'Grace', { cabinet: ['operator'] })
  expect((await post()).status()).toBe(404)
})
