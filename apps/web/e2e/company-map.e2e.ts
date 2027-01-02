/**
 * The page of the company map (CMP-4, docs/cloud/company-map-entries.md) on the local stack: find, read, decide and write entries.
 *
 * - Somebody finds "turnover", reads in plain words what it means and changes it; another person approves, and only then it counts.
 * - Each of the nine kinds is written with its form by one person and approved by another, and one of them is taken out and comes back.
 * - Who may only read, who may not ask one of the sources, and another organisation.
 * - Each other decision: later, given to somebody else, turned down, with a note, not right any more, wanted out and kept.
 * - Several at once, while somebody else decides one of them.
 */
import type { Page } from '@playwright/test'
import { addData, approveAll, asPerson, begin, card, decide, done, field, hasDecided, openEntries, openEntry, openForm, ORDER, pick, readEntry, row, rows, saveDraft, sendDrafts, TURNOVER } from './support/company-map.ts'
import { askable, setCompanyMap } from './support/company-map-ask.ts'
import { change, closeShop, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

let shop: Shop | undefined
let connectionId = ''
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop, connectionId } = await askable(page, org, { notes: false }))
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const SECOND = 'admin@acme.test'
const THIRD = 'member@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OTHER = 'owner@globex.test'

const choose = (page: Page, label: string, option: string) => page.getByLabel(label, { exact: true }).selectOption({ label: option })

/** Somebody reads the table of a source, and gives the object its name. */
async function writeTable(page: Page, org: TestOrg, table: string, title: string, description: string): Promise<string> {
  await begin(page, org, 'object', title, description)
  await field(page, 'source').selectOption('company')
  const box = page.locator('[data-change-group="table"] input')
  await box.click()
  await box.pressSequentially(table)
  await page.getByRole('option', { name: new RegExp(`^${table} `) }).first().click()
  await expect(page.locator('[data-change-column]').first()).toBeVisible()
  await page.locator('[data-change-group="key"] [data-key-field="0"]').selectOption('id')
  return saveDraft(page, title)
}

