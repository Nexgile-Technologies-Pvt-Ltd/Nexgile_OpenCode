/**
 * CWK-6 (#1920): the label **build it** on a work item starts the coding agent on it (docs/specs/automations.md, "Build it"). On the new screens
 * of the local stack, with the fake GitHub and a scripted model; the words of every state and every reason are tested by
 * `apps/web/src/specs/items/run/__tests__/label-start.test.tsx`, what starts and what does not by `apps/platform-api/test/label-starts.integration.ts`.
 *
 * - The settings (no runner needed): the trigger with its labels, who may start it, the limits of a day, how many at once and the hours; what
 *   cannot work is said at its field; an Editor cannot let more people start it; a Viewer has no form.
 * - What an item lacks (no runner needed): somebody puts the label on, in another spelling too; the open page says within 10 seconds, without a
 *   reload, what is missing, a second tab the same; the label is off and one comment says it; somebody who may not is told who may; somebody
 *   of another organisation gets nothing.
 * - The run (runner containers): the item says within 10 seconds that the agent starts, the next one that it waits; the label becomes
 *   `agent works` and goes with the run; its pull request; then the next one starts by itself; the run's page says which label started it.
 * - Each in light and dark with axe, from 1440 to 320 pixels and at the zoom of 200 %.
 */
import type { Page, TestInfo } from '@playwright/test'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, ScriptedModel } from '../support/fixtures.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { deleteWorkspaces, trustRepositories } from '../support/workspace.ts'
import { itemRow, setItemField } from './support/item-screen.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VIC = 'viewer@acme.test'
/** From the label to what the open page says (the evaluation of #1920). */
const SAID_WITHIN_MS = 10_000
const RIGHTS = { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true } as const
const BUILDS = { type: 'cloud_task', prompt: 'Build the work item.', useTriggerWorkItem: true } as const

const field = (page: Page, name: string) => page.locator(`[data-automation-field="${name}"]`)
const errorOf = (page: Page, name: string) => field(page, name).evaluate((el) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' '))
const note = (page: Page) => page.locator('[data-label-start]')
const labelsRow = (page: Page) => itemRow(page, 'labels')

/** Light and dark, and every width: no serious problem and nothing that scrolls to the side. */
async function looksRight(page: Page, what: string): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: null })
  // 640: the page of 1280 at the zoom of 200 %
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => sideways(page), { message: `${what} at ${width} pixels` }).toEqual([])
  }
  await page.setViewportSize(size)
}

/** Opens the item of `key` as this person sees it. */
const openItem = (page: Page, team: SpecsTeam, projectKey: string, key: string) => openShown(page, team, specsPaths.item(team.orgSlug, projectKey, key), page.locator('[data-item-title]'))

/** Puts the label on in the item and gives how long the page took to say what came of it. */
async function putOn(page: Page, label: string, state: 'waiting' | 'running' | 'refused' | 'run'): Promise<number> {
  const said = state === 'run' ? page.locator('[data-label-start="running"], [data-cloud-run]') : page.locator(`[data-label-start="${state}"]`)
  await setItemField(page, 'labels', label)
  const from = Date.now()
  await expect(said.first()).toBeVisible({ timeout: SAID_WITHIN_MS })
  return Date.now() - from
}

