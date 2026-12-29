/**
 * LRN-1: the Automations page of the new screens: the numbers of the month, the six lines **From idea to live code**, the list of runs behind each
 * number, and the other automations as rows (docs/specs/automations.md). On the local stack with the fake GitHub and a scripted model.
 *
 * - The lines (no runner needed): what is missing with the way to it; a line in two presses and by keyboard; an answer of three seconds and a
 *   press in between makes one automation; a limit that is none is said at the field; a second tab; off keeps what was done, on again is one
 *   press; an automation the team made itself is recognised; an Editor, a Viewer, somebody of another organisation; axe in light and dark; no
 *   sideways scroll from 1440 to 320 pixels and at 200 % zoom.
 * - The numbers (no runner needed): runs of three months are put into the database; each number equals its list, this month and the month before;
 *   a cost nobody knows; a limit that is used up; three failures in a row; the filters keep over a reload.
 * - The runs (runner containers): all six switched on in a new project with a repository, each with its first run by the model; one switched off.
 * - The fifth number (no runner needed): it opens the differences that it counts.
 * - With the new screens off the page is the one of before.
 */
import type { Page } from '@playwright/test'
import type { AutomationLineId, AutomationRun, PlatformClient } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers, ScriptedModel } from '../support/fixtures.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { deleteWorkspaces, trustRepositories } from '../support/workspace.ts'
import { BEHIND, behindTheCode, decideDifference } from './support/differences.ts'
import { editorSpec, seedDocument, writeFromOutside } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, setNewScreens, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const LINE_IDS = ['sort', 'decide', 'build', 'compare', 'design', 'weekly'] as const satisfies readonly AutomationLineId[]
const NAME = Object.fromEntries(LINE_IDS.map((id) => [id, en(`specs.automations.lines.${id}.name`)])) as Record<AutomationLineId, string>

