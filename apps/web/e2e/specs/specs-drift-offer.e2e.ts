/**
 * RPO-13: the offer to keep the documents in step with the code, on the local stack with the fake GitHub.
 *
 * - The Design page's line (no runner needed): a design document links a file of the connected repository and no
 *   automation reads its pushes. An Editor reads one sentence; **Turn on** opens what the check does and costs, the same
 *   figures as the Recommended automation's own dialog (keyboard, axe, 320 px), before anything is spent; a Viewer sees
 *   nothing. **Not now** by the Owner takes it from the Editor's open page too, stays after a reload and is in the
 *   project's activity. In a second project the check's switch hides the offer, and one press turns the check on: the
 *   next push that changes the linked file starts a run. LRN-1: it is the line **Compare code and documents** then.
 * - The card (runner containers): a recovery run ends in Ana's chat with a design proposed. Nothing is offered while
 *   there is no document; once she created and accepted it, the card shows under that answer without a reload, also after
 *   a later answer. The report's tool said the check was off. **Turn on** by keyboard: the automation is on, as Ana.
 * - DFT-6, on the new screens: one card asks the Owner once, where the repository was connected, at the home and in Get started, whether
 *   to be told when code and documents say different things: what is on already, what it costs from the project's own merges or that nobody
 *   knows, Yes, Only on pull requests and Not now, which holds for the next repository too; the empty list keeps the offer, and says to
 *   others who can. The settings name both checks, and the one after a merge is switched on there too. With runner containers: Yes, a merge, and the first difference is in the list.
 */
import type { Page } from '@playwright/test'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { wellMade } from './support/differences.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, HAS_NEW_SCREENS, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const usd = (amount: number) => `$${amount.toFixed(2)}`

const line = (page: Page) => page.locator('[data-drift-offer-line]')
/** **After each merge** on the Drift checks tab of the settings. */
const merges = (page: Page) => page.locator('[data-drift-merges]')
const designPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/design`

/** A project with `repository` connected, Ana an Editor and Vic a Viewer of it. */
async function projectWith(team: SpecsTeam, key: string, repositoryId: string) {
  const project = await createProject(team, { name: `Drift ${key}`, key, visibility: 'organisation' })
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repositoryId } })
  await addProjectMember(team, project.id, ANA, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  return project
}

/** A design document of the project that links `src/todo.ts`, its link stored. */
async function linkedDesign(team: SpecsTeam, projectId: string, more = ''): Promise<void> {
  const client = clientOf(team)
  const doc = await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name: 'todo', title: 'Todo service', scope: 'service' } })
  await seedDocument(team, doc.id, `# Todo service\n\nThe items are in [todo](/src/todo.ts).\n${more && `\n${more}\n`}`)
  // seeded text has no links stored until the document moves
  await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: doc.id }, body: { exportPath: '.nexgile/steering/design-todo-service.md' } })
  await expect.poll(async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: doc.id } })).items.map((l) => l.href), { timeout: 30_000, intervals: [500] }).toEqual(['/src/todo.ts'])
}

