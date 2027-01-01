/**
 * WHL-6 (#2249): the one start over the whole product, on the local stack (a fresh organisation per test).
 *
 * - **Each place** that speaks of the whole product leads to the same page, in the same words: the home, Get started, the empty page Requirements, New
 *   change from code, All tools, a new chat of the agent, the page Designs. The addresses of before open it too.
 * - **The form**: what is there, a document that is left out, one press, what the others see meanwhile, somebody who was faster, and going on after it was stopped.
 * - **Who**: a viewer reads what it does and who may; another organisation finds nothing. Without the switch all of it is as it was.
 * - Axe in light and dark, 390 and 320 px.
 *
 * What the form asks for each kind of project is tested with a service in memory (`start.browser.test.ts`), what a run reads on PostgreSQL (`reading.integration.ts`).
 */
import type { Browser, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { signInPath } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { showFirstSteps } from './support/first-steps.ts'
import { uploadFile } from './support/meeting.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const KEY = 'SHOP'
const TEAM = [{ email: EDDIE, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }] as const
const TITLE = en('specs.wholeProduct.title')

/** A project with one repository, and nothing that says what the product does. */
async function aProduct(browser: Browser, build: (browser: Browser, members: typeof TEAM) => Promise<SpecsTeam>, fakeGithub: FakeGithubHelpers, { isOff = false } = {}) {
  const team = await build(browser, TEAM)
  await setFlag('specs.full_depth', isOff ? '--deny-org' : '--allow-org', team.orgSlug)
  const client = clientOf(team)
  const repository = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Outdoor shop', key: KEY, visibility: 'private' })
  for (const [who, role] of [[EDDIE, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, project.id, who, role)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  const home = specsPaths.project(team.orgSlug, KEY)
  return { team, client, params, home, start: `${home}/recovery` }
}
const form = (page: Page) => page.locator('[data-start-form]')
const heading = (page: Page) => page.locator('main h1, main h2').filter({ hasText: TITLE }).first()
/** What a person reads whose form gave way to the run of somebody else. */
const other = (page: Page) => page.locator('[data-recovery-other]')
const runs = (page: Page) => page.locator('[data-recovery-runs] li')

test('WHL-6: every place that speaks of the whole product leads to one page, in the same words, and the addresses of before open it', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  const { team, home, start } = await aProduct(browser, specsTeam, fakeGithub)
  await shareConnection(team, await scriptedModel(() => ({ content: 'Nobody asked.' })))
  const page = team.owner.page
  const places: Array<[string, () => Promise<ReturnType<Page['locator']>>]> = [
    ['the home', async () => {
      await openShown(page, team, home, page.locator('[data-whole-product-block]'))
      return page.locator('[data-whole-product-block] a')
    }],
    ['Get started', async () => {
      // (on the page of the start itself there is no way to it)
      await openShown(page, team, home, page.locator('main h1').first())
      await showFirstSteps(page)
      return page.locator('[data-first-steps-whole]')
    }],
    ['the empty page Requirements', async () => {
      await openShown(page, team, `${home}/features`, page.locator('[data-whole-product]').first())
      return page.locator('main [data-whole-product]').first()
    }],
    ['All tools', async () => {
      await openShown(page, team, `${home}/tools`, page.locator('[data-tool="wholeProduct"]'))
      return page.locator('[data-tool="wholeProduct"] a').first()
    }],
    ['a new chat of the agent', async () => {
      // its cards stand beside the specification
      await openShown(page, team, `${home}/requirements`, page.locator('main [data-whole-product]').first())
      // of a product that is built the page does not ask what somebody wants to build, and this way comes first
      const empty = page.locator('[data-place-empty="specs"]')
      await expect(empty.getByRole('heading', { name: en('specs.wholeProduct.home') })).toBeVisible()
      await expect(empty.locator('a, button').filter({ hasText: /./ }).filter({ hasNotText: en('specs.pieces.tip.example') }).first()).toHaveText(TITLE)
      await page.getByRole('button', { name: en('specs.agent.drawer.button') }).first().click()
      return page.locator('[data-spec-starter="existing"]').filter({ visible: true })
    }],
  ]
  await test.step('while the home is on its way, no other button stands where this one comes', async () => {
    let answer = () => {}
    const asked = new Promise<void>((resolve) => void (answer = resolve))
    await page.route(/\/spec-projects\/[^/]+\/home$/, async (route) => {
      await asked
      await route.continue().catch(() => undefined)
    })
    const steps = page.waitForResponse((r) => /\/workflows\/get_started$/.test(new URL(r.url()).pathname))
    // (loaded again when the network of the machine changed meanwhile: a container of the test beside this one had just started)
    await openShown(page, team, home, page.locator('main h1').first())
    await steps
    await expect(page.locator('[data-get-started-block], [data-whole-product-block]')).toHaveCount(0)
    answer()
    await expect(page.locator('[data-whole-product-block]')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-get-started-block]')).toHaveCount(0)
    await page.unroute(/\/spec-projects\/[^/]+\/home$/)
  })
  for (const [place, linkOf] of places) {
    await test.step(place, async () => {
      const link = await linkOf()
      await expect(link).toContainText(TITLE)
      await link.click()
      await expect(form(page)).toBeVisible({ timeout: 30_000 })
      // (with `plan=new` the form is there also after a run)
      await expect(page).toHaveURL(new RegExp(`${start}(\\?plan=new)?$`))
      await expect(heading(page)).toBeVisible()
    })
  }
  await test.step('the addresses of before', async () => {
    for (const address of [`${start}?plan=new`, start]) await openShown(page, team, address, form(page))
  })
  await test.step('New change reads one part of the code, and leads here for all of it', async () => {
    await openShown(page, team, `${home}/new?from=code`, page.locator('[data-whole-product]').first())
    const before = page.url()
    await page.locator('main [data-whole-product]').first().click()
    await expect(form(page)).toBeVisible({ timeout: 30_000 })
    expect(before).toContain('/new')
  })
})

test('WHL-6: the form says what is there, leaves out what somebody unticks, and starts one run for everybody', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  const { team, client, params, start } = await aProduct(browser, specsTeam, fakeGithub)
  // an answer of no use: the run stays at its first step
  await shareConnection(team, await scriptedModel(() => ({ content: 'Not now.' })))
  for (const [name, text] of [['Handbook.md', '# Returns\n\nCustomers send an order back within 14 days.\n'], ['Old plan.md', '# An old plan\n\nNobody follows it.\n']] as const) await uploadFile({ team, params }, name, Buffer.from(text), 'text/markdown')
  const [owner, eddie, victor] = [team.owner.page, team.people[EDDIE]!.page, team.people[VICTOR]!.page]
  // the editor is without a line for a moment, and is told that somebody was faster
  team.people[EDDIE]!.consoleGuard.allow(/recovery-runs|status of 409|ERR_INTERNET_DISCONNECTED|WebSocket/)

  await test.step('a viewer reads what it does and who may; the form has no box for what is known', async () => {
    await openShown(victor, team, start, victor.locator('[data-start-reader]'))
    await expect(victor.locator('[data-start-who]')).not.toHaveAttribute('data-start-who', '0')
    await expect(form(victor)).toHaveCount(0)
    await openShown(owner, team, start, form(owner))
    await openShown(eddie, team, start, form(eddie))
    await expect(owner.locator('[data-start-known]')).toContainText('specs-demo')
    await expect(owner.locator('[data-recovery-amount]')).toHaveCount(1)
    await expect(eddie.locator('[data-recovery-amount]')).toHaveCount(0)
    await expect(owner.locator('[data-start-document]')).toHaveCount(2, { timeout: 60_000 })
    // OLD-3: nobody wrote a page yet, so there is no rule to check
    await expect(owner.locator('[data-recovery-check]')).toHaveCount(0)
  })
  await test.step('light and dark, 390 and 320 pixels', async () => {
    const was = owner.viewportSize()!
    for (const colorScheme of ['light', 'dark'] as const) {
      await owner.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(owner, { include: 'main' })
    }
    await owner.emulateMedia({ colorScheme: null })
    for (const width of [390, 320]) {
      await owner.setViewportSize({ width, height: 844 })
      await expect.poll(() => owner.evaluate(() => document.documentElement.scrollWidth), { message: `it fits ${width} px` }).toBeLessThanOrEqual(width)
    }
    await owner.setViewportSize(was)
  })
  let runId = ''
  await test.step('one press: the others see the run at once, and somebody who was slower is told', async () => {
    await owner.getByRole('checkbox', { name: /Old plan\.md/ }).click()
    await eddie.getByRole('checkbox', { name: /Handbook\.md/ }).click()
    // the page of the editor does not hear of it before they press
    // what their page was still loading is cut, and whoever presses before it has heard of the run gets the answer that there is one
    team.people[EDDIE]!.consoleGuard.allow(/Failed to fetch dynamically imported module|status of 409 \(Conflict\)/)
    team.people[EDDIE]!.consoleGuard.allow(OFFLINE_ERRORS)
    await eddie.context().setOffline(true)
    await owner.locator('[data-start-go]').click()
    await expect(form(owner)).toHaveCount(0, { timeout: 30_000 })
    await expect(owner).toHaveURL(/run=/)
    runId = new URL(owner.url()).searchParams.get('run')!
    expect((await client.call('specs.recovery.list', { params })).items).toHaveLength(1)
    await eddie.context().setOffline(false)
    if (await eddie.locator('[data-start-go]').isVisible()) await eddie.locator('[data-start-go]').click({ timeout: 5_000 }).catch(() => undefined)
    await expect(form(eddie)).toHaveCount(0, { timeout: 60_000 })
    expect((await client.call('specs.recovery.list', { params })).items).toHaveLength(1)
    await expect(victor.locator('[data-start-reader]')).toHaveCount(0, { timeout: 60_000 })
    // what was chosen and does not count is said; whoever started it, and whoever only looked, reads nothing of that
    await expect(other(eddie)).toContainText(en('specs.wholeProduct.other.person', { name: (await client.call('specs.recovery.list', { params })).items[0]!.createdBy!.name! }))
    await expect(other(eddie)).toContainText(en('specs.wholeProduct.other.chosen'))
    for (const page of [owner, victor]) await expect(other(page)).toHaveCount(0)
  })
  await test.step('a run that was stopped before anything was approved is started again with the form; its link still shows it', async () => {
    await client.call('specs.recovery.stop', { params: { ...params, runId } })
    await openShown(owner, team, start, form(owner))
    await expect(runs(owner)).toHaveCount(1)
    await openShown(owner, team, `${start}?run=${runId}`, owner.locator('[data-recovery-go-on]'))
    await expect(owner.locator('[data-recovery-go-on]')).toHaveText(en('specs.wholeProduct.again.start'))
    await owner.locator('[data-recovery-go-on]').click()
    await expect(form(owner)).toBeVisible()
    await owner.goBack()
    await expect(form(owner)).toHaveCount(0)
  })
  await test.step('a limit that the owner typed is not lost without a word when a colleague starts at the same moment', async () => {
    await openShown(owner, team, start, form(owner))
    await owner.locator('[data-recovery-amount]').fill('3')
    await openShown(eddie, team, start, form(eddie))
    // what stood there before is kept
    await expect(eddie.getByRole('checkbox', { name: /Handbook\.md/ })).not.toBeChecked()
    await eddie.locator('[data-start-go]').click()
    await expect(form(owner)).toHaveCount(0, { timeout: 60_000 })
    const wants = en('specs.wholeProduct.other.budget', { amount: '$3.00', button: en('specs.recovery.budget.button') })
    await expect(other(owner)).toContainText(wants)
    await expect(other(eddie)).toHaveCount(0)
    await expectNoSeriousViolations(owner, { include: 'main' })
    await owner.getByRole('button', { name: en('specs.recovery.budget.button') }).click()
    await owner.getByRole('dialog').locator('[data-recovery-amount]').fill('3')
    await owner.getByRole('dialog').locator('[data-recovery-amount]').press('Enter')
    await expect(owner.getByRole('dialog')).toHaveCount(0)
    await expect(other(owner)).not.toContainText(wants)
    expect((await client.call('specs.recovery.list', { params })).items.map((run) => run.budgetUsd)).toContain(3)
  })
})

test('WHL-6: another organisation finds nothing, and without the switch each place is as it was', async ({ browser, specsTeam, fakeGithub }) => {
  const { team, params, home, start } = await aProduct(browser, specsTeam, fakeGithub, { isOff: true })
  const page = team.owner.page
  await openShown(page, team, start, page.locator('[data-recovery-none]'))
  await expect(page.locator('[data-recovery-plan]')).toBeVisible()
  await expect(form(page)).toHaveCount(0)
  await openShown(page, team, home, page.locator('main h1').first())
  await expect(page.locator('[data-whole-product-block], [data-first-steps-whole]')).toHaveCount(0)
  await openShown(page, team, `${home}/tools`, page.locator('[data-tool]').first())
  await expect(page.locator('[data-tool="wholeProduct"]')).toHaveCount(0)
  const other = await browser.newContext()
  const stranger = await other.newPage()
  await stranger.goto(signInPath('owner@globex.test', '/'))
  await expect.poll(() => new URL(stranger.url()).pathname).toMatch(/^\/o\//)
  const at = `/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}`
  expect(await stranger.evaluate(async (paths) => Promise.all(paths.map(async (path) => (await fetch(path)).status)), [`${at}/recovery-start`, `${at}/recovery-runs`])).toEqual([404, 404])
  await other.close()
})
