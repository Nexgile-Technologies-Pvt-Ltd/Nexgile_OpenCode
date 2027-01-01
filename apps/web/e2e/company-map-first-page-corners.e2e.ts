/**
 * The first page of an empty company map (PRV-5) for everybody who can come to it: each role finds only the buttons that are theirs, a personal space hears of no organisation, and without the
 * switch, or without AI, there is no page at all. And what stands there while the service is slow, and when it does not answer. On the local stack.
 */
import type { Locator, Page, Route } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { ownSpace, setCompanyMap } from './support/company-map-ask.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setCompanyMap(page, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

const first = (page: Page): Locator => page.locator('[data-map-first]')
const isOff = (page: Page): Locator => page.getByText('This feature is turned off for now.')
const mapOf = ({ slug }: Pick<TestOrg, 'slug'>): string => `/o/${slug}/map`
async function open(page: Page, org: TestOrg): Promise<void> {
  await page.goto(mapOf(org))
  await expect(first(page)).toBeVisible({ timeout: 60_000 })
  await hasLoaded(page)
}

/** What each role does itself, in the order of the steps. The other steps say who does them. */
const ROLES = [
  ['owner', ['Connect a source', 'Begin the draft', 'Look at what waits', 'Ask a question']],
  ['admin', ['Connect a source', 'Begin the draft', 'Look at what waits', 'Ask a question']],
  ['editor', ['Begin the draft', 'Ask a question']],
  ['viewer', []],
] as const
test('each role finds the buttons of its own steps, and every button leads to a page that it may use', async ({ browser, org, addMember }) => {
  test.setTimeout(180_000)
  for (const [role, own] of ROLES) {
    await test.step(role, async () => {
      const email = role === 'owner' ? org.owner.email : `${role}-${org.slug}@example.test`
      if (role !== 'owner') await addMember(org, email, role)
      const context = await browser.newContext()
      const page = await context.newPage()
      await signInAs(page, email, mapOf(org))
      await expect(first(page)).toBeVisible({ timeout: 60_000 })
      await hasLoaded(page)
      const buttons = first(page).locator('[data-step-do]')
      expect(await buttons.allInnerTexts()).toEqual([...own])
      await expect(first(page).locator('[data-step-not-you]')).toHaveCount(4 - own.length)
      // somebody who only reads is told that an empty page is no word about the map of the company
      await expect(first(page).locator('[data-first-nothing]')).toHaveCount(role === 'viewer' ? 1 : 0)
      for (const at of own.keys()) {
        await buttons.nth(at).click()
        await expect(first(page)).toHaveCount(0)
        await hasLoaded(page)
        await expect(page.getByText(/may not|not allowed|no right|turned off|could not/i)).toHaveCount(0)
        await page.goBack()
        await expect(first(page)).toBeVisible()
      }
      // the made-up company is for everybody, also for somebody who may do nothing here
      await expect(first(page).getByRole('link', { name: 'Open the made-up company' })).toBeVisible()
      await context.close()
    })
  }
})

test('in a personal space no word is about an organisation, on the first page and in the made-up company', async ({ browser, org }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const space = await ownSpace(page, org)
  await setCompanyMap(page, space, true)
  try {
    await open(page, space)
    // the table of the walks names the people who walked: it is about them and not about whoever reads it
    const words = async (): Promise<string> => page.locator('main').evaluate((main) => { const copy = main.cloneNode(true) as HTMLElement; copy.querySelector('[data-walks]')?.remove(); return copy.textContent ?? '' })
    expect(await words()).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague/i)
    await expect(first(page).locator('[data-step-do]')).toHaveCount(4)
    await first(page).getByRole('link', { name: 'Open the made-up company' }).click()
    await expect(page.locator('[data-map-example]')).toBeVisible()
    await hasLoaded(page)
    expect(await words()).not.toMatch(/organisation/i)
  } finally {
    await setCompanyMap(page, space, false)
    await context.close()
  }
})

test('without the switch, and in an organisation that uses no AI, nothing of it is there', async ({ page, org }) => {
  const link = page.getByRole('navigation', { name: 'Products' }).getByRole('link', { name: 'Map' })
  const hasNothing = async (): Promise<void> => {
    await expect(async () => { await page.goto(mapOf(org)); await expect(isOff(page)).toBeVisible({ timeout: 5_000 }) }).toPass({ timeout: 60_000 })
    await expect(link).toHaveCount(0)
    for (const place of ['example', 'sources', 'drafts']) {
      await page.goto(`${mapOf(org)}/${place}`)
      await expect(isOff(page)).toBeVisible()
    }
  }
  await open(page, org)
  await expect(link).toBeVisible()
  await setFlag('cloud.ai', '--deny-org', org.slug)
  try { await hasNothing() } finally { await setFlag('cloud.ai', '--remove-deny-org', org.slug) }
  await setCompanyMap(page, org, false)
  await hasNothing()
})

test('a slow service shows that it works, and one that does not answer says so in one sentence, with a way on', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|50\d|ERR_/)
  await open(page, org)
  const whole = /\/company-map\/graph(\?|$)/
  const late = async (route: Route): Promise<void> => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => {}) }
  await page.route(whole, late)
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: 'Loading the map' })).toBeVisible()
  await expectNoSeriousViolations(page)
  await expect(first(page)).toBeVisible({ timeout: 30_000 })
  await page.unroute(whole, late)

  for (const fail of [(route: Route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }), (route: Route) => route.abort()]) {
    await page.route(whole, fail)
    await page.reload()
    await expect(page.getByText('The map could not be loaded.')).toBeVisible({ timeout: 60_000 })
    // an empty page would say that there is no map
    await expect(first(page)).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.unroute(whole, fail)
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(first(page)).toBeVisible()
  }

  // the steps stand there when only their numbers cannot be read, and nothing wrong is said of the sources
  const sources = /\/company-map\/sources(\?|$)/
  await page.route(sources, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
  await page.reload()
  await expect(first(page)).toBeVisible({ timeout: 60_000 })
  await hasLoaded(page)
  await expect(first(page).locator('[data-first-step]')).toHaveCount(4)
  await expect(first(page)).not.toContainText('None is connected yet.')
})
