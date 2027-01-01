/**
 * The budget of a source (ACR-9, docs/cloud/data-connections.md#the-budget-of-a-source), on the local stack:
 *
 * - Limits for everybody together: what stands there at first, wrong numbers, hours for people only, by keyboard, after a reload, and as somebody who may only ask. Two people at once.
 * - Three questions where one has room: each says how many come before it, and the card says how many run and wait.
 * - What the questions cost it: for 7, 30 and 90 days, by person, as a table, and for somebody who only asks.
 * - The page Sources says what each way may ask at once, and that a source is slow or away.
 * - Under an answer over two sources stands what it cost each of them.
 * - With the switch off nothing of it is there.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { ask as askMap, ended, openAsk, setCompanyMap, useModel, answersWith, call } from './support/company-map-ask.ts'
import { MadeUpHouse, oneSource, pathOf as sourcePath, row, sourcesOf, switchOn, takeInAll, way } from './support/company-sources.ts'
import { answersNow, bodyOf, change, closeShop, connect, fillCosts, inShop, openShop, readConnection, type Shop } from './support/databases.ts'
import { dialog, fact, inBothThemes, open, pathOf, question, shot, WIDE, words } from './support/databases-page.ts'
import { expect, signedInRequestContext, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL, twoSources, type TwoSources } from './support/two-sources.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const MEMBER = 'member@acme.test'
const shops: Shop[] = []
let sources: TwoSources | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await switchOn(page.request, org, true)
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await switchOn(page.request, org, false)
  for (const shop of shops.splice(0)) await closeShop(shop)
  await sources?.close()
  sources = undefined
})
/** One that is ready to be asked. `nap`: with a view that takes so many seconds. */
async function connected(page: Page, org: Parameters<typeof connect>[1], { nap = 0, name = 'sales' }: { nap?: number; name?: string } = {}): Promise<{ id: string }> {
  const shop = await openShop(`limits_${randomUUID().slice(0, 8)}`)
  shops.push(shop)
  if (nap > 0) await inShop(shop, `create view sales.nap as select 1 as n from pg_sleep(${nap}); grant select on sales.nap to ${shop.user}`)
  const { id } = await connect(page.request, org, bodyOf(shop, { name }))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  return { id }
}
const card = (page: Page, name: 'data-budget' | 'data-costs') => page.locator(`section[aria-labelledby="${name}"]`)
/** The words of a page, with the form for one or for more where a number stands in them. */
const said = (key: string, values: Record<string, string | number> = {}) => en('count' in values ? `${key}_${values.count === 1 ? 'one' : 'other'}` : key, values)
const B = (key: string, values?: Record<string, string | number>) => said(`web.data.budget.${key}`, values)
/** A picture of a part of a page, which stands in the middle of it. */
async function look(part: Locator, name: string): Promise<void> {
  await part.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await shot(part.page(), name, false)
}
/** The first look at a page, whose parts a development server puts together only now. */
const FIRST = { timeout: 45_000 }

