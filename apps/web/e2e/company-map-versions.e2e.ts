/**
 * The versions of the company map (CMP-7, docs/cloud/company-map-versions.md) on the local stack, with the made-up company as its source:
 *
 * - Somebody changes what counts as turnover. Whoever approves sees what it was and what it will be, and the tab Versions says the same. One press goes back.
 * - Who may not approve has no way back; who may not ask the source sees nothing of it, and is not told that something is missing.
 * - The source is away, the platform says no, somebody else was faster, a line is lost: nothing counts in silence, and what was typed stays.
 * - On a phone, in the dark, with the keyboard alone.
 */
import type { Browser, Page } from '@playwright/test'
import type { CompanyMapVersions } from '@nexgile/platform-client'
import { askable, setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, asPerson, card, decide, hasDecided, openEntry, ORDER, readEntry, sendDrafts, TURNOVER } from './support/company-map.ts'
import { ask, closeShop, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const SECOND = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OTHER = 'owner@globex.test'
const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.${key}`, values)
const path = (org: Pick<TestOrg, 'slug'>, query = '') => `/o/${org.slug}/map/versions${query && `?${query}`}`

let shop: Shop | undefined
let connectionId = ''
test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop, connectionId } = await askable(page, org))
  await page.setViewportSize({ width: 1440, height: 900 })
  await addMember(org, SECOND, 'admin')
  await addMember(org, EDITOR, 'editor')
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop).catch(() => {})
  shop = undefined
})

const TAKINGS = { id: 'takings', title: 'Takings', description: 'What the shop says for the turnover.', stands_for: { number: 'turnover' } }
/** The turnover counts, and a word stands for it: three versions, which the owner did not write. Whoever wrote a text cannot bring it back alone. */
const counts = (org: TestOrg, browser: Browser): Promise<void> => asPerson(browser, org, EDITOR, async (hers) => {
  await sendDrafts(hers, org, [{ kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER }, { kind: 'word', content: TAKINGS }])
  await asPerson(browser, org, SECOND, (theirs) => approveAll(theirs, org, ['object/shop-order', 'number/turnover', 'word/takings']))
})
/** Only what was paid counts from now on, once somebody else says yes. */
async function nowOnly(page: Page, org: TestOrg, where: string, note = ''): Promise<void> {
  const { revision, content } = await readEntry(page, org, 'number/turnover')
  await platformClient(page.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'turnover' }, body: { revision, content: { ...content, where }, note } })
}
const listOf = (page: Page, org: TestOrg): Promise<CompanyMapVersions> => platformClient(page.request).call('companyMapVersions.list', { params: { orgId: org.id }, query: {} })
const comparison = (page: Page) => page.locator('[data-comparison]')
const openVersions = async (page: Page, org: TestOrg, query = '') => {
  await page.goto(path(org, query))
  await expect(page.locator('[data-versions]').first()).toBeAttached({ timeout: 60_000 })
}
/** The digits of an amount, however it is written. */
const digits = (text: string | null) => (text ?? '').replace(/[^\d.-]/g, '')
/** What a page says of both values, by the name of the period. */
const values = async (page: Page): Promise<Record<string, [string, string]>> => {
  await expect(page.locator('[data-values="said"]')).toBeVisible({ timeout: 30_000 })
  const read: Record<string, [string, string]> = {}
  for (const period of await page.locator('[data-values-of]').all()) {
    read[(await period.getAttribute('data-values-of'))!] = [digits(await period.locator('[data-value="before"] strong').textContent()), digits(await period.locator('[data-value="after"] strong').textContent())]
  }
  return read
}
/** Counted in the source by hand, beside the map. */
async function byHand(page: Page, org: TestOrg, where: string): Promise<{ month: string; year: string }> {
  const now = new Date()
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  const day = (date: Date) => date.toISOString().slice(0, 10)
  const sum = async (from: string, until: string) => {
    const { rows } = await ask(page.request, org, connectionId, 'by hand', `select sum(total) as n from shop.orders where (ordered_at at time zone 'Europe/Berlin')::date >= date '${from}' and (ordered_at at time zone 'Europe/Berlin')::date < date '${until}' and ${where}`)
    return rows[0]![0]!
  }
  return {
    month: await sum(day(first), day(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)))),
    year: await sum(`${first.getUTCFullYear()}-01-01`, `${first.getUTCFullYear() + 1}-01-01`),
  }
}

test('a change of a number is seen before it counts, stands in the versions, and goes back with one press', async ({ page, browser, org, addMember }) => {
  await counts(org, browser)
  const [all, paid] = [await byHand(page, org, 'true'), await byHand(page, org, `state = 'paid'`)]
  expect(all.month).not.toBe(paid.month)
  await asPerson(browser, org, EDITOR, (theirs) => nowOnly(theirs, org, 'state == "paid"'))

  // whoever decides sees both values without a press
  await openEntry(page, org, 'number/turnover')
  const both = { month: [all.month, paid.month], year: [all.year, paid.year] }
  const sameAs = (read: Record<string, [string, string]>) => Object.fromEntries(Object.entries(read).map(([period, two]) => [period, two.map(Number)]))
  const wanted = Object.fromEntries(Object.entries(both).map(([period, two]) => [period, two.map(Number)]))
  expect(sameAs(await values(page))).toEqual(wanted)
  await expect(page.locator('[data-value-change="less"]')).toHaveCount(2)
  await expect(card(page)).toContainText(words('uses.places_one'))
  await inBothThemes(page)
  await shot(page, 'versions-entry')
  await decide(page, 'approve').click()
  await hasDecided(page)
  await expect.poll(async () => (await readEntry(page, org, 'number/turnover')).state).toBe('approved')

  await page.locator('[data-map-tab="versions"]').click()
  await expect(page.locator('[data-versions]')).toHaveAttribute('data-versions', '4')
  await expect(page.locator('[data-version="4"] [data-is-now]')).toBeVisible()
  await expect(comparison(page)).toHaveAttribute('data-comparison', '3-4')
  await expect(comparison(page).locator('[data-changed="number/turnover"]')).toContainText('It now counts only the rows where state is “paid”.')
  expect(sameAs(await values(page))).toEqual(wanted)
  // the word rests on it
  await expect(page.locator('[data-who-uses] [data-use="map"]')).toContainText('Takings')
  await page.locator('[data-who-uses] [data-use-look]').click()
  await expect(card(page)).toContainText('Takings')
  await page.goBack()
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'the versions')
  await shot(page, 'versions')

  // the first one and the last one, with everything between them
  await page.locator('[data-compare-with]').selectOption({ label: words('versions.beforeAll') })
  await expect(comparison(page)).toHaveAttribute('data-comparison', '-4')
  await expect(comparison(page).locator('[data-changed]')).toHaveCount(3)
  await page.goBack()

  // back with the keyboard alone: the words of why, and Enter
  const back = page.locator('[data-go-back="3"]')
  await back.focus()
  await page.keyboard.press('Enter')
  const dialog = page.locator('[data-settings-dialog="map-back"]')
  await expect(dialog.locator('[data-back-becomes="changed"]')).toContainText('Turnover')
  await expect(dialog.locator('textarea')).toBeFocused()
  await inBothThemes(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(back).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('[data-back-becomes]')).toHaveCount(1)
  await page.keyboard.type('The month end still counts them all')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(dialog.locator('[data-back-now]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-went-back]')).toHaveText(words('goBack.done', { version: words('versions.name', { version: 3 }) }))
  await expect(page.locator('[data-version="5"]')).toContainText('The month end still counts them all')
  await expect(comparison(page)).toHaveAttribute('data-comparison', '4-5')
  expect(sameAs(await values(page))).toEqual(Object.fromEntries(Object.entries(wanted).map(([period, two]) => [period, [...two].reverse()])))
  expect((await readEntry(page, org, 'number/turnover')).content.where).toBeUndefined()
  // nothing was overwritten: the fourth is still there as it was
  await page.locator('[data-version="4"] a').click()
  await expect(comparison(page)).toHaveAttribute('data-comparison', '3-4')
  await expect(page.locator('[data-go-back="4"]')).toBeVisible()
})

test('who may not approve, who may not ask the source, and another organisation', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, VIEWER, 'viewer')
  await sendDrafts(page, org, [{ kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER }, { kind: 'word', content: { id: 'rush', title: 'Rush', description: 'The week before a holiday.', source: { kind: 'person', ref: 'Olivia' } } }])
  await asPerson(browser, org, SECOND, (theirs) => approveAll(theirs, org, ['word/rush', 'object/shop-order', 'number/turnover']))

  await asPerson(browser, org, EDITOR, async (theirs) => {
    await openVersions(theirs, org)
    await expect(theirs.locator('[data-versions]')).toHaveAttribute('data-versions', '3')
    await expect(comparison(theirs)).toContainText('Turnover')
    await expect(theirs.locator('[data-go-back]')).toHaveCount(0)
    const back = await theirs.request.post(`/api/v1/orgs/${org.id}/company-map/versions/back`, { data: { to: (await listOf(theirs, org)).versions[2]!.version.at, seen: (await listOf(theirs, org)).versions[0]!.version.at, note: '' }, failOnStatusCode: false })
    expect(back.status()).toBe(403)
  })
  // the version in which only the number changed is not there, and its number would say that it is missing
  await asPerson(browser, org, VIEWER, async (theirs) => {
    await openVersions(theirs, org)
    await expect(theirs.locator('[data-versions]')).toHaveAttribute('data-versions', '1')
    await expect(theirs.getByRole('main')).toContainText('Rush')
    await expect(theirs.getByRole('main')).not.toContainText(/Turnover|Shop order|Version \d/)
    await expect(theirs.locator('[data-go-back]')).toHaveCount(0)
    await inBothThemes(theirs)
  })
  // the address of what somebody may not see says the same as one that never was
  await asPerson(browser, org, VIEWER, async (theirs) => {
    const says = async (entry: string) => { await theirs.goto(path(org, `entry=${entry}`)); await expect(theirs.getByText(words('versions.noneOfEntry'))).toBeVisible(); return (await theirs.locator('[data-versions-page]').innerText()).replaceAll(entry.slice(7), '…') }
    expect(await says('number/turnover')).toBe(await says('number/never-was'))
  })
  const context = await browser.newContext()
  const other = await context.newPage()
  await signInAs(other, OTHER, '/account')
  for (const at of ['versions', 'versions/changes', 'uses?entries=number/turnover']) expect((await other.request.get(`/api/v1/orgs/${org.id}/company-map/${at}`, { failOnStatusCode: false })).status()).toBe(404)
  await context.close()
})

test('the source is away: approving needs a clear yes, and the page says it without waiting for ever', async ({ page, browser, org }) => {
  await counts(org, browser)
  await asPerson(browser, org, SECOND, (theirs) => nowOnly(theirs, org, 'state == "paid"'))
  await closeShop(shop!)
  shop = undefined
  await openEntry(page, org, 'number/turnover')
  await expect(page.locator('[data-no-value]').first()).toBeVisible({ timeout: 40_000 })
  await decide(page, 'approve').click()
  await expect(page.locator('[data-sure]')).toBeVisible()
  await expect(page.locator('[data-sure] p')).toBeFocused()
  await inBothThemes(page)
  await shot(page, 'versions-away')
  await page.keyboard.press('Escape')
  await expect(decide(page, 'approve')).toBeFocused()
  expect((await readEntry(page, org, 'number/turnover')).state).not.toBe('approved')
  await decide(page, 'approve').click()
  await decide(page, 'approve-anyway').click()
  await hasDecided(page)
  await expect.poll(async () => (await readEntry(page, org, 'number/turnover')).state).toBe('approved')
})

test('somebody else was faster, a line is lost, the platform fails: nothing happens twice, and the words stay', async ({ page, browser, org, consoleGuard }) => {
  consoleGuard.allow(/status of (409|500|503)|ERR_FAILED|Failed to load/)
  await counts(org, browser)
  await openVersions(page, org)
  await page.locator('[data-go-back="2"]').click()
  const dialog = page.locator('[data-settings-dialog="map-back"]')
  await dialog.locator('textarea').fill('It is not what we say')
  await expect(dialog.locator('[data-back-becomes="gone"]')).toContainText('Takings')
  // another version counts meanwhile, which this person has not seen
  await asPerson(browser, org, SECOND, async (theirs) => {
    await sendDrafts(page, org, [{ kind: 'word', content: { id: 'rush', title: 'Rush', description: 'The week before a holiday.', source: { kind: 'person', ref: 'Olivia' } } }])
    await approveAll(theirs, org, ['word/rush'])
  })
  // the page behind hears of it by itself, and the list that this person has read does not change below their finger
  await expect(page.locator('[data-version="4"]')).toBeAttached({ timeout: 20_000 })
  await expect(dialog.locator('[data-back-becomes]')).toHaveCount(1)
  await dialog.locator('[data-back-now]').click()
  await expect(dialog.locator('[data-back-refused="changed"]')).toBeVisible()
  await expect(dialog.locator('textarea')).toHaveValue('It is not what we say')
  expect((await listOf(page, org)).versions).toHaveLength(4)
  await expect(dialog.locator('[data-back-becomes="gone"]')).toHaveCount(2)

  // the line is lost after the platform has done it: it is asked again with the same key, and it happened once
  let lost = 0
  await page.route('**/company-map/versions/back', async (route) => {
    if (lost++ > 0) return route.continue()
    await route.fetch()
    await route.abort()
  })
  await dialog.locator('[data-back-now]').click()
  await expect(page.locator('[data-went-back]')).toBeVisible({ timeout: 30_000 })
  expect(lost).toBe(2)
  expect((await listOf(page, org)).versions).toHaveLength(5)

  // the platform does not answer: the page says so, and one press reads it again
  await page.route('**/company-map/versions/changes*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no","requestId":"x"}}' }))
  await openVersions(page, org)
  await expect(page.getByRole('button', { name: en('common.retry') }).first()).toBeVisible({ timeout: 30_000 })
  await page.unroute('**/company-map/versions/changes*')
  await page.getByRole('button', { name: en('common.retry') }).first().click()
  await expect(comparison(page)).toHaveAttribute('data-comparison', '4-5')
})

test('a map without a version, and a phone: the list, one of them, and the way back to the list', async ({ page, browser, org }) => {
  await page.goto(path(org))
  await expect(page.locator('[data-versions-none]')).toBeVisible({ timeout: 60_000 })
  await inBothThemes(page)
  await counts(org, browser)
  // it comes by itself
  await expect(page.locator('[data-versions]')).toBeVisible({ timeout: 20_000 })

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(test.info().project.name !== 'firefox' && { isMobile: true }) })
  const phone = await context.newPage()
  await signInAs(phone, org.owner.email, '/account')
  await openVersions(phone, org)
  await expect(phone.locator('[data-map-tab="versions"]')).toBeInViewport({ ratio: 1 })
  await expect(comparison(phone)).toBeHidden()
  expect(await onPhone(phone)).toEqual({ wide: [], small: [] })
  await phone.locator('[data-version="2"] a').tap()
  await expect(comparison(phone)).toHaveAttribute('data-comparison', '1-2')
  await expect(phone.locator('[data-versions]')).toBeHidden()
  await expect(phone.locator('[data-who-uses] [data-use="map"]')).toContainText('Takings')
  expect(await onPhone(phone)).toEqual({ wide: [], small: [] })
  await inBothThemes(phone)
  await shot(phone, 'versions-phone')
  await phone.locator('[data-versions-back]').tap()
  await expect(phone.locator('[data-versions]')).toBeVisible()

  // from the page of an entry to its versions alone
  await openEntry(phone, org, 'number/turnover')
  await phone.locator('[data-entry-versions]').tap()
  await expect(phone.locator('[data-versions-of="number/turnover"]')).toContainText('Turnover')
  await expect(phone.locator('[data-versions]')).toHaveAttribute('data-versions', '1')
  await context.close()
})
