/**
 * "Questions in plain language" to a database, below its connection (KNW-6): what the tables mean, a look at what is there with a first description, a question,
 * and a file of JSON. The database is a real PostgreSQL. What the Runtime says about a MongoDB is made up here (`made-up.ts`): `mongodb.container.ts` of
 * apps/agent-runtime asks a real one for the same.
 */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import type { Answer } from '../src/api/client.ts'
import { CUSTOMER, DATABASE, DRAFTED, LOOKED, ORDER, ORDER_LINE } from '../src/asking/__tests__/made-up.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const AREA = 'figures-six'
const main = (page: Page): Locator => page.getByRole('main')
const there = (page: Page): Locator => page.locator('[data-look]')
const asking = (page: Page): Locator => page.locator('[data-ask]')
const json = (page: Page): Locator => page.locator('[data-json]')
const described = (page: Page): Locator => page.locator('[data-described]')
const button = (where: Locator, name: string): Locator => where.getByRole('button', { name, exact: true })
const writing = (page: Page): Locator => main(page).getByRole('textbox', { name: /^(Write to|An .* schreiben)/ })
const card = (page: Page): Locator => main(page).getByRole('group', { name: 'What the tables say' })

interface Options {
  roles?: string[]
  query?: string
  /** What the Runtime says in place of a real one, by the last part of the address. */
  says?: { questions?: Answer<'connections.questions'>; table?: (place: string) => Answer<'connections.questions.table'>; look?: Answer<'connections.questions.look'>; draft?: Answer<'connections.questions.draft'> }
}
async function open(bench: Bench, context: BrowserContext, { roles = ['administrator', 'finance-lead'], query = '', says = {} }: Options = {}): Promise<Page> {
  await bench.tell('figures', { area: AREA })
  await bench.signInAs(context, 'Adam Admin', { [AREA]: roles })
  const page = await context.newPage()
  await page.route(/\/connections\/warehouse\/questions(\/\w+)?(\?|$)/, (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const answer = pathname.endsWith('/questions') ? says.questions : pathname.endsWith('/table') ? says.table?.(searchParams.get('place')!) : pathname.endsWith('/look') ? says.look : says.draft
    return answer === undefined || !pathname.includes('/api/') ? route.fallback() : route.fulfill({ json: answer })
  })
  await page.goto(`${bench.address}/areas/${AREA}/connections/all/warehouse/questions${query}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Questions in plain language|Fragen in einfachen Worten/)
  return page
}
/** As if the connection led to a MongoDB. */
const DOCUMENTS: NonNullable<Options['says']> = {
  questions: DATABASE, look: { seen: LOOKED, problem: null }, draft: { seen: DRAFTED, problem: null },
  table: (place) => ({ tables: place === 'shop.customers' ? [CUSTOMER] : [ORDER, ORDER_LINE] }),
}
const rowsOf = async (where: Locator): Promise<string[]> => (await where.getByRole('row').allInnerTexts()).map((row) => row.replace(/\s+/g, ' ').trim())
async function saved(page: Page, press: () => Promise<void>): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), press()])
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') }
}

test('from the connection to its questions: what each table means, who sees which rows, and the numbers with one meaning', async ({ bench, context }) => {
  await bench.tell('figures', { area: AREA })
  await bench.signInAs(context, 'Adam Admin', { [AREA]: ['administrator', 'finance-lead'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/connections/all/warehouse`)
  await main(page).getByRole('region', { name: 'Questions in plain language' }).getByRole('link', { name: 'Open the page' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Questions in plain language')

  const tables = main(page).getByRole('list', { name: 'Tables', exact: true })
  await tables.getByRole('link', { name: 'trade.orders' }).click()
  await expect(page).toHaveURL(/\?table=trade\.orders$/)
  await expect(described(page).getByRole('heading', { name: 'trade.orders' })).toBeVisible()
  await expect(described(page)).toContainText(/Described in Figures of the company 1\.0\.\d/)
  await expect(described(page)).toContainText('People also say:')
  const rows = await rowsOf(described(page).getByRole('table'))
  expect(rows[0]).toBe('Field In words Note')
  expect(rows).toContainEqual(expect.stringMatching(/^\w+ amount Net amount, EUR/))
  expect(rows).toContainEqual(expect.stringMatching(/^\w+ text Sales person .*personal never asked$/))
  const who = described(page).locator('[data-who-sees]')
  await expect(who).toContainText('sales-de: rows with region == "DE"')
  await expect(who).toContainText('sales_person == the email address of the person')
  await expect(who).toContainText('finance-lead: every row')
  await expect(described(page)).toContainText('Turnover, EUR: sum(net_amount) · state != "cancelled"')
  await expect(described(page)).toContainText('A day begins by the clock of Europe/Berlin.')
  await looksRight(page)

  // what is open stands in the address
  await page.reload()
  await expect(tables.getByRole('link', { name: 'trade.orders' })).toHaveAttribute('aria-current', 'true')
  await tables.getByRole('link', { name: 'trade.customers' }).click()
  await expect(described(page).getByRole('heading', { name: 'trade.customers' })).toBeVisible()
  await page.goBack()
  await expect(described(page).getByRole('heading', { name: 'trade.orders' })).toBeVisible()
  await main(page).getByRole('link', { name: /Connections · warehouse/ }).click()
  await expect(page).toHaveURL(/\/connections\/all\/warehouse$/)
})

test('an administrator looks what is there, repairs the words of a draft, and takes the file along', async ({ bench, context }) => {
  await listen(context)
  const page = await open(bench, context)
  await expect(there(page)).toContainText('asks no model, and keeps nothing')
  await button(there(page), 'Look now').click()
  await expect(there(page).getByRole('checkbox', { name: /^trade\.orders · \d+ rows\s*described$/ })).toBeVisible()
  await expect.poll(async () => (await heardOn(page)).some(({ text }) => /^There are \d+\.$/.test(text))).toBe(true)
  await expect(button(there(page), 'Make a draft')).toBeDisabled()
  await there(page).getByRole('checkbox', { name: /^trade\.order_lines/ }).check()
  await button(there(page), 'Make a draft').click()

  const draft = there(page).locator('[data-drafted="trade.order_lines"]')
  await expect(draft).toContainText('Draft')
  await expect(there(page)).toContainText('No agent uses this draft')
  await button(draft, 'Change the words').click()
  await draft.getByRole('textbox', { name: 'trade.order_lines in words' }).fill('Lines of orders')
  const field = draft.getByRole('textbox', { name: / in words$/ }).nth(2)
  const name = (await field.getAttribute('aria-label'))!.replace(/ in words$/, '')
  await field.fill('  The words of a person ')
  await draft.getByRole('textbox', { name: `What ${name} means` }).fill('What it is good for.\nOn two lines.')
  await looksRight(page)
  await button(draft, 'Done with the words').click()
  await expect(draft).toContainText('What it is good for.')

  // the first press says what would be lost
  await button(there(page), 'Choose others').click()
  await expect(there(page)).toContainText('The words that you have written stand in no file yet.')
  const file = await saved(page, () => button(there(page), 'Save as a file').click())
  expect(file.name).toBe('map-warehouse.json')
  const [entry] = (JSON.parse(file.text) as { entries: Array<{ writtenBy: unknown; content: { title: string; fields: Record<string, { title?: string; description?: string }> } }> }).entries
  expect(entry).toMatchObject({ writtenBy: { kind: 'program', name: 'from-sql' }, content: { title: 'Lines of orders' } })
  expect(Object.values(entry!.content.fields)).toContainEqual(expect.objectContaining({ title: 'The words of a person', description: 'What it is good for.\nOn two lines.' }))
  // and now nothing is lost
  await button(there(page), 'Choose others').click()
  await expect(there(page).getByRole('group', { name: 'Which tables shall be described?' })).toBeVisible()
})

test('a collection of documents: its lists as tables of their own, and what a draft has noticed in 1,000 of them', async ({ bench, context }) => {
  const page = await open(bench, context, { says: DOCUMENTS, query: '?table=shop.orders' })
  await expect(main(page).getByRole('list', { name: 'Collections' }).getByRole('link')).toHaveText(['shop.customers Customers', 'shop.orders Orders'])
  await expect(described(page).getByRole('table')).toBeVisible()
  expect(await rowsOf(described(page).getByRole('table'))).toEqual([
    'Field In words Note', 'no text Order number', 'customer.name text Customer personal never asked', 'shippedAt day and time Shipped on Empty while the goods are still here.', 'total amount Net amount, EUR',
    'lines[] list Order lines The products of an order, one row for each of them.', 'lines[].sku text Article', 'lines[].qty whole number Pieces',
  ])
  // the list has other rules than the documents, so both stand there
  await expect(described(page).locator('[data-who-sees]')).toContainText('shop.orders.lines[]')

  await button(there(page), 'Look now').click()
  await expect(there(page).getByRole('listitem')).toHaveText([/^customers · 12 documentsdescribed$/, /^orders · 3,000 documents · with the list lines\[\]described$/, /^returns · 1,204 documents · with the list lines\[\]$/, /^wagescannot be read$/])
  await expect(there(page).getByRole('checkbox', { name: /^wages/ })).toBeDisabled()
  await there(page).getByRole('checkbox', { name: /^returns/ }).check()
  const asked = page.waitForRequest(/\/questions\/drafts$/)
  await button(there(page), 'Make a draft').click()
  // the list goes along with its collection
  expect((await asked).postDataJSON()).toEqual({ tables: [{ schema: 'shop', name: 'returns' }, { schema: 'shop', name: 'returns.lines[]' }] })
  const draft = there(page).locator('[data-drafted]')
  await expect(draft).toHaveCount(1)
  await expect(draft.getByRole('heading', { name: 'returns' })).toBeVisible()
  await expect(draft).toContainText('Draft out of 1,000 documents')
  const rows = await rowsOf(draft.getByRole('table'))
  expect(rows).toContain('total amount No words yet text in 12')
  expect(rows).toContain('arrived day and time No words yet missing in 204')
  expect(rows).toContain('lines[].count whole number No words yet')
  await draft.getByText('2 points are open').click()
  await expect(draft).toContainText('By which clock does a day begin')
  await looksRight(page)

  // a field that stands in the collection and in its list has its words in both
  await button(draft, 'Change the words').click()
  await draft.getByRole('textbox', { name: 'total in words' }).fill('Net amount')
  const { text } = await saved(page, () => button(there(page), 'Save as a file').click())
  const objects = (JSON.parse(text) as { entries: Array<{ kind: string; content: { fields: Record<string, { title?: string }> } }> }).entries.filter(({ kind }) => kind === 'object')
  expect(objects.map(({ content }) => content.fields.total!.title)).toEqual(['Net amount', 'Net amount'])
})

test('a question: the answer with how it was asked beside what the tables mean, one more question, and what was not right', async ({ bench, context }) => {
  const page = await open(bench, context, { query: '?table=trade.orders' })
  await writing(page).fill('Turnover by country, please')
  await writing(page).press('Enter')
  await expect(card(page)).toHaveCount(1)
  await expect(page).toHaveURL(/table=trade\.orders&talk=/)
  await expect(asking(page)).toContainText('This is what the tables say')
  await card(page).getByText('How this was asked').click()
  await expect(card(page).locator('pre')).toContainText('from "trade"."orders" t0')
  await looksRight(page)

  // the same conversation after a reload, and it goes on
  await page.reload()
  await expect(card(page)).toHaveCount(1)
  await writing(page).fill('Which are the last orders?')
  await writing(page).press('Enter')
  await expect(asking(page).getByRole('list', { name: 'Messages' }).getByText('Which are the last orders?')).toBeVisible()
  await expect(asking(page).getByRole('list', { name: 'Messages' }).locator('> li')).toHaveCount(4)

  await button(asking(page), 'This answer is not good').first().click()
  await asking(page).getByRole('group', { name: 'What was wrong?' }).getByRole('button', { name: 'The rows' }).click()
  await asking(page).getByLabel('What should it have said?').fill('Without the cancelled ones')
  await page.keyboard.press('Enter')
  const talk = new URL(page.url()).searchParams.get('talk')!
  const get = async (path: string): Promise<any> => (await context.request.get(`${bench.address}/api/v1/areas/${AREA}/${path}`)).json()
  const { run } = (await get(`conversations/${talk}/messages`)).messages[1]
  await expect.poll(async () => (await get(`runs/${run}/quality`)).marks).toMatchObject([{ good: false, wrong: 'rows', why: 'Without the cancelled ones' }])
  await asking(page).getByRole('link', { name: 'Whole conversation' }).click()
  await expect(page).toHaveURL(/\/conversations\/[\w-]+$/)
  await page.goBack()
  await button(asking(page), 'New question').click()
  await expect(asking(page).getByRole('heading', { name: 'Ask a question' })).toBeVisible()
  await expect(writing(page)).toHaveValue('')
  await expect(page).toHaveURL(/\?table=trade\.orders$/)
})

const RETURNS = JSON.stringify([
  { no: 'R-1', customer: { name: 'Muster GmbH' }, total: 120.5, lines: [{ sku: 'S-1', pieces: 2 }, { sku: 'S-2', pieces: 1 }], notes: [{ text: 'secret' }] },
  { no: 'R-2', customer: { name: 'Beispiel <b>AG</b>' }, total: 7, lines: [{ sku: 'S-1', pieces: 5 }], notes: [] },
])
const choose = (page: Page, name: string, text: string | Buffer): Promise<void> => page.locator('[data-json-chooser]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) })

test('a file of JSON becomes tables before anybody gets it: a list that nobody needs stays out, and a question goes over the others', async ({ bench, context, browserName }) => {
  const page = await open(bench, context)
  let gone = ''
  page.on('request', (request) => (gone += request.postDataBuffer()?.toString('utf8') ?? ''))
  await choose(page, 'returns.json', RETURNS)
  await expect(json(page).getByRole('checkbox')).toHaveCount(3)
  await expect(json(page).getByRole('checkbox', { name: 'returns · 2 rows' })).toBeDisabled()
  const first = json(page).getByRole('region', { name: 'First rows of returns', exact: true })
  await expect(first.getByRole('columnheader')).toHaveText(['no', 'customer.name', 'total'])
  await expect(first.getByRole('cell', { name: 'Beispiel <b>AG</b>' })).toBeVisible()
  await json(page).getByRole('checkbox', { name: 'returns, notes · one row' }).uncheck()
  await looksRight(page)

  await button(json(page), 'Ask about it').click()
  await expect(asking(page)).toContainText('returns.json')
  await writing(page).fill('Ask my file: select r.no, sum(l.pieces) as pieces from returns r join returns_lines l on l.no = r.no group by r.no order by r.no')
  await button(asking(page), 'Send').click()
  await expect(card(page)).toHaveCount(1)
  // what was left out has never left this computer. WebKit does not say what a request with a file holds, so the Runtime is asked what came
  const [file] = /file-[0-9a-f-]{36}/.exec(gone)!
  const came = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/files/${file}/content`)
  for (const text of [(await came.body()).toString('utf8'), ...(browserName === 'webkit' ? [] : [gone])]) {
    expect(text).toContain('Muster GmbH')
    expect(text).not.toContain('secret')
  }
  await expect(card(page)).toContainText(/R-1[\s\S]*3[\s\S]*R-2[\s\S]*5/)
})

test('a file that is no table says what is wrong with it, and nothing of it goes away', async ({ bench, context }) => {
  const page = await open(bench, context)
  let sent = 0
  page.on('request', (request) => { if (request.method() !== 'GET') sent += 1 })
  const alert = json(page).locator('[role=alert]')
  for (const [name, text, says] of [
    ['orders.csv', 'a;b', 'orders.csv is no file of JSON. Choose one that ends in .json, .jsonl or .ndjson.'],
    ['empty.json', '', 'empty.json is empty.'],
    ['broken.json', '[{"a": 1},\n {"b": }]', /^Line 2 is no complete JSON: character \d+ of it does not fit\. Repair it, and choose the file again\.$/],
    ['one.json', '"R-1"', 'There is no table in it. It needs a list of objects, or one object on each line.'],
    ['deep.json', '['.repeat(500), /^Line 1 has more than \d+ levels inside of each other\. Nobody can ask such a file\.$/],
    ['large.json', Buffer.alloc(20_000_001, ' '), /^large\.json is larger than 20\.0 MB\. Split it, or connect the database that it comes from\.$/],
  ] as const) {
    await choose(page, name, text as string)
    await expect(alert).toHaveText(says)
  }
  // the same file, repaired
  await choose(page, 'broken.json', '[{"a": 1},\n {"b": 2}]')
  await expect(alert).toHaveText('')
  await expect(json(page).getByRole('checkbox', { name: 'broken · 2 rows' })).toBeVisible()
  expect(sent).toBe(0)
  await expectAccessible(page)
})

test('who may do what: without a role for the agent nobody asks, and only an administrator looks into the database', async ({ bench, browser }) => {
  const says = async (roles: string[]) => {
    const context = await browser.newContext({ locale: 'en-GB' })
    const page = await open(bench, context, { roles })
    await expect(described(page)).toBeVisible()
    await expect(asking(page)).not.toHaveText('')
    await expect(asking(page).getByText(/^One moment/)).toHaveCount(0)
    const found = { looks: await there(page).count(), asks: await writing(page).count(), words: await asking(page).innerText() }
    const refused = await context.request.post(`${bench.address}/api/v1/areas/${AREA}/connections/warehouse/questions/look`, { data: {}, headers: { origin: new URL(bench.address).origin } })
    await context.close()
    return { ...found, look: refused.status() }
  }
  expect(await says(['administrator'])).toMatchObject({ looks: 1, asks: 0, look: 200, words: expect.stringContaining('You may not talk to an agent that answers questions about this database') })
  expect(await says(['builder', 'finance-lead'])).toMatchObject({ looks: 0, asks: 1, look: 403 })
})

test('when it goes wrong: the answer is lost, the database is away, somebody else is looking, and the sign-in ends', async ({ bench, context }) => {
  const page = await open(bench, context)
  const LOOK = /\/questions\/(look|drafts)$/
  const alert = there(page).locator('[role=alert]').first()
  await settled(page)
  await page.route(LOOK, (route) => route.abort(), { times: 1 })
  await button(there(page), 'Look now').press('Enter')
  await expect(alert).toHaveText('No answer came. Nothing was changed, so press the button once more.')
  await expect(button(there(page), 'Look now')).toBeFocused()
  await page.route(LOOK, (route) => route.fulfill({ json: { seen: null, problem: { message: 'The server of the database does not answer.' } } }), { times: 1 })
  await button(there(page), 'Look now').click()
  await expect(alert).toContainText('The database gave no answer')
  await expect(alert).toContainText('The server of the database does not answer.')
  await page.route(LOOK, (route) => route.fulfill({ status: 409, json: { error: { code: 'conflict', reason: 'busy', message: 'Busy.', requestId: 'r-1' } } }), { times: 1 })
  await button(there(page), 'Look now').click()
  await expect(alert).toHaveText('Somebody is looking at this database at the moment. Try it again in a minute.')

  // however often somebody presses while it takes long, the database is asked once
  let asked = 0
  await page.route(LOOK, async (route) => {
    asked += 1
    await new Promise((done) => setTimeout(done, 1_200))
    return route.fallback()
  })
  await button(there(page), 'Look now').click()
  await expect(there(page)).toContainText('The database is being asked. This can take a minute.')
  await button(there(page), 'Look now').click({ force: true }).catch(() => undefined)
  await expect(there(page).getByRole('checkbox').first()).toBeVisible()
  expect(asked).toBe(1)
  await expect(alert).toHaveText('')
  await page.unroute(LOOK)

  await there(page).getByRole('checkbox', { name: /^trade\.orders/ }).check()
  const signIn = await signInEnds(page)
  await button(there(page), 'Make a draft').click()
  const dialog = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(dialog).toBeVisible()
  await signIn()
  await expect(dialog).toBeHidden({ timeout: 40_000 })
  // what was chosen is still there
  await expect(there(page).getByRole('checkbox', { name: /^trade\.orders/ })).toBeChecked()
  await button(there(page), 'Make a draft').click()
  await expect(there(page).locator('[data-drafted="trade.orders"]')).toBeVisible()
})

test('some were left out, and the database went away in the middle: the draft says both, and shows what it has', async ({ bench, context }) => {
  const draft = { seen: { ...DRAFTED, leftOut: [{ place: 'shop.system.views', why: 'technical', message: null }, { place: 'shop.odd', why: 'something_new', message: null }, { place: 'shop.big', why: 'too_slow', message: 'It took longer than 30 seconds.' }], missed: ['shop.wages', 'shop.bills'], broke: 'The connection was closed.' }, problem: null }
  const page = await open(bench, context, { says: { ...DOCUMENTS, draft } })
  await button(there(page), 'Look now').click()
  await there(page).getByRole('checkbox', { name: /^returns/ }).check()
  await button(there(page), 'Make a draft').click()
  await expect(there(page)).toContainText('The database stopped answering, so nobody got to these: shop.wages, shop.bills')
  await expect(there(page)).toContainText('shop.system.views: a program keeps it for itself')
  await expect(there(page)).toContainText('shop.odd: the database gave no answer for it')
  await expect(there(page)).toContainText('shop.big: It took longer than 30 seconds.')
  await expect(there(page).locator('[data-drafted]')).toHaveCount(1)
})

test('a database that nobody has described, one with fixed reads only, and one that has nothing', async ({ bench, browser }) => {
  const at = async (questions: Partial<Answer<'connections.questions'>>, more: Options = {}): Promise<Page> => open(bench, await browser.newContext({ locale: 'en-GB' }), { ...more, says: { ...DOCUMENTS, ...more.says, questions: { ...DATABASE, tables: [], agents: [], ...questions } } })
  const none = await at({}, { says: { look: { seen: { ...LOOKED, tables: [], warnings: ['It may insert documents.'] }, problem: null } } })
  await expect(main(none)).toContainText('Nobody has described a collection of this database yet')
  await expect(asking(none)).toContainText('No agent answers questions about this database yet')
  await button(there(none), 'Look now').click()
  await expect(there(none)).toContainText('The account of this connection sees no collection there.')
  await expect(there(none)).toContainText('The account of this connection may do too much')
  await expect(button(there(none), 'Make a draft')).toHaveCount(0)
  await looksRight(none)
  // an agent that only takes files of people says nothing about this database, and answers about a file all the same
  const files = await at({ agents: [{ ...DATABASE.agents[0]!, tables: [] }] })
  await expect(asking(files)).toContainText('No agent answers questions about this database yet')
  await expect(writing(files)).toHaveCount(0)
  await choose(files, 'returns.json', RETURNS)
  await button(json(files), 'Ask about it').click()
  await expect(writing(files)).toBeVisible()
  await expect(asking(files)).toContainText('returns.json')
  await expect(asking(files).getByRole('list', { name: 'Questions to begin with' })).toHaveCount(0)
  const fixed = await at({ system: 'dynamodb', title: 'DynamoDB', whyNot: 'only_fixed_reads' })
  await expect(main(fixed)).toContainText('This database is read with fixed reads only')
  await expect(main(fixed)).toContainText('DynamoDB finds rows by their key')
  await expect(there(fixed)).toHaveCount(0)
  await expect(asking(fixed)).toHaveCount(0)
  await looksRight(fixed)
})

test('1,000 collections, and a table with 200 fields: found by a word, at most 50 at once, and the page stays quick', { tag: '@speed' }, async ({ bench, context }) => {
  const names = Array.from({ length: 1_000 }, (_, no) => `c${String(no).padStart(4, '0')}`)
  const wide = { ...ORDER, fields: 200, described: Array.from({ length: 200 }, (_, no) => ({ ...ORDER.described[0]!, name: `f${no}`, column: `address.f${no}`, title: `Field ${no}` })) }
  const page = await open(bench, context, {
    says: {
      questions: { ...DATABASE, tables: names.map((id) => ({ package: 'figures', id, title: `Words of ${id}`, place: `shop.${id}`, fields: 200, whyNot: null })) },
      table: (place) => ({ tables: [{ ...wide, place }] }),
      look: { seen: { ...LOOKED, more: 24, tables: names.map((name) => ({ schema: 'shop', name, kind: 'table', columns: 5, rows: 1, readable: true })) }, problem: null },
    },
  })
  const chips = main(page).getByRole('list', { name: 'Collections' })
  await expect(chips.getByRole('link')).toHaveCount(50)
  await expect(described(page).getByRole('row')).toHaveCount(201)
  const find = main(page).getByRole('searchbox', { name: 'Find a collection' }).first()
  const began = Date.now()
  await find.fill('words of c0777')
  await expect(chips.getByRole('link')).toHaveText(['shop.c0777 Words of c0777'])
  expect(Date.now() - began).toBeLessThan(1_000)
  await chips.getByRole('link').click()
  await expect(described(page).getByRole('heading', { name: 'shop.c0777' })).toBeVisible()

  await button(there(page), 'Look now').click()
  await expect(there(page).getByRole('checkbox')).toHaveCount(50)
  await expect(there(page)).toContainText('24 more are not shown here.')
  await there(page).getByRole('button', { name: 'Show more, 950 are left' }).click()
  await expect(there(page).getByRole('checkbox')).toHaveCount(100)
  for (const box of (await there(page).getByRole('checkbox').all()).slice(0, 51)) await box.check()
  await expect(there(page).getByRole('alert').last()).toHaveText('At most 50 at once, and lists in documents count too. Now there are 51.')
  await expect(button(there(page), 'Make a draft')).toBeDisabled()
  await there(page).getByRole('checkbox').first().uncheck()
  await expect(button(there(page), 'Make a draft')).toBeEnabled()
})

test('in German, and on a phone where the place to ask is one press away', async ({ bench, browser }) => {
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true })
  const page = await open(bench, context, { says: DOCUMENTS })
  await expect(main(page)).toContainText('Was die Sammlungen bedeuten')
  await expect(writing(page)).toBeVisible()
  await main(page).getByRole('button', { name: 'Eine Frage stellen' }).click()
  await expect(writing(page)).toBeFocused()
  await expect(writing(page)).toBeInViewport()
  await button(there(page), 'Jetzt nachsehen').click()
  await there(page).getByRole('checkbox', { name: /^returns/ }).check()
  await button(there(page), 'Entwurf machen').click()
  await expect(there(page)).toContainText('Entwurf aus 1.000 Dokumenten')
  await expect(there(page)).toContainText('fehlt in 204')
  await button(there(page), 'Worte ändern').click()
  await looksRight(page)
  await context.close()
})
