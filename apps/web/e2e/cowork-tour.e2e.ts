/**
 * LST-6 (#2406) on the local stack: does a person who opens Cowork find what is new? The row **Overviews** of the side bar leads to every page that goes over all workspaces, the short tour
 * shows where everything stands, and one line in an empty chat says that it is there, until it was closed once.
 *
 * - Every step of the tour has its place, on a wide window, on a phone, for a Viewer, and with every switch off.
 * - What is not on in the organisation is nowhere: no row, no step, no line.
 *
 * How a tour behaves beside dialogs and words that are not saved: `studio/tours.e2e.ts`. What is kept, and for whom: `apps/platform-api/src/cowork/__tests__/tours.integration.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import type { OrgRole } from '@nexgile/platform-client'
import { COWORK_TOUR } from '../src/cloud/tours/tours.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { type AddMember, expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const WIDE = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
/** The pages of Overviews in their order: the switch that each one needs, its name in the menu and the heading of the page. */
const PAGES = [
  ['cloud.pull_request_page', 'cloud.agents.pullRequests', 'pull-requests'],
  ['cloud.findings', 'cloud.agents.security', 'security'],
  ['cloud.public_code_check', 'cloud.agents.searches', 'searches'],
  ['cloud.incident_agent', 'cloud.agents.incidents', 'incidents'],
  ['cloud.repository_wiki', 'cloud.agents.wiki', 'wiki'],
  ['cloud.data_agent', 'cloud.agents.dataPages', 'data'],
  ['cloud.published_creations', 'web.titles.published', 'published'],
  ['cloud.shared_chats', 'web.titles.sharedChats', 'shared'],
  ['cloud.local_folder', 'web.titles.ownComputers', 'computers'],
] as const
/** Besides them: the list of all work and the talk. */
const SWITCHES = [...PAGES.map(([key]) => key), 'cloud.handoff', 'cloud.voice_talk']
const turn = async (org: TestOrg, isOn: boolean, keys: readonly string[] = SWITCHES): Promise<void> => {
  for (let at = 0; at < keys.length; at += 4) await Promise.all(keys.slice(at, at + 4).map((key) => (isOn ? setFlag(key, '--enabled', 'true', '--allow-org', org.slug) : setFlag(key, '--remove-allow-org', org.slug))))
}

test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not'))
let switched: TestOrg | null = null
const turnOn = async (org: TestOrg): Promise<void> => {
  switched = org
  await turn(org, true)
}
test.afterEach(async () => {
  if (switched) await turn(switched, false)
  switched = null
})

/** Somebody new: the line comes to a person once, and the other tests share theirs. */
async function newPerson(page: Page, org: TestOrg, addMember: AddMember, role: Exclude<OrgRole, 'owner'> = 'editor'): Promise<void> {
  const email = `lst6-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`
  await addMember(org, email, role)
  await signInAs(page, email, `/o/${org.slug}/agents/open`)
}

const line = (page: Page): Locator => page.locator('[data-new-in-cowork]')
const card = (page: Page): Locator => page.locator('[data-tour-card]')
const place = (page: Page): Locator => page.locator('[data-tour-place]')
const row = (page: Page, name: string): Locator => page.locator(`[data-tutorial="${name}-nav"]`)
const openHelp = (page: Page): Promise<void> => page.locator('[data-help-menu]').click()
const tourInHelp = (page: Page): Locator => page.locator('[data-help-entry="tour-cowork_places"]')
const kept = (page: Page, orgId: string) => platformClient(page.request).call('coworkTours.list', { params: { orgId } })

