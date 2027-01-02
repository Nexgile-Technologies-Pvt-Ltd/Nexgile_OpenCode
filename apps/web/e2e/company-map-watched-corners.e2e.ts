/**
 * The corners of the numbers that somebody watches (USE-6 #2470, docs/cloud/company-map-watched-numbers.md), on the local stack with one source:
 *
 * - The longest names, other scripts and `<b>`, at 1440, 1280 and 390 pixels and at 200 % zoom.
 * - A personal space, where nobody else can be told; an organisation with 500 people, of whom a few are found by their names.
 * - Answers that take five seconds, a page that cannot be read and is read again, a reload in the middle of a save, Back and Forward, and two tabs.
 * - With 1,000 entries in the map and 50 watches, each of which tells others, the page of all watches stands within a second.
 *
 * The normal way: company-map-watched.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { NUMBER_WATCH_LIMITS } from '@nexgile/platform-client'
import { seedPeople } from './support/budgets.ts'
import { ownSpace, setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, entriesPath, readEntry, sendDrafts } from './support/company-map.ts'
import { button, choose, deliveries, type Deliveries, form, limit, lookNow, makeWatch, openNumber, openPart, part, rows, says, watchCard, watchedPath, watchesOf, words } from './support/company-map-watched.ts'
import { setDatabases } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems, standsStill } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

/** 200 characters. */
const ODD = `Größe <b>ÄÖÜ</b> 🚚 مرحبا بالعالم שלום עולם ${'Donaudampfschifffahrtsgesellschaft'.repeat(5)}`.padEnd(199, 'x').slice(0, 199).toWellFormed().concat('.')
const SOURCE = { kind: 'person', ref: 'Olivia Owner' }

let source: Deliveries | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.slow()
  await page.setViewportSize(WIDE)
  source = await deliveries(page, org)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await source?.close()
  source = undefined
})
/** Made-up people who may ask the sources. */
const withPeople = async (page: Page, org: TestOrg, count: number): Promise<Array<{ userId: string; displayName: string }>> => {
  await seedPeople(org, count, undefined, 'editor')
  const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id }, query: { limit: 100 } })
  return items.flatMap(({ role, userId, displayName }) => (role === 'editor' && displayName !== null ? [{ userId, displayName }] : []))
}
const openPage = async (page: Page, org: TestOrg, count: number): Promise<void> => { await page.goto(watchedPath(org)); await expect(rows(page)).toHaveCount(count, { timeout: 60_000 }) }

test('the longest names, other scripts and markup stand as they were typed, at each width', async ({ page, org }) => {
  await source!.yesterday(40, 30)
  const { revision, content } = await readEntry(page, org, 'number/on-time')
  await platformClient(page.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'on-time' }, body: { revision, content: { ...content, title: ODD, unit: '<i>%</i> of all that left our house' } } })
  await approveAll(page, org, ['number/on-time'])
  const people = await withPeople(page, org, 3)
  await makeWatch(page, org, { people: people.map(({ userId }) => userId) })
  // nobody here is called that, so the name is put into the answer
  await page.route(/\/company-map\/watched-numbers(\/[^/]+)?(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    const said = await response.text()
    await route.fulfill({ response, body: people.reduce((text, { displayName }) => text.replaceAll(JSON.stringify(displayName), JSON.stringify(ODD.slice(0, 100))), said) })
  })
  for (const [viewport, what] of [[WIDE, '1440 pixels'], [{ width: 1280, height: 720 }, '1280 pixels'], [{ width: 640, height: 450 }, '200 %'], [{ width: 390, height: 844 }, '390 pixels'], [{ width: 360, height: 780 }, '360 pixels']] as const) {
    await page.setViewportSize(viewport)
    await openPage(page, org, 1)
    const row = rows(page)
    await expect(row.locator('[data-watch-number]')).toHaveText(ODD)
    if (what === '1440 pixels') await lookNow(row, 'told')
    await expect(row.locator('[data-watch-last]')).toContainText('75')
    await expect(says(row, 'then')).toContainText(ODD.slice(0, 100))
    // what was open is open again when the page is loaded again
    await standsStill(page)
    if (!await row.locator('[data-watch-history]').evaluate((one: HTMLDetailsElement) => one.open)) await row.locator('[data-watch-history] summary').click()
    await expect(row.locator('[data-look="told"]')).toBeVisible()
    await button(row, 'change').click()
    for (const name of ['over', 'look', 'then'] as const) await openPart(page, name)
    await expect(page.locator('[data-watch-chosen="people"] [data-watch-one]')).toHaveCount(3)
    await expect(page.locator('main b, main i')).toHaveCount(0)
    await expectNoSidewaysScroll(page, `the longest names at ${what}`)
    expect([what, (await layoutProblems(page)).filter(({ kind }) => kind !== 'broken word'), (await onPhone(page)).wide]).toEqual([what, [], []])
    if (what === '390 pixels') await shot(page, 'watched-longest')
  }
})

