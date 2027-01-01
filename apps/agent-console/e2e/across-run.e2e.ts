/**
 * How an answer over several sources was made, for whoever looks after the agents (USE-7, #2471, docs/agents/console.md): on the page of a run of the made-up company Lumina Lamps, months later, for each role, in
 * both languages and on a phone; the runs found by it; and what of the company map stands on a connection.
 *
 * With ACROSS_PICTURES=<folder> it writes pictures of the card.
 */
import { join } from 'node:path'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { seen } from './support/opens-in.ts'
import { talking } from './support/talk.ts'

const QUESTION = 'How many orders do we have from customers with an open claim, by region?'
const DAY = 86_400_000
const main = (page: Page): Locator => page.getByRole('main')
const cards = (page: Page): Locator => main(page).locator('[data-across]')
const picture = async (page: Page, name: string, of?: Locator): Promise<void> => {
  if (process.env.ACROSS_PICTURES) await (of ?? page).screenshot({ path: join(process.env.ACROSS_PICTURES, `${name}.png`) })
}
async function looksRight(page: Page, name?: string): Promise<void> {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (name) await picture(page, `run-${name}-${colorScheme}`)
  }
}

const SECRET = 'C-104711'
interface Part { /** `x3`: asked only to count rows without a partner. */ id?: string; connection: string; title: string; tables: string[]; rows: number; ms: number; readBytes: number; times?: number; keys?: { count: number; from: string } | null; partly?: string[] }
const PARTS: Part[] = [
  { connection: 'support', title: 'Open claim', tables: ['claim'], rows: 1204, ms: 310, readBytes: 1_100_000 },
  { connection: 'crm', title: 'Customer', tables: ['account'], rows: 1188, ms: 190, readBytes: 400_000, keys: { count: 1204, from: 'p0' } },
  { connection: 'erp', title: 'Order', tables: ['order'], rows: 2640, ms: 820, readBytes: 4_200_000, keys: { count: 1188, from: 'p1' }, partly: ['order'], times: 3 },
]
const MAP = [
  { entry: 'thing/customer', title: 'Customer', from: '2026-10-12T09:41:00.000Z' }, { entry: 'number/turnover', title: 'Turnover', from: '2026-10-30T08:00:00.000Z' }, { entry: 'link/order-customer', title: 'The customer of an order', from: null },
]
const PARTNERS = [{
  kind: 'lost', of: { connection: 'erp', object: 'order', title: 'Order' }, partner: { connection: 'crm', object: 'account', title: 'Customer' }, link: 'order-customer', rows: 2640, without: 61, keys: 12, share: 2.31, level: 'beside', why: null,
}]
/** No number: too many of one link, one that nobody may count, and a source that was asked for this alone. */
const TOO_MANY = {
  parts: [...PARTS, { id: 'x3', connection: 'crm', title: 'Customer', tables: ['account'], rows: 5120, ms: 240, readBytes: 900_000 }] satisfies Part[],
  more: {
    rows: null, together: null, code: 'no_partner',
    partners: [
      { ...PARTNERS[0]!, without: 900, keys: 310, share: 34.1, level: 'no_number' },
      { ...PARTNERS[0]!, of: { connection: 'support', object: 'claim', title: 'Open claim' }, link: null, rows: null, without: null, keys: null, share: null, level: 'not_counted', why: 'rights' },
    ],
  },
}
/** The events of a run with one question over several sources. */
function eventsOf({ parts = PARTS, requestKey = 'ask/1', more = {}, isOver = true }: { parts?: Part[]; requestKey?: string; more?: object; isOver?: boolean } = {}): object[] {
  const asked = (part: Part, at: number): object => ({
    type: 'database.asked', v: 2, requestKey, connection: part.connection, system: 'postgresql', part: part.id ?? `p${at}`, sql: `select "no" from "${part.tables[0]}" where "customer_no" = $1`, values: [`'${SECRET}'`], tables: part.tables, links: [], numbers: [],
    person: 'person-1', today: '2026-11-02', limits: { rows: 1000, bytes: null }, ...(part.partly && { partly: part.partly }),
  })
  return [
    { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: {} },
    { type: 'action.asked', v: 1, requestKey, step: 'look', tool: { kind: 'read', id: 'ask-the-systems' }, agentId: 'sales-desk', forPerson: 'person-1', input: { query: `select 1 where no = '${SECRET}'` }, undoes: null },
    ...parts.flatMap((part, at) => Array.from({ length: part.times ?? 1 }, () => asked(part, at))),
    ...(isOver
      ? [
          {
            type: 'database.put_together', v: 3, requestKey, things: ['customer'], rows: 23, ms: 1450, together: { ms: 60, memoryBytes: 41_000_000 }, code: null, map: MAP, partners: PARTNERS,
            sources: parts.map(({ partly: _, times = 1, keys = null, id, ...part }, at) => ({ id: id ?? `p${at}`, ...part, bytes: Math.round(part.readBytes / 10), times, keys })), ...more,
          },
          { type: 'action.done', v: 1, requestKey, receipt: `r-${requestKey}`, output: { rows: [[SECRET]] }, allowedBy: [], saw: null },
          { type: 'run.finished', v: 1, result: 'done', output: { refundId: 'R-1' }, problem: null, costUsd: '0.01' },
        ]
      : []),
  ]
}
const recorded = (bench: Bench, events: object[], more: object = {}): Promise<{ id: string }> => bench.tell('run', { area: 'lamps-two', events, ...more })
async function opens(bench: Bench, context: BrowserContext, run: string, role = 'auditor', area = 'lamps-two'): Promise<Page> {
  await bench.signInAs(context, `Rita ${role}`, { [area]: [role] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
  return page
}

test('from an answer in a conversation to its run: who looks after the agent sees what each system was asked, and what the person has said stays theirs', async ({ bench, browser }) => {
  test.slow()
  const talk = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-GB' })
  const { page: said, get, conversation } = await talking(bench, talk, QUESTION, { area: 'lamps-one', roles: ['staff'] })
  await expect(main(said).getByText('Most of these orders come from').first()).toBeVisible()
  const { messages } = await get(`conversations/${conversation}/messages`)
  const run = messages.map((one: { run?: string | null }) => one.run).find(Boolean)
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
  await listen(context)
  const page = await opens(bench, context, run, 'auditor', 'lamps-one')
  const card = cards(page).first()
  await expect(card.getByRole('heading', { level: 2, name: 'How the answer was made' })).toBeVisible()
  for (const name of ['CRM', 'ERP', 'Support']) await expect(card.locator('[data-source]', { hasText: new RegExp(name, 'i') }).first().locator('[data-source-rows]')).toHaveText(/^\d/)
  await expect(card.locator('[data-source]').last()).toHaveText(/Here.*put together/)
  await expect(card).toContainText('The rows are not in the record, only how many there were.')
  // no row of any system stands on the page, whoever looks
  expect(await card.innerText()).not.toMatch(/C-\d{6}/)
  await looksRight(page, 'real')
  expect((await heardOn(page)).filter(({ text }) => text.includes('claim_letter'))).toEqual([])
  // nobody from another area finds it
  const other = await browser.newContext()
  const none = await opens(bench, other, run, 'auditor', 'lamps-two')
  await expect(cards(none)).toHaveCount(0)
  await none.goto(`${bench.address}/areas/lamps-one/runs/${run}`)
  await expect(cards(none)).toHaveCount(0)
  expect((await other.request.get(`${bench.address}/api/v1/areas/lamps-one/runs/${run}`)).status()).toBe(404)
  await Promise.all([talk.close(), context.close(), other.close()])
})

/** What an auditor wants to know of a number that an agent gave, and where the card says it. */
const QUESTIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ['which sources were asked', /1\s*Support[\s\S]*2\s*CRM[\s\S]*3\s*ERP/i],
  ['what each of them was asked for', /Open claim[\s\S]*Customer[\s\S]*Order/],
  ['how many rows each of them gave', /1,204[\s\S]*1,188[\s\S]*2,640/],
  ['how much each of them had to read', /1\.\d MB[\s\S]*4\.\d MB/],
  ['how long each of them took', /310 ms[\s\S]*190 ms[\s\S]*820 ms/],
  ['how the parts were put together, and by what', /put together[\s\S]*Customer/],
  ['which entries of the map it rests on, and which version of each', /Turnover \(number\): .*30 Oct 2026[\s\S]*The customer of an order \(link\)/],
  ['how old the map was', /company map of .*30 Oct/],
  ['what found no partner, and how many', /61 of 2,640 rows of “Order” have no partner in “Customer” \(2\.3%\)/],
  ['whose rows they are', /only the rows that person-1 may see/],
  ['what was asked several times', /asked 3 times/i],
  ['who asked, and with what', /ask-the-systems[\s\S]*sales-desk/],
]
test('a run of sixty days ago: twelve questions of an auditor, each with its answer on the page', async ({ bench, browser }) => {
  const { id } = await recorded(bench, eventsOf(), { at: new Date(Date.now() - 60 * DAY).toISOString(), isWrittenThen: true, caseKey: `OLD-${Date.now()}` })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'en-GB' })
  const page = await opens(bench, context, id)
  const card = cards(page)
  await expect(card).toHaveCount(1)
  await card.locator('[data-across-entries] > summary').focus()
  await page.keyboard.press('Enter')
  const text = (await card.innerText()).replace(/\u00a0|\u202f/g, ' ')
  const open = QUESTIONS.filter(([, says]) => !says.test(text)).map(([question]) => question)
  expect(open, text).toEqual([])
  await expect(card).toContainText(new Date(Date.now() - 60 * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }))
  // the statement comes with a press, and not before
  expect(text).not.toContain(SECRET)
  const erp = card.locator('[data-source]', { hasText: 'Order' }).first().getByRole('button', { name: /Statement/ })
  await erp.press('Enter')
  await expect(card.locator('[data-source-sql] pre')).toContainText('select "no" from "order"')
  await expect(card.locator('[data-source-sql]')).toContainText(SECRET)
  await expect(erp).toBeFocused()
  await looksRight(page, 'auditor')
  await context.close()
})

