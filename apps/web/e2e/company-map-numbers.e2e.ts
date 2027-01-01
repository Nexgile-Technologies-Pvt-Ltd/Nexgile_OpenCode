/**
 * A number that is made of two systems (ACR-7 #2462, docs/agents/questions.md), on the local stack with one company in two systems and a scripted model: a person writes it in the company map,
 * tries it while it waits, another one approves it, its page says by what it can be split, and an answer with it says how it was worked out.
 */
import { expectNoSeriousViolations } from './support/axe.ts'
import { ask, call, ended, openAsk, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { approveAll, asPerson, begin, card, decide, fromCompany, hasDecided, openEntry, pick, saveDraft, sendDrafts } from './support/company-map.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { CUSTOMERS, twoSources, type TwoSources } from './support/two-sources.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let sources: TwoSources | undefined
test.beforeEach(() => { test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not') })
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await sources.close()
  sources = undefined
})

const TITLE = 'Complaints for each 100 invoices'
const KEY = 'number/complaints-for-each-100-invoices'
const IN_SQL = 'complaints_for_each_100_invoices'

// the same rows as in two-sources.ts, counted here
const regionOf = (customer: number) => ['North', 'South', 'East', 'West'][customer % 4]!
const complaints = Array.from({ length: CUSTOMERS }, (_, at) => at + 1).filter((n) => n % 13 === 0 || n % 7 === 0).map(regionOf)
const invoices = Array.from({ length: CUSTOMERS * 3 }, (_, at) => regionOf(1 + ((at + 1) % CUSTOMERS)))
const perHundred = (region?: string) => (100 * complaints.filter((one) => region === undefined || one === region).length) / invoices.filter((one) => region === undefined || one === region).length
const shown = (value: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(value)

test('a person writes a number over two sources, tries it, somebody else approves it, and an answer with it says how it was worked out', async ({ page, browser, org, addMember, scriptedModel }) => {
  test.setTimeout(420_000)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  await sendDrafts(page, org, [
    { kind: 'number', content: { source: fromCompany('sales.complaints'), id: 'complaints', title: 'Complaints', description: 'All that customers complained about.', object: 'complaint', formula: 'count()', unit: 'complaints', day: 'opened_on' } },
    { kind: 'number', content: { source: fromCompany('sales.invoices'), id: 'invoices', title: 'Invoices', description: 'All that were sent.', object: 'invoice', formula: 'count()', unit: 'invoices', day: 'sent_on' } },
  ])
  await approveAll(page, org, ['number/complaints', 'number/invoices'])
  // from here on there are two people, so nobody approves what they wrote themselves
  await addMember(org, 'admin@acme.test', 'admin')

  // written in the form, as a formula with two other numbers in it
  await begin(page, org, 'number', TITLE, 'How often somebody complains, held against what we send.')
  await pick(page, 'object', 'cust', /^Customer/)
  await page.locator('[data-formula-as="text"]').click()
  const formula = page.locator('[data-number-formula-text]')
  await formula.fill('100 * complaints / invoicez')
  await expect(page.locator('form')).toContainText('invoicez', { timeout: 20_000 })
  await shot(page, 'number-mistake')
  await formula.fill('100 * complaints / invoices')
  await page.locator('[data-number-unit]').fill('complaints')
  await shot(page, 'number-form')
  expect(await saveDraft(page, TITLE)).toBe(KEY)

  // it gives no answer to anybody yet, and the person who wrote it can look at what it would be
  await expect(card(page).locator('[data-number-splits]')).toHaveCount(0)
  await page.locator('[data-values-ask]').click()
  await expect(page.locator('[data-values="said"]')).toBeVisible({ timeout: 60_000 })
  await shot(page, 'number-tried')

  await asPerson(browser, org, 'admin@acme.test', async (theirs) => {
    await expect(card(theirs)).toBeVisible()
    await decide(theirs, 'approve').click()
    await hasDecided(theirs)
  }, `entry=${KEY}`)

  await openEntry(page, org, KEY)
  const splits = card(page).locator('[data-number-splits]')
  await expect(splits.locator('[data-split-time="true"]')).toHaveText(en('companyMap.card.splitTime'))
  await expect(splits.locator('[data-split-of="Customer"]')).toContainText('Region')
  // an invoice has no state of a complaint, and a complaint has no invoice
  await expect(splits).not.toContainText('State')
  await shot(page, 'number-page')
  await inBothThemes(page)
  await openEntry(page, org, 'number/complaints')
  await expect(splits).toContainText('State')

  await useModel(org, await scriptedModel((body) => questionOf(body).includes('Turnover') ? call('count_with_map', { query: 'select region, turnover from customer group by region order by region', check_query: 'select region, turnover / invoices * invoices as again from customer group by region order by region', row: 'all', unit: 'EUR', checked_how: 'As the invoices times what one of them is worth' })
    : questionOf(body).includes('region')
    ? call('count_with_map', { query: `select region, ${IN_SQL} from customer group by region order by region`, check_query: `select region, 100 * complaints / invoices as again from customer group by region order by region`, row: 'all', unit: 'complaints', checked_how: 'With the two numbers in it' })
    : call('count_with_map', { query: `select ${IN_SQL}`, check_query: 'select 100 * complaints / invoices as again', row: 'last', unit: 'complaints', checked_how: 'With the two numbers in it' })))
  await openAsk(page, org)
  const one = await ask(page, 'How many complaints are there for each 100 invoices?')
  await ended(one, 'card')
  await expect(one.locator('[data-answer-number]')).toContainText(shown(perHundred()))
  await one.locator('[data-worked-out-of]').click()
  const plan = one.locator('[data-worked-out]')
  await expect(plan.locator('[data-plan="ok"]')).toBeVisible()
  // the two sums, since when there are rows of each, and then a program divides one by the other
  await expect(plan.locator('[data-steps]')).toContainText(en('web.data.plan.firstDay', { what: 'Complaint' }))
  await expect(plan.locator('[data-steps] > li').last()).toContainText(en('web.data.plan.nothingKept'))
  await expect(plan.locator('[data-steps]')).not.toContainText(en('web.data.end.failed'))
  const made = plan.locator(`[data-plan-number="${TITLE}"]`)
  await expect(made.locator('pre')).toHaveText('100 * complaints / invoices')
  await expect(made.locator('[data-plan-apart]')).toHaveText(en('web.data.plan.apartSums', { names: 'Complaint and Invoice' }))
  await expect(plan.locator('[data-plan-number]')).toHaveCount(3)
  await made.scrollIntoViewIfNeeded()
  await shot(page, 'number-answer')
  await inBothThemes(page)

  const byRegion = await ask(page, 'And by region?')
  await ended(byRegion, 'card')
  for (const region of ['East', 'North', 'South', 'West']) await expect(byRegion).toContainText(shown(perHundred(region)))
  await byRegion.locator('[data-worked-out-of]').click()
  await expect(byRegion.locator('[data-plan="ok"]')).toBeVisible()
  await shot(page, 'number-by-region')

  // one sum, whose rows lie in one system and by what it is split in the other one
  const turnover = await ask(page, 'Turnover of each region?')
  await ended(turnover, 'card')
  await turnover.locator('[data-worked-out-of]').click()
  const single = turnover.locator('[data-plan-number="Turnover"]')
  await expect(single.locator('pre')).toHaveText('sum(amount)')
  await expect(single.locator('[data-plan-apart]')).toHaveText(en('web.data.plan.apartRows', { names: 'Customer and Invoice' }))
  await single.scrollIntoViewIfNeeded()
  await shot(page, 'number-rows')

  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'the cards of numbers below a plan, on a phone')
  await expectNoSeriousViolations(page)
  await shot(page, 'number-phone')
})