test('each of the nine kinds is written with its form, approved by somebody else, and one is taken out and comes back', async ({ page, browser, org, addMember }) => {
  test.setTimeout(600_000)
  await addMember(org, SECOND, 'admin')
  await addMember(org, THIRD, 'admin')
  const order = await writeTable(page, org, 'orders', 'Order of a customer', 'What somebody bought in our shop.')
  const customer = await writeTable(page, org, 'customers', 'Customer in the shop', 'Somebody who has bought something, or has an account.')
  expect([order, customer]).toEqual(['object/order-of-a-customer', 'object/customer-in-the-shop'])

  // whoever may write and ask the sources does not have to write all of it
  await page.locator('[data-map-draft]').click()
  await expect(page.locator('[data-map-drafts="new"]').getByRole('heading', { level: 2 })).toHaveText(en('companyMap.agent.start.title'))
  await begin(page, org, 'thing', 'Customer', 'A person or a company that buys from us.')
  await pick(page, 'in', 'cust', /Customer in the shop/)
  await expect(page.locator('[data-thing-part]')).toHaveCount(1)
  const thing = await saveDraft(page, 'Customer')

  await begin(page, org, 'link', 'Who placed an order')
  await pick(page, 'from', 'order', /Order of a customer/)
  await pick(page, 'to', 'cust', /Customer in the shop/)
  await page.locator('[data-link-many]').selectOption('from')
  await page.locator('[data-link-field="from.0"]').selectOption('customer_id')
  await page.locator('[data-link-field="to.0"]').selectOption('id')
  const link = await saveDraft(page, 'Order of a customer Who placed an order Customer in the shop')

  await begin(page, org, 'number', 'Turnover', 'The totals of all orders that were paid.')
  await pick(page, 'object', 'order', /Order of a customer/)
  await page.locator('[data-number-how]').selectOption('sum')
  await page.locator('[data-number-column]').selectOption('total')
  await page.locator('[data-number-unit]').fill('EUR')
  await page.locator('[data-number-day]').selectOption('ordered_at')
  const number = await saveDraft(page, 'Turnover')

  await begin(page, org, 'word', 'Takings', 'What the shop says for the turnover.')
  await pick(page, 'stands_for', 'turn', /Turnover/)
  const word = await saveDraft(page, 'Takings')

  await begin(page, org, 'rule', 'Free delivery', 'Who gets a delivery for nothing.')
  await addData(page, 'input', 'Amount of the order', 'amount')
  await page.locator('[data-data-currency]').fill('EUR')
  await addData(page, 'output', 'Delivery is free', 'yesNo')
  await page.locator('[data-add-case]').click()
  const first = page.locator('[data-rule-case]')
  await first.locator('[data-when-how]').selectOption('atLeast')
  await first.locator('[data-case-when] [data-case-value]').fill('1,000')
  await first.locator('[data-case-then] [data-case-value]').selectOption('yes')
  await page.locator('[data-add-otherwise]').click()
  await page.locator('[data-rule-otherwise] [data-case-value]').selectOption('no')
  const rule = await saveDraft(page, 'Free delivery')
  await expect(card(page).locator('[data-entry-plain]')).toContainText('When Amount of the order is at least 1,000 EUR: Delivery is free: yes.')

  await begin(page, org, 'read', 'Look up a refund', 'What the shop knows about a refund.')
  await addData(page, 'input', 'Number of the refund', 'text')
  await addData(page, 'output', 'State', 'text')
  await field(page, 'connection').selectOption('company')
  await choose(page, 'How the system is called', 'A request to a web service')
  await choose(page, 'Kind of request', 'GET')
  await page.getByLabel('Path', { exact: true }).fill('/refunds/{numberOfTheRefund}')
  const lookup = await saveDraft(page, 'Look up a refund')

  await begin(page, org, 'action', 'Pay a refund', 'The money goes back to the customer.')
  await addData(page, 'input', 'Number of the refund', 'text')
  await addData(page, 'input', 'Amount', 'amount')
  await page.locator('[data-data-currency]').fill('EUR')
  await addData(page, 'output', 'State', 'text')
  await pick(page, 'object', 'order', /Order of a customer/)
  await field(page, 'connection').selectOption('company')
  await choose(page, 'How the system is called', 'A request to a web service')
  await choose(page, 'Kind of request', 'POST')
  await page.getByLabel('Path', { exact: true }).fill('/refunds')
  await choose(page, 'Can it be taken back?', 'It cannot be taken back.')
  await choose(page, 'What takes it back', 'Nothing takes it back')
  await page.getByRole('button', { name: 'Add to “What makes two orders the same”' }).click()
  await page.locator('[data-field="key"]').getByRole('textbox').last().fill('${input.numberOfTheRefund}')
  await choose(page, 'How the system tells a repeat from a new order', 'In a header')
  await pick(page, 'read', 'look', /Look up a refund/)
  await page.getByLabel('What is true afterwards', { exact: true }).fill("${output.state} == 'paid'")
  await choose(page, 'How much is allowed', 'In money')
  await choose(page, 'When a person has to say yes', 'A person says yes')
  // what is still missing is said in the words of the form
  await expect(page.locator('[data-write-tried]')).toContainText('When a person has to say yes, Who decides: still missing')
  await page.getByLabel('Name of the header', { exact: true }).fill('Idempotency-Key')
  await page.getByLabel('What is added up', { exact: true }).fill('${input.amount}')
  await page.locator('[data-field="limit"]').getByLabel('Currency', { exact: true }).fill('EUR')
  await page.getByLabel('At most', { exact: true }).fill('500.00')
  await choose(page, 'Counted per', 'A day')
  await choose(page, 'For whom it counts', 'Each person')
  await page.getByLabel('When', { exact: true }).fill('always')
  await page.getByLabel('Who decides', { exact: true }).fill('role:finance-lead')
  await page.getByLabel('Time to answer', { exact: true }).fill('24h')
  await page.getByLabel('Stand-in', { exact: true }).fill('role:finance-head')
  await expect(page.locator('[data-write-tried]')).toContainText('Nothing is missing.')
  const action = await saveDraft(page, 'Pay a refund')

  await begin(page, org, 'example', 'Turnover of a year')
  await page.getByLabel('The question', { exact: true }).fill('What was the turnover last year?')
  await page.getByLabel('The query that gave the right answer', { exact: true }).fill('SELECT turnover FROM "order-of-a-customer"')
  const example = await saveDraft(page, 'Turnover of a year')

  // who wrote them cannot approve them, and somebody else decides one after the other
  const all = [order, customer, thing, link, number, word, rule, lookup, action, example]
  expect(new Set(all.map((key) => key.split('/')[0])).size).toBe(9)
  await openEntry(page, org, order)
  await expect(decide(page, 'approve')).toHaveCount(0)
  const approve = async (theirs: Page, key: string) => {
    await openEntry(theirs, org, key)
    await decide(theirs, 'approve').click()
    await hasDecided(theirs)
  }
  await asPerson(browser, org, SECOND, async (theirs) => {
    for (const key of all) {
      await approve(theirs, key)
      if (key !== action) await expect.poll(async () => (await readEntry(theirs, org, key)).state, { message: key }).toBe('approved')
    }
    // what cannot be taken back needs two people who did not write it
    await openEntry(theirs, org, action)
    expect((await readEntry(theirs, org, action)).state).not.toBe('approved')
    await expect(decide(theirs, 'approve')).toHaveCount(0)
  })
  await asPerson(browser, org, THIRD, async (theirs) => {
    await approve(theirs, action)
    await expect.poll(async () => (await readEntry(theirs, org, action)).state).toBe('approved')

    // one is taken out with a reason, and comes back as something that somebody has to decide
    await openEntry(theirs, org, word)
    await openForm(theirs, 'take_out').click()
    await decide(theirs, 'take_out').click()
    await expect(decide(theirs, 'take_out'), 'without a reason nothing happens').toBeVisible()
    await theirs.getByLabel(en('studio.map.decide.reason')).fill('Nobody says takings any more.')
    await decide(theirs, 'take_out').click()
    await hasDecided(theirs)
    await openEntries(theirs, org)
    await expect(row(theirs, word)).toHaveCount(0)
    await openEntry(theirs, org, word)
    await expect(theirs.getByRole('main')).toContainText('Nobody says takings any more.')
    await decide(theirs, 'bring_back').click()
    await expect.poll(async () => (await readEntry(theirs, org, word)).state).toBe('draft')
    // whoever brought it back is not the one who approves it
    await openEntry(theirs, org, word)
    await expect(decide(theirs, 'approve')).toHaveCount(0)
  })
})

