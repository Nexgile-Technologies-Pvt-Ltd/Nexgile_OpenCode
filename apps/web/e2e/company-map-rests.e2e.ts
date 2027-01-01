/**
 * What an answer over several sources rests on (ACR-6 #2461, docs/cloud/questions-over-several-sources.md#what-stands-with-each-answer), on the local stack with one company in two systems and a
 * scripted model:
 *
 * - A few rows without a partner stand below the number, many beside it, and with too many there is no number. Each says it in numbers that the program counted.
 * - A number that was counted in the other system too says in which one. Where the two differ there is none.
 * - A source that gives no answer any more leaves no number behind. What is offered in its place has an answer now: nothing of that source, and one press asks it.
 * - On a phone, in light and dark, and for a screen reader it is the same.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { ask, asked, call, ended, openAsk, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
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

const INVOICES = CUSTOMERS * 3
const IN_ALL = 'select sum(i.amount) as total from invoice i join customer c on c.customer_no = i.customer_no'
const QUESTION = 'What did we invoice to the customers that Support knows?'
const BY_REGION = 'What did we invoice, by region?'
const OF_REGIONS = 'select c.region, sum(i.amount) as total from invoice i left join customer c on c.customer_no = i.customer_no group by c.region order by c.region'
const WHO_BUYS = 'How many customers have an invoice?'
const IN_SUPPORT = 'select count(*) as n from customer c where exists (select 1 from invoice i where i.customer_no = c.customer_no)'
const counts = (query: string, more: Record<string, unknown> = {}) => call('count_with_map', { query, check_query: null, no_check: 'there is one list of invoices', row: 'last', ...more })

/** So many invoices of a customer whom Support does not know. */
const strangers = (to: TwoSources, count: number) => to.inErp(`delete from sales.invoices where no > 900000; insert into sales.invoices select 900000 + n, '0000999999', 7.5, date '2026-11-02' from generate_series(1, ${count}) n`)
/** Where things stand on the card, from the top. */
const tops = async (card: Locator, ...parts: string[]): Promise<number[]> => Promise.all(parts.map(async (part) => (await card.locator(part).first().boundingBox())!.y))
async function again(page: Page, org: Parameters<typeof openAsk>[1], question = QUESTION): Promise<Locator> {
  await openAsk(page, org)
  return ask(page, question)
}