const specsDemo = async (team: SpecsTeam, fakeGithub: FakeGithubHelpers) => (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories.find((r) => r.fullName.endsWith('/specs-demo'))!

test("RPO-13: the Design page's line: what the check costs before it is turned on, by keyboard and at 320 px; a Viewer sees none; Not now holds for the project; the switch; Turn on, and the next push runs", async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  // the line is on the page of before; the new screens ask on one card, which is the last test here
  if (HAS_NEW_SCREENS) await setNewScreens(team, false)
  const demo = await specsDemo(team, fakeGithub)
  const client = clientOf(team)
  const first = await projectWith(team, 'DLA', demo.id)
  await linkedDesign(team, first.id)
  const [ana, vic, owner] = [team.people[ANA]!.page, team.people[VIC]!.page, team.owner.page]

  await openShown(ana, team, `${designPage(team, 'DLA')}?view=text`, line(ana))
  await expect(line(ana)).toContainText(en('specs.automations.driftOffer.unchecked_one'))
  await expect(line(ana).locator('[data-drift-offer-terms]')).toHaveCount(0)
  // Turn on by keyboard shows the costs first: the Recommended automation's own figures
  const listed = (await client.call('specs.automations.recommended', { params: { orgId: team.orgId, projectId: first.id } })).items.find((e) => e.id === 'detect-code-drift')!.firstRun!
  await line(ana).locator('[data-drift-offer-open]').focus()
  await ana.keyboard.press('Enter')
  const terms = line(ana).locator('[data-drift-offer-terms]')
  await expect(terms).toBeFocused()
  await expect(terms).toContainText(demo.fullName)
  await expect(terms.locator('[data-drift-offer-cost]')).toContainText(en('specs.automations.recommended.firstRun.cost', { estimate: usd(listed.estimatedCostUsd), max: usd(listed.maxCostUsd) }))
  await expect(terms.locator('[data-drift-monthly-cost]')).toHaveText(en('specs.automations.recommended.firstRun.month', { runs: String(listed.monthlyRuns), cost: usd(listed.monthlyCostUsd) }))
  await expectNoSeriousViolations(ana)
  const size = ana.viewportSize()!
  await ana.setViewportSize({ width: 320, height: 800 })
  expect(await ana.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await ana.setViewportSize(size)
  await terms.focus()
  await ana.keyboard.press('Escape')
  await expect(terms).toHaveCount(0)
  await expect(line(ana).locator('[data-drift-offer-open]')).toBeFocused()

  // a Viewer's page has the document and no line
  await openShown(vic, team, `${designPage(team, 'DLA')}?view=text`, vic.locator('[data-design-doc="todo"]'))
  await expect(line(vic)).toHaveCount(0)

  // Not now by the Owner: said there, gone from Ana's open page, kept after a reload, in the project's activity
  await openShown(owner, team, `${designPage(team, 'DLA')}?view=text`, line(owner))
  await line(owner).locator('[data-drift-offer-not-now]').click()
  await expect(line(owner).locator('[data-drift-offer-hidden]')).toContainText(en('specs.automations.driftOffer.hidden_other', { count: 60 }))
  await expect(line(owner).locator('[data-drift-offer-outcome]')).toBeFocused()
  await expect(line(ana)).toHaveCount(0, { timeout: 20_000 })
  await reloadShown(owner, team, owner.locator('[data-design-doc="todo"]'))
  await expect(line(owner)).toHaveCount(0)
  await openShown(owner, team, specsPaths.project(team.orgSlug, 'DLA'), owner.getByText(/put off keeping the documents in step with the code/))
  expect((await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: first.id } })).items).toEqual([])

  // a second project has its own offer; the check's switch hides it
  const second = await projectWith(team, 'DLB', demo.id)
  await linkedDesign(team, second.id)
  await openShown(ana, team, `${designPage(team, 'DLB')}?view=text`, line(ana))
  await setFlag('specs.code_drift', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await reloadShown(ana, team, ana.locator('[data-design-doc="todo"]'))
      await expect(line(ana)).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000, intervals: [1_000] })
  } finally {
    await setFlag('specs.code_drift', '--remove-deny-org', team.orgSlug)
  }
  await expect(async () => {
    await reloadShown(ana, team, ana.locator('[data-design-doc="todo"]'))
    await expect(line(ana)).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000, intervals: [1_000] })

  // one press more turns it on, as Ana; the next push that changes the linked file starts a run
  await line(ana).locator('[data-drift-offer-open]').click()
  await line(ana).locator('[data-drift-offer-turn-on]').dblclick()
  await expect(line(ana).locator('[data-drift-offer-on="1"]')).toContainText(en('specs.automations.driftOffer.on', { repository: demo.fullName }))
  await expect(line(ana).locator('[data-drift-offer-outcome]')).toBeFocused()
  const { items } = await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: second.id } })
  expect(items.map((a) => [a.enabled, a.runAs?.userId, a.triggers?.[0]])).toEqual([[true, userIdOf(team, ANA), expect.objectContaining({ type: 'code_push', repositoryId: demo.id, linkedFilesOnly: true })]])
  await fakeGithub.pushCommit(demo.fullName, { 'src/todo.ts': 'export const LIMIT = 100\n' }, 'Change the todo code')
  expect((await fakeGithub.sendWebhook('push', undefined, { repo: demo.fullName })).status).toBeLessThan(300)
  await expect
    .poll(async () => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: items[0]!.id }, query: { limit: 25 } })).items.map((r) => [r.triggerSummary?.type, r.skippedReason]), { timeout: 60_000, intervals: [1_000] })
    .toEqual([
      ['code_push', null],
      ['first_run', null],
    ])
  // its link opens the automation
  await line(ana).locator('[data-drift-offer-automation]').click()
  await expect(ana).toHaveURL(new RegExp(`/automations/${items[0]!.id}$`))
  await openShown(ana, team, `${designPage(team, 'DLB')}?view=text`, ana.locator('[data-design-doc="todo"]'))
  await expect(line(ana)).toHaveCount(0)

  // LRN-1: on the new screens it is the line Compare code and documents, on since Ana's press; the first project's is off
  await setNewScreens(team, true)
  const compare = ana.locator('[data-automation-line="compare"]')
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'DLB')}/automations`, compare)
  await expect(compare.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await expect(compare.locator('[data-line-switched]')).toContainText('by Eddie Editor')
  await expect(compare.locator('[data-line-runs]')).toContainText('2 runs')
  await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'DLA')}/automations`, compare)
  await expect(compare.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
})