test('somebody finds the turnover, says what it means and changes it, and another person approves', async ({ page, browser, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  await addMember(org, EDITOR, 'editor')
  await sendDrafts(page, org, [
    { kind: 'object', content: ORDER, area: 'Sales' }, { kind: 'number', content: TURNOVER, area: 'Sales' },
    { kind: 'number', content: { ...TURNOVER, id: 'average-order', title: 'Average order', description: 'Not the turnover.', formula: 'average(total)' }, area: 'Sales' },
  ])
  await asPerson(browser, org, SECOND, (theirs) => approveAll(theirs, org, ['object/shop-order', 'number/turnover']))

  await asPerson(browser, org, EDITOR, async (theirs) => {
    await theirs.getByRole('searchbox').fill('turnover')
    // the one that is called so stands above the one that only speaks of it
    await expect.poll(() => rows(theirs)).toEqual(['number/turnover', 'number/average-order'])
    await row(theirs, 'number/turnover').getByRole('link').click()
    await expect(card(theirs).locator('[data-entry-plain]')).toHaveText('Turnover is the sum of Total, counted over the rows of “Shop order”. For a month or a year, the day that counts is Ordered.')
    await expect(decide(theirs, 'approve')).toHaveCount(0)
    await openForm(theirs, 'change').click()
    await field(theirs, 'description').fill('The totals of the orders that were paid. Open and cancelled ones do not count.')
    await theirs.locator('[data-change-group="where"] [data-condition-add]').click()
    const condition = theirs.locator('[data-change-group="where"] [data-condition-line="0"]')
    await condition.getByLabel(en('studio.map.questions.condition.column')).selectOption({ label: 'State' })
    await condition.locator('[data-condition-value]').fill('paid')
    await expect(theirs.locator('[data-write-says]')).toContainText('Only rows count where State is “paid”.')
    await expect(theirs.locator('[data-write-tried]')).toContainText('Nothing is missing.')
    await theirs.locator('[data-write-save="draft"]').click()
    await expect(done(theirs)).toContainText(en('studio.map.done.change', { title: 'Turnover' }))
    await expect(theirs.getByRole('main')).toContainText(en('companyMap.card.stillCounts'))
  })
  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'number/turnover')
    await expect(theirs.getByRole('main')).toContainText('It now counts only the rows where')
    // what it is before and after; whoever does not wait for it is asked once more
    await expect(theirs.locator('[data-values="said"]')).toBeVisible({ timeout: 30_000 })
    await decide(theirs, 'approve').click()
    await hasDecided(theirs)
    await expect.poll(async () => (await readEntry(theirs, org, 'number/turnover')).state).toBe('approved')
  })
})

