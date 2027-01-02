/**
 * The page of the company map (CMP-4, docs/cloud/company-map-entries.md) on every screen: a phone by touch, light and dark, texts that are 40 % longer, the keyboard alone, and a map of 1,000 entries.
 * Each place of the page is opened: the list, an entry of each kind, the form of each kind, the choice of a kind, and several entries at once.
 */
import type { Page } from '@playwright/test'
import { COMPANY_MAP_KINDS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { card, entriesPath, openEntries, row, sendDrafts } from './support/company-map.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { hasLoaded, layoutProblems, withLongerTexts } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { en } from './support/session-checks.ts'
import { asOwner } from './support/workspace.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await setCompanyMap(page, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

const source = { kind: 'person', ref: 'Olivia' }
const LONG = 'Auftragsbestätigungsübermittlungsverfahren'
/** One entry of each kind, with what makes a page wide: long names, long words without a gap, a formula, conditions, cases. */
const EACH: ReadonlyArray<{ kind: (typeof COMPANY_MAP_KINDS)[number]; content: Record<string, unknown> }> = [
  { kind: 'object', content: { id: 'order', title: `Order of a customer, ${LONG}`, description: 'What somebody bought in our shop.', table: 'a_schema_with_a_long_name.orders_of_all_customers_of_the_shop', key: ['id'], source,
    fields: { id: { type: 'string', title: 'Number' }, customer_id: { type: 'string', title: 'Customer' }, state: { type: 'string', title: 'State', enum: ['paid', 'refunded', 'open'], agents_may: ['show', 'group'] }, total: { type: 'string', format: 'decimal', title: 'Total', agents_may: ['show', 'add_up'] }, ordered_at: { type: 'string', format: 'date-time', title: 'Ordered', agents_may: ['show', 'group'] } } } },
  { kind: 'object', content: { id: 'customer', title: 'Customer', description: 'Somebody who bought something.', table: 'shop.customers', key: ['id'], source, fields: { id: { type: 'string', title: 'Number' }, email: { type: 'string', title: 'Email' } } } },
  { kind: 'thing', content: { id: 'client', title: 'Client', description: 'A person or a company that buys from us.', in: [{ object: 'customer', key: 'email' }], source } },
  { kind: 'link', content: { id: 'placed-by', title: 'Who placed an order', from: { object: 'order', by: ['customer_id'] }, to: { object: 'customer', by: ['id'] }, many: 'from', source } },
  { kind: 'number', content: { id: 'turnover', title: 'Turnover', description: 'The totals of all orders that were paid.', object: 'order', formula: 'sum(total)', where: { state: 'paid' }, unit: 'EUR', day: 'ordered_at', source } },
  { kind: 'word', content: { id: 'takings', title: 'Takings', description: `What the shop says for the turnover. ${LONG.repeat(3)}`, stands_for: { number: 'turnover' }, source } },
  { kind: 'rule', content: { id: 'free-delivery', title: 'Free delivery', description: 'Who gets a delivery for nothing.', source,
    input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal', title: 'Amount of the order' } }, required: ['amount'] }, output: { type: 'object', properties: { free: { type: 'boolean', title: 'Delivery is free' } }, required: ['free'] },
    rows: [{ id: 'large', when: { amount: { at_least: '1000' } }, then: { free: true } }], otherwise: { free: false } } },
  { kind: 'read', content: { id: 'look-up-a-refund', title: 'Look up a refund', description: 'What the shop knows about a refund.', source, input: { type: 'object', properties: { refund: { type: 'string', title: 'Number of the refund' } }, required: ['refund'] } } },
  { kind: 'action', content: { id: 'pay-a-refund', title: 'Pay a refund', description: 'The money goes back to the customer.', source, effect: 'final', input: { type: 'object', properties: { refund: { type: 'string', title: 'Number of the refund' } }, required: ['refund'] } } },
  { kind: 'example', content: { id: 'turnover-of-a-year', title: 'Turnover of a year', question: 'What was the turnover last year?', query: `SELECT turnover FROM "order" WHERE ordered_at >= '2026-01-01' AND ordered_at < '2027-01-01' AND state = 'paid'`, source } },
]
const send = async (org: TestOrg, entries: ReadonlyArray<{ kind: string; content: Record<string, unknown>; area?: string }>) => {
  // each of them comes from a place of its own: what comes from the same place later is the same entry with other words
  const found = entries.map(({ kind, content, ...one }) => ({ ...one, kind, content: { ...content, source: { ...source, place: `${kind} ${String(content.id)}` } } }))
  const { added } = await asOwner(org, (client) => client.call('companyMap.drafts', { params: { orgId: org.id }, body: { from: 'e2e', owner: 'role:sales-head', entries: found as never } }))
  expect(added).toBe(entries.length)
}
const keyOf = ({ kind, content }: (typeof EACH)[number]) => `${kind}/${String(content.id)}`
const SHOWN: ReadonlyArray<readonly [string, string]> = [
  ['', '[data-company-entries][data-ready]'],
  ...EACH.map((one) => [`entry=${keyOf(one)}`, `[data-entry-card]`] as const),
  ['page=new', '[data-make]'],
  ...COMPANY_MAP_KINDS.map((kind) => [`page=new&make=${kind}`, `[data-new-entry="${kind}"]`] as const),
]
async function show(page: Page, org: TestOrg, query: string, stands: string): Promise<void> {
  await page.goto(entriesPath(org, query))
  await expect(page.locator(stands).first()).toBeVisible({ timeout: 60_000 })
  await hasLoaded(page)
}

/** The next part of what scrolls. False: that was the end. */
const further = (page: Page): Promise<boolean> => page.evaluate(() => {
  const inside = [...document.querySelectorAll<HTMLElement>('[data-company-map] *')].find((one) => one.scrollHeight > one.clientHeight + 4 && one.clientHeight > 200 && /auto|scroll/.test(getComputedStyle(one).overflowY))
  const before = inside?.scrollTop ?? 0
  inside?.scrollBy({ top: inside.clientHeight * 0.8, behavior: 'instant' })
  return (inside?.scrollTop ?? 0) > before + 1
})

for (const width of [390, 360]) {
  test(`every place of the page on a phone that is ${width} pixels wide, by touch${width === 360 ? ', in the dark' : ''}`, async ({ browser, org }) => {
    test.setTimeout(300_000)
    await send(org, EACH)
    const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: true, ...(test.info().project.name === 'firefox' ? {} : { isMobile: true }) })
    const page = await context.newPage()
    await signInAs(page, org.owner.email, entriesPath(org))
    const found: string[] = []
    for (const [query, stands] of SHOWN) {
      await page.emulateMedia({ colorScheme: width === 390 ? 'light' : 'dark' })
      await show(page, org, query, stands)
      // what stands further down is only seen once somebody scrolls there
      do {
        const { wide, small } = await onPhone(page, 36)
        found.push(...wide.map((one) => `${query} past the edge: ${one}`), ...small.map((one) => `${query} small: ${one}`))
      } while (await further(page))
      await expectNoSeriousViolations(page)
    }
    expect([...new Set(found)]).toEqual([])
    await context.close()
  })
}