for (const role of ['builder', 'administrator']) {
  test(`a ${role} may not read data: everything is there but the values, in the page and in what the Runtime answers`, async ({ bench, browser }) => {
    const { id } = await recorded(bench, eventsOf(), { caseKey: `HIDDEN-${role}-${Date.now()}` })
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
    const answers: string[] = []
    context.on('response', (response) => { if (response.url().includes('/api/v1/')) void response.text().then((body) => answers.push(body), () => undefined) })
    const page = await opens(bench, context, id, role)
    const card = cards(page)
    await expect(card).toContainText('1,204')
    await expect(card).toContainText('61 of 2,640 rows')
    await expect(card.getByRole('button', { name: /Statement/ })).toHaveCount(0)
    await expect(card).toContainText('The statements are not here')
    await page.waitForLoadState('networkidle')
    expect(answers.length).toBeGreaterThan(3)
    for (const body of [...answers, await page.content()]) {
      expect(body).not.toContain(SECRET)
      expect(body).not.toContain('select \\"no\\"')
    }
    await looksRight(page)
    await context.close()
  })
}

test('in German, on a phone, a run that still goes on, one that was refused, and a connection that is not there any more', async ({ bench, browser }) => {
  for (const width of [390, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'de-DE', hasTouch: true, isMobile: true })
    const gone = [{ ...PARTS[0]!, connection: 'old-claims' }, ...PARTS.slice(1)]
    const { id } = await recorded(bench, eventsOf({ parts: gone }), { caseKey: `PHONE-${width}-${Date.now()}` })
    const page = await opens(bench, context, id)
    const card = cards(page)
    await expect(card.getByRole('heading', { name: 'So entstand die Antwort' })).toBeVisible()
    await expect(card).toContainText('old-claims')
    await expect(card).toContainText('61 von 2.640 Zeilen von „Order“ haben keinen Partner in „Customer“')
    await expect(card).not.toContainText('runs.across')
    await card.getByRole('button', { name: /Anweisung/ }).first().tap()
    await expect(card.locator('[data-source-sql] pre').first()).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await looksRight(page, `phone-${width}`)
    const going = await recorded(bench, eventsOf({ isOver: false }), { isOver: false, caseKey: `GOING-${width}-${Date.now()}` })
    await page.goto(`${bench.address}/areas/lamps-two/runs/${going.id}`)
    await expect(cards(page).locator('[data-across-end="going"]')).toBeVisible()
    await looksRight(page)
    const refused = await recorded(bench, eventsOf({ parts: [], more: { rows: null, together: null, code: 'too_expensive', partners: [] } }), { caseKey: `REFUSED-${width}-${Date.now()}` })
    await page.goto(`${bench.address}/areas/lamps-two/runs/${refused.id}`)
    await expect(cards(page).locator('[data-across-end="no_answer"]')).toContainText('keine Quelle wurde gefragt: Die Frage würde mehr lesen')
    await looksRight(page)
    const many = await recorded(bench, eventsOf(TOO_MANY), { caseKey: `MANY-${width}-${Date.now()}` })
    await page.goto(`${bench.address}/areas/lamps-two/runs/${many.id}`)
    await expect(cards(page).locator('[data-across-end="no_answer"]')).toContainText('Zu viele Zeilen haben keinen Partner')
    await expect(cards(page).locator('[data-across-partners] li')).toHaveText([/zu viele für eine Zahl 900 von 2\.640 .* Sie fragen nach 310, die es dort nicht gibt\./, /Niemand kann sagen, wie viele Zeilen von „Open claim“/])
    await expect(cards(page).locator('[data-source="x3"]')).toContainText('nur um die Zeilen ohne Partner zu zählen')
    await expect(cards(page).locator('[data-across-picture] [data-box="x3"]')).toHaveCount(0)
    await looksRight(page, `many-${width}`)
    await context.close()
  }
})

