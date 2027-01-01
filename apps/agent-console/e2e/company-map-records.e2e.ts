/**
 * From a customer in the facts of a knowledge base to its records in the systems (USE-7, #2471; docs/agents/knowledge-facts.md, "From a thing to its records"), with the real Runtime over the two made-up
 * databases of the example "customer-papers": what the CRM has of it, and the invoices of the ERP, asked when somebody presses and with their rights.
 *
 * With RECORDS_PICTURES=<folder> it writes pictures.
 */
import { join } from 'node:path'
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { fits } from './support/work.ts'

const OWNER = ['administrator', 'finance-lead', 'operator', 'staff']
const AREA = 'papers-one'
const PICTURES = process.env.RECORDS_PICTURES
/** The name of two customers in two towns, one that only the facts know, and one that stands once in the CRM. */
const [ONE, TWINS, NOBODY] = ['Wiesenbek Textil GmbH', 'Birkenfels Logistik AG', 'Umbrella Holding AG']
const FACTS = {
  kinds: [{ id: 'customer', title: 'Customer', about: '' }, { id: 'payment_term', title: 'Payment term', about: '' }],
  links: [{ id: 'pays_within', title: 'pays within', back: 'is agreed with', from: 'customer', to: 'payment_term', one: null, about: '' }],
}
const main = (page: Page): Locator => page.getByRole('main')
const open = (browser: Browser, more: BrowserContextOptions = {}) => browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB', ...(PICTURES && { deviceScaleFactor: 2 }), ...more })
const card = (page: Page): Locator => main(page).getByRole('region', { name: /^(Its records in the systems|Datensätze in den Systemen)$/ })
const invoicesIn = (page: Page): Locator => card(page).getByRole('listitem').filter({ hasText: 'Invoices (' })

/** A base with a fact about each of them. `isTaken`: the customers of the map are in it. Gives back where the page of a thing is. */
async function customersIn(bench: Bench, context: BrowserContext, { area = AREA, isTaken = true }: { area?: string; isTaken?: boolean } = {}): Promise<(name: string) => Promise<string>> {
  const base = `terms-${crypto.randomUUID().slice(0, 8)}`
  const said = [[ONE, 45], [TWINS, 31], [NOBODY, 7]].map(([name, days]) => ({ document: `terms-${days}.md`, from: { kind: 'customer', name }, link: 'pays_within', to: { kind: 'payment_term', name: `${days} days` }, words: `${name} pays within ${days} days.` }))
  await bench.tell('papers', { area, base, put: said.map(({ document: key, words: text }) => ({ key, title: `Terms of payment, ${key}`, text })) })
  await bench.tell('facts', { area, base, ...FACTS, facts: said })
  await bench.signInAs(context, 'Ada Admin', { [area]: OWNER })
  const from = `${bench.address}/api/v1/areas/${area}/knowledge-bases/${base}`
  if (isTaken) expect((await context.request.post(`${from}/records`, { headers: { origin: new URL(bench.address).origin }, data: { package: 'customer-papers', thing: 'customer' } })).status()).toBe(201)
  return async (name) => {
    const { things: [thing] } = await (await context.request.get(`${from}/facts/things?search=${encodeURIComponent(name)}`)).json()
    return `${bench.address}/areas/${area}/knowledge-bases/${base}/facts?thing=${thing.id}`
  }
}
async function looksRight(page: Page, name: string): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (PICTURES) await page.screenshot({ path: join(PICTURES, `${name}-${colorScheme}.png`), fullPage: true })
  }
}

test('a customer in the facts leads to its account in the CRM and its invoices in the ERP, by keyboard, and nobody is asked before', async ({ bench, browser }) => {
  test.slow()
  const context = await open(browser)
  await listen(context)
  const pageOf = await customersIn(bench, context)
  const page = await context.newPage()
  const asked: string[] = []
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/records')) asked.push(request.url()) })
  await page.goto(await pageOf(ONE))
  const look = card(page).getByRole('button', { name: 'Look in the systems' })
  await expect(look).toBeVisible()
  await expect(card(page)).toContainText('with your rights, and nothing of it is kept here')
  expect(asked).toEqual([])
  await look.focus()
  await page.keyboard.press('Enter')
  await expect(card(page)).toContainText('Customer: C-004071 · Wiesenbek Textil GmbH')
  const crm = card(page).getByRole('figure', { name: 'Accounts of the CRM (connection crm)' })
  await expect(crm).toContainText('Customer number')
  await expect(crm).toContainText('EUR 12,500.00')
  expect(asked).toHaveLength(1)
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toContain('1 system has an entry for it.')
  // the button that was pressed is the one for the next look
  await expect(card(page).getByRole('button', { name: 'Ask again' })).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(invoicesIn(page).getByRole('button', { name: 'Show' })).toBeFocused()
  await page.keyboard.press('Enter')
  const invoices = card(page).getByRole('table', { name: 'Invoices (connection erp)' })
  await expect(invoices.getByRole('columnheader')).toHaveText(['Invoice number', 'Customer number', 'Country', 'Net amount', 'State', 'Day by which it has to be paid'])
  await expect(invoices.getByRole('row').nth(1)).toContainText('4071')
  await expect(invoices.getByRole('row').nth(1)).toContainText('EUR')
  expect(asked).toHaveLength(2)
  await looksRight(page, 'records')

  // the other names
  await page.goto(await pageOf(TWINS))
  await card(page).getByRole('button', { name: 'Look in the systems' }).click()
  await expect(card(page)).toContainText('The name fits more than one Customer, and nobody can know here which one is meant:')
  await expect(card(page).getByRole('listitem')).toHaveCount(2)
  await expect(card(page).getByRole('figure')).toHaveCount(0)
  await looksRight(page, 'records-several')
  await page.goto(await pageOf(NOBODY))
  await card(page).getByRole('button', { name: 'Look in the systems' }).click()
  await expect(card(page)).toContainText('No system has an entry under this name that you may see.')
  await context.close()
})