// an office laptop that draws everything at 125 %, and a telephone on its side
test('in a low window the picture shows its boxes beside the proposals, and whoever comes with a link to an entry sees its name', async ({ page, org }) => {
  await send(org, EACH)
  for (const [width, height] of [[1093, 500], [844, 390]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(`/o/${org.slug}/map`)
    const box = page.locator('[data-map-picture]').getByRole('button', { name: /^Turnover/ }).first()
    await expect(box, `${width} x ${height}`).toBeInViewport({ timeout: 30_000 })
    await page.goto(entriesPath(org, 'entry=object/order'))
    await expect(row(page, 'object/order')).toHaveAttribute('data-row-open', /.*/)
    await expect(card(page).getByRole('heading', { level: 2 }).first(), `${width} x ${height}`).toBeInViewport()
  }
})

test('on a phone somebody comes back from an entry to the line of the list where they were', async ({ browser, org }) => {
  await send(org, EACH)
  const context = await browser.newContext({ viewport: { width: 390, height: 600 }, hasTouch: true, ...(test.info().project.name === 'firefox' ? {} : { isMobile: true }) })
  const page = await context.newPage()
  await signInAs(page, org.owner.email, entriesPath(org))
  await openEntries(page, org)
  await row(page, 'word/takings').scrollIntoViewIfNeeded()
  await row(page, 'word/takings').getByRole('link').first().tap()
  await expect(card(page)).toBeVisible()
  await expect(row(page, 'word/takings')).toBeHidden()
  await page.getByRole('link', { name: en('companyMap.back') }).or(page.getByRole('button', { name: en('companyMap.back') })).first().tap()
  await expect(row(page, 'word/takings')).toBeInViewport()
  await context.close()
})

test('every place of the page with texts that are 40 % longer, from a phone to a large screen, and in the dark', async ({ page, org }) => {
  test.setTimeout(400_000)
  await send(org, EACH)
  await page.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('nexgile.web.language', 'de') })
  await page.emulateMedia({ colorScheme: 'dark' })
  await withLongerTexts(page)
  const found: string[] = []
  for (const [query, stands] of SHOWN) {
    await show(page, org, query, stands)
    for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1440, 900]] as const) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      // a word of 40 letters that somebody wrote has to break, and the page's own words do not
      for (const { kind, text, where } of await layoutProblems(page, '[data-map-row], h1')) if ((kind !== 'cut hint' || width > 390) && !(kind === 'broken word' && text.includes(LONG.slice(0, 20)))) found.push(`${width} ${query}: ${kind}, ${text} (${where})`)
    }
    await expectNoSeriousViolations(page)
  }
  expect(found).toEqual([])
})