test('CWK-6: the settings of the label: what starts it, who may, the limits of a day and the hours; what cannot work is said at its field; an Editor and a Viewer', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const phase = await client.call('specs.phases.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Launch' } })
  await setNewScreens(team, true)
  const page = team.owner.page
  const list = `${specsPaths.project(team.orgSlug, 'SHOP')}/automations`
  await openShown(page, team, list, page.locator('[data-automation-new]'))
  await page.locator('[data-automation-new]').click()
  await field(page, 'name').fill('Build what we label')
  await field(page, 'triggerType').selectOption('work_item_labeled')
  await field(page, 'actionType').selectOption('cloud_task')
  await field(page, 'useTriggerWorkItem').check()
  await field(page, 'prompt').fill('Build the work item.')

  // the label of the agent itself, and nobody who may: refused at the field
  await field(page, 'labels').fill('build it\nagent works')
  const roles = field(page, 'starterRoles')
  for (const role of ['owner', 'admin', 'editor'] as const) await expect(roles.getByRole('checkbox').nth(['owner', 'admin', 'editor'].indexOf(role))).toBeChecked()
  for (let i = 0; i < 3; i++) await roles.getByRole('checkbox').nth(i).uncheck()
  await field(page, 'maxCostUsdPerRun').fill('5')
  await field(page, 'maxCostUsdPerDay').fill('4')
  await field(page, 'hoursOn').check()
  await field(page, 'hoursFrom').fill('08:00')
  await field(page, 'hoursTo').fill('08:00')
  await page.locator('[data-automation-save]').click()
  await expect(field(page, 'labels')).toHaveAttribute('aria-invalid', 'true')
  expect(await errorOf(page, 'labels')).toContain(en('specs.automations.editor.labelIsAgents', { label: 'agent works' }))
  expect(await errorOf(page, 'starterRoles')).toContain(en('specs.automations.editor.startedByNobody'))
  expect(await errorOf(page, 'hoursTo')).toContain(en('specs.automations.editor.hoursSame'))
  await expect(field(page, 'maxCostUsdPerDay')).toHaveAttribute('aria-invalid', 'true')
  await looksRight(page, 'the form with its problems')

  // the owners, and Eddie by name: added, removed (the focus stays), added again
  await field(page, 'labels').fill('build it')
  // right again: its mark goes at once, the others stay
  await expect(field(page, 'labels')).not.toHaveAttribute('aria-invalid', 'true')
  await expect(field(page, 'maxCostUsdPerDay')).toHaveAttribute('aria-invalid', 'true')
  await field(page, 'phaseId').selectOption(phase.id)
  await roles.getByRole('checkbox').first().check()
  const eddieId = await userIdOf(team, EDDIE)
  const add = page.locator('[data-automation-add-starter]')
  await add.selectOption(eddieId)
  const people = page.locator('[data-automation-starters]')
  await expect(people.getByRole('listitem')).toHaveCount(1)
  await people.getByRole('button').click()
  await expect(people).toHaveCount(0)
  await expect(add).toBeFocused()
  await add.selectOption(eddieId)
  await field(page, 'maxCostUsdPerDay').fill('25')
  await field(page, 'maxAtOnce').fill('2')
  await field(page, 'hoursTo').fill('18:00')
  await field(page, 'hoursTimezone').fill('Europe/Berlin')
  await expect(page.locator('[data-automation-field-error]')).toHaveCount(0)
  await expect(page.getByText(en('specs.automations.editor.fix'))).toHaveCount(0)
  await page.locator('[data-automation-save]').click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
  const automationId = page.url().split('/').at(-1)!
  const { automation } = await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId } })
  expect(automation.trigger).toEqual({ type: 'work_item_labeled', labels: ['build it'], phaseId: phase.id, startedBy: { roles: ['owner'], people: [eddieId] } })
  expect(automation.restrictions).toMatchObject({ maxCostUsdPerRun: 5, maxCostUsdPerDay: 25, maxAtOnce: 2, hours: { from: '08:00', to: '18:00', timezone: 'Europe/Berlin' } })
  await reloadShown(page, team, page.locator('[data-automation-summary]'))
  await expect(page.locator('[data-automation-summary]')).toContainText('build it')
  await expect(people.getByRole('listitem')).toHaveCount(1)
  await expect(field(page, 'hoursTimezone')).toHaveValue('Europe/Berlin')

  // an Editor changes the rest, not who may start it; a Viewer reads
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, `${list}/${automationId}`, eddie.locator('[data-automation-form]'))
  await expect(field(eddie, 'starterRoles').getByRole('checkbox').first()).toBeDisabled()
  await expect(eddie.locator('[data-automation-add-starter]')).toBeDisabled()
  await expect(field(eddie, 'labels')).toBeEnabled()
  const vic = team.people[VIC]!.page
  await openShown(vic, team, `${list}/${automationId}`, vic.locator('[data-automation-summary]'))
  await expect(vic.locator('[data-automation-save]')).toHaveCount(0)
  await expectNoSeriousViolations(vic)
})