// ── DFT-6: the offer on the new screens ─────────────────────────────────────

const offer = (page: Page, at: 'home' | 'repositories' | 'start' | 'list') => page.locator(`[data-checks-offer="${at}"]`)
const answer = (page: Page, what: 'yes' | 'pulls' | 'not_now') => page.locator(`[data-checks-answer="${what}"]`)
const cost = (page: Page) => page.locator('[data-checks-cost]')
const outcome = (page: Page) => page.locator('[data-checks-said]')
const differencesPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/differences`
/** The page of the repositories, and `name` connected there by hand. */
async function connectByHand(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  const form = page.locator('[data-connect-repository]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, key)}/settings/repositories`, form.locator('[data-repository-select]'))
  await form.locator('[data-repository-select]').selectOption({ label: name })
  await form.locator('[data-connect-button]').click()
  await expect(page.locator('[data-repository-name]').filter({ hasText: name })).toBeVisible()
}

test('DFT-6: connecting a repository asks once whether to be told of differences; the home, Get started and the empty list ask the same; Not now holds, also for the next repository; Yes after three seconds, pressed twice', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  await setNewScreens(team, true)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })
  const [demo, hello] = ['/specs-demo', '/hello-world'].map((end) => repositories.find((r) => r.fullName.endsWith(end))!)
  const client = clientOf(team)
  const { page } = team.owner
  const ana = team.people[ANA]!.page
  const project = await createProject(team, { name: 'Todo lists', key: 'DOA', visibility: 'organisation' })
  await addProjectMember(team, project.id, ANA, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const checks = () => client.call('specs.differences.checks', { params: { orgId: team.orgId, projectId: project.id } })
  const automations = async () => (await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: project.id } })).items

  // no code: the list says so, and leads to the page that connects it
  await openShown(page, team, differencesPage(team, 'DOA'), page.locator('[data-differences-no-code]'))
  await expect(page.locator('[data-differences-no-code]')).toContainText('No code is connected yet')
  await expect(page.locator('[data-differences-same], [data-differences-never]')).toHaveCount(0)
  await page.locator('[data-no-code-link]').click()
  await expect(page).toHaveURL(/\/settings\/repositories$/)
  // a repository without a document to compare it with: nothing is asked
  await connectByHand(page, team, 'DOA', demo.fullName)
  await expect(offer(page, 'repositories')).toHaveCount(0)
  await linkedDesign(team, project.id)

  // with a document it comes, on the page of the repositories: what is on already is ticked and said, and nobody knows what it costs yet
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'DOA')}/settings/repositories`, offer(page, 'repositories'))
  await expect(offer(page, 'repositories').getByRole('heading')).toHaveText('Shall I tell you when code and documents say different things?')
  await expect(offer(page, 'repositories')).toContainText(`In ${demo.fullName}.`)
  const [pulls, onMerges] = [offer(page, 'repositories').getByLabel('On pull requests'), offer(page, 'repositories').getByLabel('After each merge')]
  await expect(pulls).toBeChecked()
  await expect(pulls).toBeDisabled()
  await expect(page.locator('[data-checks-on="pulls"]')).toHaveText('It is on already.')
  await expect(onMerges).toBeChecked()
  await expect(cost(page)).toHaveText(/^What it costs in a month is not known yet\. The first look reads 1 document once, for about \$\d\.\d\d\.$/)
  await onMerges.uncheck()
  await expect(cost(page)).not.toContainText('The first look')
  await onMerges.check()
  await wellMade(page)

  // the home and Get started have the same card; an Editor is not asked, and reads in the list who can
  await openShown(page, team, specsPaths.project(team.orgSlug, 'DOA'), offer(page, 'home'))
  for (const [width, height] of [[1280, 800], [720, 450], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    await wellMade(page)
    if (width < 700) for (const button of await offer(page, 'home').locator('button:visible').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(ana, team, specsPaths.project(team.orgSlug, 'DOA'), ana.getByRole('heading', { level: 1, name: 'Home' }))
  await expect(ana.locator('[data-checks-offer]')).toHaveCount(0)
  await openShown(ana, team, differencesPage(team, 'DOA'), offer(ana, 'list'))
  await expect(offer(ana, 'list').getByRole('heading')).toHaveText('Nobody is told yet when code and documents say different things')
  await expect(offer(ana, 'list').locator('[data-checks-who]')).toHaveText('Olivia Owner can switch it on.')
  await expect(offer(ana, 'list').locator('button, input')).toHaveCount(0)
  await wellMade(ana)

  // the settings of the checks say the same, and who can
  await openShown(ana, team, specsPaths.settings(team.orgSlug, 'DOA', 'drift-checks'), merges(ana))
  await expect(merges(ana)).toHaveAttribute('data-drift-merges', 'off')
  await expect(merges(ana).locator('[data-drift-merges-who]')).toHaveText('Olivia Owner can switch it on.')
  await expect(merges(ana).getByRole('button')).toHaveCount(0)
  await openShown(ana, team, differencesPage(team, 'DOA'), offer(ana, 'list'))

  // Not now, by keyboard: said, gone everywhere and after a reload, and nothing is on
  await answer(page, 'not_now').focus()
  await page.keyboard.press('Enter')
  await expect(outcome(page)).toBeFocused()
  await expect(outcome(page)).toContainText('All right, this does not come up by itself again.')
  await reloadShown(page, team, page.getByRole('heading', { level: 1, name: 'Home' }))
  await expect(page.locator('[data-checks-offer]')).toHaveCount(0)
  expect(await checks()).toMatchObject({ merges: false, offer: { isNew: false } })
  expect(await automations()).toEqual([])
  // nor when another repository is connected
  await connectByHand(page, team, 'DOA', hello.fullName)
  await expect(page.locator('[data-checks-offer]')).toHaveCount(0)
  await openShown(page, team, specsPaths.project(team.orgSlug, 'DOA'), page.getByRole('heading', { level: 1, name: 'Home' }))
  await expect(page.locator('[data-checks-offer]')).toHaveCount(0)

  // the empty list keeps it: nobody compared them yet, so it does not say that they are the same
  await openShown(page, team, differencesPage(team, 'DOA'), offer(page, 'list'))
  await expect(page.locator('[data-differences-never]')).toContainText('No check has looked at the code yet.')
  await expect(page.locator('[data-differences-same]')).toHaveCount(0)
  await expect(answer(page, 'not_now')).toHaveCount(0)
  await wellMade(page)
  // it fails once, and says so; then the answer takes three seconds, and pressing twice does it once
  const SWITCH = /\/differences\/checks$/
  await page.route(SWITCH, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Not now', requestId: 'r' } }) }) : route.continue()))
  team.owner.consoleGuard.allow('503')
  await answer(page, 'yes').click()
  await expect(offer(page, 'list').getByRole('alert')).toBeVisible()
  expect(await automations()).toEqual([])
  await page.unroute(SWITCH)
  let sent = 0
  await page.route(SWITCH, async (route) => {
    if (route.request().method() === 'POST') {
      sent += 1
      await new Promise((done) => setTimeout(done, 3_000))
    }
    await route.continue()
  })
  await answer(page, 'yes').dblclick()
  await expect(answer(page, 'yes')).toHaveAttribute('aria-busy', 'true')
  await expect(outcome(page)).toContainText('From now on you are told after each merge, and in pull requests.', { timeout: 20_000 })
  await expect(outcome(page)).toBeFocused()
  expect(sent).toBe(1)
  await expect(page.locator('[data-checks-offer]')).toHaveCount(0)
  // one for each repository, as the Owner; Ana comes back to her page, and it has no offer any more
  expect((await automations()).map((a) => [a.enabled, a.runAs?.userId])).toEqual([[true, team.owner.userId], [true, team.owner.userId]])
  await ana.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(ana.locator('[data-checks-offer]')).toHaveCount(0, { timeout: 20_000 })
  await wellMade(page)
  await outcome(page).locator('[data-checks-settings]').click()
  await expect(page).toHaveURL(/\/settings\/drift-checks$/)
  await expect(merges(page)).toHaveAttribute('data-drift-merges', 'on')
  await expect(merges(page).locator('[data-drift-merges-says]')).toHaveText(en('specs.drift.settings.mergesOn'))
  await expect(merges(page).getByRole('button')).toHaveCount(0)
})

test("DFT-6: what the checks cost is worked out from the project's own merges; Only on pull requests leaves the other one off; another repository is asked about", async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['specs-demo', 'hello-world'] })
  const [demo, hello] = ['/specs-demo', '/hello-world'].map((end) => repositories.find((r) => r.fullName.endsWith(end))!)
  const client = clientOf(team)
  const { page } = team.owner
  const project = await createProject(team, { name: 'Todo lists', key: 'DOB', visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: demo.id } })
  await linkedDesign(team, project.id)
  await client.call('specs.drift.updateSettings', { params, body: { checks: 'off' } })
  // two pull requests that change the linked file, merged today
  for (const n of [1, 2]) {
    const number = await fakeGithub.openPullRequest(demo.fullName, { title: `Change ${n}`, head: `change-${n}` })
    await fakeGithub.pushToPullRequest(demo.fullName, number, { 'src/todo.ts': `export const LIMIT = ${n}\n` })
    await fakeGithub.mergePullRequest(demo.fullName, number)
  }
  await openShown(page, team, specsPaths.project(team.orgSlug, 'DOB'), offer(page, 'home'))
  await expect(cost(page)).toHaveText(/^Together about \$\d+\.\d\d a month, from the 2 pull requests that were merged in the last 4 weeks\. The first look reads 1 document once, for about \$\d\.\d\d\.$/, { timeout: 20_000 })
  await expect(page.locator('[data-checks-on]')).toHaveCount(0)
  await answer(page, 'pulls').click()
  await expect(outcome(page)).toContainText('From now on you are told in pull requests.')
  const checks = () => client.call('specs.differences.checks', { params })
  expect(await checks()).toMatchObject({ pullRequests: true, merges: false, offer: { isNew: false } })
  expect((await client.call('specs.automations.list', { params })).items).toEqual([])
  await reloadShown(page, team, page.getByRole('heading', { level: 1, name: 'Home' }))
  await expect(page.locator('[data-checks-offer]')).toHaveCount(0)
  // the settings name both checks and say what holds now, also under a switch that is on; the one after a merge is switched on there
  const SETTINGS = specsPaths.settings(team.orgSlug, 'DOB', 'drift-checks')
  await openShown(page, team, SETTINGS, merges(page))
  const hint = page.locator('[data-drift-settings] [id$="-checks-hint"]')
  const pulls = page.locator('[data-drift-setting="checks"]')
  await expect(pulls).toHaveAttribute('aria-checked', 'true')
  await expect(hint).toHaveText(en('specs.drift.settings.checksOn'))
  await pulls.click()
  await expect(pulls).toHaveAttribute('aria-checked', 'false')
  await expect(hint).toHaveText(en('specs.drift.settings.checksOff'))
  await pulls.click()
  await expect(hint).toHaveText(en('specs.drift.settings.checksOn'))
  await expect(merges(page).locator('[data-drift-merges-says]')).toHaveText(en('specs.drift.settings.mergesOffIn', { repositories: demo.fullName }))
  await expect(cost(page)).toHaveText(/^About \$\d+\.\d\d a month, from the 2 pull requests that were merged in the last 4 weeks\. The first look reads 1 document once, for about \$\d\.\d\d\.$/, { timeout: 20_000 })
  await wellMade(page)
  await merges(page).locator('[data-drift-merges-switch]').dblclick()
  await expect(merges(page)).toHaveAttribute('data-drift-merges', 'on', { timeout: 20_000 })
  await expect(merges(page).locator('[data-drift-merges-says]')).toBeFocused()
  await expect(merges(page).getByRole('button')).toHaveCount(0)
  expect((await client.call('specs.automations.list', { params })).items.map((a) => a.enabled)).toEqual([true])
  for (const [width, height] of [[720, 450], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    await wellMade(page)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await merges(page).locator('[data-drift-merges-automations]').click()
  await expect(page).toHaveURL(/\/automations$/)
  // by the name that the page of the automations has for it
  await expect(page.getByRole('switch', { name: 'Compare code and documents' })).toBeChecked()
  // another repository is another question: there, at the home and in Get started
  await connectByHand(page, team, 'DOB', hello.fullName)
  await expect(offer(page, 'repositories')).toContainText(hello.fullName)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'DOB')}/knowledge`, page.getByRole('heading', { level: 1 }))
  await page.locator('nav[data-project-menu] [data-place="getStarted"]').click()
  await expect(offer(page, 'start')).toBeVisible()
  await wellMade(page)
  await answer(page, 'yes').click()
  await expect(outcome(page)).toContainText('From now on you are told after each merge, and in pull requests.')
  await expect.poll(async () => (await checks()).offer).toBeNull()
})