test('the code of a page and of its tab is asked for as the app starts, and not once the session has answered', async ({ page, org }) => {
  await openEntries(page, org)
  await page.goto('about:blank')
  let answer = (): void => undefined
  const isAnswered = new Promise<void>((done) => { answer = done })
  await page.route(/\/api\/v1\/me$/, async (route) => { await isAnswered; await route.fallback() })
  const asked: string[] = []
  page.on('request', (request) => asked.push(new URL(request.url()).pathname))
  await page.goto(`/o/${org.slug}/map/quality`, { waitUntil: 'commit' })
  await expect.poll(() => ['MapPage', 'QualityPage'].filter((name) => asked.some((path) => new RegExp(`/${name}[-.]`).test(path)))).toEqual(['MapPage', 'QualityPage'])
  await expect(page.locator('[data-company-map]')).toHaveCount(0)
  answer()
  await expect(page.locator('[data-company-map="quality"]')).toBeVisible()
})

test('the list stands without the code of an entry; when that does not arrive, the page says so beside the list, and with it the entry opens', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_FAILED/)
  await sendDrafts(page, org, EACH.filter(({ kind }) => kind === 'word' || kind === 'number' || kind === 'object'))
  const CODE = /\/open-entry[-.][^/]*$/
  let isAway = true
  let asked = 0
  await page.route((url) => CODE.test(url.pathname), (route) => { asked += 1; return isAway ? route.abort() : route.fallback() })
  await openEntries(page, org)
  await expect(row(page, 'word/takings')).toBeVisible()
  await row(page, 'word/takings').getByRole('link').click()
  await expect(page.locator('[data-entry-problem]').getByRole('alert')).toContainText(en('crash.partNotLoadedTitle'))
  await expect(row(page, 'word/takings')).toBeVisible()
  expect(asked).toBeGreaterThan(0)
  isAway = false
  await page.locator('[data-entry-problem]').getByRole('button', { name: en('crash.reload') }).click()
  await expect(card(page)).toContainText('Takings')
})

test('@speed a map of 1,000 entries stands within a second and finds one', async ({ page, org }) => {
  test.setTimeout(300_000)
  const AREAS = ['Sales', 'Support', 'Money', 'Storage']
  const many = Array.from({ length: 1_000 }, (_, n) => ({ kind: 'word', area: AREAS[n % 4]!, content: { id: `word-${n}`, title: `Word ${n}`, description: `What we mean by the word number ${n}, in two lines that people read.`, source } }))
  for (let from = 0; from < many.length; from += 250) await send(org, many.slice(from, from + 250))
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEntries(page, org)
  const times: Record<'page' | 'entry' | 'find', number[]> = { page: [], entry: [], find: [] }
  for (let n = 0; n < 20; n += 1) {
    for (const [kind, query, stands] of [['page', '', '[data-map-row]'], ['entry', `entry=word/word-${700 + n}`, '[data-entry-card]']] as const) {
      await page.goto('about:blank')
      await page.goto(entriesPath(org, query), { waitUntil: 'commit' })
      // by the clock of the page: how often Playwright looks is no part of it
      times[kind].push(await page.evaluate(async (stands) => {
        while (document.querySelectorAll('[data-map-row]').length < 20 || !document.querySelector(stands)) await new Promise(requestAnimationFrame)
        return Math.round(performance.now())
      }, stands))
    }
    times.find.push(await page.getByRole('searchbox').evaluate(async (box, words) => {
      const begun = performance.now()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, words)
      box.dispatchEvent(new Event('input', { bubbles: true }))
      const isFound = () => { const all = document.querySelectorAll('[data-map-row]'); return all.length === 1 && all[0]!.textContent!.includes(words) }
      while (!isFound()) await new Promise(requestAnimationFrame)
      return Math.round(performance.now() - begun)
    }, `Word ${700 + n}`))
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, percentile(all, 0.95)])) as Record<keyof typeof times, number>
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (!await budgetCounts(page)) return
  expect(p95.page).toBeLessThan(1_000)
  expect(p95.entry).toBeLessThan(1_000)
  expect(p95.find).toBeLessThan(1_000)
})