test('the limits for everybody together: wrong numbers, hours for people only, by keyboard, after a reload, and as somebody who may only ask', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of (400|409)/)
  await addMember(org, MEMBER, 'editor')
  const { id } = await connected(page, org)
  await open(page, org, id)
  await expect(fact(page, 'at-once')).toContainText(B('atOnceValue', { count: 6, number: 6 }), FIRST)
  await expect(fact(page, 'hour')).toContainText(B('noHour'))
  await expect(fact(page, 'people-only')).toContainText(B('noHours'))
  await look(card(page, 'data-budget'), 'budget-first')

  // with the keyboard alone: each field says what is wrong, and the first one has the focus
  const box = dialog(page, 'data-budget')
  await page.locator('[data-change-budget]').focus()
  await page.keyboard.press('Enter')
  await expect(box).toBeVisible()
  await box.locator('[data-budget="atOnce"]').fill('0')
  await box.locator('[data-budget="hour"]').fill('1.5')
  await box.locator('[data-budget="hour"]').press('Enter')
  await expect(box.locator('[data-budget="atOnce"]')).toBeFocused()
  await expect(box).toContainText(words('limits.between', { min: 1, max: 50 }))
  await expect(box).toContainText(B('hourWrong', { max: '3,000' }))
  await inBothThemes(page)
  await box.locator('[data-budget="atOnce"]').fill('3')
  await box.locator('[data-budget="hour"]').fill('20')
  await box.locator('[data-switch="people-only"]').click()
  // an hour of the week has to be left
  for (const day of ['6', '7']) await box.locator('label').filter({ has: page.locator(`[data-day="${day}"]`) }).click()
  await box.locator('[data-hours="from"]').fill('08:00')
  await box.locator('[data-hours="to"]').fill('08:00')
  await box.locator('[data-save]').click()
  await expect(box.locator('[data-hours-problem]')).toHaveText(B('noHourLeft'))
  await inBothThemes(page)
  await shot(page, 'budget-wrong', false)
  for (const day of ['6', '7']) await box.locator('label').filter({ has: page.locator(`[data-day="${day}"]`) }).click()
  await box.locator('[data-hours="to"]').fill('12:00')
  await box.locator('[data-hours="zone"]').selectOption('Europe/Berlin')
  await shot(page, 'budget-dialog', false)
  await box.locator('[data-save]').click()
  await expect(box).toHaveCount(0)
  await expect(page.locator('[data-change-budget]')).toBeFocused()
  const stands = async () => {
    await expect(fact(page, 'at-once')).toContainText(B('atOnceValue', { count: 3, number: 3 }))
    await expect(fact(page, 'hour')).toContainText(B('hourValue', { count: 20, number: 20 }))
    await expect(fact(page, 'people-only')).toContainText(/Mon.*Fri.*8:00.*12:00/)
  }
  await stands()
  await page.reload()
  await stands()
  expect((await readConnection(page.request, org, id)).budget).toEqual({ atOnce: 3, hourMinutes: 20, peopleOnly: { days: [1, 2, 3, 4, 5], from: '08:00', to: '12:00', timeZone: 'Europe/Berlin' } })
  await inBothThemes(page)

  // somebody else was faster: nothing is overwritten in silence
  await page.locator('[data-change-budget]').click()
  await change(page.request, org, id, { about: 'Changed meanwhile.' })
  await box.locator('[data-budget="atOnce"]').fill('9')
  await box.locator('[data-save]').click()
  await expect(box.getByRole('alert')).toBeVisible()
  await expect(box.locator('[data-budget="atOnce"]')).toHaveValue('9')
  await page.keyboard.press('Escape')
  expect((await readConnection(page.request, org, id)).budget!.atOnce).toBe(3)

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `the limits of everybody at ${width} px`)
    await page.locator('[data-change-budget]').click()
    await expectNoSidewaysScroll(page, `their dialog at ${width} px`)
    if (width === 390) await shot(page, 'budget-phone', false)
    await page.keyboard.press('Escape')
  }

  // who only asks reads the limits that hold for them, and changes nothing
  const context = await browser.newContext({ viewport: WIDE })
  const other = await context.newPage()
  await signInAs(other, MEMBER)
  await other.goto(pathOf(org, id))
  await expect(fact(other, 'at-once')).toContainText(B('atOnceValue', { count: 3, number: 3 }))
  await expect(other.locator('[data-change-budget]')).toHaveCount(0)
  await expect(other.locator('[data-load-counts]')).toHaveCount(0)
  await context.close()
})