test.describe('DFT-6: the first difference, with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('a repository is connected, Yes, a merge, and the first difference comes to the open list', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
    // a cold agent workspace starts its runner container, twice
    test.setTimeout(1_200_000)
    const LIMIT = 'A list holds 50 items.'
    const ids = { key: 'DOC', repo: '', design: '' }
    const model = await scriptedModel((body) => {
      const all = JSON.stringify(body?.messages ?? [])
      if (!all.includes('This message comes from the automation \\"Detect code drift\\"')) return undefined
      if (all.includes("This is the automation's first run")) return { content: 'Checked 1 document: Todo service. Differences: 0.' }
      const messages = (Array.isArray(body?.messages) ? body.messages : []) as Array<{ role?: string; content?: unknown }>
      const commit = /commit: ([0-9a-f]{40})/.exec(JSON.stringify(messages.find((m) => m?.role === 'user')?.content ?? ''))?.[1]
      const report = offeredToolName(body, /report_difference$/)
      if (!commit || !report) return { content: 'The push was not named.' }
      if (messages.some((m) => m?.role === 'tool')) return { content: 'Checked 1 document: Todo service. Differences: 1.' }
      return {
        toolCalls: [{ name: report, arguments: { project: ids.key, question: 'How many items does a list hold?', documents: [{ document: ids.design, quote: LIMIT, value: '50 items' }], code: [{ repository: ids.repo, commit, path: 'src/todo.ts', line: 1, extract: 'export const MAX_ITEMS = 100', value: '100 items' }], opinion: { side: 'code', reason: 'The pull request raises it.' } } }],
      }
    }, { reply: 'ok' })
    const team = await specsTeam(browser, [])
    team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    await setNewScreens(team, true)
    await shareConnection(team, model)
    const demo = await specsDemo(team, fakeGithub)
    const client = clientOf(team)
    const { page } = team.owner
    const project = await createProject(team, { name: 'Todo lists', key: 'DOC', visibility: 'organisation' })
    await fakeGithub.pushCommit(demo.fullName, { 'src/todo.ts': 'export const MAX_ITEMS = 50\n' }, 'A list holds 50')
    await connectByHand(page, team, 'DOC', demo.fullName)
    await linkedDesign(team, project.id, LIMIT)
    const design = (await client.call('specs.designDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items[0]!
    Object.assign(ids, { repo: demo.fullName, design: design.id })
    await reloadShown(page, team, offer(page, 'repositories'))
    await answer(page, 'yes').click()
    await expect(outcome(page)).toBeVisible()
    await openShown(page, team, differencesPage(team, 'DOC'), page.locator('[data-differences-ready]'))

    const number = await fakeGithub.openPullRequest(demo.fullName, { title: 'Longer lists', head: 'longer-lists' })
    await fakeGithub.pushToPullRequest(demo.fullName, number, { 'src/todo.ts': 'export const MAX_ITEMS = 100\n' })
    await fakeGithub.mergePullRequest(demo.fullName, number)
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: demo.fullName })).status).toBeLessThan(300)
    const merged = Date.now()
    const line = page.locator('[data-line]')
    await expect(line).toHaveCount(1, { timeout: 900_000 })
    console.log(`[dft-6] the first difference stood in the open list ${Math.round((Date.now() - merged) / 1000)} s after the merge`)
    await expect(line).toContainText('How many items does a list hold?')
    await expect(line).toContainText('100 items, the design says 50 items')
    await expect(page.locator('[data-differences-checked]')).toContainText('1 place says different things. Last checked today at')
    await wellMade(page)
  })
})