const pageOf = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/automations${rest}`
const lines = (page: Page) => page.locator('[data-automation-lines]')
const line = (page: Page, id: AutomationLineId) => page.locator(`[data-automation-line="${id}"]`)
const button = (page: Page, id: AutomationLineId) => page.getByRole('switch', { name: NAME[id], exact: true })
const figure = (page: Page, id: string) => page.locator(`[data-automation-figure="${id}"]`)
const runsPage = (page: Page) => page.locator('[data-automation-runs-page]')
const rows = (page: Page) => runsPage(page).locator('[data-row]')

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

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the rows are this test's own. */
const systemSql = (statements: string[]) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `for (const q of ${JSON.stringify(statements)}) await sql.unsafe(q)`, 'await sql.close()'].join('\n')])

/** The months in UTC, 0 = this one: `2027-01`. */
const monthsAgo = (n: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)).toISOString().slice(0, 7)
}

/** `count` moments spread over a month, of this one only what is over. */
function moments(month: string, count: number): string[] {
  const from = Date.parse(`${month}-01T00:00:00Z`)
  const end = new Date(from)
  end.setUTCMonth(end.getUTCMonth() + 1)
  const until = Math.min(end.getTime(), Date.now() - 1_000)
  return Array.from({ length: count }, (_, i) => new Date(from + ((until - from) * (i + 1)) / (count + 1)).toISOString())
}

interface Seeded {
  status: 'succeeded' | 'failed' | 'running' | 'skipped' | 'waiting'
  cost?: number | null
  waited?: true
  test?: true
}

/** Puts runs of an automation into the database, in the order given. */
async function seedRuns(team: SpecsTeam, automationId: string, month: string, runs: Seeded[]): Promise<void> {
  const at = moments(month, runs.length)
  await systemSql(
    runs.flatMap((r, i) => {
      const id = crypto.randomUUID()
      const ended = r.status === 'succeeded' || r.status === 'failed' || r.status === 'skipped'
      const run = `insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, skipped_reason, error_code, cost_usd, test, created_at, started_at, finished_at)
        values ('${id}', '${team.orgId}', '${automationId}', '{"type":"schedule"}'::jsonb, 0, '{}'::jsonb, '${r.status}', ${r.status === 'skipped' ? "'daily_limit'" : 'null'}, ${r.status === 'failed' ? "'provider_error'" : 'null'}, ${r.cost ?? 'null'}, ${r.test === true},
          '${at[i]}', ${r.status === 'skipped' ? 'null' : `'${at[i]}'`}, ${ended ? `'${at[i]}'` : 'null'})`
      if (!r.waited && r.status !== 'waiting') return [run]
      const open = r.status === 'waiting'
      return [
        run,
        `insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, status, created_at, expires_at, decided_at)
        values ('${crypto.randomUUID()}', '${team.orgId}', '${id}', '${crypto.randomUUID()}', '${crypto.randomUUID()}', 'add_comment', '{}'::jsonb, '${open ? 'pending' : 'rejected'}', '${at[i]}', now() + interval '7 days', ${open ? 'null' : `'${at[i]}'`})`,
      ]
    }),
  )
}

/** An automation of the team's own that asks the project's agent. */
async function ownAutomation(team: SpecsTeam, projectId: string, name: string, body: object = {}): Promise<string> {
  const { automation } = await clientOf(team).call('specs.automations.create', {
    params: { orgId: team.orgId, projectId },
    body: { name, trigger: { type: 'schedule', cron: '0 3 * * *', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Look at what changed.', tools: {} }, ...body },
  })
  return automation.id
}

test('LRN-1: the six lines: what is missing, two presses, a slow answer, a second tab, off and on again, who may, what the team made itself; axe in light and dark; every width', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Order app', key: 'ORD', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const at = { orgId: team.orgId, projectId: project.id }
  const list = async () => (await client.call('specs.automations.list', { params: at })).items
  const [owner, eddie, vic] = [team.owner.page, team.people[EDDIE]!.page, team.people[VIC]!.page]

  // the page of before, as long as the new screens are off
  await setNewScreens(team, false)
  await openShown(owner, team, pageOf(team, 'ORD'), owner.locator('[data-automations-empty]'))
  await expect(owner.locator('[data-automations-empty]')).toHaveText(en('specs.automations.empty'))
  await expect(lines(owner)).toHaveCount(0)
  await setNewScreens(team, true)

  // a new project has nothing: each line says what it needs, with the way to it
  await reloadShown(owner, team, lines(owner))
  await expect(lines(owner).getByRole('switch')).toHaveCount(6)
  expect(await lines(owner).locator('[data-automation-line]').evaluateAll((all) => all.map((el) => [el.getAttribute('data-automation-line'), el.querySelector('[data-line-missing]')?.getAttribute('data-line-missing') ?? null]))).toEqual([
    ['sort', 'ai'],
    ['decide', 'ai'],
    ['build', 'repository'],
    ['compare', 'repository'],
    ['design', 'ai'],
    ['weekly', 'ai'],
  ])
  await expect(line(owner, 'sort').locator('[data-line-missing] a')).toHaveAttribute('href', `/o/${team.orgSlug}/settings/ai`)
  await expect(line(owner, 'compare').locator('[data-line-missing] a')).toHaveAttribute('href', specsPaths.settings(team.orgSlug, 'ORD', 'repositories'))
  await button(owner, 'sort').click({ force: true })
  await expect(lines(owner).locator('[data-line-ask]')).toHaveCount(0)
  // four zeros say nothing about a project without an automation: what automations are for stands in their place (HLP-3)
  await expect(owner.locator('[data-place-empty="automations"]')).toBeVisible()
  await expect(owner.locator('[data-automation-figure]')).toHaveCount(0)

  // with a repository and an AI connection only Build it still needs something, a workspace
  await connectModel(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const demo = await demoOf(team, fakeGithub)
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: demo.id } })
  await reloadShown(owner, team, lines(owner))
  await expect(lines(owner).locator('[data-line-missing]')).toHaveCount(1)
  await expect(line(owner, 'build').locator('[data-line-missing="workspace"] a')).toHaveAttribute('href', new RegExp(`^/o/${team.orgSlug}/agents/new\\?`))

  // a Viewer reads everything and is told whom to ask; the switches keep their words and do nothing
  await openShown(vic, team, pageOf(team, 'ORD'), lines(vic))
  await expect(lines(vic).locator('[data-lines-ask]')).toContainText('Olivia Owner')
  await expect(lines(vic).getByRole('switch', { disabled: true })).toHaveCount(6)
  await button(vic, 'sort').click({ force: true })
  await expect(lines(vic).locator('[data-line-ask]')).toHaveCount(0)
  await expect(vic.locator('[data-automation-new]')).toHaveCount(0)
  await expectNoSeriousViolations(vic)

  // an Editor: not Build it, which opens pull requests by itself
  await openShown(eddie, team, pageOf(team, 'ORD'), lines(eddie))
  await expect(line(eddie, 'build').locator('[data-line-admins-only]')).toContainText('Olivia Owner')
  await expect(button(eddie, 'build')).toBeDisabled()

  // two presses; the answer takes three seconds and is pressed for twice: one automation
  let asked = 0
  await eddie.route('**/automation-lines/sort', async (route) => {
    asked++
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    await route.continue()
  })
  await button(eddie, 'sort').click()
  const question = lines(eddie).locator('[data-line-ask="sort"]')
  await expect(question).toContainText(en('specs.automations.lines.sort.what'))
  await expect(question.locator('input')).toHaveCount(1)
  await expect(question.locator('[data-line-yes]')).toBeFocused()
  await question.locator('[data-line-yes]').dblclick()
  await expect(button(eddie, 'sort')).toHaveAttribute('aria-busy', 'true')
  await button(eddie, 'sort').click({ force: true })
  await expect(button(eddie, 'sort')).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 })
  expect(asked, 'one request').toBe(1)
  await expect(button(eddie, 'sort')).toBeFocused()
  await expect(lines(eddie).locator('[data-lines-said]')).toContainText(en('specs.automations.lines.switchedOn', { name: NAME.sort }))
  await eddie.unroute('**/automation-lines/sort')
  const [made] = await list()
  expect([(await list()).length, made!.enabled, made!.runAs?.userId, made!.restrictions.maxCostUsdPerMonth]).toEqual([1, true, userIdOf(team, EDDIE), 20])

  // everybody sees who switched it on: the Owner's open page after coming back to it, the Viewer's after a reload
  await owner.evaluate(() => window.dispatchEvent(new Event('focus')))
  for (const page of [owner, vic]) {
    if (page === vic) await reloadShown(vic, team, lines(vic))
    else await expect(async () => {
      await reloadShown(owner, team, lines(owner))
      await expect(button(owner, 'sort')).toHaveAttribute('aria-checked', 'true', { timeout: 1_000 })
    }).toPass({ timeout: 20_000 })
    await expect(line(page, 'sort').locator('[data-line-switched]')).toContainText('by Eddie Editor')
  }
  // with the first one the numbers are there: nothing ran yet, and Sort may cost $20 a month
  for (const [id, text] of [['runs', '0'], ['ended_well', '0'], ['waited', '0'], ['cost', '$0 of $20']]) await expect(figure(owner, id!).locator('[data-figure-value]')).toHaveText(text!)
  await expect(figure(owner, 'found')).toHaveCount(0)

  // by keyboard: Space opens the question on its button, Escape closes it on the switch; a limit that is none is said at the field
  await button(owner, 'weekly').focus()
  await owner.keyboard.press('Space')
  const weekly = lines(owner).locator('[data-line-ask="weekly"]')
  await expect(weekly.locator('[data-line-yes]')).toBeFocused()
  await owner.keyboard.press('Escape')
  await expect(weekly).toHaveCount(0)
  await expect(button(owner, 'weekly')).toBeFocused()
  await owner.keyboard.press('Space')
  await weekly.locator('[data-line-month]').fill('0.01')
  await owner.keyboard.press('Enter')
  await expect(weekly.locator('[data-line-month]')).toHaveAttribute('aria-invalid', 'true')
  await expect(weekly.locator('[data-line-month]')).toBeFocused()
  await expect(weekly.locator('[data-line-month]')).toHaveValue('0.01')
  // the question open, in light and dark, at every width and at 200 % zoom of 1280 pixels (640)
  for (const colorScheme of ['light', 'dark'] as const) {
    await owner.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(owner)
  }
  await owner.emulateMedia({ colorScheme: 'light' })
  const size = owner.viewportSize()!
  for (const width of [1440, 1280, 640, 390, 320]) {
    await owner.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(owner), { message: `no sideways scroll at ${width} px` }).toEqual([])
  }
  await expectNoSeriousViolations(owner)
  await owner.setViewportSize(size)
  await weekly.locator('[data-line-month]').fill('12,50')
  await owner.keyboard.press('Enter')
  await expect(button(owner, 'weekly')).toHaveAttribute('aria-checked', 'true')
  await expect(line(owner, 'weekly').locator('[data-line-cost]')).toHaveText('$0 of $12.50')

  // with a finger, at 390 and 320 pixels: each switch and button answers in 44 by 44 pixels around its middle
  const phone = await browser.newContext({ storageState: await owner.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const touched = await phone.newPage()
    await touched.goto(pageOf(team, 'ORD'))
    await button(touched, 'decide').tap()
    await expect(lines(touched).locator('[data-line-ask="decide"]')).toBeVisible()
    for (const width of [390, 320]) {
      await touched.setViewportSize({ width, height: 844 })
      expect(await sideways(touched), `no sideways scroll at ${width} px`).toEqual([])
      const missed = await lines(touched).locator('[role="switch"], [data-line-ask] button, [data-line-ask] input').evaluateAll((all) =>
        all.flatMap((el) => {
          el.scrollIntoView({ block: 'center' })
          const { left, top, width: w, height: h } = el.getBoundingClientRect()
          const [x, y] = [left + w / 2, top + h / 2]
          const hits = ([[0, -21], [0, 21], [-21, 0], [21, 0]] as const).every(([dx, dy]) => el.contains(document.elementFromPoint(x + dx, y + dy)))
          return hits ? [] : [`${el.getAttribute('data-line-switch') ?? el.textContent} ${Math.round(w)}x${Math.round(h)}`]
        }),
      )
      expect(missed, `what a finger misses at ${width} px`).toEqual([])
    }
  } finally {
    await phone.close()
  }

  // off: what it did stays, and on again is one press on the same automation
  await seedRuns(team, made!.id, monthsAgo(0), [{ status: 'succeeded', cost: 0.12 }, { status: 'succeeded', cost: 0.1 }])
  await button(owner, 'sort').click()
  await expect(button(owner, 'sort')).toHaveAttribute('aria-checked', 'false')
  await expect(line(owner, 'sort').locator('[data-line-switched]')).toContainText('by Olivia Owner')
  await expect(line(owner, 'sort').locator('[data-line-runs]')).toHaveText('2 runs')
  await button(owner, 'sort').press('Enter')
  await expect(button(owner, 'sort')).toHaveAttribute('aria-checked', 'true')
  expect((await list()).map((a) => a.id).sort()).toEqual([made!.id, (await list()).find((a) => a.id !== made!.id)!.id].sort())

  // two people switch the same line at the same time: one automation, both see it on
  await openShown(eddie, team, pageOf(team, 'ORD'), lines(eddie))
  await reloadShown(owner, team, lines(owner))
  for (const page of [eddie, owner]) await button(page, 'design').click()
  await Promise.all([eddie, owner].map((page) => lines(page).locator('[data-line-ask="design"] [data-line-yes]').click()))
  for (const page of [eddie, owner]) await expect(button(page, 'design')).toHaveAttribute('aria-checked', 'true')
  expect((await list()).filter((a) => a.recommended?.entryId === 'requirements-and-design-in-step')).toHaveLength(1)

  // what a team made itself is the line's automation: on, under its own name, and no second one is made
  const own = await ownAutomation(team, project.id, 'Our look at the code', { trigger: { type: 'code_push', repositoryId: demo.id, branches: ['main'], linkedFilesOnly: true }, action: { type: 'agent_prompt', instructions: 'Compare them.', skill: 'detect-code-drift', tools: {} } })
  await reloadShown(owner, team, lines(owner))
  await expect(button(owner, 'compare')).toHaveAttribute('aria-checked', 'true')
  await expect(line(owner, 'compare').getByRole('link', { name: NAME.compare, exact: true })).toHaveAttribute('href', pageOf(team, 'ORD', `/${own}`))
  await expect(owner.locator('[data-automation-others]')).not.toContainText('Our look at the code')
  await button(owner, 'compare').click()
  await expect(button(owner, 'compare')).toHaveAttribute('aria-checked', 'false')
  await button(owner, 'compare').click()
  await expect(button(owner, 'compare')).toHaveAttribute('aria-checked', 'true')
  expect((await list()).filter((a) => a.trigger.type === 'code_push').map((a) => a.id)).toEqual([own])

  // a reload in the middle: with the question open nothing was switched; after the press, before its answer, both tabs show what was stored
  await button(owner, 'decide').click()
  await expect(lines(owner).locator('[data-line-ask="decide"]')).toBeVisible()
  await reloadShown(owner, team, lines(owner))
  await expect(lines(owner).locator('[data-line-ask]')).toHaveCount(0)
  await expect(button(owner, 'decide')).toHaveAttribute('aria-checked', 'false')
  await button(owner, 'weekly').click({ noWaitAfter: true })
  await reloadShown(owner, team, lines(owner))
  const second = await owner.context().newPage()
  await second.goto(pageOf(team, 'ORD'))
  await expect(async () => {
    const stored = (await client.call('specs.automations.overview', { params: at })).lines.find((l) => l.id === 'weekly')!.on
    for (const tab of [owner, second]) {
      await tab.reload()
      await expect(button(tab, 'weekly')).toHaveAttribute('aria-checked', String(stored), { timeout: 5_000 })
    }
  }).toPass({ timeout: 30_000 })
  await second.close()

  // the connection went while the page was open: the refusal stands at the line, and the line says what is missing
  await openShown(owner, team, pageOf(team, 'ORD'), lines(owner))
  await button(owner, 'decide').click()
  consoleGuard.allow(/status of 409/)
  await client.call('ai.connections.delete', { params: { orgId: team.orgId, connectionId: (await client.call('ai.connections.list', { params: { orgId: team.orgId } })).items[0]!.id } })
  await lines(owner).locator('[data-line-ask="decide"] [data-line-yes]').click()
  await expect(line(owner, 'decide').getByRole('alert')).toHaveText(en('specs.automations.lines.missing.ai'))
  await expect(line(owner, 'decide').locator('[data-line-missing="ai"]')).toBeVisible()

  // somebody of another organisation finds nothing
  const gus = await signedInRequestContext('member@globex.test')
  try {
    const other: PlatformClient = platformClient(gus.request)
    for (const call of [
      () => other.call('specs.automations.overview', { params: at }),
      () => other.call('specs.automations.projectRuns', { params: at, query: {} }),
      () => other.call('specs.automations.switchLine', { params: { ...at, lineId: 'sort' }, body: { on: false } }),
    ]) await expect(call()).rejects.toMatchObject({ status: 404 })
  } finally {
    await gus.request.dispose()
  }
  expect((await list()).find((a) => a.id === made!.id)!.enabled).toBe(true)
})

test('LRN-1: each number equals the list that it opens, this month and the month before; a cost nobody knows, a limit that is used up, three failures; the filters keep over a reload', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  await connectModel(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const project = await createProject(team, { name: 'Order app', key: 'NUM' })
  const at = { orgId: team.orgId, projectId: project.id }
  await setNewScreens(team, true)
  await client.call('specs.automations.switchLine', { params: { ...at, lineId: 'sort' }, body: { on: true, maxCostUsdPerMonth: 1 } })
  await client.call('specs.automations.switchLine', { params: { ...at, lineId: 'weekly' }, body: { on: true, maxCostUsdPerMonth: 10 } })
  const { items } = await client.call('specs.automations.list', { params: at })
  const sort = items.find((a) => a.recommended?.entryId === 'triage-feedback')!.id
  const weekly = items.find((a) => a.recommended?.entryId === 'release-notes-each-friday')!.id

  const good = (n: number, cost: number): Seeded[] => Array.from({ length: n }, () => ({ status: 'succeeded', cost }))
  const [now, before, earlier] = [monthsAgo(0), monthsAgo(1), monthsAgo(2)]
  await seedRuns(team, sort, now, [...good(27, 0.03), { status: 'succeeded', cost: 0.1, waited: true }, { status: 'succeeded', cost: null }, { status: 'skipped' }, { status: 'waiting', cost: 0.05 }])
  await seedRuns(team, weekly, now, [{ status: 'succeeded', cost: 0.2, test: true }, { status: 'failed', cost: 0.01 }, { status: 'failed', cost: 0.01 }, { status: 'failed', cost: 0.01 }])
  await systemSql([`update automations set failure_streak = 3 where id = '${weekly}'`])
  await seedRuns(team, sort, before, [...good(11, 0.02), { status: 'failed', cost: 0.02 }, { status: 'skipped' }])
  await seedRuns(team, weekly, earlier, good(5, 0.5))

  const page = team.owner.page
  await openShown(page, team, pageOf(team, 'NUM'), lines(page))
  const said = { runs: ['34', '12 last month'], ended_well: ['30', '11 last month'], waited: ['2', '0 last month'], cost: ['$1.19 of $11', '$0.24 last month'] }
  for (const [id, [value, last]] of Object.entries(said)) {
    await expect(figure(page, id).locator('[data-figure-value]')).toHaveText(value!)
    await expect(figure(page, id)).toContainText(last!)
  }
  await expect(figure(page, 'waited')).toContainText(en('specs.automations.figures.waitNow_one', { count: 1 }))
  await expect(figure(page, 'cost')).toContainText(en('specs.automations.figures.costUnknown_one', { count: 1 }))
  await expect(line(page, 'sort').locator('[data-line-runs]')).toHaveText('30 runs, 1 waits')
  await expect(line(page, 'sort').getByRole('img')).toHaveAccessibleName(/^Runs on each of the last 14 days, today last: (\d+, ){13}\d+$/)

  // the limit of the month is used up; the other line failed three times in a row, with its reason and the run to look at
  const next = new Date(`${monthsAgo(-1)}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  await expect(line(page, 'sort').locator('[data-line-waits="month"]')).toContainText(`Waits until ${next}`)
  const failing = line(page, 'weekly').locator('[data-line-failing]')
  await expect(failing).toContainText(en('specs.automations.failing.title_other', { count: 3 }))
  await expectNoSeriousViolations(page)
  await failing.getByRole('link').click()
  await expect(page.locator('[data-automation-run-page]')).toBeVisible()
  await page.goBack()
  await expect(lines(page)).toBeVisible()

  // each number opens the runs that it counts, all of them, and the same for the month before
  const expected = { runs: [34, 12], ended_well: [30, 11], waited: [2, 0], cost: [33, 12] } as const
  const costs = { runs: [1.19, 0.24], ended_well: [1.11, 0.22], waited: [0.15, 0], cost: [1.19, 0.24] } as const
  for (const [id, [runs, last]] of Object.entries(expected) as Array<[keyof typeof expected, readonly [number, number]]>) {
    await figure(page, id).getByRole('link').click()
    await expect(runsPage(page)).toHaveAttribute('data-runs-total', String(runs))
    expect(Number(await runsPage(page).getAttribute('data-runs-cost'))).toBeCloseTo(costs[id][0], 6)
    while (await runsPage(page).locator('[data-runs-more]').isVisible()) {
      const shown = await rows(page).count()
      await runsPage(page).locator('[data-runs-more]').click()
      await expect.poll(() => rows(page).count()).toBeGreaterThan(shown)
    }
    await expect(rows(page)).toHaveCount(runs)
    await runsPage(page).locator('[data-runs-month]').selectOption(before)
    if (last === 0) await expect(runsPage(page).locator('[data-runs-none]')).toBeVisible()
    else await expect(rows(page)).toHaveCount(last)
    expect(Number(await runsPage(page).getAttribute('data-runs-cost'))).toBeCloseTo(costs[id][1], 6)
    await page.goBack()
    await expect(lines(page)).toBeVisible()
  }

  // one automation, an earlier month: in the address, so a reload shows the same
  await line(page, 'weekly').locator('[data-line-runs]').click()
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).filter({ has: page.locator('[data-run-test]') })).toHaveCount(1)
  await runsPage(page).locator('[data-runs-month]').selectOption(earlier)
  await expect(rows(page)).toHaveCount(5)
  await reloadShown(page, team, runsPage(page))
  await expect(rows(page)).toHaveCount(5)
  await expect(runsPage(page).locator('[data-runs-automation]')).toHaveValue(weekly)
  await expect(runsPage(page).locator('[data-runs-month]')).toHaveValue(earlier)
  await runsPage(page).locator('[data-runs-automation]').selectOption('')
  await runsPage(page).locator('[data-runs-of]').selectOption('waited')
  await expect(runsPage(page).locator('[data-runs-none]')).toBeVisible()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await openShown(page, team, pageOf(team, 'NUM', '/runs'), rows(page).first())
  const size = page.viewportSize()!
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
  }
  await page.setViewportSize(size)
  await rows(page).first().getByRole('link').first().click()
  await expect(page.locator('[data-automation-run-page]')).toBeVisible()
})