test('CWK-6: a label on an item that lacks something: the open pages say what within 10 seconds, the label is off, one comment; who may not is told who may; another organisation gets nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: 'SHOP', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const at = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.automations.create', { params: at, body: { name: 'Build it', trigger: { type: 'work_item_labeled', labels: ['build it'], startedBy: { roles: ['owner'], people: [] } }, action: BUILDS, restrictions: RIGHTS } })
  const bare = await client.call('specs.workItems.create', { params: at, body: { title: 'Keep the basket for a guest' } })
  const other = await client.call('specs.workItems.create', { params: at, body: { title: 'Merge the older basket at sign-in', description: { purpose: 'People change devices.', acceptance: ['Both baskets are there.'] } } })
  await setNewScreens(team, true)
  const page = team.owner.page
  await page.setViewportSize({ width: 1280, height: 900 })
  const second = await page.context().newPage()
  await openItem(page, team, 'SHOP', bare.key)
  await openItem(second, team, 'SHOP', bare.key)
  const vic = team.people[VIC]!.page
  await openItem(vic, team, 'SHOP', bare.key)

  // in another spelling: what is missing, on both tabs and for a Viewer, without a reload
  const took = [await putOn(page, 'Build It', 'refused')]
  await expect(note(page)).toHaveAttribute('data-label-reason', 'not_ready')
  await expect(note(page).locator('[data-label-missing]')).toHaveText([en('specs.cloudRun.label.missing.criteria'), en('specs.cloudRun.label.missing.repository')])
  await expect(note(page)).toContainText(en('specs.cloudRun.label.refusedTitle', { label: 'Build It' }))
  for (const open of [second, vic]) await expect(note(open)).toBeVisible({ timeout: SAID_WITHIN_MS })
  await expect(labelsRow(page)).toHaveCount(0)
  const comments = async (key: string) => (await client.call('specs.workItems.comments', { params: { orgId: team.orgId, key }, query: { limit: 50 } })).items.map((c) => c.body)
  expect((await comments(bare.key)).filter((c) => c.includes('started nothing'))).toHaveLength(1)
  await looksRight(page, 'an item that lacks something')
  await reloadShown(page, team, note(page))
  await expect(note(page).locator('[data-label-missing]')).toHaveCount(2)

  // once more: it is asked again, and answered again
  await setItemField(page, 'labels', 'build it')
  await expect.poll(async () => (await comments(bare.key)).filter((c) => c.includes('started nothing')).length, { timeout: SAID_WITHIN_MS }).toBe(2)

  // an Editor may put labels on, and is told who may start the agent
  const eddie = team.people[EDDIE]!.page
  await openItem(eddie, team, 'SHOP', other.key)
  took.push(await putOn(eddie, 'build it', 'refused'))
  await expect(note(eddie)).toHaveAttribute('data-label-reason', 'not_allowed')
  await expect(note(eddie)).toContainText(en('specs.cloudRun.label.refused.notAllowed', { who: en('specs.cloudRun.label.role.owner') }))
  await expectNoSeriousViolations(eddie)
  expect((await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: other.key } })).runs).toEqual([])
  console.log(`[cwk-6] the page said what came of the label ${took.join(' and ')} ms after it was put on`)

  // somebody of another organisation: not even that there is such an item
  const outside = await signedInRequestContext('member@globex.test')
  try {
    await expect(platformClient(outside.request).call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: bare.key } })).rejects.toMatchObject({ status: 404 })
  } finally {
    await outside.request.dispose()
  }
})