test('who may only read, who may not ask the source, and another organisation', async ({ page, browser, org, addMember }) => {
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  await addMember(org, SECOND, 'admin')
  await sendDrafts(page, org, [
    { kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER },
    { kind: 'word', content: { id: 'takings', title: 'Takings', description: 'What comes in on one day.', source: { kind: 'person', ref: 'Olivia' } } },
  ])
  await asPerson(browser, org, VIEWER, async (theirs) => {
    // drafts are for the people who write: for everybody else the map is what counts
    await openEntries(theirs, org)
    expect(await rows(theirs)).toEqual([])
    await expect(theirs.getByText(en('companyMap.find.nothingForYou'))).toBeVisible()
    await expect(theirs.locator('[data-quick="open"]')).toHaveCount(0)
    await expect(theirs.locator('[data-map-new], [data-map-draft]')).toHaveCount(0)
    await openEntries(theirs, org, 'page=new&make=word')
    await expect(theirs.getByText(en('companyMap.write.mayNot'))).toBeVisible()
    const write = await theirs.request.post(`/api/v1/orgs/${org.id}/company-map/entries`, { data: { kind: 'word', content: { title: 'Mine' } }, failOnStatusCode: false })
    expect(write.status()).toBe(403)
  })
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await expect.poll(async () => (await rows(theirs)).sort()).toEqual(['number/turnover', 'object/shop-order', 'word/takings'])
  })
  // what was approved is there for everybody, and a change of it only for the people who write
  await asPerson(browser, org, SECOND, (theirs) => approveAll(theirs, org, ['word/takings']))
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'change').click()
    await field(theirs, 'description').fill('What comes in on one day, without what goes back.')
    await theirs.locator('[data-write-save="draft"]').click()
    await expect(done(theirs)).toBeVisible()
  })
  await asPerson(browser, org, VIEWER, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await expect(card(theirs)).toContainText('What comes in on one day.')
    await expect(theirs.getByRole('main')).not.toContainText('without what goes back')
    for (const what of ['change', 'give', 'note']) await expect(openForm(theirs, what)).toHaveCount(0)
  })
  // the source is open for one person only from now on: what lies there is not there for the others, and nobody is told that something is missing
  await change(page.request, org, connectionId, { audience: { of: 'people', people: [org.owner.userId] } })
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await expect.poll(() => rows(theirs)).toEqual(['word/takings'])
    await openEntries(theirs, org, 'entry=number/turnover')
    await expect(theirs.locator('[data-entry-problem]')).toBeVisible()
    await expect(theirs.getByRole('main')).not.toContainText('The totals of all orders.')
  })
  // another organisation gets the same answer as for one that does not exist
  const context = await browser.newContext()
  const other = await context.newPage()
  await signInAs(other, OTHER, '/account')
  for (const path of ['', '/entries/number/turnover']) expect((await other.request.get(`/api/v1/orgs/${org.id}/company-map${path}`, { failOnStatusCode: false })).status()).toBe(404)
  await context.close()
})

