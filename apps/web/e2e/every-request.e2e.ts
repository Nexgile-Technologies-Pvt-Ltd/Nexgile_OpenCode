/**
 * LST (#2305) on the local stack: when the platform cannot answer one question, each page of Cowork, of the settings and of the account says so, and one press brings it back.
 *
 * Each page is opened in an organisation that has something of most kinds, and what it asked for is asked again with one of the questions failing, one after the other. Then the
 * page is as before, because the answer was nothing that it shows, or it says so in place of what is missing and has a button, which brings all of it back. What may be missing
 * without a word stands in `EXTRAS`, each with the reason. What is switched on decides which pages and menus there are at all, so that question has a test of its own.
 *
 * The company map has the same test for its own pages (`company-map-every-request.e2e.ts`), and a workspace, whose page asks over one connection, `reconnect.e2e.ts`.
 */
import type { Page, Request, Route } from '@playwright/test'
import { everyPartOf } from './support/admin.ts'
import { COOKIE, sarifOf, SQL, takeIn } from './support/code-findings.ts'
import { account, areas, settings, type Place } from './support/every-place.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { incidentWorld, madeUpIncidents } from './support/incidents.ts'
import { hasLoaded } from './support/layout.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { steady } from './support/waits.ts'

/** What the frame around each page asks for: whoever is signed in is asked about first, and the bell has a page of its own. */
const OF_EVERY_PAGE = ['/me', '/me/flags', '/legal/required', '/me/notifications', '/me/notifications/unread-count', '/me/notifications/stream', '/org/flags', '/org/budgets/mine', '/org/config/managed']
/** What a page may leave out without a word, and why. */
const EXTRAS: Readonly<Record<string, ReadonlyArray<readonly [question: string, why: string]>>> = {
  home: [['/org/setup', 'the steps that are left are offered here, and stand in Settings, Setup']],
  cowork: [
    ['/org/cowork/tours', 'the short tours are offered here, and stand in the help'],
    ['/org/home', 'whether a model is connected: whoever writes without one is told then'],
    ['/org/ai/cowork/models', 'the names of the models: a message goes to the usual one'],
  ],
  wiki: [['/org/wiki-settings', 'the button for the settings of all wikis, which says nothing of a wiki']],
  'settings activity': [['/org/workspaces', 'a filter, and links to workspaces: none is made for one that may not be open to this person']],
  'settings audit': [['/org/members', 'the names in a filter: the kinds of who did something stay']],
  'settings knowledge': [['/org/knowledge-folders', 'the files are listed without their folders too, which are asked for again every few seconds']],
}

const AGAIN = new RegExp(`^(?:${[...new Set([en('common.retry'), en('cloud.common.retry'), en('cloud.common.tryAgain')])].join('|')})$`)
const BROKEN = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }

// each has an Owner of its own, for the account shows a part as soon as one organisation of the person has it
test.use({ orgOwner: freshOwner('every-request'), viewport: { width: 1440, height: 900 } })
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not'))
test.describe.configure({ mode: 'parallel' })
let changed: TestOrg | null = null
test.afterEach(async () => {
  if (changed) await everyPartOf(changed, 'asBefore')
  changed = null
})

const THIRDS = 3
for (let third = 0; third < THIRDS; third++) {
  test(`each question of a page fails, one after the other: part ${third + 1} of ${THIRDS} of the pages @slow`, async ({ page, org, addMember, consoleGuard }) => {
    test.setTimeout(1_500_000)
    consoleGuard.allow(/Failed to load resource|\[flags\]/)
    changed = org
    expect((await everyPartOf(org, 'on')).length).toBeGreaterThan(40)
    const world = await incidentWorld(page.request, org, ['shop', 'pay'])
    await takeIn(page.request, org, world.repositories[0]!.id, sarifOf([SQL, COOKIE]))
    await madeUpIncidents(world, null, [{ title: 'Checkout answers 500', state: 'not_looked' }])
    for (const name of ['mia', 'ben']) await addMember(org, `every-request-${name}-${org.slug}@example.test`, 'editor')

    const found: string[] = []
    const only = process.env.NEXGILE_WALK_ONLY?.split(',')
    const places = [...areas(), ...settings(), ...account()].filter(({ name }, at) => (only ? only.includes(name) : at % THIRDS === third))
    for (const place of places) found.push(...await failEach(page, org, place))
    expect(found).toEqual([])
  })
}

test('which parts are switched on cannot be read for a moment: nothing says that a part is off, and the menu and the page are whole within seconds', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|\[flags\]/)
  changed = org
  await everyPartOf(org, 'on')
  // the first page of an organisation says for a moment that it is open now
  await page.goto(`/o/${org.slug}/home`)
  await hasLoaded(page)
  for (const address of [`/o/${org.slug}/agents/attack-tests`, `/o/${org.slug}/settings/general`]) {
    await page.goto(address)
    await hasLoaded(page)
    const before = await textOf(page)
    let asked = 0
    const fails = (route: Route): Promise<void> => (++asked < 3 ? route.fulfill(BROKEN) : route.fallback())
    await page.route(`**/api/v1/orgs/${org.id}/flags`, fails)
    await page.goto('about:blank')
    await page.goto(address)
    const isOff = page.getByText(en('web.flags.disabled'), { exact: true })
    await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(0)
    await hasLoaded(page)
    await expect(isOff).toHaveCount(0)
    await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(2)
    await expect.poll(() => textOf(page), { timeout: 20_000 }).toBe(before)
    await expect(isOff).toHaveCount(0)
    await page.unroute(`**/api/v1/orgs/${org.id}/flags`, fails)
  }
})

