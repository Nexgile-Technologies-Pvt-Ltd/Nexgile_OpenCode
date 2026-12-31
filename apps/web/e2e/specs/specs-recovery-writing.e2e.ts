/**
 * WHL-4 (#2247): the page of a long run while it writes, on the local stack (a fresh organisation per test).
 *
 * - **The switch**: without `specs.full_depth` the run is the page of before.
 * - **A run that writes** (with runner containers and a scripted model): a card for each helper with what it does now, pages that appear without
 *   a reload and are read and taken over while others are written, a question that is answered before its page is accepted, a helper that somebody
 *   stops and lets go on, and the end of it.
 * - **A reader** sees all of it and stops nothing, by the route either; another organisation finds nothing.
 * - Light and dark, 1440, 390 and 320 px; axe finds nothing serious.
 *
 * What each state of a helper looks like, a line that breaks and how long the page takes to follow are tested with a service in memory
 * (`writing-board.browser.test.ts`); the routes on PostgreSQL (`recovery-live.integration.ts`).
 */
import type { Browser, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { signInPath } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { putTreeRun } from './support/product-tree.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { CATALOGUE, FEATURES, hold, HOW_LONG, LONGER, ORDERS, SHOP_FILES, shopWriter } from './support/writing-run.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const KEY = 'SHOP'
const TEAM = [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }] as const
const W = 'specs.recovery.work'