test('an answer that gets lost, a system that is away, one without an account and a long list, on a phone and in German', async ({ bench, browser }) => {
  test.slow()
  const owner = await open(browser)
  const pageOf = await customersIn(bench, owner)
  const address = await pageOf(ONE)
  const page = await owner.newPage()
  await page.goto(address)
  await page.route('**/facts/things/*/records', (route) => route.abort(), { times: 1 })
  await card(page).getByRole('button', { name: 'Look in the systems' }).click()
  await expect(card(page).getByRole('alert')).toContainText('No answer came. Look again.')
  await card(page).getByRole('button', { name: 'Ask again' }).click()
  await expect(card(page)).toContainText('C-004071')
  await expect(card(page).getByRole('alert')).toHaveCount(0)
  await page.route('**/records/*/invoice-customer', (route) => route.abort(), { times: 1 })
  await invoicesIn(page).getByRole('button', { name: 'Show' }).click()
  await expect(card(page).getByRole('alert')).toContainText('No answer came. Look again.')
  // somebody has taken the customers out of the base in the meantime
  await page.route('**/facts/things/*/records', (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'There is nothing here.' } } }), { times: 1 })
  await card(page).getByRole('button', { name: 'Ask again' }).first().click()
  await expect(card(page).getByRole('alert')).toContainText('The base has this no more')
  const signedIn = await owner.storageState()

  const phone = await open(browser, { storageState: signedIn, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce', locale: 'de-DE' })
  const small = await phone.newPage()
  await small.route('**/facts/things/*/records', async (route) => {
    const answer = await route.fetch()
    const body = await answer.json()
    const nothing = { columns: [], rows: [], hasMore: false }
    body.found[0].sources.push({ title: 'Debitoren mit Sonderkonditionen und Rahmenvertragsvereinbarungen der Niederlassung', connection: 'erp', state: 'not_connected', ...nothing }, { title: 'Ansprechpartner', connection: 'crm', state: 'none', ...nothing })
    body.closed.push({ title: 'Customer', connection: 'shop', state: 'away' }, { title: 'Customer', connection: 'archive', state: 'stopped' })
    await route.fulfill({ response: answer, json: body })
  })
  await small.route('**/records/*/invoice-customer', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), hasMore: true } })
  })
  await small.goto(address)
  await card(small).getByRole('button', { name: 'In den Systemen nachsehen' }).tap()
  for (const words of ['Sie haben Ihr eigenes Konto mit diesem System nicht verbunden', 'Kein Eintrag dazu, den Sie sehen dürfen.', 'Das System antwortet gerade nicht.', 'Jemand hat die Verbindung mit diesem System angehalten'])
    await expect(card(small)).toContainText(words)
  await invoicesIn(small).getByRole('button', { name: 'Anzeigen' }).tap()
  await expect(card(small)).toContainText(/Das sind die ersten \d+ Zeilen\. Im System gibt es mehr\./)
  await expect(card(small)).toContainText(/12\.500,00\sEUR|EUR\s12\.500,00/)
  await looksRight(small, 'records-phone-de')
  await phone.close()
  await owner.close()
})

test('who sees no customer hears of none, and without a customer of the map or without the part there is no card', async ({ bench, browser }) => {
  test.slow()
  const owner = await open(browser)
  const pageOf = await customersIn(bench, owner)
  const other = await open(browser)
  await bench.signInAs(other, 'Kim Care', { [AREA]: ['care'] })
  const page = await other.newPage()
  await page.goto(await pageOf(ONE))
  await card(page).getByRole('button', { name: 'Look in the systems' }).click()
  await expect(card(page)).toContainText('No system has an entry under this name that you may see.')
  await expect(card(page)).not.toContainText(/C-00|CRM \(|Invoices/)
  await other.close()

  for (const [area, isTaken] of [[AREA, false], ['papers-off', false]] as const) {
    if (area === 'papers-off') await bench.asWritten(area)
    const without = await customersIn(bench, owner, { area, isTaken })
    const own = await owner.newPage()
    await own.goto(await without(ONE))
    await expect(main(own)).toContainText(`What the documents say about Customer ${ONE}`)
    await expect(main(own)).toContainText(`${ONE} pays within 45 days.`)
    await own.waitForLoadState('networkidle')
    await expect(card(own)).toHaveCount(0)
    await own.close()
  }
  await owner.close()
})