test('a question over a match: the two lists that were read only to compare them are told from what was asked, and the match stands among the entries', async ({ bench, browser }) => {
  const parts: Part[] = [
    ...PARTS,
    { id: 'm3', connection: 'support', title: 'Client', tables: ['client'], rows: 1604, ms: 410, readBytes: 900_000 },
    { id: 'm4', connection: 'crm', title: 'Customer', tables: ['account'], rows: 12_004, ms: 980, readBytes: 3_100_000 },
  ]
  const map = [...MAP, { entry: 'match/client-account', title: 'Clients of Support and customers of the CRM', from: '2026-11-01T10:00:00.000Z' }]
  const { id } = await recorded(bench, eventsOf({ parts, more: { map } }), { caseKey: `MATCH-${Date.now()}` })
  for (const [locale, width, { heading, compared, entry, together, statement }] of [
    ['en-GB', 1440, { heading: 'How the answer was made', compared: 'read as a whole only to compare it with another list', entry: 'Clients of Support and customers of the CRM (match): ', together: '“Clients of Support and customers of the CRM”', statement: /Statement/ }],
    ['de-DE', 390, { heading: 'So entstand die Antwort', compared: 'ganz gelesen, nur um sie mit einer anderen Liste zu vergleichen', entry: 'Clients of Support and customers of the CRM (Abgleich): ', together: '„Clients of Support and customers of the CRM“', statement: /Anweisung/ }],
  ] as const) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, locale, deviceScaleFactor: 2 })
    const page = await opens(bench, context, id)
    const card = cards(page)
    await expect(card.getByRole('heading', { level: 2, name: heading })).toBeVisible()
    // after what was asked, whatever order the sources answered in, and no box of the picture: no row of the answer comes from them
    expect(await card.locator('[data-source]').evaluateAll((all) => all.map((one) => one.getAttribute('data-source')))).toEqual(expect.arrayContaining(['p0', 'p1', 'p2', 'm3', 'm4']))
    for (const list of ['m3', 'm4']) {
      await expect(card.locator(`[data-source="${list}"]`)).toContainText(compared)
      await expect(card.locator(`[data-across-picture] [data-box="${list}"]`)).toHaveCount(0)
    }
    for (const part of ['p0', 'p1', 'p2']) await expect(card.locator(`[data-source="${part}"]`)).not.toContainText(compared)
    await expect(card.locator('[data-source]').last()).toContainText(together)
    await card.locator('[data-across-entries] > summary').press('Enter')
    await expect(card.locator('[data-across-entries]')).toContainText(entry)
    await expect(card).not.toContainText('runs.across')
    // what was read for the match can be looked at like the rest, by whoever may read data
    await card.locator('[data-source="m4"]').getByRole('button', { name: statement }).press('Enter')
    await expect(card.locator('[data-source-sql] pre')).toContainText('from "account"')
    await looksRight(page, `match-${width}`)
    await context.close()
  }
  // a builder sees that two lists were compared, and not with what
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
  const page = await opens(bench, context, id, 'builder')
  await expect(cards(page).locator('[data-source="m3"]')).toContainText('read as a whole only to compare it with another list')
  await expect(cards(page).getByRole('button', { name: /Statement/ })).toHaveCount(0)
  expect(await page.content()).not.toContain(SECRET)
  await context.close()
})

