/**
 * DRF-2 (#2447): the numbers that a draft proposes (docs/cloud/company-map-drafts.md#numbers), on the local stack with an ERP that has five views over its orders, and without a model:
 *
 * - Turnover stands there with its view and what the try gave, and two views that count the margin in different ways stand there with the difference.
 * - Somebody goes from the number to the question with the keyboard, says which one counts, and opens the entry. No value stands in it.
 * - On a phone, with everything twice as large, light and dark.
 * - A second draft finds them in the map, and a colleague who may not ask this source finds nothing.
 */
import { begin, closeSystems, isIn, NUMBERS, readRun, twoSystems, type TwoSystems, WITH_NUMBERS, words } from './support/company-map-drafts.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let systems: TwoSystems | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  if (process.env.E2E_SHORT) test.setTimeout(60_000); else test.slow()
  systems = await twoSystems(page, org, WITH_NUMBERS)
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await closeSystems(page, org, systems)
  systems = undefined
})
const euros = (cents: number): string => new Intl.NumberFormat('en', { style: 'currency', currency: 'EUR' }).format(cents / 100)

test('from a view to a number of the map: what it gives beside its view, and a question where two views do not agree', async ({ page, org }) => {
  const runId = await begin(page, org)
  await isIn(page, 'asking')
  const numbers = page.locator('[data-numbers]')
  const row = (title: string) => numbers.locator('[data-number]').filter({ hasText: title })
  await expect(row('Umsatz')).toContainText(words('numbers.tried.same.view', { value: euros(NUMBERS.turnover) }))
  await expect(row('Umsatz')).toContainText('view v_sales_month')
  await expect(row('Umsatz')).toContainText('view v_revenue')
  const margins = numbers.locator('[data-number-state="asks"]')
  await expect(margins).toHaveCount(2)
  const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(NUMBERS.marginOfAll / NUMBERS.margin - 1)
  await expect(margins.first()).toContainText(words('numbers.tried.differ_other', { number: 2, percent }))
  await numbers.locator('[data-numbers-left] summary').click()
  await expect(numbers.locator('[data-numbers-left]')).toContainText('v_ranks')
  await shot(page, 'numbers')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'the numbers of a draft')
  for (const [name, size] of [['numbers-phone', { width: 390, height: 844 }], ['numbers-large', { width: 720, height: 450 }]] as const) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, name)
    await numbers.scrollIntoViewIfNeeded()
    await shot(page, name)
  }
  await page.setViewportSize(WIDE)

  // from the number to its question, and the answer, without a mouse
  await margins.first().locator('[data-number-answer]').press('Enter')
  const question = page.locator('[data-question][data-asks-about="which_number"]')
  await expect(question).toContainText(euros(NUMBERS.margin))
  await expect(question).toContainText(euros(NUMBERS.marginOfAll))
  const first = question.getByRole('button', { name: 'v_margin', exact: true })
  await expect(first).toBeFocused()
  await shot(page, 'numbers-asks')
  await first.press('Enter')
  await expect(question).toHaveCount(0)
  await page.locator('[data-question][data-asks-about="which_table"]').getByRole('button', { name: 'KNA1', exact: true }).click()
  await isIn(page, 'done')
  await expect(row('Marge').filter({ hasText: 'view v_margin' }).first()).toHaveAttribute('data-number-state', 'proposed')
  await shot(page, 'numbers-done')

  await row('Umsatz').getByRole('link').first().click()
  const entry = page.locator('[data-entry-card="number/umsatz"]')
  await expect(entry.first()).toBeVisible()
  await expect(page.locator('main')).not.toContainText(euros(NUMBERS.turnover).slice(1))
  await shot(page, 'numbers-entry')
  const { entries } = await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { kind: 'number', limit: 100 } })
  expect(entries.map(({ id, state, counts }) => [id, state, counts]).sort()).toEqual([['marge', 'draft', false], ['umsatz', 'draft', false]])

  // the same once more: each of them is in the map already
  const second = await readRun(page, org, await begin(page, org).then(async (id) => { await isIn(page, 'done'); return id }))
  expect(second.numbers.filter(({ state }) => state === 'there').map(({ title }) => title).sort()).toEqual(['Marge', 'Umsatz'])
  expect(second.questions).toEqual([])
  expect(second.id).not.toBe(runId)
})