/** Walks through these steps: each one has its place, and the card lies beside it. */
async function walk(page: Page, ids: ReadonlyArray<(typeof COWORK_TOUR)['steps'][number]['id']>): Promise<void> {
  for (const [index, id] of ids.entries()) {
    await expect(page.locator(`[data-tour-step="${id}"]`), `step ${id}`).toBeVisible({ timeout: 20_000 })
    await expect(card(page).getByRole('heading')).toHaveText(`${index + 1} of ${ids.length} · ${en(COWORK_TOUR.title)}`)
    await expect(place(page), `the place of ${id}`).toHaveCount(1)
    await expect(place(page)).toBeInViewport()
    await expect.poll(() => page.evaluate(() => {
      const [a, b] = ['[data-tour-place]', '[data-tour-card]'].map((one) => document.querySelector(one)?.getBoundingClientRect())
      if (!a || !b) return 1
      const across = Math.min(a.right, b.right, innerWidth) - Math.max(a.left, b.left, 0)
      const down = Math.min(a.bottom, b.bottom, innerHeight) - Math.max(a.top, b.top, 0)
      return (Math.max(0, across) * Math.max(0, down)) / (a.width * a.height)
    }), { message: `the card on the place of ${id}` }).toBeLessThan(0.35)
    await expectNoSidewaysScroll(page, `step ${id}`)
    await card(page).locator(`[data-tour-press="${index === ids.length - 1 ? 'done' : 'next'}"]`).click()
  }
  await expect(card(page)).toHaveCount(0)
}

test('the line in an empty chat leads through the tour, and does not come again', async ({ page, org, addMember }) => {
  await turnOn(org)
  await page.setViewportSize(WIDE)
  await newPerson(page, org, addMember)
  await expect(line(page)).toBeVisible({ timeout: 60_000 })
  // it came with the chat and took nothing: who wants to write writes
  await expect(card(page)).toHaveCount(0)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await line(page).getByRole('button', { name: en('cloud.tour.show'), exact: true }).click()
  await expect(line(page)).toHaveCount(0)
  await walk(page, ['box', 'talk', 'work', 'overviews', 'toolkit', 'help'])
  await expect.poll(() => kept(page, org.id)).toMatchObject({ tours: [{ tour: 'cowork_places', step: null }], quiet: false })
  await page.reload()
  await expect(row(page, 'overviews')).toBeVisible({ timeout: 60_000 })
  await openHelp(page)
  await expect(tourInHelp(page)).toHaveText(en('cloud.tour.inHelp'))
  await expect(line(page)).toHaveCount(0)
})

test('Overviews leads to every page that goes over all workspaces, and says nothing of one that is off', async ({ page, org, consoleGuard }) => {
  // pages of parts that were never used in this organisation ask for what is not there yet
  consoleGuard.allow(/Failed to load resource/)
  await turnOn(org)
  await page.setViewportSize(WIDE)
  await signInAs(page, org.owner.email, `/o/${org.slug}/agents/open`)
  const items = page.getByRole('menu').getByRole('menuitem')
  for (const [index, [, , address]] of PAGES.entries()) {
    await row(page, 'overviews').click({ timeout: 60_000 })
    await expect(items).toHaveText(PAGES.map(([, label]) => en(label)))
    await items.nth(index).click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/${address}$`))
    await expect(page.locator('h1')).toBeVisible({ timeout: 30_000 })
    await page.goBack()
  }
  await turn(org, false, ['cloud.incident_agent', 'cloud.published_creations'])
  await page.reload()
  await row(page, 'overviews').click({ timeout: 60_000 })
  await expect(items).toHaveText(PAGES.filter(([key]) => !['cloud.incident_agent', 'cloud.published_creations'].includes(key)).map(([, label]) => en(label)))
})

test('on a phone the tour shows the menu, which has the same pages', async ({ page, org, addMember }) => {
  await turnOn(org)
  await page.setViewportSize(PHONE)
  await newPerson(page, org, addMember)
  await expect(line(page)).toBeVisible({ timeout: 60_000 })
  await expectNoSidewaysScroll(page, 'the line on a phone')
  await line(page).getByRole('button', { name: en('cloud.tour.show'), exact: true }).click()
  await walk(page, ['box', 'talk', 'toolkit', 'help'])
  await page.locator('[data-mobile-menu-open]').click()
  const menu = page.locator('[data-mobile-menu-layer]')
  await menu.getByRole('button', { name: en('sidebar.overviews'), exact: true }).click()
  for (const [, label] of PAGES) await expect(menu.getByRole('button', { name: en(label), exact: true })).toBeVisible()
  await menu.getByRole('button', { name: en('cloud.agents.wiki'), exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/wiki$`))
})