test('LRN-1: the other automations of a team are rows with their numbers: run now, off and on, what a Viewer sees; the other Recommended ones stay below', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIC, orgRole: 'viewer' }])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Order app', key: 'OTH', visibility: 'organisation' })
  await addProjectMember(team, project.id, VIC, 'viewer')
  await setNewScreens(team, true)
  const page = team.owner.page
  await openShown(page, team, pageOf(team, 'OTH'), page.locator('[data-automation-others]'))
  const others = page.locator('[data-automation-others]')
  await expect(others.locator('[data-automations-empty]')).toHaveText(en('specs.automations.home.othersEmpty'))
  const id = await ownAutomation(team, project.id, 'Look for new security problems', { restrictions: { maxCostUsdPerMonth: 1 } })
  await seedRuns(team, id, monthsAgo(0), [{ status: 'succeeded', cost: 0.6 }, { status: 'succeeded', cost: 0.38 }])
  await reloadShown(page, team, others.locator('[data-row]'))
  const row = others.locator('[data-row]')
  await expect(row).toContainText('2 runs · $0.98 of $1')
  await expect(row).toContainText('Every day at 03:00 (UTC)')

  const menu = async (name: string) => {
    await row.locator('[data-row-menu]').click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  // its month is used up: Run now says why nothing started, and the number counts no run that did not start
  await menu(en('specs.automations.home.runNow'))
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toContainText(en('specs.automations.errors.monthLimit'))
  await expect(row).toContainText('2 runs')
  await menu(en('specs.automations.home.switchOff'))
  await expect.poll(async () => (await client.call('specs.automations.get', { params: { orgId: team.orgId, automationId: id } })).automation.enabled).toBe(false)
  await expect(row).toContainText(en('specs.automations.state.disabled'))
  await expect(row).toContainText('2 runs')
  await menu(en('specs.automations.home.switchOn'))
  await expect(row).toContainText(en('specs.automations.state.active'))
  await menu(en('specs.automations.home.seeRuns'))
  await expect(rows(page)).toHaveCount(2)

  // the Recommended ones that are no line, and none that is
  await openShown(page, team, pageOf(team, 'OTH'), page.locator('[data-recommended]').first())
  const entries = await page.locator('[data-recommended]').evaluateAll((all) => all.map((el) => el.getAttribute('data-recommended')))
  expect(entries.length).toBeGreaterThan(0)
  for (const lineEntry of ['triage-feedback', 'decide-on-feedback', 'build-it', 'detect-code-drift', 'requirements-and-design-in-step', 'release-notes-each-friday']) expect(entries).not.toContain(lineEntry)

  const vic = team.people[VIC]!.page
  await openShown(vic, team, pageOf(team, 'OTH'), vic.locator('[data-automation-others] [data-row]'))
  await expect(vic.locator('[data-automation-others] [data-row]')).toContainText('2 runs · $0.98 of $1')
  // only an owner or admin can pause all automations: nobody else is offered it
  for (const [who, times] of [[page, 1], [vic, 0]] as const) {
    if (who === page) await openShown(page, team, pageOf(team, 'OTH'), page.locator('[data-automation-others] [data-row]'))
    await who.locator('[data-page-bar-menu]').click()
    await expect(who.getByRole('menuitem', { name: en('specs.automations.home.allRuns'), exact: true })).toBeVisible()
    await expect(who.getByRole('menuitem', { name: en('specs.automations.home.pauseAll'), exact: true })).toHaveCount(times)
    await who.keyboard.press('Escape')
  }
  await expectNoSeriousViolations(vic)
})