async function aShop(browser: Browser, build: (browser: Browser, members: typeof TEAM) => Promise<SpecsTeam>, fakeGithub: FakeGithubHelpers, isOn = true) {
  const team = await build(browser, TEAM)
  await setFlag('specs.full_depth', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  const client = clientOf(team)
  const repository = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  await fakeGithub.pushCommit(repository.fullName, SHOP_FILES, 'The shop', { replace: true })
  const project = await createProject(team, { name: 'Outdoor shop', key: KEY, visibility: 'private' })
  for (const [who, role] of [[EDDIE, 'editor'], [MIA, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, project.id, who, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const connection = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  return { team, client, params, project, repository: { id: connection.id, fullName: repository.fullName }, home: `${specsPaths.project(team.orgSlug, KEY)}/recovery` }
}

const board = (page: Page) => page.locator('[data-writing-board]')
/** The card of the family itself; `Designs: …` is the one that writes how its features work inside (DGN-3). */
const helper = (page: Page, name: string) => page.locator('[data-work-helper]').filter({ has: page.getByText(name, { exact: true }) })
const ready = (page: Page, title: string) => page.locator('[data-work-page]').filter({ has: page.getByText(title, { exact: true }) })
const question = (page: Page) => page.locator('[data-work-question]').filter({ hasText: HOW_LONG })
const sheet = (page: Page) => page.locator('[data-report-sheet]')
const fits = async (page: Page, width: number, what: string) => {
  await page.setViewportSize({ width, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits ${width} px` }).toBeLessThanOrEqual(width)
}

test('WHL-4: without the switch a run that works is the page of before', async ({ browser, specsTeam, fakeGithub }) => {
  const { team, project, repository, home } = await aShop(browser, specsTeam, fakeGithub, false)
  await putTreeRun(team, project, repository)
  const page = team.owner.page
  await openShown(page, team, home, page.locator('[data-recovery-run]'))
  await expect(board(page)).toHaveCount(0)
})

test.describe('With runner containers', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  test('WHL-4: who writes what, a page read and a question answered while others are written, a helper stopped and let go on; a reader; a phone', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(900_000)
    consoleGuard.allow(/ERR_NETWORK_CHANGED/)
    // a helper that writes on while somebody presses: the page reads it again and presses once more, and the browser notes the first answer
    consoleGuard.allow(/status of 409/)
    const { team, client, params, repository, home } = await aShop(browser, specsTeam, fakeGithub)
    // a press on a helper that wrote on meanwhile is refused, and the page sends it once more with what holds now
    for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED|\/areas\/[0-9a-f-]+$/)
    let held = hold()
    const write = shopWriter(KEY, () => repository.fullName, () => held)
    await shareConnection(team, { ...(await scriptedModel((body) => write(body as never))), prices: { inputPrice: 1, outputPrice: 4 } })
    const [eddie, mia, victor] = [EDDIE, MIA, VICTOR].map((who) => team.people[who]!.page) as [Page, Page, Page]

    await openShown(eddie, team, home, eddie.locator('main h1'))
    const { id: runId } = await client.call('specs.recovery.create', { params, body: { filesPerArea: 100, budgetUsd: 20 } })
    await expect(eddie.locator('[data-tree-feature]')).toHaveCount(FEATURES.length, { timeout: 300_000 })
    await expect(board(eddie)).toHaveCount(0)
    await eddie.locator('[data-tree-approve]').click()

    // one card for each helper, what the one that is held does now, and the first pages, all of it without a reload
    await expect(board(eddie)).toBeVisible({ timeout: 30_000 })
    await openShown(victor, team, home, board(victor))
    await openShown(mia, team, home, board(mia))
    for (const name of [CATALOGUE, ORDERS]) await expect(helper(eddie, name)).toBeVisible()
    for (const page of [eddie, mia, victor]) await expect(ready(page, ORDERS)).toBeVisible({ timeout: 400_000 })
    await expect(helper(eddie, ORDERS)).toHaveAttribute('data-work-helper-state', 'running')
    await expect(helper(eddie, ORDERS).locator('[data-work-line]')).not.toBeEmpty()
    await expect(helper(eddie, CATALOGUE)).toHaveAttribute('data-work-helper-state', 'done', { timeout: 400_000 })
    await expect(eddie.locator('[data-work-number="features"]')).toContainText('5')
    await expect(eddie.locator('[data-work-number="features"]')).toContainText(String(FEATURES.length))

    // light and dark, on a phone too
    for (const colorScheme of ['light', 'dark'] as const) {
      await eddie.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      for (const width of [390, 320, 1440]) {
        await fits(eddie, width, `the run while it writes (${colorScheme})`)
        await expectNoSeriousViolations(eddie, { include: 'main' })
      }
    }

    // a question is answered while its page waits: what the page says then is said before, and it is in the page at once
    await expect(question(eddie)).toBeVisible()
    await question(eddie).locator('[data-report-does]').click()
    await expect(sheet(eddie)).toContainText(en('specs.recovery.report.answer.keeps'))
    await expect(sheet(eddie)).toContainText('A basket is kept for 90 days.')
    await expectNoSeriousViolations(eddie, { include: '[data-report-sheet]' })
    await sheet(eddie).getByText(LONGER, { exact: true }).click()
    await sheet(eddie).locator('[data-report-save]').click()
    await expect(sheet(eddie).locator('[data-report-decision]')).toContainText(LONGER)
    await eddie.keyboard.press('Escape')
    // it waits for nobody any more, here and on the page of somebody else
    for (const page of [eddie, mia, victor]) await expect(page.locator('[data-work-question-state="open"]').filter({ hasText: HOW_LONG })).toHaveCount(0)

    // a page is read while others are written: by a reader as well, who takes nothing over
    await ready(victor, ORDERS).locator('[data-work-read]').click()
    await expect(victor.locator('main')).toContainText('A basket is kept for 90 days.')
    await expect(victor.locator('[data-page-take]')).toHaveCount(0)
    await victor.goBack()
    await ready(eddie, CATALOGUE).locator('[data-work-read]').click()
    await expect(eddie.locator('main')).toContainText('A list shows at most 24 products.')
    await eddie.goBack()
    await expect(board(eddie)).toBeVisible()

    // a reader stops nobody, by the route either; another organisation finds nothing
    await expect(victor.locator('[data-work-press]')).toHaveCount(0)
    const run = await client.call('specs.recovery.get', { params: { ...params, runId } })
    expect(run.state).toBe('running')
    const base = `/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}/recovery-runs/${runId}`
    const work = await client.call('specs.recovery.work.get', { params: { ...params, runId } })
    const atWork = work.helpers.find((h) => h.name === ORDERS)!
    const { csrfToken } = (await (await victor.request.get('/api/v1/me')).json()) as { csrfToken: string }
    const tried = await victor.request.patch(`${base}/areas/${atWork.areaId}`, { data: { version: atWork.version, stopped: true }, headers: { origin: new URL(victor.url()).origin, 'x-csrf-token': csrfToken }, failOnStatusCode: false })
    expect(tried.status(), await tried.text()).toBe(403)
    const other = await browser.newContext()
    const stranger = await other.newPage()
    await stranger.goto(signInPath('owner@globex.test', '/'))
    await expect.poll(() => new URL(stranger.url()).pathname).toMatch(/^\/o\//)
    expect(await stranger.evaluate(async (at) => Promise.all(['', '/work', '/work/pages'].map(async (path) => (await fetch(`${at}${path}`)).status)), base)).toEqual([404, 404, 404])
    await other.close()

    // stopped with the keyboard: what it wrote stays, the page of somebody else has it, and nobody is at work
    await helper(eddie, ORDERS).locator('[data-work-press="stop"]').press('Enter')
    for (const page of [eddie, mia]) await expect(helper(page, ORDERS)).toHaveAttribute('data-work-helper-state', 'failed', { timeout: 30_000 })
    await expect(eddie.locator('[data-work-status]')).toHaveText(en(`${W}.stopped`, { name: ORDERS }))
    await expect(ready(eddie, ORDERS)).toBeVisible()
    await expectNoSeriousViolations(eddie, { include: 'main' })
    held.release()
    held = hold()
    held.release()
    await helper(mia, ORDERS).locator('[data-work-press="goOn"]').click()
    await expect(helper(eddie, ORDERS)).toHaveAttribute('data-work-helper-state', /running|waiting/, { timeout: 30_000 })

    // the rest is written, the words that somebody decided are still there, and the run leads to its report
    for (const { name } of FEATURES) await expect(ready(eddie, name)).toBeVisible({ timeout: 400_000 })
    await expect(eddie.locator('[data-recovery-run-state="done"]')).toBeVisible({ timeout: 400_000 })
    const report = await client.call('specs.recovery.report.get', { params: { ...params, runId } })
    const line = report.lines.find((l) => l.title === HOW_LONG)!
    expect([line.state, line.decision?.text, line.does]).toEqual(['decided', LONGER, 'waiting'])
    // nothing is written any more, so the board is gone: the run leads to its report and to its pages
    await expect(board(eddie)).toHaveCount(0)
    await expect(eddie.locator('[data-recovery-report]')).toBeVisible()
    await expect(eddie.locator('main')).toContainText(en('specs.recovery.now.doneTree'))
    await expect(eddie.locator('nav [data-place="recovery"]')).toHaveCount(0)
    await eddie.locator('[data-recovery-pages]').click({ timeout: 20_000 })
    await eddie.locator('[data-page-to-take]').filter({ has: eddie.getByRole('heading', { name: ORDERS, exact: true }) }).locator('[data-page-read]').click({ timeout: 20_000 })
    await expect(eddie.locator('main')).toContainText('A basket is kept for 90 days.')
  })
})