test('a personal space: nobody else can be told, and no word is about an organisation', async ({ org, browser }) => {
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const space = await ownSpace(page, org)
  const own = await deliveries(page, space)
  const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('[data-watch-card], [data-watched-page]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|everybody|other people/i)
  try {
    await own.yesterday(40, 30)
    await openNumber(page, space)
    await openPart(page, 'over')
    await openPart(page, 'look')
    await openPart(page, 'then')
    await expect(page.locator('[data-watch-chosen="people"]')).toHaveCount(0)
    await limit(page).fill('95')
    await speaksOfNoOrganisation('the form')
    await button(page, 'save').click()
    await lookNow(rows(page), 'told')
    await speaksOfNoOrganisation('a watch')
    expect((await platformClient(page.request).call('me.notifications.list', { query: { orgId: space.id } })).items.map(({ type }) => type)).toContain('company_map.number_told')
    await openPage(page, space, 1)
    await speaksOfNoOrganisation('the page')
  } finally {
    await page.goto('about:blank')
    await Promise.all([setCompanyMap(page, space, false), setDatabases(page.request, space, false)])
    await own.close()
    await context.close()
  }
})

test('among 500 people a few are found by their names, and twenty are enough', async ({ page, org }) => {
  const people = await withPeople(page, org, 500)
  await openNumber(page, org)
  await limit(page).fill('95')
  await openPart(page, 'then')
  const box = page.locator('[data-watch-add="people"] input')
  await box.click()
  // ten of them at once, and whoever types gets to the one
  await expect(page.locator('[role="option"]')).toHaveCount(NUMBER_WATCH_LIMITS.peopleFound)
  const last = people.at(-1)!
  await choose(page, 'people', last.displayName, last.displayName)
  await box.fill('nobody is called that')
  await expect(part(page, 'then')).toContainText(words('noPerson'))
  await box.fill('')
  await button(page, 'save').click()
  await expect(says(rows(page), 'then')).toContainText(last.displayName)
  const [watch] = await watchesOf(page, org)
  await platformClient(page.request).call('companyMapWatched.change', { params: { orgId: org.id, watchId: watch!.id }, body: { expectedVersion: watch!.version, people: people.slice(0, NUMBER_WATCH_LIMITS.people).map(({ userId }) => userId) } })
  await openPage(page, org, 1)
  await button(rows(page), 'change').click()
  await openPart(page, 'then')
  await expect(page.locator('[data-watch-chosen="people"] [data-watch-one]')).toHaveCount(NUMBER_WATCH_LIMITS.people)
  await expect(part(page, 'then')).toContainText(words('peopleFull', { max: NUMBER_WATCH_LIMITS.people }))
  await inBothThemes(page)
})

test('the platform came back from a backup, so its watch has a lower number than the one in the open form: what was typed is saved with the second press', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const { id } = await makeWatch(page, org, { numberId: 'deliveries' })
  await platformClient(page.request).call('companyMapWatched.change', { params: { orgId: org.id, watchId: id }, body: { expectedVersion: 1, quietDays: 9 } })
  // the page was opened before the backup came back, when the watch had been changed some times more
  const list = /\/watched-numbers(\?|$)/
  await page.route(list, async (route) => {
    const answer = await route.fetch()
    const { watches, ...rest } = await answer.json() as { watches: { version: number; quietDays: number }[] }
    await route.fulfill({ response: answer, json: { ...rest, watches: watches.map((watch) => ({ ...watch, version: 7, quietDays: 3 })) } })
  })
  await openPage(page, org, 1)
  await button(rows(page), 'change').click()
  await limit(page).fill('91')
  await page.unroute(list)
  await button(page, 'save').click()
  await expect(page.locator('[data-watch-refused="save"]')).toContainText(words('refused.changed'))
  await expect(limit(page)).toHaveValue('91')
  await expect(button(page, 'save')).toBeEnabled()
  await button(page, 'save').click()
  await expect(form(page)).toHaveCount(0)
  expect(await watchesOf(page, org)).toMatchObject([{ rule: { limit: '91' }, quietDays: 9, version: 3 }])
})

