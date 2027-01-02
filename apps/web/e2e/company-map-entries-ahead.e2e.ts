/**
 * Somebody opens an entry of the company map by a link (#2516, docs/cloud/company-map-entries.md). How long that takes with 1,000 entries, the `@speed` tests measure
 * (company-map-watched-corners.e2e.ts, company-map-screens.e2e.ts, company-map-leads-many.e2e.ts). Here is what makes it quick, and what could go wrong with it:
 *
 * - The server is asked while the code of the page is still on its way, and once only.
 * - What changes in that time is not missed, an answer that did not come is asked for again, and whoever goes on in that time gets what they went to.
 * - The form comes after the page. On its way it says so, and one that does not come says that too.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { asPerson, begin, card, entriesPath, field, openEntry, openForm, readEntry, sendDrafts } from './support/company-map.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'

const word = (id: string, title: string) => ({ kind: 'word' as const, content: { id, title, description: `What we mean by ${title}.`, source: { kind: 'person', ref: 'Olivia', place: id } } })
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await page.setViewportSize({ width: 1440, height: 900 })
  await setCompanyMap(page, org, true)
  await sendDrafts(page, org, [word('takings', 'Takings'), word('guest', 'Guest')])
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

/** The code of the tab Entries, in the built app and from Vite's server, whose root is `src` (vite.config.ts). */
const PAGE_CODE = /\/(assets\/EntriesPage-[\w-]+\.js|company-map\/EntriesPage\.tsx)$/
const FORM_CODE = /\/(assets\/(EntryForm|NewEntry)-[\w-]+\.js|company-map\/write\/(EntryForm|NewEntry)\.tsx)$/
/** Holds files of the app back until the function that it gives back is called. */
async function held(page: Page, files: RegExp): Promise<() => Promise<void>> {
  let free = () => {}
  const wait = new Promise<void>((resolve) => { free = resolve })
  const is = (url: URL) => files.test(url.pathname)
  await page.route(is, async (route) => { await wait; await route.fallback() })
  return async () => { free(); await page.unroute(is, () => {}).catch(() => {}) }
}
/** What the page asks of the map: `list`, or the key of an entry. */
function asked(page: Page, org: TestOrg): string[] {
  const all: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    const [, rest] = pathname.split(`/orgs/${org.id}/company-map`)
    if (request.method() !== 'GET' || rest === undefined) return
    if (rest === '') all.push('list')
    else if (rest.startsWith('/entries/')) all.push(rest.slice('/entries/'.length))
  })
  return all
}
const much = (all: readonly string[], what: string): number => all.filter((one) => one === what).length