test('SHL-6: somebody is asked to take over an automation: they see it above the list, everybody sees whom it waits for, and one whose time is past does not say "On"', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Order app', key: 'ASK', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VIC, 'viewer')
  await setNewScreens(team, true)
  const [asked, past] = [await ownAutomation(team, project.id, 'Look for new security problems', { runAsUserId: userIdOf(team, EDDIE) }), await ownAutomation(team, project.id, 'Check the big release')]
  // its one time was in the past week; the platform takes no such time any more
  await systemSql([`update automations set trigger = '{"type":"once","runAt":"2026-12-01T09:00:00.000Z"}'::jsonb, triggers = null, next_run_at = null where org_id = '${team.orgId}' and id = '${past}'`])
  const [owner, eddie, vic] = [team.owner.page, team.people[EDDIE]!.page, team.people[VIC]!.page]
  const row = (page: Page, name: string) => page.locator('[data-automation-others] [data-row]').filter({ hasText: name })
  const cards = (page: Page) => page.locator('[data-alert-card="question"]')
  const eddies = en('specs.automations.list.waitsFor', { person: 'Eddie Editor' })

  // who asked and who only reads: whom it waits for, and no card, for it asks nothing of them
  for (const page of [owner, vic]) {
    await openShown(page, team, pageOf(team, 'ASK'), row(page, 'Look for new security problems'))
    await expect(row(page, 'Look for new security problems').locator('[data-automation-pending]')).toHaveText(eddies)
    await expect(row(page, 'Check the big release').locator('[data-automation-over]')).toHaveText(en('specs.automations.detail.timePast'))
    await expect(row(page, 'Check the big release').locator('[data-automation-state]')).toHaveCount(0)
    await expect(cards(page)).toHaveCount(0)
  }
  await expectNoSeriousViolations(vic)

  // the person asked: the card says what runs until then and leads to the page with Take over
  await openShown(eddie, team, pageOf(team, 'ASK'), cards(eddie))
  await expect(cards(eddie)).toHaveCount(1)
  await expect(cards(eddie)).toContainText(en('specs.automations.asked.title', { name: 'Look for new security problems' }))
  await expect(row(eddie, 'Look for new security problems').locator('[data-automation-pending]')).toHaveText(en('specs.automations.list.waitsForYou'))
  await expectNoSeriousViolations(eddie)
  await eddie.setViewportSize({ width: 320, height: 800 })
  expect(await sideways(eddie)).toEqual([])
  await eddie.setViewportSize({ width: 1280, height: 800 })
  await cards(eddie).getByRole('link', { name: en('specs.automations.asked.look') }).press('Enter')
  await expect(eddie).toHaveURL(new RegExp(`/automations/${asked}$`))
  const takeOver = eddie.locator('[data-automation-take-over]')
  await expect(takeOver).toBeVisible()
  // it works with Eddie's rights: what somebody widens while the page is open is not agreed to, but shown first
  const params = { orgId: team.orgId, automationId: asked }
  await clientOf(team).call('specs.automations.update', { params, body: { name: 'Look for new security problems and repair them' } })
  team.people[EDDIE]!.consoleGuard.allow(/run-as\/accept$/)
  await takeOver.click()
  await expect(eddie.locator('[data-specs-problem]')).toContainText(en('specs.automations.errors.changedBeforeTakeOver'))
  await expect(eddie.getByRole('heading', { level: 1 })).toContainText('Look for new security problems and repair them')
  expect((await clientOf(team).call('specs.automations.get', { params })).automation.runAs?.userId).not.toBe(userIdOf(team, EDDIE))
  await expectNoSeriousViolations(eddie)
  await takeOver.click()
  await expect(eddie.locator('[data-specs-problem]')).toHaveCount(0)
  await expect.poll(async () => (await clientOf(team).call('specs.automations.get', { params: { orgId: team.orgId, automationId: asked } })).automation.runAs?.userId).toBe(userIdOf(team, EDDIE))

  // done: nothing waits for anybody any more
  await openShown(eddie, team, pageOf(team, 'ASK'), row(eddie, 'Look for new security problems'))
  await expect(row(eddie, 'Look for new security problems').locator('[data-automation-state]')).toHaveText(en('specs.automations.state.active'))
  await expect(cards(eddie)).toHaveCount(0)
  await expect(eddie.locator('[data-automation-pending]')).toHaveCount(0)
})

