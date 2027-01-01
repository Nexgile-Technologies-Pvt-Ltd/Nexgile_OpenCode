/** The page Memory where programs write, too (REM-4, #2168): the table of all entries with where each one comes from, only those of a program, how a program writes here, and what its key may do. */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { seen } from './support/opens-in.ts'

const main = (page: Page) => page.getByRole('main')
const unique = (name: string): string => `${name}-${crypto.randomUUID().slice(0, 8)}`
const table = (page: Page, name = 'What is remembered, the newest first') => main(page).getByRole('table', { name })
const row = (page: Page, text: string) => main(page).getByRole('row').filter({ hasText: text })
const from = (page: Page) => main(page).getByRole('combobox', { name: 'From' })
const card = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const find = (page: Page) => main(page).getByRole('button', { name: 'Find' }).click()
const day = (at: string | Date, language = 'en-GB'): string => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'Asia/Tokyo' }).format(new Date(at))

async function open(bench: Bench, context: BrowserContext, { area = 'switchboard', roles = ['operator'], query = {}, name = 'Olga' }: { area?: string; roles?: string[]; query?: Record<string, string>; name?: string } = {}): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/memory?${new URLSearchParams(query).toString()}`)
  return page
}

test('entries of a program stand beside those of agents with where they come from, and an operator asks for those of one program with the keyboard alone', async ({ context, bench }) => {
  const [system, customer, other] = [unique('CRM'), unique('cus'), unique('C')]
  const { run } = await bench.tell('remembered', { area: 'switchboard', agent: 'letter-reader', value: other, texts: [`Wants letters on paper, says ${other}.`] })
  const sent = await bench.tell('sentByProgram', { area: 'switchboard', entries: [{ owner: { customer }, text: `30 days to pay, says ${system}`, source: system, at: '2026-01-04T08:00:00Z' }] })
  expect(sent.became).toMatchObject([{ is: 'kept' }])
  await listen(context)
  const page = await open(bench, context)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const [ofProgram, ofAgent] = [row(page, `says ${system}`), row(page, `says ${other}`)]
  await expect(ofProgram.getByRole('cell')).toHaveText(['Kind: Agreement', `About: Customer ${customer}`, 'Weight today: 0.80 usual · never fades', `From: ${system}, ${day('2026-01-04T08:00:00Z')}`])
  await expect(ofAgent.getByRole('cell')).toHaveText(['', `About: customer_id ${other}`, 'Weight today: 0.80 usual · never fades', `From: Agent “letter-reader”, ${day(new Date())}`])
  await expect(ofAgent.getByRole('link', { name: /^Agent / })).toHaveAttribute('href', new RegExp(`/areas/switchboard/runs/${run}$`))
  await expect(table(page).getByRole('columnheader')).toHaveText(['Memory', 'Kind', 'About', 'Weight today', 'From'])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  // only those of this program, then only those of agents, and the way back
  await from(page).focus()
  await from(page).selectOption({ label: system })
  await page.keyboard.press('Tab')
  await expect(main(page).getByRole('button', { name: 'Find' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`from=program%3A${system}$`))
  await expect(table(page).getByRole('row')).toHaveCount(2)
  await expect(ofAgent).toHaveCount(0)
  await expect.poll(async () => (await heardOn(page)).map((one) => one.text)).toContain('The list shows 1 entry.')
  await expect(card(page, 'How it grows')).toContainText('From programs')
  await expectAccessible(page)
  await from(page).selectOption('agents')
  await find(page)
  await expect(ofAgent).toBeVisible()
  await expect(ofProgram).toHaveCount(0)
  await from(page).selectOption('agent:refund/letter-reader')
  await find(page)
  await expect(page).toHaveURL(/from=agent%3Arefund%2Fletter-reader$/)
  await expect(ofAgent).toBeVisible()
  await expect(card(page, 'How it grows')).toContainText('Only of refund/letter-reader')
  await page.goBack()
  await expect(from(page)).toHaveValue('agents')
  await page.goBack()
  await expect(from(page)).toHaveValue(`program:${system}`)
  await expect(ofProgram).toBeVisible()

  // the search by words keeps to it, too
  await main(page).getByLabel('In your own words, or the number of a customer').fill('days to pay')
  await page.keyboard.press('Enter')
  await expect(table(page, 'Entries that fit, the best one first').getByRole('row')).toHaveCount(2)
  await expect(ofProgram).toContainText(`${system}, ${day('2026-01-04T08:00:00Z')}`)
  await expect(from(page)).toHaveValue(`program:${system}`)

  await ofProgram.getByRole('link', { name: `Customer ${customer}` }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Customer ${customer}` })).toBeVisible()
  await expect(main(page)).toContainText('From programs')
  // of which kind it is stands there too, before where it comes from
  await expect(main(page).getByRole('listitem').filter({ hasText: `says ${system}` })).toContainText(new RegExp(`Agreement\\s*${system}, ${day('2026-01-04T08:00:00Z')}`))
})