test('while the platform can only be read, each organisation opens: that the session was at another one is no reason to keep a page back', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|\[session\]/)
  let written = 0
  await page.route('**/api/v1/me/current-org', (route) => {
    written++
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'made up', requestId: 'made-up', details: { reason: 'no_changes' } } }) })
  })
  for (const address of [`/o/${org.slug}/settings/general`, `/o/${org.slug}/agents`]) {
    await page.goto(address)
    await hasLoaded(page)
    await expect(page.getByRole('button', { name: AGAIN })).toHaveCount(0)
    await expect(page.locator('main :is(h1, h2)').filter({ visible: true }).first()).toBeVisible()
  }
  expect(written).toBeGreaterThan(0)
})

/** What is wrong with this page when one of its questions has no answer. */
async function failEach(page: Page, org: TestOrg, { name, address }: Place): Promise<string[]> {
  const found: string[] = []
  const say = (what: string): void => {
    found.push(`${name}: ${what}`)
    if (process.env.NEXGILE_WALK_LOG) console.log(found.at(-1))
  }
  const open = async (): Promise<string> => {
    await page.goto('about:blank')
    await page.goto(address.replace(':orgSlug', org.slug))
    await hasLoaded(page)
    return textOf(page)
  }
  const asked = new Set<string>()
  const note = (request: Request): void => {
    const one = questionOf(request, org.id)
    if (one !== null) asked.add(one)
  }
  page.on('request', note)
  let before = await open()
  page.off('request', note)
  const again = page.getByRole('button', { name: AGAIN })
  let buttons = await again.count()
  /** What is wrong when this question has no answer, if anything is. */
  const without = async (one: string): Promise<string | null> => {
    const fails = (route: Route): Promise<void> => (questionOf(route.request(), org.id) === one ? route.fulfill(BROKEN) : route.fallback())
    await page.route('**/api/**', fails)
    await open()
    const isTold = await settled(async () => (await again.count()) > buttons || (await textOf(page)) === before)
    const words = isTold ? before : await textOf(page)
    await page.unroute('**/api/**', fails)
    if (words !== before) return `without ${one} something is missing, and nobody is told: ${difference(before, words)}`
    // one button for each part of the page that is missing
    for (let left = await again.count(); left > buttons; left--) {
      await again.last().click()
      if (!await settled(async () => (await again.count()) < left)) return `${one} can be read again, and the button for it brings nothing`
    }
    return await settled(async () => (await textOf(page)) === before) ? null : `${one} came back, and the page did not: ${difference(before, await textOf(page))}`
  }
  for (const one of asked) {
    if ((EXTRAS[name] ?? []).some(([extra]) => one.split('?')[0] === extra)) continue
    if (await without(one) === null) continue
    // what the platform does in the meantime, such as reading a Git host, changes a page too: it is looked at once more beside the page as it is now
    before = await open()
    buttons = await again.count()
    const wrong = await without(one)
    if (wrong !== null) say(wrong)
  }
  return found
}

/** Whether it comes to this within some seconds. */
const settled = (is: () => Promise<boolean>): Promise<boolean> => expect.poll(is, { timeout: 8_000 }).toBe(true).then(() => true, () => false)

/** What a page asks the platform for, without ids and values: `/org/workspaces?limit`. */
function questionOf(request: Request, orgId: string): string | null {
  const { pathname, searchParams } = new URL(request.url())
  if (request.method() !== 'GET' || !pathname.startsWith('/api/v1/') || request.resourceType() === 'eventsource') return null
  const path = pathname.slice('/api/v1'.length).replace(`/orgs/${orgId}`, '/org').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')
  return OF_EVERY_PAGE.includes(path) ? null : `${path}${searchParams.size > 0 ? `?${[...searchParams.keys()].join('&')}` : ''}`
}

/** All words of the page, once they stay as they are and say more than that it is on its way. How long something is ago, or how soon it comes, changes by itself. */
async function textOf(page: Page): Promise<string> {
  const read = async (): Promise<string> => {
    const words = await page.evaluate(() => (document.querySelector('main') ?? document.body).innerText.replace(/\s+/g, ' ').trim())
    return words === en('web.shell.loading') ? `${Math.random()}` : words.replace(/\b(?:\d+|an?) (?:seconds?|minutes?|hour) ago\b|just now|\bin \d+ (?:seconds?|minutes?)\b/gi, 'now')
  }
  return steady(read, 600, { timeout: 30_000, what: 'the page' })
}

/** The first words that are others. */
function difference(before: string, after: string): string {
  let at = 0
  while (before[at] === after[at] && at < before.length) at++
  return `"${before.slice(Math.max(0, at - 30), at + 90)}" is now "${after.slice(Math.max(0, at - 30), at + 90)}"`
}