test('answers that take five seconds, a page that cannot be read, a reload in the middle of a save, Back and Forward, and two tabs: one watch, and the same in both', async ({ page, org, context, consoleGuard }) => {
  consoleGuard.allow(/watched-numbers|status of 500|Failed to load resource|net::ERR/)
  const SLOW_MS = 5_000
  const late = (path: RegExp) => page.route(path, async (route) => { await new Promise((done) => setTimeout(done, SLOW_MS)); await route.continue().catch(() => {}) })
  await openNumber(page, org)
  await limit(page).fill('95')
  // a try that takes long says so, and the form stays as it is
  await late(/\/watched-numbers\/try$/)
  await button(page, 'try').click()
  await expect(button(page, 'save').or(button(page, 'try')).first()).toBeDisabled()
  await expect(page.locator('[data-watch-form] [role="status"]').filter({ hasText: /\S/ }).first()).toBeVisible()
  await expect(limit(page)).toHaveValue('95')
  await expect(page.locator('[data-watch-tried]')).toBeVisible({ timeout: 30_000 })
  await page.unroute(/\/watched-numbers\/try$/)

  // the save arrives, and whoever pressed it loads the page again before they hear of it
  await page.route(/\/company-map\/watched-numbers$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const answer = await route.fetch()
    await new Promise((done) => setTimeout(done, SLOW_MS))
    await route.fulfill({ response: answer }).catch(() => {})
  })
  await button(page, 'save').click()
  await expect.poll(async () => (await watchesOf(page, org)).length).toBe(1)
  await page.reload()
  await page.unroute(/\/company-map\/watched-numbers$/)
  await expect(rows(page)).toHaveCount(1, { timeout: 60_000 })
  await expect(form(page)).toHaveCount(0)

  // Back and Forward
  await page.locator('[data-watch-all]').click()
  await expect(page.locator('[data-watched-page="1"]')).toBeVisible({ timeout: 30_000 })
  await page.goBack()
  await expect(watchCard(page)).toHaveAttribute('data-watch-card', '1', { timeout: 30_000 })
  await page.goForward()
  await expect(page.locator('[data-watched-page="1"]')).toBeVisible({ timeout: 30_000 })
  expect(await watchesOf(page, org)).toHaveLength(1)

  // another tab takes it out: this one says so as soon as somebody presses something
  const other = await context.newPage()
  await openPage(other, org, 1)
  await button(rows(other), 'pause').click()
  await expect(rows(other)).toHaveAttribute('data-watch-state', 'person')
  await button(rows(page), 'pause').click()
  await expect(page.locator('[data-watch-refused="row"]').or(page.locator('[data-watch-state="person"]')).first()).toBeVisible()
  await expect(rows(page)).toHaveAttribute('data-watch-state', 'person', { timeout: 30_000 })
  await other.close()

  // the page waits, and what cannot be read can be read again
  await late(/\/company-map\/watched-numbers(\?.*)?$/)
  await page.reload({ waitUntil: 'commit' })
  await expect(page.locator('[data-watched-page="loading"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-watched-page] [role="status"], [data-watched-page] [aria-busy="true"]').first()).toBeVisible()
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })
  await page.unroute(/\/company-map\/watched-numbers(\?.*)?$/)
  await page.route(/\/company-map\/watched-numbers(\?.*)?$/, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }))
  await page.reload()
  const again = page.locator('[data-watched-page]').getByRole('button', { name: en('cloud.common.tryAgain') })
  await expect(again).toBeVisible({ timeout: 60_000 })
  await page.unroute(/\/company-map\/watched-numbers(\?.*)?$/)
  await again.click()
  await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })
})