test('LRN: the fifth number opens the differences that it counts, a decided one too; an automation that is still being read is not called a new one', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  const shop = await behindTheCode(team, fakeGithub)
  await decideDifference(shop, { answer: 'not_a_difference', reason: 'It is meant so.' })
  const id = await ownAutomation(team, shop.project.id, 'Look for new security problems')
  const page = team.owner.page
  const { figures } = await clientOf(team).call('specs.automations.overview', { params: { orgId: team.orgId, projectId: shop.project.id } })
  expect(figures.found).toEqual({ now: BEHIND.length + 2, before: 0 })
  await openShown(page, team, pageOf(team, 'SHOP'), lines(page))
  await expect(figure(page, 'found').locator('[data-figure-value]')).toHaveText(`${figures.found!.now} differences`)
  await figure(page, 'found').getByRole('link').click()
  await expect(page.locator(`[data-differences-found="${monthsAgo(0)}"]`)).toBeVisible()
  // a long card shows the first of its lines, and all of them on a press
  await page.locator('[data-line-card="designs"] [data-card-more]').click()
  await expect(page.locator('[data-line]')).toHaveCount(figures.found!.now)
  await expectNoSeriousViolations(page)

  let answer = () => undefined as void
  const held = new Promise<void>((resolve) => (answer = resolve))
  // the API's answer alone: the page itself has an address that ends the same
  await page.route(`**/api/**/automations/${id}`, async (route) => {
    await held
    await route.continue()
  })
  await openShown(page, team, pageOf(team, 'SHOP', `/${id}`), page.locator(`[data-automation-page]`))
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(en('specs.automations.editor.oneTitle'))
  answer()
  await expect(heading).toHaveText('Look for new security problems')
  await openShown(page, team, pageOf(team, 'SHOP', '/new'), page.locator(`[data-automation-page="new"]`))
  await expect(heading).toHaveText(en('specs.automations.editor.newTitle'))
})