// ── the card, in the chat of a run ──────────────────────────────────────────

const END_RUN = 'Finish the reverse engineering of the to-do library.'
const LATER = 'Which file holds the items?'
const REPORT = 'Detect code drift is off for this project, so nothing compares these documents with the code yet.'
const DESIGN_TEXT = ['## Overview', '', 'How the to-do items are built.', '', '## Components', '', '- #[[file:src/todo.ts]]'].join('\n')

/** The scripted end of a run: the report step, a design proposed, the step done, the report. */
function endOfRun(key: string, results: string[]) {
  return (body: any) => {
    if (!lastUserText(body).includes(END_RUN)) return undefined
    const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
    const mine = messages.slice(messages.findLastIndex((m) => m?.role === 'user') + 1)
    const step = mine.filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
    const call = (name: string, args: Record<string, unknown>) => ({ name: offeredToolName(body, new RegExp(`__${name}$`))!, arguments: args })
    const state = (over: Record<string, unknown>) =>
      call('set_workflow_state', { project: key, workflow: 'reverse_engineering', state: { mode: 'autonomous', scope: { areas: [{ name: 'To-do items', paths: ['src'], files: 1 }], confirmed: true }, features: [{ name: 'To-do items', step: 'done' }], featureTreeConfirmed: true, ...over } })
    // a design is refused before its writing rules were read
    if (step === 0) return { toolCalls: [state({ step: 'report' }), call('read_skill', { project: key, skill: 'design-writing-rules' })] }
    if (step === 1) {
      results.push(...mine.filter((m) => m?.role === 'tool').map((m) => JSON.stringify(m.content)))
      return { toolCalls: [call('propose_document', { type: 'system_design', title: 'To-do items design', name: 'todo-design', scope: 'module', markdown: DESIGN_TEXT, summary: 'How the to-do items are built' })] }
    }
    if (step === 2) return { toolCalls: [state({ step: 'done', report: REPORT })] }
    return { content: `## What was written\n\nOne design document, proposed.\n\n## Kept in step with the code\n\n${REPORT}` }
  }
}

