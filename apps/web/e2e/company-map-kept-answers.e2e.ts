/**
 * Kept answers that count with the company map (USE-3, docs/cloud/data-questions.md#a-page-over-the-company-map), on the local stack with one company in two systems and a scripted model:
 *
 * - An answer over two sources becomes a page that asks both of them again, and comes each Monday. Somebody changes what its number is: the page says so until it is read.
 * - A source that does not answer leaves no half of a number. Who may not ask one of the two sees no page, also by its address.
 * - A page that counts in the SQL of one database is offered the number of the map: tried first, then taken, with the keyboard alone, and after a line that was gone.
 * - Names that are hard to draw, a slow answer, two presses at once, Back, a second tab and a sign-in that ends.
 * - With the switch of the company map off, a page of a database is as it was before, and the page over the map is for nobody.
 *
 * What comes at 8 when a program is killed, and older values after a change: `apps/platform-api/src/company-map/kept/__tests__`.
 */
import type { Browser, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { answersWith, ask, call, ended, openAsk, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { readEntry } from './support/company-map.ts'
import { answersNow, ask as askSql, change, keep, keepMore, setDatabases } from './support/databases.ts'
import { dialog, inBothThemes, shot, WIDE, words } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, type StartScriptedModel, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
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

const PHONE = { width: 390, height: 844 }
const QUESTION = 'What did customers in the North and the South buy from us?'
/** The region stands in Support, and the invoices in ERP. The number is the one of the map. */
const IN_TWO_REGIONS = "select date_trunc('month') as month, turnover from customer where region in ('North', 'South') and during('2026') group by 1 order by 1"
const ERP_OF_TWO_REGIONS = "select sum(amount) from sales.invoices where customer_no::int % 4 in (0, 1) and sent_on >= date '2026-12-01' and sent_on < date '2027-01-01'"
const kept = (org: TestOrg, pageId = '') => `/o/${org.slug}/agents/data${pageId && `/${pageId}`}`
const answer = (page: Page, is: 'now' | 'kept' | 'none') => page.locator(`[data-page-answer="${is}"]`)
const value = (page: Page) => answer(page, 'now').locator('[data-answer-number]')
/** The number itself: how it is written, with its cents or without them, is for the tests of the card. */
const shows = (number: Locator, amount: number) => expect.poll(async () => Number(await number.getAttribute('data-answer-number', { timeout: 5_000 }).catch(() => null)), { timeout: 30_000 }).toBe(amount)
const byHand = async (page: Page, org: TestOrg, erp: string, statement: string): Promise<number> => Number((await askSql(page.request, org, erp, 'by hand', statement)).rows[0]![0])
const changed = (page: Page) => page.locator('[data-map-changed]')

/** Somebody asks over both sources and keeps the answer. Answers the id of its page, which is open then. */
async function keepOverBoth(page: Page, org: TestOrg, scriptedModel: StartScriptedModel): Promise<string> {
  await useModel(org, await scriptedModel(answersWith([['the North and the South', call('count_with_map', { query: IN_TWO_REGIONS, check_query: null, no_check: 'The map says how it is counted', row: 'last', value_column: 'turnover', label_column: 'month', unit: 'EUR', period: 'December 2026' })]])))
  await openAsk(page, org)
  const one = await ask(page, QUESTION)
  await ended(one, 'card')
  await one.locator('[data-keep-page]').click()
  await one.locator('[data-open-page]').click({ timeout: 30_000 })
  await expect(answer(page, 'now')).toBeVisible({ timeout: 30_000 })
  return new URL(page.url()).pathname.split('/').at(-1)!
}
/** On a phone nothing reaches past the edge, and a thumb hits everything. */
async function byThumb(browser: Browser, page: Page, path: string, open?: (phone: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
  try {
    const phone = await context.newPage()
    await phone.goto(path)
    await expect(phone.locator('[data-answer-number]').first()).toBeVisible({ timeout: 30_000 })
    await open?.(phone)
    expect(await onPhone(phone)).toEqual({ wide: [], small: [] })
  } finally {
    await context.close()
  }
}
/** So many sessions of the account of the connection the database takes: none at all, or (-1) as many as come. */
const letsIn = (sessions: 0 | -1): string => `do $$ declare who text; begin
  select distinct grantee into strict who from information_schema.role_table_grants where table_schema = 'sales' and table_name = 'invoices' and grantee <> current_user;
  execute format('alter role %I connection limit ${sessions}', who);
  perform pg_terminate_backend(pid) from pg_stat_activity where usename = who and ${sessions} = 0;
end $$`
/** What an entry says from now on, approved with a note. */
async function changeEntry(page: Page, org: TestOrg, kind: 'number', entryId: string, more: Record<string, unknown>, note: string): Promise<void> {
  const client = platformClient(page.request)
  const params = { orgId: org.id, kind, entryId }
  const before = await readEntry(page, org, `${kind}/${entryId}`)
  await client.call('companyMap.change', { params, body: { revision: before.revision, content: { ...before.content, ...more }, note: '' } } as never)
  const { digest: seen, revision } = await readEntry(page, org, `${kind}/${entryId}`)
  await client.call('companyMap.decide', { params, body: { decision: 'approve', seen, revision, note } })
}

test('an answer over two sources is kept, comes each Monday at 8, and says what changed in the company map until it is read', async ({ page, browser, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of 50\d/)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  const turnover = await byHand(page, org, sources.erp, ERP_OF_TWO_REGIONS)
  const id = await keepOverBoth(page, org, scriptedModel)
  await expect(page.getByRole('heading', { level: 1, name: QUESTION })).toBeVisible()
  await shows(value(page), turnover)
  await expect(page.locator('[data-page-about]')).toContainText('From ERP and Support.')
  // it is not bound to the version of today
  await expect(page.locator('[data-map-version]')).toContainText('it counts as the map says it on that day')
  await expect(changed(page)).toHaveCount(0)
  await expect(page.locator('[data-use-number]')).toHaveCount(0)

  // what both say now, and not what was kept
  await sources.inErp("insert into sales.invoices values (900001, '0000000012', 1000.00, date '2026-12-15')")
  await page.locator('[data-ask-again]').click()
  await shows(value(page), turnover + 1_000)

  await page.locator('[data-each-monday]').click()
  const clock = dialog(page, 'data-schedule')
  await expect(clock.locator('[data-day="1"]')).toBeChecked()
  await expect(clock.locator('[data-time]')).toHaveValue('08:00')
  await expect(clock).toContainText(words('clock.away_severalSources'))
  await inBothThemes(page)
  await clock.locator('[data-save-schedule]').click()
  const schedule = page.locator('[data-schedule]')
  await expect(schedule).toContainText('Each Monday at')
  await schedule.locator('[data-send-now]').click()
  await schedule.locator('[data-runs] summary').click()
  await expect(schedule.locator('[data-run="sent"]')).toBeVisible({ timeout: 40_000 })

  // an invoice of up to 20 euros does not count any more
  const note = 'Small amounts are a fee, as agreed with Finance.'
  await changeEntry(page, org, 'number', 'turnover', { where: 'amount > 20' }, note)
  await page.reload()
  await expect(changed(page)).toHaveAttribute('data-map-changed', '1')
  await expect(changed(page)).toContainText('Turnover')
  await expect(changed(page)).toContainText(note)
  const less = await byHand(page, org, sources.erp, `${ERP_OF_TWO_REGIONS} and amount > 20`)
  expect(less).toBeLessThan(turnover + 1_000)
  await shows(value(page), less)
  await shot(page, 'kept-changed')
  await inBothThemes(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'kept-changed-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize(PHONE)
  await expectNoSidewaysScroll(page, 'a page whose number changed, on a phone')
  await shot(page, 'kept-changed-phone')
  await page.setViewportSize(WIDE)
  await byThumb(browser, page, kept(org, id))

  // it is read once, with the keyboard, and the focus goes on from there
  await page.locator('[data-changes-read]').focus()
  await page.keyboard.press('Enter')
  await expect(changed(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  await page.reload()
  await shows(value(page), less)
  await expect(changed(page)).toHaveCount(0)

  // at the time of the schedule the ERP is away: the page says that, and when it is tried again
  await sources.inErp(letsIn(0))
  await schedule.locator('[data-send-now]').click()
  await expect(schedule.locator('[data-last-time="waiting"]')).toContainText('ERP', { timeout: 40_000 })
  await inBothThemes(page)
  await shot(page, 'kept-last-time')
  await sources.inErp(letsIn(-1))
  await answersNow(sources.erp, 'usual')
  await expect(async () => {
    await page.locator('[data-ask-again]').click()
    await expect(page.locator('[data-ask-again]')).toBeEnabled({ timeout: 10_000 })
    await expect(page.locator('[data-no-number]')).toHaveCount(0)
    await expect(value(page)).toBeVisible()
  }).toPass({ timeout: 60_000 })

  // a table of one of the two is gone: no half of a number, and the one of before below it
  await sources.inErp('alter table sales.invoices rename to invoices_gone')
  await page.locator('[data-ask-again]').click()
  await expect(page.locator('[data-no-number]')).toContainText('ERP', { timeout: 30_000 })
  await expect(answer(page, 'kept').or(answer(page, 'now')).locator('[data-answer-number]')).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'kept-gone')
  expect(page.url()).toContain(id)
})

test('who may not ask one of the two sources sees no page over both, in no list and not by its address', async ({ page, org, scriptedModel, addMember, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (403|404)/)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  const id = await keepOverBoth(page, org, scriptedModel)
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'editor@acme.test', kept(org, id))
  await expect(value(page)).toBeVisible({ timeout: 30_000 })
  for (const name of ['change-page', 'delete-page', 'keep-numbers', 'use-number']) await expect(page.locator(`[data-${name}]`)).toHaveCount(0)

  await signInAs(page, org.owner.email, '/account')
  await change(page.request, org, sources.erp, { audience: { of: 'people', people: [] } })
  await signInAs(page, 'editor@acme.test', kept(org))
  await expect(page.locator('[data-no-page]')).toBeVisible()
  await page.goto(kept(org, id))
  await expect(page.locator('[data-page-gone]')).toBeVisible()
  const text = await page.locator('body').textContent()
  for (const hidden of [QUESTION, 'ERP', 'Turnover']) expect(text).not.toContain(hidden)
  await expectNoSeriousViolations(page)
  await signInAs(page, 'viewer@acme.test', kept(org, id))
  await expect(page.locator('[data-may-not-ask]')).toBeVisible()
})

test('a page of one database takes the number of the map after it was tried, with the keyboard alone and after a line that was gone', async ({ page, browser, org, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 50\d|Failed to load resource/)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  const before = await keep(page.request, org, sources.erp, { title: 'Turnover of all customers', statement: 'select sum(amount) as turnover from sales.invoices', look: { unit: 'EUR' } })
  const all = await byHand(page, org, sources.erp, 'select sum(amount) from sales.invoices')
  await page.goto(kept(org, before.id))
  await shows(value(page), all)
  const offer = page.locator('[data-map-numbers]')
  await expect(offer).toContainText('Turnover')
  await shot(page, 'number-offer')
  await page.locator('[data-each-monday]').click()
  await dialog(page, 'data-schedule').locator('[data-save-schedule]').click()
  await expect(page.locator('[data-schedule]')).toHaveCount(1)

  await offer.locator('[data-use-number]').focus()
  await page.keyboard.press('Enter')
  const form = dialog(page, 'data-use-number')
  await expect(form.locator('[data-during]')).toBeVisible()
  await expect(form.locator('[data-take-number]')).toBeDisabled()
  await inBothThemes(page)
  // all days that there are, so that it is the same on each day of the calendar
  await form.locator('[data-during]').focus()
  await form.locator('[data-during]').selectOption('')
  // the line is gone once: a sentence, and what was chosen is still there
  let isLost = false
  await page.route('**/data-pages/*/number', async (route) => {
    if (isLost) return route.fallback()
    isLost = true
    await route.abort('connectionreset')
  })
  await form.locator('[data-try-number]').focus()
  await page.keyboard.press('Enter')
  await expect(form.locator('[data-refused]')).toBeVisible({ timeout: 30_000 })
  await expect(form.locator('[data-during]')).toHaveValue('')
  await form.locator('[data-try-number]').focus()
  await page.keyboard.press('Enter')
  await shows(form.locator('[data-answer-number]'), all)
  await expect(form.locator('[data-page-says]')).toContainText(/The page says .*\d.* now\./)
  await expect(form.locator('[data-number-then]')).toContainText(words('number.schedules_one', { count: 1, number: 1 }))
  await shot(page, 'number-tried')
  await inBothThemes(page)
  await page.setViewportSize(PHONE)
  await expectNoSidewaysScroll(page, 'the number of the map, on a phone')
  await shot(page, 'number-tried-phone', false)
  await page.setViewportSize(WIDE)
  await byThumb(browser, page, kept(org, before.id), async (phone) => {
    await phone.locator('[data-use-number]').tap()
    await expect(dialog(phone, 'data-use-number').locator('[data-try-number]')).toBeVisible()
  })

  // Escape closes it and nothing was changed by trying
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-use-number]')).toBeFocused()
  await page.reload()
  await expect(offer).toBeVisible()
  await page.locator('[data-use-number]').press('Enter')
  // another choice asks anew: a line for each month
  await form.locator('[data-during]').selectOption('')
  await form.locator('[data-by]').selectOption('month')
  await form.locator('[data-try-number]').press('Enter')
  await expect(form.locator('[data-page-says]')).not.toBeEmpty({ timeout: 30_000 })
  await form.locator('[data-by]').selectOption('')
  await expect(form.locator('[data-page-says]')).toBeEmpty()
  await expect(form.locator('[data-take-number]')).toBeDisabled()
  await form.locator('[data-try-number]').press('Enter')
  await expect(form.locator('[data-page-says]')).not.toBeEmpty({ timeout: 30_000 })
  await form.locator('[data-take-number]').press('Enter')
  await expect(form).toHaveCount(0, { timeout: 30_000 })
  await expect(offer).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  await expect(page.getByRole('heading', { level: 1, name: 'Turnover of all customers' })).toBeVisible()
  // the number that was tried a moment ago stands there, and it asks the source again like each page
  await shows(answer(page, 'kept').locator('[data-answer-number]'), all)
  await expect(page.locator('[data-schedule]')).toHaveCount(1)
  await page.locator('[data-ask-again]').click()
  await shows(value(page), all)
  expect(page.url()).toContain(before.id)
  await inBothThemes(page)
})

test('a name that is hard to draw, a slow answer, two presses at once, Back and a sign-in that ends: it happens once, and the page says what goes on', async ({ page, org, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (401|409)/)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  const name = `<b>Größe</b> 😀 שלום & دفع ${'w'.repeat(160)}`
  await changeEntry(page, org, 'number', 'turnover', { title: name, also: ['Turnover'] }, '')
  const { id } = await keep(page.request, org, sources.erp, { title: 'Turnover of all customers', statement: 'select sum(amount) as turnover from sales.invoices', look: { unit: 'EUR' } })
  await page.goto(kept(org, id))
  await expect(page.locator('[data-map-numbers]')).toContainText('<b>Größe</b> 😀')
  await expectNoSidewaysScroll(page, 'a number with a long name')
  await page.locator('[data-use-number]').click()
  const form = dialog(page, 'data-use-number')
  await expect(form.locator('[data-number]')).toContainText('<b>Größe</b> 😀 שלום & دفع')
  await expect(form.locator('b')).toHaveCount(0)
  await form.locator('[data-during]').selectOption('')
  await shot(page, 'number-long-name')
  // 200 % of 1440 pixels
  await page.setViewportSize({ width: 720, height: 450 })
  await expectNoSidewaysScroll(page, 'the number of the map at 200 %')
  await page.setViewportSize(WIDE)

  // the answer takes its time: the page says so, and a second press asks nothing more
  const asked: boolean[] = []
  await page.route('**/data-pages/*/number', async (route) => {
    asked.push((route.request().postDataJSON() as { keep: boolean }).keep)
    await new Promise((done) => setTimeout(done, 2_000))
    await route.fallback()
  })
  await form.locator('[data-try-number]').dblclick()
  await expect(form.locator('[data-try-number]')).toHaveText(words('number.trying'))
  await expect(form.locator('[data-take-number]')).toBeDisabled()
  await expect(form.locator('[data-answer-number]')).toBeVisible({ timeout: 30_000 })
  expect(asked).toEqual([false])
  await form.locator('[data-take-number]').dblclick()
  await expect(form).toHaveCount(0, { timeout: 30_000 })
  expect(asked).toEqual([false, true])
  await expect(page.locator('[data-map-numbers]')).toHaveCount(0)
  await expect(page.locator('[data-answer-number]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the page over a number with a long name')

  // Back and Forward lead to the same page, and a second tab shows the same
  await page.locator('[data-back]').click()
  await expect(page.locator('[data-page]')).toHaveCount(1)
  await page.goBack()
  await expect(value(page)).toBeVisible({ timeout: 30_000 })
  await page.goForward()
  await expect(page.locator('[data-page]')).toHaveCount(1)
  const other = await page.context().newPage()
  await other.goto(kept(org, id))
  await expect(value(other)).toBeVisible({ timeout: 30_000 })
  await expect(other.locator('[data-map-version]')).toBeVisible()

  // the sign-in ends: after it the person is at their page again
  await signInEnds(other, other.locator('[data-ask-again]'))
  expect(new URL(other.url()).search).toContain(id)
  await other.close()
})

test('with the company map switched off, a page of a database is as before, and the page over the map is for nobody', async ({ page, org, scriptedModel, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of (403|404)/)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  const overBoth = await keepOverBoth(page, org, scriptedModel)
  const { id } = await keep(page.request, org, sources.erp, { title: 'Turnover of all customers', statement: 'select sum(amount) as turnover from sales.invoices', look: { unit: 'EUR' } })
  await setCompanyMap(page, org, false)
  await page.goto(kept(org))
  await expect(page.locator('[data-page]')).toHaveCount(1)
  await expect(page.locator('[data-page]')).toContainText('Turnover of all customers')
  await page.goto(kept(org, id))
  await expect(value(page)).toBeVisible()
  await expect(page.locator('[data-map-numbers], [data-use-number], [data-map-changed]')).toHaveCount(0)
  await page.goto(kept(org, overBoth))
  await expect(page.locator('[data-page-gone]')).toBeVisible()
  await expect(page.getByText(QUESTION)).toHaveCount(0)
  await setCompanyMap(page, org, true)
  await page.goto(kept(org, overBoth))
  await expect(value(page)).toBeVisible({ timeout: 30_000 })
})

test('@speed among 1,000 kept answers, the page over two sources stands within a second', async ({ page, org, scriptedModel }) => {
  test.setTimeout(300_000)
  sources = await twoSources(page, org)
  await page.setViewportSize(WIDE)
  const id = await keepOverBoth(page, org, scriptedModel)
  await keep(page.request, org, sources.erp, { title: 'Turnover of all customers', statement: 'select sum(amount) as turnover from sales.invoices', look: { unit: 'EUR' } })
  await keepMore(sources.erp, 1_000)
  await page.goto(kept(org))
  const [list, one] = [[] as number[], [] as number[]]
  for (let n = 0; n < 20; n++) {
    await page.locator('[data-find-page]').fill(QUESTION)
    await expect(page.locator('[data-page]')).toHaveCount(1)
    const pressed = performance.now()
    await page.locator('[data-page] a').click()
    await expect(page.locator('[data-answer-number]').first()).toBeVisible()
    one.push(performance.now() - pressed)
    expect(page.url()).toContain(id)
    const back = performance.now()
    await page.locator('[data-back]').click()
    await expect(page.locator('[data-page]').first()).toBeVisible()
    list.push(performance.now() - back)
  }
  const p95 = { page: percentile(one, 0.95), list: percentile(list, 0.95) }
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (await budgetCounts(page)) for (const ms of Object.values(p95)) expect(ms).toBeLessThan(1_000)
})