test('forty parts: the page is there within a second', { tag: '@speed' }, async ({ bench, browser }) => {
  test.slow()
  const parts = Array.from({ length: 40 }, (_, at): Part => ({ connection: ['crm', 'erp', 'support', 'shop'][at % 4]!, title: `Part ${at} of what is known`, tables: [`table-${at}`], rows: 100 + at, ms: 10 * at, readBytes: 100_000 * (at + 1), keys: at === 0 ? null : { count: 50, from: `p${at - 1}` } }))
  const { id } = await recorded(bench, eventsOf({ parts }), { caseKey: `FORTY-${Date.now()}` })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB' })
  const page = await opens(bench, context, id)
  await expect(cards(page).locator('[data-source]')).toHaveCount(41)
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = performance.now()
    await page.goto(`${bench.address}/areas/lamps-two/runs/${id}`, { waitUntil: 'commit' })
    await seen(cards(page).locator('[data-source]').nth(40))
    times.push(performance.now() - from)
  }
  const p95 = times.sort((a, b) => a - b)[18]!
  console.log(`[use-7] the page of a run with 40 parts: p50 ${Math.round(times[9]!)} ms, p95 ${Math.round(p95)} ms`)
  expect(p95).toBeLessThan(1000)
  await looksRight(page, 'forty')
  await context.close()
})