test('three questions where one has room: each says how many come before it', async ({ page, org }) => {
  test.setTimeout(180_000)
  const { id } = await connected(page, org, { nap: 20 })
  await change(page.request, org, id, { budget: { atOnce: 1, hourMinutes: null, peopleOnly: null } })
  await open(page, org, id)
  const asked: Array<Promise<unknown>> = []
  for (const title of ['The first one', 'The second one', 'The third one']) {
    asked.push(platformClient(page.request, 90_000).call('data.ask', { params: { orgId: org.id, connectionId: id }, body: { title, statement: 'select n from sales.nap' } }))
    await expect.poll(async () => (await platformClient(page.request).call('data.questions', { params: { orgId: org.id, connectionId: id }, query: {} })).items.map((one) => one.title)).toContain(title)
  }
  await page.reload()
  await expect(question(page, 'The third one').locator('[data-before="1"]')).toHaveText(said('web.data.turn.before', { count: 1, number: 1 }), { timeout: 20_000 })
  await expect(question(page, 'The second one').locator('[data-before="0"]')).toHaveText(said('web.data.turn.next'))
  await expect(question(page, 'The first one').locator('[data-before]')).toHaveCount(0)
  await expect(page.locator('[data-load-counts]')).toContainText(B('running', { count: 1, number: 1 }))
  await expect(page.locator('[data-load-counts]')).toContainText(B('waiting', { count: 2, number: 2 }))
  await look(question(page, 'The third one'), 'queue')
  await expectNoSeriousViolations(page)
  await Promise.all(asked)
  await expect(page.locator('[data-before]')).toHaveCount(0, { timeout: 40_000 })
})

test('what the questions cost it: by the day, by the person, as a table, on a phone, and for somebody who only asks', async ({ page, org, addMember, browser }) => {
  test.setTimeout(180_000)
  const memberId = await addMember(org, MEMBER, 'editor')
  const { id } = await connected(page, org)
  await open(page, org, id)
  await expect(card(page, 'data-costs').locator('[data-costs-none]')).toBeVisible(FIRST)
  await fillCosts(id, 90)
  await page.reload()
  const costs = card(page, 'data-costs')
  await expect(costs.locator('[data-costs-all]')).toContainText(/\d (min|h) of work\. \d+ questions, \d+ not asked, .+ read, \$\d/)
  await expect(costs.locator('[data-costs-bars] > div')).toHaveCount(30)
  await costs.locator('[data-costs-bars] > div').nth(3).hover()
  const day = new Date(Date.now() - 26 * 86_400_000).toISOString().slice(0, 10)
  await expect(costs.locator('[data-costs-at]')).toHaveAttribute('data-costs-at', day)
  await expect(costs.locator('[data-costs-people] tbody tr')).toHaveCount(3)
  await expect(costs.locator('[data-costs-people]')).toContainText(words('costs.programs'))
  await look(costs, 'costs')
  await inBothThemes(page)
  for (const [range, bars] of [['7', 7], ['90', 90]] as const) {
    await costs.locator('[data-costs-range]').selectOption(range)
    await expect(costs.locator('[data-costs-bars] > div')).toHaveCount(bars)
  }
  await costs.locator('[data-costs-table] summary').press('Enter')
  await expect(costs.locator('[data-costs-table] tbody tr')).toHaveCount(90)
  // the sum of all days is what stands above them
  const said = (await platformClient(page.request).call('data.costs', { params: { orgId: org.id, connectionId: id }, query: { days: 90 } })).costs
  const all = said.days.reduce((sum, { questions }) => sum + questions, 0)
  expect(said.people.reduce((sum, { questions }) => sum + questions, 0)).toBe(all)
  await expect(costs.locator('[data-costs-all]')).toContainText(new Intl.NumberFormat('en').format(all))
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `what it cost at ${width} px`)
  }
  await look(costs, 'costs-phone')

  const context = await browser.newContext({ viewport: WIDE })
  const other = await context.newPage()
  await signInAs(other, MEMBER)
  await other.goto(pathOf(org, id))
  await expect(card(other, 'data-costs')).toContainText(words('costs.aboutMe'))
  const own = (await platformClient((await signedInRequestContext(MEMBER)).request).call('data.costs', { params: { orgId: org.id, connectionId: id }, query: { days: 30 } })).costs
  expect([own.of, own.people.every(({ person }) => person === null || person.id === memberId)]).toEqual(['me', true])
  await context.close()
})