test.describe('RPO-13: the end of a recovery run, with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('no card before a document exists; once Ana created and accepted the design it stands under the answer the run ended in, also after a later answer; Turn on by keyboard', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(900_000)
    const results: string[] = []
    const model = await scriptedModel(endOfRun('DLC', results), { reply: 'They are in src/todo.ts.' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    for (const guard of [consoleGuard, ...Object.values(team.people).map((p) => p.consoleGuard)]) guard.allow('net::ERR_NETWORK_CHANGED')
    const client = clientOf(team)
    await client.call('ai.connections.create', {
      params: { orgId: team.orgId },
      body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
    })
    const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
    await client.call('ai.policy.put', {
      params: { orgId: team.orgId },
      body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
    })
    const demo = await specsDemo(team, fakeGithub)
    const project = await projectWith(team, 'DLC', demo.id)

    const ana = team.people[ANA]!.page
    const chat = ana.locator('[data-agent-chat]')
    const answers = chat.locator('[data-chat-message="agent"]')
    const card = chat.locator('[data-drift-offer-card]')
    const ask = async (text: string, nth: number) => {
      await chat.locator('[data-chat-question]').fill(text)
      await chat.locator('[data-chat-send]').click()
      await expect(answers).toHaveCount(nth, { timeout: 30_000 })
      await expect(answers.nth(nth - 1)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
    }
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, 'DLC')}/ask`, chat.locator('[data-chat-question]'))
    await ask(END_RUN, 1)
    await expect(answers.first()).toContainText(REPORT)
    expect(results.join('\n'), 'the tool told the run that the check is off').toContain(`off for ${demo.fullName}`)
    // the design is only proposed: there is nothing to keep in step yet
    await expect(card).toHaveCount(0)

    // created and accepted: the card comes by itself, under that answer
    await expect(answers.first().locator('[data-proposal-kind="document"]')).toHaveCount(1)
    await answers.first().locator('[data-proposal-apply]').click()
    await expect(answers.first().locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
    const asAna = clientOf(team, team.people[ANA]!)
    const design = (await client.call('specs.designDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items.find((d) => d.name === 'todo-design')!
    for (const s of (await client.call('specs.suggestions.list', { params: { orgId: team.orgId, documentId: design.id }, query: { status: 'pending' } })).items) {
      await asAna.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: s.id } })
    }
    await expect(answers.first().locator('[data-drift-offer-card="offer"]')).toBeVisible({ timeout: 60_000 })
    await expect(card).toContainText(en('specs.automations.driftOffer.title'))
    await expect(card).toContainText(en('specs.automations.driftOffer.what_one', { repositories: demo.fullName }))
    await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })
    await ask(LATER, 2)
    await expect(answers.first().locator('[data-drift-offer-card="offer"]')).toBeVisible()
    await expect(answers.nth(1).locator('[data-drift-offer-card]')).toHaveCount(0)

    // somebody else has the offer on the Design page, on the new screens at the home, and not in a chat of theirs
    const owner = team.owner.page
    const theirs = HAS_NEW_SCREENS ? offer(owner, 'home') : line(owner)
    await openShown(owner, team, HAS_NEW_SCREENS ? specsPaths.project(team.orgSlug, 'DLC') : `${designPage(team, 'DLC')}?view=text`, theirs)

    await card.locator('[data-drift-offer-turn-on]').focus()
    await ana.keyboard.press('Enter')
    await expect(card.locator('[data-drift-offer-on="1"]')).toContainText(en('specs.automations.driftOffer.on', { repository: demo.fullName }))
    await expect(card.locator('[data-drift-offer-first-check="started"]')).toBeVisible()
    await expect(card.locator('[data-drift-offer-outcome]')).toBeFocused()
    const { items } = await client.call('specs.automations.list', { params: { orgId: team.orgId, projectId: project.id } })
    expect(items.map((a) => [a.enabled, a.runAs?.userId])).toEqual([[true, userIdOf(team, ANA)]])
    await reloadShown(owner, team, owner.locator(HAS_NEW_SCREENS ? '[data-stages="ready"]' : '[data-design-doc="todo-design"]'))
    await expect(theirs).toHaveCount(0)
  })
})