test('a slow line, a line that breaks, names of two hundred signs, twice as large, and with the keyboard alone', async ({ bench, browser }) => {
  test.slow()
  const long = `${'Überfällige Forderung '.repeat(8)}<b>עברית</b> 🧾`
  const { id } = await recorded(bench, eventsOf({ parts: [{ ...PARTS[0]!, title: long }, ...PARTS.slice(1)], more: { map: [{ ...MAP[0]!, title: long }, ...MAP.slice(1)] } }), { caseKey: `LONG-${Date.now()}` })
  // 1280 pixels with a zoom of 200 %
  const context = await browser.newContext({ viewport: { width: 640, height: 500 }, deviceScaleFactor: 2, locale: 'en-GB', reducedMotion: 'reduce' })
  let breaks = true
  await context.route(new RegExp(`/api/v1/areas/lamps-two/runs/${id}(?:/events)?(?:\\?.*)?$`), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await (breaks ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } }) : route.continue())
  })
  const page = await opens(bench, context, id)
  await expect(main(page).getByText('Loading…').first()).toBeVisible()
  const again = main(page).getByRole('button', { name: 'Try again' }).first()
  await expect(again).toBeVisible({ timeout: 20_000 })
  await expect(cards(page)).toHaveCount(0)
  // what the run did is asked for by itself, and can be asked for again by itself too
  breaks = false
  await again.press('Enter')
  await expect(main(page).getByRole('heading', { level: 1, name: /^LONG-/ })).toBeVisible({ timeout: 20_000 })
  await again.press('Enter')
  const card = cards(page)
  await expect(card).toContainText(long, { timeout: 20_000 })
  await expect(card.locator('b')).toHaveCount(0)
  await looksRight(page, 'long')
  // from the card on, the keyboard reaches each thing that can be pressed, in the order in which it stands there, and is seen on it
  await card.getByRole('link', { name: 'Show it in the record' }).focus()
  for (const name of ['Statement', 'Statement', 'Statement']) {
    await page.keyboard.press('Tab')
    await expect(page.locator(':focus-visible')).toContainText(name)
  }
  await page.keyboard.press('Space')
  await expect(card.locator('[data-source-sql] pre')).toHaveCount(1)
  await page.keyboard.press('Space')
  await expect(card.locator('[data-source-sql] pre')).toHaveCount(0)
  await context.close()
})

