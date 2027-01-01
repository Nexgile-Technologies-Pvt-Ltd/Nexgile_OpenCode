/**
 * Answers about data that people keep (WIS-5, docs/cloud/data-questions.md), on the local stack with a made-up shop in its PostgreSQL:
 *
 * - From Cowork to the list, to a page that asks its database again, to "Each Monday at 8", to an answer that is sent now, and to the end of the page.
 * - Whoever may not ask the database sees no page of it, not even its title. After a column was hidden no old number shows.
 * - A database that is away, a question without rows, a save that is lost, two tabs, and a page that is gone each say what is so. What was typed stays.
 * - The notes on tables and words: written, changed, deleted, by two people at once.
 * - 1,000 pages stand within a second; the longest title, 200 % and a narrow phone; a personal space.
 * - With the switch off there is no page and no link to it.
 *
 * How an answer comes out of a chat is in cowork-data-questions.e2e.ts.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { bodyOf, change, closeShop, connect, inShop, keep, keepMore, openShop, setDatabases, type Shop } from './support/databases.ts'
import { dialog, inBothThemes, pathOf, shot, WIDE, words } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let shop: Shop
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setDatabases(page.request, org, true)
  shop = await openShop(`pages_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setDatabases(page.request, org, false)
  await closeShop(shop)
})

const kept = (org: TestOrg, pageId = '') => `/o/${org.slug}/agents/data${pageId && `/${pageId}`}`
const answer = (page: Page, is: 'now' | 'kept' | 'none') => page.locator(`[data-page-answer="${is}"]`)
const value = (page: Page) => page.locator('[data-answer-number]')
const WEEKS = "SELECT to_char(date_trunc('week', paid_at), 'DD Mon') AS week, count(*) AS orders FROM sales.orders WHERE NOT is_test GROUP BY date_trunc('week', paid_at) ORDER BY date_trunc('week', paid_at)"
const LAST = "SELECT count(*) AS n FROM sales.orders WHERE NOT is_test AND paid_at >= '2026-12-28'"
const ofWeeks = { title: 'How many orders came last week?', statement: WEEKS, second: LAST, look: { unit: 'orders', labelColumn: 'week', valueColumn: 'orders', checkedHow: 'from the orders of that week alone' } }
async function salesOf(page: Page, org: TestOrg): Promise<string> {
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  return id
}

test('a kept answer asks its database when it is opened, comes each Monday at 8, and goes away', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-answers]').click()
  await expect(page.locator('[data-no-page]')).toContainText(words('answer.keep'))
  await inBothThemes(page)
  const connectionId = await salesOf(page, org)
  await keep(page.request, org, connectionId, ofWeeks)
  await page.reload()
  await page.locator('[data-page] a').click()

  await expect(answer(page, 'now')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: ofWeeks.title })).toBeFocused()
  await expect(value(page)).toContainText('orders')
  const before = await value(page).textContent()
  // what the database says now, and not what was kept
  await inShop(shop, "INSERT INTO sales.orders SELECT 20000 + n, 1, 1, timestamptz '2027-01-01 12:00Z', false FROM generate_series(1, 1000) n")
  await page.locator('[data-ask-again]').click()
  await expect.poll(() => value(page).textContent()).not.toBe(before)
  await expect(page.locator('[data-answer-check="same"]')).toBeVisible()

  await page.locator('[data-each-monday]').click()
  const clock = dialog(page, 'data-schedule')
  await expect(clock.locator('[data-day="1"]')).toBeChecked()
  await expect(clock.locator('[data-time]')).toHaveValue('08:00')
  await inBothThemes(page)
  // no day is no schedule
  await clock.getByText('Mon', { exact: true }).click()
  await expect(clock.locator('[data-save-schedule]')).toBeDisabled()
  await clock.getByText('Mon', { exact: true }).click()
  await clock.locator('[data-save-schedule]').click()
  const schedule = page.locator('[data-schedule]')
  await expect(schedule).toContainText('Each Monday at')
  await expect(schedule).toContainText(words('clock.to.me'))
  await expect(page.locator('[data-each-monday]')).toHaveCount(0)
  await schedule.locator('[data-send-now]').click()
  await schedule.locator('[data-runs] summary').click()
  await expect(schedule.locator('[data-run="sent"]')).toBeVisible({ timeout: 30_000 })
  await shot(page, 'page-light')
  await inBothThemes(page)

  await schedule.locator('[data-change-schedule]').click()
  await clock.locator('[data-choice="month"]').check()
  await clock.locator('[data-month-day]').selectOption('28')
  await clock.locator('[data-time]').fill('17:30')
  await clock.locator('[data-choice="left_out"]').check()
  await clock.locator('[data-save-schedule]').click()
  await expect(schedule).toContainText('On day 28 of each month')
  await expect(schedule).toContainText(words('clock.away.left_outShort'))
  await schedule.locator('[data-pause-schedule="true"]').click()
  await expect(schedule).toContainText(words('clock.state.paused'))
  await expect(schedule.locator('[data-send-now]')).toHaveCount(0)
  await schedule.locator('[data-pause-schedule="false"]').click()
  await expect(schedule.locator('[data-said="schedule"]')).toHaveText(words('clock.state.on'))

  // it opens with its kept numbers from now on, and says of when they are
  await page.locator('[data-change-page]').click()
  await dialog(page, 'data-page').locator('[data-page-title]').fill('Orders of a week')
  await dialog(page, 'data-page').locator('[data-choice="kept"]').check()
  await dialog(page, 'data-page').locator('[data-save-page]').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Orders of a week' })).toBeVisible()
  await page.locator('[data-keep-numbers]').click()
  await expect(page.locator('[data-answer-number]')).toBeVisible()
  await page.reload()
  await expect(answer(page, 'kept')).toBeVisible()
  await expect(page.locator('[data-kept-at]')).toContainText('Numbers of')

  await schedule.locator('[data-delete-schedule]').click()
  await dialog(page, 'data-schedule-delete').locator('[data-confirm]').click()
  await expect(schedule).toHaveCount(0)
  await page.locator('[data-delete-page]').click()
  await inBothThemes(page)
  await dialog(page, 'data-page-delete').locator('[data-confirm]').click()
  await expect(page).toHaveURL(new RegExp(`${kept(org)}$`))
  await expect(page.locator('[data-no-page]')).toBeVisible()
  // Back does not lead to a page that is gone
  await page.goBack()
  await expect(page.locator('[data-page-gone]')).toHaveCount(0)
})

test('whoever may not ask the database sees no page of it, and no number that is hidden now', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (403|404)/)
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  const mine = await keep(page.request, org, connectionId, { ...ofWeeks, opensWith: 'kept' })
  const mail = await keep(page.request, org, connectionId, { title: 'Customers with an address', statement: 'SELECT count(email) AS n FROM sales.customers', opensWith: 'kept' })
  const editor = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')

  await signInAs(page, 'editor@acme.test', kept(org, mine.id))
  await expect(answer(page, 'kept')).toBeVisible()
  for (const name of ['change-page', 'delete-page', 'keep-numbers']) await expect(page.locator(`[data-${name}]`)).toHaveCount(0)
  await page.locator('[data-ask-again]').click()
  await expect(answer(page, 'now')).toBeVisible()
  await page.locator('[data-each-monday]').click()
  await dialog(page, 'data-schedule').locator('[data-save-schedule]').click()
  await expect(page.locator('[data-schedule]')).toHaveCount(1)

  // the owner hides the column of the one page. Its old number is gone at once, and the reason stands there
  await signInAs(page, org.owner.email, '/unsubscribe')
  await change(page.request, org, connectionId, { hidden: [{ schema: null, table: null, column: 'email', shown: 'nothing' }] })
  await page.goto(kept(org, mail.id))
  await expect(page.locator('[data-no-number="closed"]')).toBeVisible()
  await expect(answer(page, 'none')).toBeVisible()
  await expect(value(page)).toHaveCount(0)
  await inBothThemes(page)
  // the owner sees the schedule of nobody else, and how many go with the page
  await page.goto(kept(org, mine.id))
  await expect(page.locator('[data-schedule]')).toHaveCount(0)
  await page.locator('[data-delete-page]').click()
  await expect(dialog(page, 'data-page-delete')).toContainText(words('page.remove.schedules_one', { count: 1, number: 1 }))
  await page.keyboard.press('Escape')

  // the database is for others now
  await change(page.request, org, connectionId, { audience: { of: 'people', people: [] } })
  await signInAs(page, 'editor@acme.test', kept(org))
  await expect(page.locator('[data-no-page]')).toBeVisible()
  await expect(page.getByText(ofWeeks.title)).toHaveCount(0)
  await page.goto(kept(org, mine.id))
  await expect(page.locator('[data-page-gone]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await expect(page.getByText(ofWeeks.title)).toHaveCount(0)
  void editor

  await signInAs(page, 'viewer@acme.test', kept(org, mine.id))
  await expect(page.locator('[data-may-not-ask]')).toBeVisible()
  await inBothThemes(page)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-open-answers]')).toHaveCount(0)
})

test('a database that is away, no rows, a save that is lost and two tabs: each says what is so, and nothing is lost', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (404|409|503)|Failed to load resource/)
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  const { id } = await keep(page.request, org, connectionId, ofWeeks)
  await page.goto(kept(org, id))
  await expect(answer(page, 'now')).toBeVisible()

  // two tabs change it: the second one hears of it, and keeps what was typed
  const other = await page.context().newPage()
  await other.goto(kept(org, id))
  await expect(answer(other, 'now')).toBeVisible()
  await other.locator('[data-change-page]').click()
  await dialog(other, 'data-page').locator('[data-page-title]').fill('What the other tab says')
  await page.locator('[data-change-page]').click()
  await dialog(page, 'data-page').locator('[data-page-title]').fill('What this tab says')
  await dialog(page, 'data-page').locator('[data-save-page]').click()
  await expect(dialog(page, 'data-page')).toHaveCount(0)
  await dialog(other, 'data-page').locator('[data-save-page]').click()
  await expect(dialog(other, 'data-page').locator('[data-refused]')).toContainText(words('kept.changed'))
  await expect(dialog(other, 'data-page').locator('[data-page-title]')).toHaveValue('What the other tab says')
  await expectNoSeriousViolations(other)
  await dialog(other, 'data-page').locator('[data-save-page]').click()
  await expect(other.getByRole('heading', { level: 1, name: 'What the other tab says' })).toBeVisible()
  await other.close()

  // a save that is lost on the way: the second press makes one schedule and not two
  let isLost = false
  await page.route('**/data-pages/*/schedules', async (route) => {
    if (isLost) return route.fallback()
    isLost = true
    await route.fetch()
    await route.abort('connectionreset')
  })
  await page.locator('[data-each-monday]').click()
  await dialog(page, 'data-schedule').locator('[data-save-schedule]').click()
  await expect(dialog(page, 'data-schedule').locator('[data-refused]')).toBeVisible({ timeout: 30_000 })
  await dialog(page, 'data-schedule').locator('[data-save-schedule]').click()
  await expect(page.locator('[data-schedule]')).toHaveCount(1)

  // nothing was bought any more
  await inShop(shop, 'DELETE FROM sales.orders')
  await page.locator('[data-ask-again]').click()
  await expect(page.locator('[data-no-number="no_rows"]')).toBeVisible()
  // the numbers of before stand below, with their time
  await expect(page.locator('[data-answer-number]')).toBeVisible()
  await inBothThemes(page)

  // … and then the server of the shop is gone
  await closeShop(shop)
  await page.reload()
  await expect(page.locator('[data-no-number]')).toBeVisible({ timeout: 30_000 })
  await expect(answer(page, 'kept')).toBeVisible()
  await expect(page.locator('[data-kept-at]')).toBeVisible()
  await shot(page, 'page-away')

  // it is deleted in another window meanwhile
  await platformClient(page.request).call('data.deletePage', { params: { orgId: org.id, pageId: id } })
  await page.locator('[data-change-page]').click()
  await dialog(page, 'data-page').locator('[data-page-title]').fill('Too late')
  // coming back to the window reads the page again, but not under somebody who writes
  await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
  await dialog(page, 'data-page').locator('[data-save-page]').click()
  await expect(dialog(page, 'data-page').locator('[data-refused]')).toContainText(words('kept.gone'))
  await expect(dialog(page, 'data-page').locator('[data-page-title]')).toHaveValue('Too late')
  await page.goto(kept(org, id))
  await expect(page.locator('[data-page-gone]')).toBeVisible()
  await page.goto(kept(org, 'no-page-at-all'))
  await expect(page.getByText(words('page.gone'))).toBeVisible()
})

test('notes on a table and on a word are written, changed and deleted, also by two people at once', async ({ page, browser, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (400|404|409)/)
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  await addMember(org, 'editor@acme.test', 'editor')
  await page.goto(pathOf(org, connectionId))
  await expect(page.locator('[data-no-notes]')).toBeVisible()
  await page.locator('[data-add-note]').click()
  const form = dialog(page, 'data-note')
  await expect(form.locator('[data-save-note]')).toBeDisabled()
  await form.locator('[data-note-table]').fill('sales.nothing')
  await form.locator('[data-note-text]').fill('It ends in March.')
  await inBothThemes(page)
  await form.locator('[data-save-note]').click()
  await expect(form.locator('[data-refused]')).toContainText(words('notes.noTable'))
  await form.locator('[data-note-table]').fill('sales.orders')
  await form.locator('[data-save-note]').click()
  await expect(form).toHaveCount(0)
  const note = page.locator('[data-note]')
  await expect(note).toContainText('sales.orders: It ends in March.')

  await page.locator('[data-add-note]').click()
  await form.locator('[data-choice="term"]').check()
  await form.locator('[data-note-term]').fill('active customer')
  await form.locator('[data-note-text]').fill('One with a paid order in the last 90 days.')
  await page.keyboard.press('Enter')
  await expect(note).toHaveCount(2)
  await inBothThemes(page)

  // an Editor reads them, writes another one about the same word, and changes only that one
  const second = await browser.newContext()
  const hers = await second.newPage()
  await signInAs(hers, 'editor@acme.test', pathOf(org, connectionId))
  await expect(hers.locator('[data-note]')).toHaveCount(2)
  await expect(hers.locator('[data-change-note]')).toHaveCount(0)
  await hers.locator('[data-add-note]').click()
  await dialog(hers, 'data-note').locator('[data-choice="term"]').check()
  await dialog(hers, 'data-note').locator('[data-note-term]').fill('Active  Customer')
  await dialog(hers, 'data-note').locator('[data-note-text]').fill('One who signed in this month.')
  await dialog(hers, 'data-note').locator('[data-save-note]').click()
  await expect(hers.locator('[data-note]')).toHaveCount(3)
  await expect(hers.locator('[data-change-note]')).toHaveCount(1)
  await expect(hers.getByText(words('notes.others_one', { count: 1, number: 1 })).first()).toBeVisible()

  // the owner changes it at the same moment
  await hers.locator('[data-change-note]').click()
  await dialog(hers, 'data-note').locator('[data-note-text]').fill('One who signed in this week.')
  await page.reload()
  await page.locator('[data-note]').filter({ hasText: 'signed in this month' }).locator('[data-change-note]').click()
  await form.locator('[data-note-text]').fill('One who signed in today.')
  await form.locator('[data-save-note]').click()
  await expect(form).toHaveCount(0)
  await dialog(hers, 'data-note').locator('[data-save-note]').click()
  await expect(dialog(hers, 'data-note').locator('[data-refused]')).toContainText(words('kept.changed'))
  await expect(dialog(hers, 'data-note').locator('[data-note-text]')).toHaveValue('One who signed in this week.')
  await dialog(hers, 'data-note').locator('[data-save-note]').click()
  await expect(dialog(hers, 'data-note')).toHaveCount(0)
  await expect(hers.getByText('One who signed in this week.')).toBeVisible()
  await second.close()

  await page.reload()
  await page.locator('[data-note]').filter({ hasText: 'this week' }).locator('[data-delete-note]').click()
  await dialog(page, 'data-note-delete').locator('[data-confirm]').click()
  await expect(note).toHaveCount(2)
})

test('@speed 1,000 kept answers stand within a second and are found; the longest title, 200 % and a narrow phone', async ({ page, org }) => {
  test.setTimeout(240_000)
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  const long = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(120)}`.slice(0, 120)
  const { id } = await keep(page.request, org, connectionId, { ...ofWeeks, title: long })
  await keepMore(connectionId, 1_000)
  const times: Record<'list' | 'page' | 'find', number[]> = { list: [], page: [], find: [] }
  const since = async (kind: keyof typeof times, what: () => Promise<void>) => { const begun = performance.now(); await what(); times[kind].push(performance.now() - begun) }
  await page.goto(kept(org))
  await expect(page.locator('[data-page]')).toHaveCount(50)
  for (let n = 0; n < 20; n++) {
    await since('find', async () => {
      await page.locator('[data-find-page]').fill(`answer ${n + 101}`)
      await expect(page.locator('[data-page]').first()).toContainText(`answer ${n + 101}`)
      await expect(page.locator('[data-page]')).toHaveCount(1)
    })
    await since('page', async () => {
      await page.locator('[data-page] a').click()
      await expect(page.locator('[data-answer-number]')).toBeVisible()
    })
    await since('list', async () => {
      await page.locator('[data-back]').click()
      await expect(page.locator('[data-page]')).toHaveCount(50)
    })
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, Math.round(all.sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!)]))
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (await budgetCounts(page)) for (const ms of Object.values(p95)) expect(ms).toBeLessThan(1_000)
  await page.locator('[data-more]').click()
  await expect(page.locator('[data-page]')).toHaveCount(100)

  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 740 }, { width: 720, height: 450 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size)
    await page.goto(kept(org))
    await expect(page.locator('[data-page]')).toHaveCount(50)
    await expectNoSidewaysScroll(page, `the list at ${size.width} px`)
    await page.goto(kept(org, id))
    await expect(answer(page, 'now')).toBeVisible()
    await expectNoSidewaysScroll(page, `a page at ${size.width} px`)
    if (size.width === 390) { await shot(page, 'page-390'); await inBothThemes(page) }
    await page.locator('[data-each-monday]').click()
    await expect(dialog(page, 'data-schedule').locator('[data-save-schedule]')).toBeVisible()
    await expectNoSidewaysScroll(page, `the schedule at ${size.width} px`)
    await page.keyboard.press('Escape')
  }
})

test('with the switch off there is no page and no link to it, also when it is turned off while one is open', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 403/)
  const connectionId = await salesOf(page, org)
  const { id } = await keep(page.request, org, connectionId, ofWeeks)
  await page.goto(kept(org, id))
  await expect(answer(page, 'now')).toBeVisible()
  await setDatabases(page.request, org, false)
  await page.locator('[data-ask-again]').click()
  await expect(page.getByText(en('web.flags.disabled')).first()).toBeVisible()
  await page.goto(kept(org))
  await expect(page.locator('[data-pages], [data-no-page]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-open-answers]')).toHaveCount(0)
})