test('closed with the keyboard, the line stays away and the keyboard goes on in the message', async ({ page, org, addMember, context }) => {
  await turnOn(org)
  await page.setViewportSize(WIDE)
  await newPerson(page, org, addMember)
  await expect(line(page)).toBeVisible({ timeout: 60_000 })
  // the guide opens in a tab of its own, and the line stays for the tour
  const opened = context.waitForEvent('page')
  await line(page).getByRole('button', { name: en('cloud.tour.whatIsNew'), exact: true }).click()
  const guide = await opened
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText(en('cloud.tour.whatIsNew'))
  await expect(guide.locator('main img').first()).toBeVisible()
  await guide.close()
  await line(page).getByRole('button', { name: en('cloud.tour.close'), exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(line(page)).toHaveCount(0)
  await page.keyboard.type('What does this do?')
  await expect(page.locator('[data-composer-mode]')).toContainText('What does this do?')
  await expect.poll(async () => (await kept(page, org.id)).tours).toHaveLength(1)
})

test('with every switch off there is no line and no row, and Help still shows where everything stands', async ({ page, org, addMember }) => {
  await page.setViewportSize(WIDE)
  await newPerson(page, org, addMember)
  await expect(page.locator('[data-composer-mode]')).toBeVisible({ timeout: 60_000 })
  await openHelp(page)
  await tourInHelp(page).click()
  await walk(page, ['box', 'toolkit', 'help'])
  expect([await line(page).count(), await row(page, 'overviews').count(), await row(page, 'all-work').count()]).toEqual([0, 0, 0])
  // another page of the product has its own help, while Cowork waits behind it
  await page.locator('header').getByRole('link', { name: 'Specs', exact: true }).first().click()
  await expect(page).toHaveURL(/\/specs/)
  await openHelp(page)
  await expect(page.locator('[data-help-entry]').first()).toBeVisible()
  await expect(tourInHelp(page)).toHaveCount(0)
})

test('a Viewer, who starts no chat, is shown where to read', async ({ page, org, addMember }) => {
  await turnOn(org)
  await page.setViewportSize(WIDE)
  await newPerson(page, org, addMember, 'viewer')
  await expect(row(page, 'overviews')).toBeVisible({ timeout: 60_000 })
  await openHelp(page)
  await tourInHelp(page).click()
  await walk(page, ['work', 'overviews', 'toolkit', 'help'])
})

test('a chat that needs no workspace has the line and the tour too', async ({ page, org, addMember }) => {
  await turnOn(org)
  await turn(org, true, ['cloud.cowork.direct'])
  try {
    await page.setViewportSize(WIDE)
    await newPerson(page, org, addMember)
    await expect(page.locator('[data-direct-chat] [data-new-in-cowork]')).toBeVisible({ timeout: 60_000 })
    await line(page).getByRole('button', { name: en('cloud.tour.show'), exact: true }).click()
    await walk(page, ['box', 'talk', 'work', 'overviews', 'toolkit', 'help'])
    await page.reload()
    await expect(row(page, 'overviews')).toBeVisible({ timeout: 60_000 })
    await expect(line(page)).toHaveCount(0)
  } finally {
    await turn(org, false, ['cloud.cowork.direct'])
  }
})

test('an open workspace has the same row and the same tour, and no line that takes its place @slow', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(300_000)
  consoleGuard.allow(/Failed to load resource/)
  await turnOn(org)
  await page.setViewportSize(WIDE)
  try {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(() => undefined) })
    await expect(line(page)).toHaveCount(0)
    await openHelp(page)
    await tourInHelp(page).click()
    await walk(page, ['work', 'overviews', 'toolkit', 'help'])
    await row(page, 'overviews').click()
    const items = page.getByRole('menu').getByRole('menuitem')
    await expect(items).toHaveText(PAGES.map(([, label]) => en(label)))
    await items.first().click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/${PAGES[0][2]}$`))
    // and back where the work is
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/agents/w/${workspace.id}`))
    await expect(page.getByTestId('project-name-menu')).toBeVisible()
    await expect(row(page, 'overviews')).toBeVisible()
  } finally {
    await deleteWorkspaces(org)
  }
})