test('the runs with a question over several sources, those without an answer, and those in which much found no partner', async ({ bench, browser }) => {
  const key = (name: string): string => `${name}-${stamp}`
  const stamp = Date.now()
  await recorded(bench, eventsOf(), { caseKey: key('BESIDE') })
  await recorded(bench, eventsOf({ more: { partners: [] } }), { caseKey: key('FINE') })
  await recorded(bench, eventsOf({ parts: [], more: { rows: null, together: null, code: 'bad_query', partners: [] } }), { caseKey: key('REFUSED') })
  await recorded(bench, eventsOf(TOO_MANY), { caseKey: key('MANY') })
  await recorded(bench, [eventsOf()[0]!, eventsOf().at(-1)!], { caseKey: key('NONE') })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB' })
  await bench.signInAs(context, 'Olga', { 'lamps-two': ['operator'] })
  const page = await context.newPage()
  const rows = main(page).getByRole('region', { name: 'List of runs' }).getByRole('row')
  const names = async (): Promise<string[]> => (await rows.allInnerTexts()).flatMap((text) => new RegExp(`(\\w+)-${stamp}`).exec(text)?.[1] ?? []).sort()
  await page.goto(`${bench.address}/areas/lamps-two/runs`)
  await expect.poll(names).toEqual(['BESIDE', 'FINE', 'MANY', 'NONE', 'REFUSED'])
  const has = main(page).getByRole('combobox', { name: 'Runs with', exact: true })
  await main(page).getByRole('button', { name: 'Filter', exact: true }).click()
  await main(page).getByRole('group', { name: 'Which runs' }).getByRole('button', { name: 'Runs with', exact: true }).click()
  for (const [label, found] of [['Several sources', ['BESIDE', 'FINE', 'MANY', 'REFUSED']], ['Several sources, without an answer', ['MANY', 'REFUSED']], ['Much that found no partner', ['BESIDE', 'MANY']]] as const) {
    await has.selectOption({ label })
    await expect.poll(names, label).toEqual([...found])
  }
  await looksRight(page, 'found')
  // what was asked stands in the address, so a link and the way back lead to it
  await page.reload()
  await expect.poll(names).toEqual(['BESIDE', 'MANY'])
  // in an area without the part nobody is offered it
  await bench.asWritten('lamps-off')
  await bench.signInAs(context, 'Olga', { 'lamps-off': ['operator'] })
  await page.goto(`${bench.address}/areas/lamps-off/runs`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  if ((await has.count()) > 0) expect((await has.locator('option').allInnerTexts()).filter((one) => /Several sources|no partner/.test(one))).toEqual([])
  await context.close()
})

test('a thousand runs over several sources, and a connection on which a thousand entries of the map stand: each page is there within a second', { tag: '@speed' }, async ({ bench, browser }) => {
  test.setTimeout(240_000)
  const one = eventsOf({ parts: PARTS.slice(0, 1), more: { partners: [] } })
  for (let first = 0; first < 1000; first += 25) await Promise.all(Array.from({ length: 25 }, (_, at) => recorded(bench, one, { caseKey: `MANY-${first + at}` })))
  await bench.tell('runsCounted')
  await bench.tell('lamps', { area: 'lamps-one' })
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
  await bench.signInAs(context, 'Ada', { 'lamps-one': ['administrator'], 'lamps-two': ['administrator'] })
  const page = await context.newPage()
  // put together once: what the test itself needs for it each time is no time of the page
  const map = Array.from({ length: 1000 }, (_, at) => ({ kind: 'number', id: `number-${at}`, title: `Number ${at}`, package: 'Lamps', others: ['erp'], goesOn: false }))
  const uses = await (await page.request.get(`${bench.address}/api/v1/areas/lamps-one/connections/crm/uses`)).json()
  const body = JSON.stringify({ ...uses, map })
  await page.route(/connections\/crm\/uses/, async (route) => route.fulfill({ contentType: 'application/json', body }))
  for (const [name, path, there] of [
    ['a thousand runs', 'lamps-two/runs?has=sources', main(page).getByRole('region', { name: 'List of runs' }).getByText(/MANY-\d+/)],
    ['a thousand entries', 'lamps-one/connections/all/crm', main(page).locator('[data-on-the-map]').getByText('Number 9', { exact: true })],
  ] as const) {
    const times: number[] = []
    for (let i = 0; i < 21; i++) {
      const from = performance.now()
      await page.goto(`${bench.address}/areas/${path}`, { waitUntil: 'commit' })
      await seen(there.first())
      // the first time fills the cache of the browser
      if (i > 0) times.push(performance.now() - from)
    }
    times.sort((a, b) => a - b)
    console.log(`[use-7] ${name}: p50 ${Math.round(times[9]!)} ms, p95 ${Math.round(times[18]!)} ms`)
    expect(times[18], name).toBeLessThan(1000)
  }
  // the rest opens with a press, and can be searched with the browser then
  await main(page).getByText('990 more').click()
  await expect(main(page).getByText('Number 999', { exact: true })).toBeVisible()
  await looksRight(page)
  await context.close()
})

test('on the page of a connection: what of the company map stands on it, and what nobody can ask any more without it', async ({ bench, browser }) => {
  test.slow()
  for (const area of ['lamps-one', 'lamps-off']) await bench.tell('lamps', { area })
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: 'en-GB' })
  await bench.signInAs(context, 'Ada', { 'lamps-one': ['administrator'], 'lamps-off': ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/lamps-one/connections/all/crm`)
  const map = main(page).locator('[data-on-the-map]')
  await expect(map.getByRole('heading', { name: 'Of the company map' })).toBeVisible()
  await expect(map.locator('[data-map-list="goesOn"]')).toContainText(/Customer\s+Thing · also lies in .*erp/)
  await map.scrollIntoViewIfNeeded()
  await looksRight(page, 'connection')
  await page.getByLabel('Language', { exact: true }).selectOption('de')
  await expect(map.getByRole('heading', { name: 'Aus der Unternehmenskarte' })).toBeVisible()
  await page.setViewportSize({ width: 360, height: 800 })
  await looksRight(page)
  // where the part is off, the page is as it was
  await bench.asWritten('lamps-off')
  await page.goto(`${bench.address}/areas/lamps-off/connections/all/crm`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'crm' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(map).toHaveCount(0)
  await context.close()
})