test('a person corrects an entry of a program, and what the program sends again does not take that away', async ({ context, bench }) => {
  const [system, customer, key] = [unique('CRM'), unique('cus'), unique('crm')]
  const entry = { owner: { customer }, text: '30 days to pay', source: system, key }
  await bench.tell('sentByProgram', { area: 'switchboard', entries: [entry] })
  const page = await open(bench, context, { query: { from: `program:${system}` } })
  await row(page, '30 days to pay').getByRole('link', { name: `Customer ${customer}` }).click()
  const one = main(page).getByRole('listitem').filter({ hasText: 'Entry 1.1' })
  await expect(one).toContainText('The program “crm” sent on')
  await one.getByRole('button', { name: 'Correct' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('What the agent remembers').fill('14 days to pay')
  await dialog.getByLabel('Why?').fill('It stands in the contract.')
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(main(page)).toContainText('14 days to pay')
  await page.goBack()
  await expect(row(page, '14 days to pay')).toContainText(`Olga, ${day(new Date())}`)
  expect((await bench.tell('sentByProgram', { area: 'switchboard', entries: [entry] })).became).toMatchObject([{ is: 'known' }])
  await page.reload()
  await expect(row(page, '14 days to pay')).toBeVisible()
  // the program knows something new: that is written, and what stood there before stays below it
  expect((await bench.tell('sentByProgram', { area: 'switchboard', entries: [{ ...entry, text: '60 days to pay' }] })).became).toMatchObject([{ is: 'changed' }])
  await page.reload()
  await expect(row(page, '60 days to pay')).toContainText(`${system}, `)
  await row(page, '60 days to pay').getByRole('link', { name: `Customer ${customer}` }).click()
  await main(page).getByText('What stood there before (2 versions)').click()
  await expect(main(page)).toContainText('14 days to pay')
  await expect(main(page)).toContainText('Olga wrote on')
})

test('an administrator reads how a program writes here and what each key may do; others see no key', async ({ context, bench }) => {
  await allowClipboard(context)
  const [customers, everybody] = [unique('crm'), unique('people-system')]
  await bench.tell('sentByProgram', { area: 'switchboard', name: customers })
  await bench.tell('sentByProgram', { area: 'switchboard', name: everybody, may: { read: ['customer', 'person'], write: ['person', 'case'] } })
  const page = await open(bench, context, { roles: ['administrator'], name: 'Adam' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  const how = card(page, 'From a program')
  await expect(how).toContainText('Sent twice with the same key, it changes one entry.')
  await how.getByRole('button', { name: 'Copy the example' }).click()
  await expect(how).toContainText('The example is in the clipboard.')
  expect(await pasted(page)).toContain('finance.memory.put(\n    owner={"customer": "cus-1001"},')
  await expect(card(page, `Key “${customers}”`)).toContainText(/writes: customers\s*reads: customers\s*people: no/)
  await expect(card(page, `Key “${everybody}”`)).toContainText(/writes: people, cases\s*reads: customers, people/)
  await expect(card(page, `Key “${everybody}”`)).not.toContainText('people: no')
  await expectAccessible(page)
  await how.getByRole('link', { name: 'In four languages' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'For programs' })).toBeVisible()

  const theirs = await open(bench, context, { roles: ['operator'] })
  await expect(card(theirs, 'From a program')).toBeVisible()
  await expect(main(theirs).getByRole('heading', { name: /^Key/ })).toHaveCount(0)
})

test('where nothing is remembered and no program has a key, the page says so and leads an administrator to the keys, in German too', async ({ context, bench }) => {
  const page = await open(bench, context, { area: 'scrapbook', roles: ['administrator', 'operator'], name: 'Adam' })
  await expect(main(page)).toContainText('Nothing is remembered in this area.')
  await expect(table(page)).toHaveCount(0)
  await expect(card(page, 'Keys of programs')).toContainText('No program may write or read here yet.')
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('In diesem Bereich ist nichts im Gedächtnis.')
  await expectAccessible(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await card(page, 'Schlüssel der Programme').getByRole('link', { name: 'Personen und Schlüssel' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Personen und Schlüssel' })).toBeVisible()
})

test('strange texts break nothing: 200 signs, right to left and <b>, on a phone and at 200 %', async ({ context, bench }) => {
  const system = `<b>${unique('ש')}</b>`
  await bench.tell('sentByProgram', { area: 'switchboard', entries: [
    { owner: { customer: 'W'.repeat(200) }, text: `<script>alert(1)</script> \u0627\u0628\u062C ${'M'.repeat(1_400)}`, source: system },
    { owner: { customer: '\u05D0\u05D1\u05D2 <i>x</i>' }, text: 'שלום 🧾 退款', source: system },
  ] })
  const page = await open(bench, context, { query: { from: `program:${system}` } })
  await expect(table(page).getByRole('row')).toHaveCount(3)
  await expect(row(page, 'שלום')).toContainText('<b>')
  await expect(from(page)).toHaveValue(`program:${system}`)
  for (const width of [1440, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    await expectAccessible(page)
  }
})

test('a thousand entries: the page is there within a second, twenty at a time, and what a slow or a broken answer leaves', { tag: '@speed' }, async ({ context, bench }) => {
  await bench.tell('sentByProgram', { area: 'numbered-letters', name: 'erp', count: 1000 })
  const page = await open(bench, context, { area: 'numbered-letters' })
  await expect(table(page).getByRole('row')).toHaveCount(21)
  const took: number[] = []
  for (let nth = 0; nth < 20; nth += 1) {
    const began = performance.now()
    await page.reload()
    await seen(table(page).getByRole('row').nth(20))
    took.push(performance.now() - began)
  }
  const p95 = took.sort((a, b) => a - b)[18]!
  console.log(`The page with a thousand entries: ${Math.round(p95)} ms (p95 of 20)`)
  expect(p95).toBeLessThan(1000)
  const first = await table(page).getByRole('row').nth(1).innerText()
  await main(page).getByRole('button', { name: 'The next ones' }).click()
  await expect(page).toHaveURL(/after=/)
  await expect(table(page).getByRole('row')).toHaveCount(21)
  expect(await table(page).getByRole('row').nth(1).innerText()).not.toBe(first)
  await main(page).getByRole('button', { name: 'The newest ones' }).click()
  await expect(table(page).getByRole('row').nth(1)).toHaveText(new RegExp(first.split('\n')[0]!))

  const list = '**/api/v1/areas/numbered-letters/memory-list?**'
  let go: () => void = () => {}
  await page.route(list, async (route) => { await new Promise<void>((done) => (go = done)); await route.continue() })
  await from(page).selectOption({ label: 'ERP' })
  await find(page)
  await expect(main(page)).toContainText('Loading')
  go()
  await expect(table(page).getByRole('row')).toHaveCount(21)
  await page.unroute(list)
  await page.route(list, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r-1"}}' }))
  await from(page).selectOption('agents')
  await find(page)
  const again = main(page).getByRole('button', { name: 'Try again' })
  await expect(again).toBeVisible()
  await expect(from(page)).toHaveValue('agents')
  await page.unroute(list)
  await again.click()
  await expect(main(page)).toContainText('Nothing that is remembered fits this search.')
})