test('the server is asked before the code of the page is there, and once; the form is fetched once the page stands', async ({ page, org }) => {
  await openEntry(page, org, 'word/takings')
  await page.goto('about:blank')
  const free = await held(page, PAGE_CODE)
  const all = asked(page, org)
  let forms = 0
  page.on('request', (request) => { if (FORM_CODE.test(new URL(request.url()).pathname)) forms += 1 })
  await page.goto(entriesPath(org, 'entry=word/takings'), { waitUntil: 'commit' })
  await expect.poll(() => [much(all, 'list'), much(all, 'word/takings')], { timeout: 30_000 }).toEqual([1, 1])
  await expect(page.locator('[data-answer-waits]').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(forms).toBe(0)
  await free()
  await expect(card(page)).toContainText('What we mean by Takings.')
  await expect(page.locator('[data-map-row]')).toHaveCount(2)
  expect([much(all, 'list'), much(all, 'word/takings')]).toEqual([1, 1])
  await expect.poll(() => forms).toBeGreaterThan(0)
})

test('what somebody changes before the page is there stands in it, and an answer that did not come is asked for again', async ({ page, browser, org, addMember, consoleGuard }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await openEntry(page, org, 'word/takings')
  await page.goto('about:blank')
  const free = await held(page, PAGE_CODE)
  const all = asked(page, org)
  const line = page.waitForResponse(/\/company-map\/events/)
  await page.goto(entriesPath(org, 'entry=word/takings'), { waitUntil: 'commit' })
  await expect.poll(() => much(all, 'word/takings'), { timeout: 30_000 }).toBe(1)
  await line
  await asPerson(browser, org, 'editor@acme.test', async (other) => {
    const { revision, content } = await readEntry(other, org, 'word/takings')
    await platformClient(other.request).call('companyMap.change', { params: { orgId: org.id, kind: 'word', entryId: 'takings' }, body: { revision, content: { ...content, description: 'All that came in, by another hand.' } } })
  })
  await free()
  await expect(card(page)).toContainText('All that came in, by another hand.')
  await expect.poll(() => much(all, 'word/takings')).toBeGreaterThan(1)

  consoleGuard.allow(/status of 503/)
  await page.goto('about:blank')
  let refused = 0
  const first = /\/company-map\/entries\/word\/takings$/
  await page.route(first, (route) => {
    refused += 1
    return refused === 1 ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now', details: null, requestId: 'r' } } }) : route.fallback()
  })
  await page.goto(entriesPath(org, 'entry=word/takings'))
  await expect(card(page)).toContainText('All that came in, by another hand.')
  expect(refused).toBeGreaterThan(1)
})

test('whoever goes on while the page is on its way gets what they went to', async ({ page, org }) => {
  await openEntry(page, org, 'word/takings')
  await page.goto('about:blank')
  const free = await held(page, PAGE_CODE)
  const all = asked(page, org)
  await page.goto(entriesPath(org, 'entry=word/takings'), { waitUntil: 'commit' })
  await expect.poll(() => much(all, 'word/takings'), { timeout: 30_000 }).toBe(1)
  await page.evaluate((to) => { history.pushState(history.state, '', to); dispatchEvent(new PopStateEvent('popstate', { state: history.state })) }, entriesPath(org, 'entry=word/guest&search=Gue'))
  await free()
  await expect(card(page)).toContainText('What we mean by Guest.')
  await expect(page.locator('[data-map-row]')).toHaveCount(1)
  expect(much(all, 'word/guest')).toBe(1)
})

test('the form comes after the page: it says so on its way, and what somebody writes in it stays', async ({ page, org }) => {
  const free = await held(page, FORM_CODE)
  await openEntry(page, org, 'word/takings')
  await openForm(page, 'change').click()
  const pane = page.locator('[data-map-pane]')
  await expect(pane.locator('[data-answer-waits]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await free()
  await expect(field(page, 'description')).toHaveValue('What we mean by Takings.')
  await field(page, 'description').fill('All that came in.')
  // the form stays the same one when the code is there by now
  await holds(() => field(page, 'description').inputValue(), 'All that came in.', 600, 'what was written')
  await page.reload()
  await expect(field(page, 'description')).toHaveValue('All that came in.')
})

test('a form that does not come says so, the entry stays, and it comes once the line is back', async ({ page, org, consoleGuard }) => {
  const pane = page.locator('[data-map-pane]')
  consoleGuard.allow(/status of 404/)
  const gone = (url: URL) => FORM_CODE.test(url.pathname)
  await page.route(gone, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
  await openEntry(page, org, 'word/guest')
  await openForm(page, 'change').click()
  await expect(pane.getByRole('alert')).toContainText(en('crash.partNotLoadedTitle'), { timeout: 20_000 })
  await expect(pane.getByRole('button', { name: en('crash.reload') })).toBeVisible()
  await expect(card(page)).toContainText('What we mean by Guest.')
  await expectNoSeriousViolations(page)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `a form that did not come, at ${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.unroute(gone)
  await page.evaluate(() => { window.dispatchEvent(new Event('online')) })
  await expect(field(page, 'description')).toHaveValue('What we mean by Guest.')
  await begin(page, org, 'word', 'Basket')
  await expect(page.locator('[data-new-entry="word"]')).toBeVisible()
})