test('@speed with 1,000 entries in the map and 50 watches of 50 numbers, each of which tells three others, the page of all watches stands within a second, a number with its card, and an object', async ({ page, org }) => {
  test.setTimeout(600_000)
  const numbers = Array.from({ length: 1_000 }, (_, n) => `on-time-${String(n).padStart(4, '0')}`)
  for (let at = 0; at < numbers.length; at += 50) {
    const some = numbers.slice(at, at + 50)
    await sendDrafts(page, org, some.map((id) => ({ kind: 'number', content: { source: { ...SOURCE, ref: id }, id, title: `Number ${id}`, description: 'Made up.', object: 'delivery', formula: `count(no > ${Number(id.slice(-4))})`, unit: 'deliveries', day: 'sent_on' } })))
    const entries = await Promise.all(some.map(async (id) => { const { digest: seen, revision } = await readEntry(page, org, `number/${id}`); return { kind: 'number' as const, id, seen, revision } }))
    await platformClient(page.request).call('companyMap.decideMany', { params: { orgId: org.id }, body: { decision: 'approve', entries } })
  }
  const people = (await withPeople(page, org, 3)).map(({ userId }) => userId)
  for (const numberId of numbers.slice(0, NUMBER_WATCH_LIMITS.ofPerson)) await makeWatch(page, org, { numberId, people, rule: { is: 'under', limit: '0' } })
  const times: Record<'all' | 'number' | 'card' | 'object', number[]> = { all: [], number: [], card: [], object: [] }
  const stands = (selector: string, count: number) => page.evaluate(async ([what, many]) => {
    while (document.querySelectorAll(what).length < many) await new Promise(requestAnimationFrame)
    return Math.round(performance.now())
  }, [selector, count] as const)
  // the first time the browser has nothing of the app yet
  await openPage(page, org, NUMBER_WATCH_LIMITS.ofPerson)
  await openNumber(page, org)
  for (let n = 0; n < 20; n += 1) {
    await page.goto('about:blank')
    await page.goto(watchedPath(org), { waitUntil: 'commit' })
    times.all.push(await stands('li[data-watch]', NUMBER_WATCH_LIMITS.ofPerson))
    await page.goto('about:blank')
    // its id is in those of a thousand others
    await page.goto(entriesPath(org, `entry=number/${n % 2 ? 'on-time' : numbers[n]!}`), { waitUntil: 'commit' })
    times.number.push(await stands('[data-entry-part]', 1))
    times.card.push(await stands('[data-watch-card]', 1))
    await page.goto('about:blank')
    await page.goto(entriesPath(org, 'entry=object/delivery'), { waitUntil: 'commit' })
    times.object.push(await stands('[data-entry-part]', 1))
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, percentile(all, 0.95)])) as Record<keyof typeof times, number>
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95), JSON.stringify(times))
  if (!await budgetCounts(page)) return
  expect(p95.all).toBeLessThan(1_000)
  // a word has its budget in company-map-screens.e2e.ts, and a thing in company-map-leads-many.e2e.ts (#2516)
  expect(p95.number).toBeLessThan(1_000)
  expect(p95.object).toBeLessThan(1_000)
  // the card comes with its number, and is drawn after it and after the list beside it
  expect(p95.card).toBeLessThan(1_100)
})