const BUILD = 'Say how many items are open'
const ASKS = 'Say who made an item'

/** What the coding agent does with an item: it builds the first and opens its pull request, and stops at the second without a result. */
function builds(body: unknown) {
  const by = askedBy(body)
  if (by === 'reviewer') return { content: autoModeVerdict('allow') }
  if (by === 'coordinator') return { content: 'NO_REPLY' }
  // the second agent finds nothing that stops the change (CWK-3)
  if (allMessagesText(body).startsWith('You check a change to a program')) return { content: JSON.stringify({ tool: 'verdict', findings: [] }) }
  if (by !== 'thread') return undefined
  const task = allMessagesText(body)
  if (!task.includes(BUILD)) return { content: 'Whose name is meant, the author or the person it is assigned to?' }
  const bash = offeredToolName(body, /(^|_)bash$/)!
  const report = offeredToolName(body, /report_to_project$/)!
  const branch = /on the branch `([^`]+)`/.exec(task)?.[1]
  const link = /Work item: \[SIX-\d+\]\([^)\s]+\)/.exec(task)?.[0] ?? 'Work item: missing'
  const steps = [
    { name: bash, arguments: { command: "printf 'open: 3\\n' > open.txt && git add open.txt && git commit -qm 'Say how many items are open'" } },
    { name: bash, arguments: { command: `git push -u origin ${branch}` } },
    { name: bash, arguments: { command: `printf '%s\\n' '${link}' | gh pr create --base main --head ${branch} --title '${BUILD}' --body-file -` } },
    { name: report, arguments: { outcome: 'finished', summary: 'Opened the pull request.', did: 'Committed, pushed, opened the pull request.' } },
    // it had not tried its change out, so it is asked how the application starts (CWK-4); nothing here says it, and it reports again
    { name: offeredToolName(body, /try_it_out$/)!, arguments: {} },
    { name: report, arguments: { outcome: 'finished', summary: 'Opened the pull request.', did: 'Nothing says how the application starts.' } },
  ]
  const done = toolResultTexts(body).length
  if (done === 4 && lastMessageRole(body) !== 'user') return { content: 'Reported.' }
  return done < steps.length ? { toolCalls: [steps[done]!] } : { content: 'Reported.' }
}

test.describe('LRN-1: from idea to live code, with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('all six are switched on in a new project with a repository, each has its first run, one is switched off; the numbers count them', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
    test.setTimeout(900_000)
    const model = await scriptedModel(builds, { reply: 'I looked at it; nothing needs to change.' })
    const team = await specsTeam(browser, [])
    team.owner.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
    const client = clientOf(team)
    await connectModel(team, model)
    const demo = await demoOf(team, fakeGithub)
    const target = await editorSpec(team, {}, 'SIX')
    const { project } = target
    const at = { orgId: team.orgId, projectId: project.id }
    await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: demo.id } })
    // a design that links a file of the repository: what Compare code and documents looks at first
    const doc = await client.call('specs.projectDocs.create', { params: at, body: { kind: 'system_design', name: 'todo', title: 'Todo service', scope: 'service' } })
    await seedDocument(team, doc.id, '# Todo service\n\nThe items are in [todo](/src/todo.ts).\n')
    await client.call('specs.projectDocs.update', { params: { orgId: team.orgId, documentId: doc.id }, body: { exportPath: '.nexgile/steering/design-todo-service.md' } })
    await expect.poll(async () => (await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: doc.id } })).items.length, { timeout: 30_000, intervals: [500] }).toBe(1)
    try {
      const page = team.owner.page
      // the workspace that builds, opened once, its repository trusted
      const { workspace } = await client.call('workspaces.create', { params: { orgId: team.orgId }, body: { name: 'builder', repositoryIds: [demo.id] } })
      await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: team.orgId, workspaceId: workspace.id } })).workspace.state, { timeout: 180_000, intervals: [1_000] }).toBe('running')
      await openShown(page, team, `/o/${team.orgSlug}/agents/w/${workspace.id}`, page.locator('[data-workspace-app]'))
      await trustRepositories(page)
      await setNewScreens(team, true)
      await openShown(page, team, pageOf(team, 'SIX'), lines(page))

      // each in two presses, one after the other
      for (const id of LINE_IDS) {
        await button(page, id).click()
        await lines(page).locator(`[data-line-ask="${id}"] [data-line-yes]`).click()
        await expect(button(page, id)).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 })
        if (id === 'compare') await expect(lines(page).locator('[data-lines-said] a')).toHaveAttribute('href', /\/automations\/runs\//)
      }
      const { lines: standing } = await client.call('specs.automations.overview', { params: at })
      const idOf = Object.fromEntries(standing.map((l) => [l.id, l.automationIds[0]!])) as Record<AutomationLineId, string>
      expect(new Set(Object.values(idOf)).size).toBe(6)
      const runsOf = async (id: AutomationLineId): Promise<AutomationRun[]> => (await client.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: idOf[id] }, query: { limit: 25 } })).items

      // what starts each: feedback, an item with the label, a push; the quiet minutes and the clock of the others are not waited for
      await client.call('specs.feedback.submit', { params: at, body: { title: 'The list is slow', body: 'It takes ten seconds with a hundred items.' } })
      const item = await client.call('specs.workItems.create', { params: at, body: { title: BUILD, status: 'ready', labels: ['build it'], description: { purpose: 'People ask for it.', acceptance: ['The number stands above the list.'] } } })
      await fakeGithub.pushCommit(demo.fullName, { 'src/todo.ts': 'export const LIMIT = 100\n' }, 'Change the todo code')
      expect((await fakeGithub.sendWebhook('push', undefined, { repo: demo.fullName })).status).toBeLessThan(300)
      await writeFromOutside(team, target, 'requirements', team.owner.email, 'The toggle keeps the choice.')
      for (const id of ['decide', 'design', 'weekly'] as const) await client.call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: idOf[id] } }, { idempotencyKey: crypto.randomUUID() })
      const started = { sort: ['feedback_created'], decide: ['manual'], build: ['work_item_labeled'], compare: ['code_push', 'first_run'], design: ['manual'], weekly: ['manual'] }
      for (const id of LINE_IDS) {
        await expect.poll(async () => (await runsOf(id)).map((r) => r.triggerSummary?.type).sort(), { message: `the runs of ${id}`, timeout: 60_000, intervals: [1_000] }).toEqual(started[id])
        await expect.poll(async () => [...new Set((await runsOf(id)).map((r) => [r.status, r.skippedReason, r.errorCode].filter(Boolean).join(' ')))], { message: `${id} ended`, timeout: 420_000, intervals: [2_000] }).toEqual(['succeeded'])
      }

      // Build it opened a pull request for a person to merge
      const { runs: built } = await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: item.key } })
      expect(built.map((r) => [r.status, r.prUrl !== null])).toEqual([['finished', true]])

      // the page counts them, each line its own
      await reloadShown(page, team, lines(page))
      await expect(figure(page, 'runs').locator('[data-figure-value]')).toHaveText('7')
      await expect(figure(page, 'ended_well').locator('[data-figure-value]')).toHaveText('7')
      for (const id of LINE_IDS) await expect(line(page, id).locator('[data-line-runs]')).toHaveText(id === 'compare' ? '2 runs' : id === 'build' ? '1 run, 1 pull request' : '1 run')

      // an agent that stops with a question in the cloud waits for a person
      await client.call('specs.workItems.create', { params: at, body: { title: ASKS, status: 'ready', labels: ['build it'], description: { purpose: 'People ask for it.', acceptance: ['The name stands beside the item.'] } } })
      await expect(async () => {
        await reloadShown(page, team, lines(page))
        await expect(line(page, 'build').locator('[data-line-runs]')).toHaveText('2 runs, 1 pull request, 1 waits', { timeout: 1_000 })
      }).toPass({ timeout: 120_000, intervals: [3_000] })
      await expect(figure(page, 'waited').locator('[data-figure-value]')).toHaveText('1')
      await figure(page, 'waited').getByRole('link').click()
      await expect(rows(page)).toHaveCount(1)
      await expect(rows(page).locator('[data-run-asks]')).toHaveText(en('specs.automations.runStatus.asks'))
      await page.goBack()
      await expect(lines(page)).toBeVisible()

      // off: nothing starts any more, what it did stays
      await button(page, 'sort').click()
      await expect(button(page, 'sort')).toHaveAttribute('aria-checked', 'false')
      await client.call('specs.feedback.submit', { params: at, body: { title: 'Another one', body: 'Nobody sorts it.' } })
      await expect(line(page, 'sort').locator('[data-line-runs]')).toHaveText('1 run')
      await holds(async () => (await runsOf('sort')).length, 1, 3_000, 'the runs of a line that is off')
    } finally {
      await deleteWorkspaces(team.org)
    }
  })
})