test('rows without a partner stand below the number when they are few, beside it when they are many, and with too many there is no number', async ({ page, org, scriptedModel }) => {
  test.setTimeout(240_000)
  sources = await twoSources(page, org)
  const errors: string[] = []
  page.on('pageerror', ({ message }) => errors.push(message))
  await useModel(org, await scriptedModel((body) => (questionOf(body) === BY_REGION ? counts(OF_REGIONS, { row: 'all', label_column: 'region', value_column: 'total', unit: 'EUR' }) : counts(IN_ALL, { unit: 'EUR' }))))
  await page.setViewportSize(WIDE)

  const all = await again(page, org)
  await ended(all, 'card')
  const value = (card: Locator) => card.locator('[data-answer-number]').getAttribute('data-answer-number')
  const number = await value(all)
  // each row has its partner: nothing is said of it, and both sources stand there with their rows
  await expect(all.locator('[data-answer-missing]')).toHaveCount(0)
  await expect(all.locator('[data-answer-from] li')).toHaveCount(2)
  for (const name of ['Support', 'ERP']) await expect(all.locator('[data-answer-from]')).toContainText(name)

  await strangers(sources, 1)
  const few = await again(page, org)
  await ended(few, 'card')
  expect(await value(few)).toBe(number)
  await expect(few.locator('[data-answer-missing]')).toContainText(`1 of ${(INVOICES + 1).toLocaleString('en')} rows of “Invoice” in ERP (< 0.1%) has no “Customer” in Support`)
  const [numberAt, belowAt] = await tops(few, '[data-answer-number]', '[data-answer-missing]')
  expect(belowAt!).toBeGreaterThan(numberAt!)
  await shot(page, 'rests-few')

  await strangers(sources, 60)
  const many = await again(page, org)
  await ended(many, 'card')
  expect(await value(many)).toBe(number)
  await expect(many.locator('[data-answer-missing]')).toContainText('60 of 1,260 rows of “Invoice” in ERP (4.8%) have no “Customer” in Support')
  // it stands between the number and everything else
  const at = await tops(many, '[data-answer-number]', '[data-answer-missing]', '[data-answer-from]')
  expect(at).toEqual([...at].sort((a, b) => a - b))
  // it is a part of the answer for somebody who hears the page too, and stands before what comes after it
  const heard = await many.ariaSnapshot()
  expect(heard.indexOf('60 of 1,260 rows')).toBeGreaterThan(0)
  expect(heard.indexOf('60 of 1,260 rows')).toBeLessThan(heard.indexOf('Where it comes from'))
  await shot(page, 'rests-many')
  await inBothThemes(page)
  await expectNoSeriousViolations(page)
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `an answer with what is missing, ${width} wide`)
    await expect(many.locator('[data-answer-missing]')).toBeInViewport()
    await shot(page, `rests-many-${width}`)
  }
  await page.setViewportSize(WIDE)

  // where they are in the answer, they are a line of their own, and it has a name
  const regions = await again(page, org, BY_REGION)
  await ended(regions, 'card')
  await expect(regions.locator('[data-answer-missing]')).toContainText('They are in this answer, and what comes from there is empty.')
  await expect(regions.locator('[data-point]')).toHaveCount(5)
  await expect(regions.locator('[data-point=""]')).toContainText('€450')
  await expect(regions.locator('[data-point=""]')).toContainText(en('dataAnswer.emptyLine'))
  await shot(page, 'rests-empty-line')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 360, height: 844 })
  await expect(regions.locator('[data-point=""]')).toContainText(en('dataAnswer.emptyLine'))
  await expectNoSidewaysScroll(page, 'an answer by region with a line that is empty, 360 wide')
  await page.setViewportSize(WIDE)

  await strangers(sources, 400)
  const none = await again(page, org)
  await ended(none, 'no')
  await expect(none.locator('[data-answer-number]')).toHaveCount(0)
  await expect(none).toContainText('400 of 1,600 rows of “Invoice” in ERP (25%) have no “Customer” in Support. That is too many for a number: it would look right and be wrong.')
  await expect(none).toContainText('What can be answered is the same about “Invoice” (ERP) alone.')
  await expect(none).not.toContainText(number!)
  await shot(page, 'rests-too-many')
  await inBothThemes(page)
  await expectNoSeriousViolations(page)
  expect(errors).toEqual([])
})

test('a number that the other system says too names it, and a source that is away leaves no number and says what can be asked without it', async ({ page, org, scriptedModel }) => {
  test.setTimeout(240_000)
  sources = await twoSources(page, org)
  await useModel(org, await scriptedModel((body) => {
    const question = questionOf(body)
    if (!question.includes('have an invoice')) return counts('select count(*) as n from complaint')
    return counts('select count(distinct i.customer_no) as n from invoice i', { check_query: IN_SUPPORT, no_check: null, checked_how: 'the customers of Support that have an invoice', unit: 'customers' })
  }))
  await page.setViewportSize(WIDE)
  const two = await again(page, org, WHO_BUYS)
  await ended(two, 'card')
  await expect(two.locator('[data-answer-number]')).toHaveText(`${CUSTOMERS} customers`)
  await expect(two.locator('[data-answer-check="same"]')).toHaveText('Counted in two ways, also in Support')
  await shot(page, 'rests-two-ways')

  // ERP has a customer now whom Support does not know: the two differ, and nobody is given one of them
  await strangers(sources, 1)
  const differs = await again(page, org, `${WHO_BUYS} Please count again`)
  await expect(differs.locator('[data-answer-number]')).toHaveCount(0)
  await expect(differs).not.toContainText(String(CUSTOMERS + 1))

  await sources.inErp('alter table sales.invoices rename to invoices_gone')
  const gone = await again(page, org, 'How many accounts have an invoice?')
  await ended(gone, 'no')
  await expect(gone.locator('[data-answer-number]')).toHaveCount(0)
  const offered = gone.locator('[data-closest] button')
  await expect(offered).toHaveText(['Rows in Account'])
  await shot(page, 'rests-away')
  await expectNoSeriousViolations(page)
  await offered.first().press('Enter')
  const instead = asked(page).last()
  await ended(instead, 'card')
  await expect(instead.locator('[data-asked-source]')).toHaveText('Support')
})