test('the page Sources says what each way may ask at once, and that a source is slow or away', async ({ page, org }) => {
  test.setTimeout(180_000)
  const { id } = await connected(page, org, { name: 'ERP' })
  const house = await MadeUpHouse.open(page.request, org, 'Production')
  await house.tells([{ name: 'erp-db', atOnce: 5 }])
  await takeInAll(page.request, org)
  const both = await sourcesOf(page.request, org)
  const [{ key: cowork, version }, { key: runtime }] = [both.find(({ ways }) => ways[0]!.kind === 'cowork')!, both.find(({ ways }) => ways[0]!.kind === 'runtime')!]
  await platformClient(page.request).call('companySources.join', { params: { orgId: org.id, source: cowork }, body: { expectedVersion: version!, with: { kind: 'source', key: runtime } } })
  await page.goto(sourcePath(org, cowork))
  await expect(oneSource(page)).toBeVisible(FIRST)
  const share = (kind: 'cowork' | 'runtime', number: number) => said(`companyMap.sources.ways.share.${kind}`, { count: number, number })
  await expect(way(page, 'cowork').locator('[data-way-share]')).toHaveText(share('cowork', 6))
  await expect(way(page, 'runtime').locator('[data-way-share]')).toHaveText(share('runtime', 5))
  await expect(page.locator('[data-shared]')).toHaveText(said('companyMap.sources.ways.share.apart'))
  await shot(page, 'source-shares')
  await answersNow(id, 'slow')
  await page.reload()
  const slow = B('slow', { times: '4.5', count: 3, number: 3 })
  await expect(way(page, 'cowork').locator('[data-way-share]').nth(1)).toHaveText(slow)
  await inBothThemes(page)
  await shot(page, 'source-slow')
  await page.goto(sourcePath(org))
  await expect(row(page, cowork).locator('[data-source-load]')).toHaveText(slow)
  await answersNow(id, 'away')
  await page.reload()
  await expect(row(page, cowork).locator('[data-source-load]')).toContainText(/has given no answer since/)
  await inBothThemes(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'the list with a source that is away')
  await open(page, org, id)
  await expect(page.locator('[data-load="away"]')).toBeVisible()
  await answersNow(id, 'usual')
  await page.goto(sourcePath(org))
  await expect(row(page, cowork)).toBeVisible()
  await expect(page.locator('[data-source-load]')).toHaveCount(0)
})

test('under an answer over two sources stands what it cost each of them, and with the switch off nothing of it is there', async ({ page, org, scriptedModel }) => {
  test.setTimeout(240_000)
  sources = await twoSources(page, org)
  const { erp, support } = sources
  await change(page.request, org, erp, { budget: { atOnce: 3, hourMinutes: null, peopleOnly: null } })
  await useModel(org, await scriptedModel(answersWith([['open complaint', call('count_with_map', { query: TURNOVER_IN_ALL, check_query: TURNOVER_BY_REGION, row: 'last', unit: 'EUR', checked_how: 'As the sum of the regions' })]])))
  await openAsk(page, org)
  const one = await askMap(page, 'What did customers with an open complaint buy from us?')
  await ended(one, 'card')
  await one.locator('[data-worked-out-of]').click()
  const costs = one.locator('[data-plan-costs]')
  await expect(costs.getByRole('heading')).toHaveText(words('cost.title'))
  await expect(costs.locator('[data-cost]')).toHaveCount(2)
  await expect(costs).toContainText('Support')
  await expect(costs).toContainText(/ERP.*of your day.*places/)
  await look(costs, 'answer-costs')
  await inBothThemes(page)
  await look(costs, 'answer-costs-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await look(costs, 'answer-costs-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'what an answer cost, on a phone')
  await look(costs, 'answer-costs-phone')
  await page.setViewportSize(WIDE)

  await setCompanyMap(page, org, false)
  await open(page, org, support)
  await expect(page.locator('#data-limits')).toBeVisible()
  await expect(page.locator('#data-budget, #data-costs')).toHaveCount(0)
  await setCompanyMap(page, org, true)
})