const FIRST = 'Say how many items are open'
const SECOND = 'Say who made an item'

/** What the coding agent does with an item: a commit, its branch, its pull request, its report. */
function builds(body: unknown) {
  const by = askedBy(body)
  if (by === 'reviewer') return { content: autoModeVerdict('allow') }
  if (by === 'coordinator') return { content: 'NO_REPLY' }
  // the second agent finds nothing that stops the change (CWK-3)
  if (allMessagesText(body).startsWith('You check a change to a program')) return { content: JSON.stringify({ tool: 'verdict', findings: [] }) }
  if (by !== 'thread') return undefined
  const task = allMessagesText(body)
  const title = task.includes(FIRST) ? FIRST : SECOND
  const bash = offeredToolName(body, /(^|_)bash$/)!
  const report = offeredToolName(body, /report_to_project$/)!
  const branch = /on the branch `([^`]+)`/.exec(task)?.[1]
  const link = /Work item: \[SHOP-\d+\]\([^)\s]+\)/.exec(task)?.[0] ?? 'Work item: missing'
  const steps = [
    { name: bash, arguments: { command: `sleep 8 && printf '%s\\n' '${title}' > said.txt && git add said.txt && git commit -qm '${title}'` } },
    { name: bash, arguments: { command: `git push -u origin ${branch}` } },
    { name: bash, arguments: { command: `printf '%s\\n' '${link}' | gh pr create --base main --head ${branch} --title '${title}' --body-file -` } },
    { name: report, arguments: { outcome: 'finished', summary: 'Opened the pull request.', did: 'Committed, pushed, opened the pull request.' } },
    // it had not tried its change out, so it is asked how the application starts (CWK-4); nothing here says it, and it reports again
    { name: offeredToolName(body, /try_it_out$/)!, arguments: {} },
    { name: report, arguments: { outcome: 'finished', summary: 'Opened the pull request.', did: 'Nothing says how the application starts.' } },
  ]
  // counted over the whole conversation: a message in the middle does not begin the work again
  const done = toolResultTexts(body).length
  if (done === 4 && lastMessageRole(body) !== 'user') return { content: 'Reported.' }
  return done < steps.length ? { toolCalls: [steps[done]!] } : { content: 'Reported.' }
}

async function connectModel(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  const { version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections } = policy
  await client.call('ai.policy.put', { params: { orgId: team.orgId }, body: { expectedVersion: version, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug: 'scripted' } })
}

const demoOf = async (team: SpecsTeam, fakeGithub: FakeGithubHelpers) => (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories.find((r) => r.fullName.endsWith('/specs-demo'))!

test.describe('CWK-6 with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the label starts one run and changes with it; the next item waits for its turn and starts by itself', async ({ browser, specsTeam, scriptedModel, fakeGithub }, testInfo: TestInfo) => {
    test.setTimeout(900_000)
    const model = await scriptedModel(builds, { reply: 'I looked at it; nothing needs to change.' })
    const team = await specsTeam(browser, [])
    team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const client = clientOf(team)
    await connectModel(team, model)
    const demo = await demoOf(team, fakeGithub)
    const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
    const at = { orgId: team.orgId, projectId: project.id }
    await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: demo.id } })
    const { automation } = await client.call('specs.automations.create', {
      params: at,
      body: { name: 'Build it', trigger: { type: 'work_item_labeled', labels: ['build it'] }, action: BUILDS, restrictions: { ...RIGHTS, maxCostUsdPerRun: 5, maxRunsPerDay: 5, maxCostUsdPerDay: 25, maxAtOnce: 1 } },
    })
    const keys: string[] = []
    for (const title of [FIRST, SECOND]) keys.push((await client.call('specs.workItems.create', { params: at, body: { title, status: 'ready', description: { purpose: 'People ask for it.', acceptance: ['It is said at the end of the list.'] } } })).key)
    try {
      const page = team.owner.page
      await page.setViewportSize({ width: 1280, height: 900 })
      const { workspace } = await client.call('workspaces.create', { params: { orgId: team.orgId }, body: { name: 'builder', repositoryIds: [demo.id] } })
      await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: team.orgId, workspaceId: workspace.id } })).workspace.state, { timeout: 180_000, intervals: [1_000] }).toBe('running')
      await openShown(page, team, `/o/${team.orgSlug}/agents/w/${workspace.id}`, page.locator('[data-workspace-app]'))
      await trustRepositories(page)
      await setNewScreens(team, true)

      // the first: it starts, and the label says that the agent works
      await openItem(page, team, 'SHOP', keys[0]!)
      const started = await putOn(page, 'build it', 'run')
      const box = page.locator('[data-cloud-run]')
      await expect(box).toBeVisible({ timeout: 30_000 })
      await expect(labelsRow(page)).toContainText('agent works', { timeout: 30_000 })
      await expect(labelsRow(page)).not.toContainText('build it')
      await testInfo.attach('works.png', { body: await page.screenshot(), contentType: 'image/png' })
      await expectNoSeriousViolations(page)

      // the second, in another tab: it waits for the first, and says so after a reload too
      const next = await page.context().newPage()
      await openItem(next, team, 'SHOP', keys[1]!)
      const waited = await putOn(next, 'build it', 'waiting')
      await expect(note(next)).toHaveAttribute('data-label-reason', 'at_once')
      await expect(note(next)).toContainText(en('specs.cloudRun.label.waiting', { label: 'build it' }))
      await testInfo.attach('waits.png', { body: await next.screenshot(), contentType: 'image/png' })
      await looksRight(next, 'an item that waits')
      await reloadShown(next, team, note(next))
      console.log(`[cwk-6] "starts" was on the page ${started} ms, "waits for its turn" ${waited} ms after the label`)

      // the run's page says what started it
      const { runs: [run] } = await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: keys[0]! } })
      expect(run).toMatchObject({ source: 'automation', startedByLabel: { label: 'build it' } })
      const third = await page.context().newPage()
      await openShown(third, team, `${specsPaths.item(team.orgSlug, 'SHOP', keys[0]!)}/runs/${run!.id}`, third.locator('[data-run-did]'))
      await expect(third.locator('main')).toContainText('started when the label “build it” was added')
      await testInfo.attach('run.png', { body: await third.screenshot(), contentType: 'image/png' })
      await looksRight(third, 'the page of a run that a label started')

      // it ends with its pull request, the label goes, and the next one starts by itself
      await expect.poll(async () => (await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: keys[0]! } })).runs.map((r) => [r.status, r.prUrl !== null]), { timeout: 420_000, intervals: [2_000] }).toEqual([['finished', true]])
      await expect(labelsRow(page)).toHaveCount(0, { timeout: 60_000 })
      await expect(next.locator('[data-cloud-run]')).toBeVisible({ timeout: 90_000 })
      await expect(note(next)).toHaveCount(0)
      await expect.poll(async () => (await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: keys[1]! } })).runs.map((r) => [r.status, r.prUrl !== null]), { timeout: 420_000, intervals: [2_000] }).toEqual([['finished', true]])
      for (const key of keys) expect((await client.call('specs.workItems.get', { params: { orgId: team.orgId, key } })).labels).toEqual([])

      // the line of the Automations page counts both
      await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/automations`, page.locator('[data-automation-lines]'))
      await expect(page.locator('[data-automation-line="build"] [data-line-runs]')).toHaveText('2 runs, 2 pull requests')
      await testInfo.attach('automations.png', { body: await page.screenshot(), contentType: 'image/png' })
      const history = await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: automation.id }, query: { limit: 25 } })
      expect(history.items.map((r) => [r.status, r.triggerSummary?.type])).toEqual([['succeeded', 'work_item_labeled'], ['succeeded', 'work_item_labeled']])
    } finally {
      await deleteWorkspaces(team.org)
    }
  })
})