test('the sure ones are approved together, two with one name and two meanings are not, and one that somebody decided meanwhile is said', async ({ page, browser, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  await addMember(org, THIRD, 'admin')
  const names = Array.from({ length: 12 }, (_, n) => `word-${n + 1}`)
  const word = (id: string, title: string, description = 'A word of the shop.') => ({ kind: 'word' as const, content: { id, title, description, source: { kind: 'person', ref: 'Olivia' } } })
  await sendDrafts(page, org, [...names.map((id) => word(id, `Word ${id.slice(5)}`)), word('word-1-of-the-store', 'Word 1', 'A word of the store.')])
  await asPerson(browser, org, SECOND, async (theirs) => {
    await expect(theirs.locator('[data-map-row]')).toHaveCount(13)
    // whether both mean the same only a person knows, who reads each of them by itself: the list offers neither of them
    await expect(theirs.locator('[data-map-row="word/word-1"] input, [data-map-row="word/word-1-of-the-store"] input')).toHaveCount(0)
    await theirs.locator('[data-choose-all]').click()
    // and one more comes in while somebody chooses
    await sendDrafts(page, org, [word('word-2-of-the-store', 'Word 2', 'A word of the store.')])
    await theirs.locator('[data-look-at-chosen]').click()
    await expect(theirs.locator('[data-together-entry]')).toHaveCount(11)
    await expect(theirs.locator('[data-together-blocked="1"]')).toBeVisible()
    await expect(theirs.locator('[data-together-entry="word/word-2"] [data-together-why="alone"]')).toHaveText(en('studio.map.refused.alone'))
    await expect(theirs.locator('[data-together-entry="word/word-2"] [data-together-against]')).toContainText('The map also has the word "Word 2". It says: "A word of the store."')
    await expect(theirs.locator('[data-approve-together]')).toBeDisabled()
    await theirs.locator('[data-take-out-blocked]').click()
    await expect(theirs.locator('[data-together-entry]')).toHaveCount(10)
    await asPerson(browser, org, THIRD, (fast) => approveAll(fast, org, ['word/word-3']))
    await theirs.locator('[data-approve-together]').click()
    await expect(theirs.locator('[data-together-entry="word/word-3"]')).toContainText(en('studio.map.refused.nothing_to_approve'))
    // one click decides all or none
    expect((await readEntry(theirs, org, 'word/word-2')).state).toBe('draft')
    await theirs.locator('[data-together-entry="word/word-3"] [data-together-out]').click()
    await theirs.locator('[data-approve-together]').click()
    await expect(theirs.getByText(en('studio.map.done.together_other', { count: 9 }))).toBeVisible()
    await expect.poll(async () => (await platformClient(theirs.request).call('companyMap.list', { params: { orgId: org.id }, query: { state: 'approved' } } as never) as { entries: unknown[] }).entries.length).toBe(10)
    // each of the two can be approved by itself
    await approveAll(theirs, org, ['word/word-1'])
    expect((await readEntry(theirs, org, 'word/word-1')).state).toBe('approved')
  })
})

test('later, given to somebody else, turned down, approved with a note, not right any more, wanted out and kept: each says what it did', async ({ page, browser, org, addMember }) => {
  await addMember(org, SECOND, 'admin')
  await addMember(org, EDITOR, 'editor')
  const word = (id: string, title: string) => ({ kind: 'word' as const, content: { id, title, description: 'A word of the shop.', source: { kind: 'person', ref: 'Olivia' } } })
  await sendDrafts(page, org, [word('basket', 'Basket'), word('deposit', 'Deposit'), word('takings', 'Takings')])
  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'word/basket')
    // nothing happens, and the next one opens
    await theirs.locator('[data-later]').click()
    await expect(card(theirs).getByRole('heading', { level: 2 })).toHaveText('Deposit')
    expect((await readEntry(theirs, org, 'word/basket')).revision).toBe(1)

    await openForm(theirs, 'give').click()
    const give = theirs.locator('[data-give-entry]')
    // to nobody is nothing: the page says what is missing and sends nothing
    await give.getByRole('radio', { name: en('studio.map.give.person') }).check()
    await decide(theirs, 'give').click()
    await expect(give).toContainText(en('studio.map.give.personMissing'))
    await give.getByRole('combobox').selectOption({ label: en('studio.map.give.personOption', { name: 'Eddie Editor', email: EDITOR }) })
    await give.getByRole('textbox').last().fill('Eddie knows the till.')
    await decide(theirs, 'give').click()
    await expect(done(theirs)).toContainText(en('companyMap.done.give', { title: 'Deposit' }))

    await openEntry(theirs, org, 'word/basket')
    await openForm(theirs, 'reject').click()
    await theirs.locator('[data-map-decisions="reject"] textarea').fill('Nobody says this.')
    await decide(theirs, 'reject').click()
    await expect(done(theirs)).toContainText(en('studio.map.done.reject', { title: 'Basket' }))

    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'note').click()
    await theirs.locator('[data-map-decisions="note"] textarea').fill('As we said in the meeting.')
    await decide(theirs, 'approve').click()
    await hasDecided(theirs)
  })
  expect((await readEntry(page, org, 'word/basket')).state).toBe('removed')
  await asPerson(browser, org, EDITOR, async (theirs) => {
    await openEntry(theirs, org, 'word/deposit')
    await expect(card(theirs)).toContainText('Eddie Editor')
    await expect(theirs.locator('[data-decision="give"]')).toContainText('Eddie knows the till.')
    // whoever only writes proposes that it goes, and until then it counts
    await openEntry(theirs, org, 'word/takings')
    await expect(theirs.locator('[data-decision="approve"]')).toContainText('As we said in the meeting.')
    await openForm(theirs, 'want_out').click()
    await theirs.locator('[data-map-decisions="want_out"] textarea').fill('We say turnover now.')
    await decide(theirs, 'want_out').click()
    await expect(done(theirs)).toContainText(en('companyMap.done.want_out', { title: 'Takings' }))
    expect((await readEntry(theirs, org, 'word/takings')).counts).toBe(true)
  })
  await asPerson(browser, org, SECOND, async (theirs) => {
    await openEntry(theirs, org, 'word/takings')
    await expect(theirs.getByRole('main')).toContainText('We say turnover now.')
    await decide(theirs, 'keep').click()
    await expect(done(theirs)).toContainText(en('companyMap.done.keep', { title: 'Takings' }))
    await openEntry(theirs, org, 'word/takings')
    await openForm(theirs, 'stop').click()
    // without a reason nothing is sent
    await decide(theirs, 'stop').click()
    await expect(theirs.locator('[data-map-decisions="stop"] textarea')).toBeFocused()
    await theirs.locator('[data-map-decisions="stop"] textarea').fill('Nobody is sure any more.')
    await decide(theirs, 'stop').click()
    await expect(done(theirs)).toContainText(en('studio.map.done.stop', { title: 'Takings' }))
    const now = await readEntry(theirs, org, 'word/takings')
    expect([now.state, now.counts]).toEqual(['outdated', false])
  })
})

test('whoever is alone approves what they wrote, and a second person ends that', async ({ page, browser, org, addMember }) => {
  await begin(page, org, 'word', 'Takings', 'What comes in on one day.')
  await saveDraft(page, 'Takings')
  await expect(page.locator('[data-decision-about]')).toContainText(en('companyMap.decide.alone'))
  await decide(page, 'approve').click()
  await hasDecided(page)
  await expect.poll(async () => (await readEntry(page, org, 'word/takings')).state).toBe('approved')
  await addMember(org, SECOND, 'admin')
  await asPerson(browser, org, SECOND, async (theirs) => {
    await begin(theirs, org, 'word', 'Deposit', 'What a bottle brings back.')
    await saveDraft(theirs, 'Deposit')
    await expect(decide(theirs, 'approve')).toHaveCount(0)
    await expect(theirs.locator('[data-decision-about]')).toContainText(en('companyMap.decide.needs_one'))
  })
})
