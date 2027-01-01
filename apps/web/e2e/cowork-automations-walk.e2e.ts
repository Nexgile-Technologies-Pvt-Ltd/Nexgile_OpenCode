/**
 * The walk over the whole epic "Automations and standing agents" (AUT, #2299), as the people of a team go it, with a real workspace. Each part has its own tests
 * (`task-*`, `workstream-*`, `cowork-incidents*`); these hold them together.
 *
 * - One task for each of the ways to start one: times, one time, an address, GitHub, GitLab, Slack, Jira, an alarm, a number of the company map and everything in Specs. Each happens three
 *   times, and each time there is one run, which says what started it and what it cost.
 * - The same as a Viewer and as somebody of another organisation, on a phone, with the keyboard alone, and with the switches off.
 *
 * An alarm at night, while the workspace sleeps, is in `cowork-incidents-stories.e2e.ts`, a goal over several rounds with real pull requests in
 * `workstream-goal-journey.e2e.ts`. With `SHOTS=<folder>` the pictures are kept.
 */
import type { Locator, Page } from '@playwright/test'
import { TASK_TRIGGER_TYPES, type TaskOverview } from '@nexgile/platform-client'
import { lastMessageRole, lastUserText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { allTriggers, type Happening } from './support/all-triggers.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setChatPrograms } from './support/chat-programs.ts'
import { turnDoors } from './support/door.ts'
import { expect, signedInRequestContext, signInAs } from './support/fixtures.ts'
import { fakeGitlabAnswers, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { EIGHT_WEEKS, GOAL_FLAG, goalAddress, goalOf, writeGoal } from './support/goals.ts'
import { agentOf, madeUpIncidents, setIncidents } from './support/incidents.ts'
import { MADE_UP_CHATS } from './support/made-up-chats.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, startThreadsWithoutAsking } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { slack } from './support/slack.ts'
import { engineWorkspace, openRpc } from './support/sources.ts'
import { add, addressByApi, hex, offer, openTask, overviewOf, pageOf, report, row, send, start, T, TASK_STARTS_FLAG, taskId, test, type StartsWorkspace } from './support/task-starts.ts'
import { holds } from './support/waits.ts'
import { asOwner, onlySharedModels, runnerCall, shareModels } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(() => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
})

/** What a test has to put away, however it ends. */
const putAway: Array<() => Promise<void>> = []
test.afterEach(async () => { for (const work of putAway.splice(0)) await work() })

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) }
const at = (page: Page, id: string): Locator => page.getByTestId(id)
/** 10,000 tokens at 100 US dollars for a million. */
const PRICE = { inputPrice: 0, outputPrice: 100, contextWindow: 200_000, maxOutputTokens: 16_000 }
const RUN_USD = 0.02
/** Every run looks once, reports, and costs two cents. */
const looks = (body: unknown) => {
  if (askedBy(body) !== 'thread') return undefined
  return lastMessageRole(body) === 'user'
    ? { ...report(body, { outcome: 'finished', summary: 'Looked into it.', did: 'Looked.' }), usage: { prompt_tokens: 0, completion_tokens: RUN_USD * 10_000 } }
    : { content: 'Reported.', usage: { prompt_tokens: 0, completion_tokens: 0 } }
}
const minuteOf = (ms: number) => new Date(Math.ceil(ms / 60_000) * 60_000)

/** `WAYS=alarm,slack_message` tries some of them. */
const TYPES = TASK_TRIGGER_TYPES.filter((type) => !process.env.WAYS || process.env.WAYS.split(',').includes(type))

test('@slow one task for each way to start one; each happens three times, and each time there is one run with its reason and its cost', async ({ page, startsWorkspace: ws, fakeGithub, requestGuard }) => {
  test.skip(!await fakeGitlabAnswers(), NEEDS_FAKE_GITLAB)
  test.setTimeout(2_700_000)
  page.setDefaultTimeout(30_000)
  requestGuard.allow('https://host.docker.internal:4112')
  requestGuard.allow(MADE_UP_CHATS)
  const tag = hex()
  const org = { orgId: ws.org.id }
  // what each run was asked. The requests themselves, with all their tools, are more than a test can keep for a hundred runs
  const heard: string[] = []
  ws.script((body) => {
    if (askedBy(body) === 'thread' && lastMessageRole(body) === 'user') heard.push(lastUserText(body))
    ws.requests().at(-1)!.body = null
    return looks(body)
  })
  await shareModels(ws.org, ws.model, { [ws.model.model]: PRICE }, ws.model.model)
  await slack.reset()
  await turnDoors(ws.org, true)
  await signInAs(page, ws.org.owner.email, pageOf(ws, ws.route))
  await setChatPrograms(page.request, ws.org, true)
  const [repository] = (await asOwner(ws.org, (client) => client.call('repositories.list', { params: org, query: { limit: 10 } }))).items
  const ways = await allTriggers(page, ws, fakeGithub, repository!, tag, (work) => void putAway.push(work))

  // the tasks, as their form makes them
  await page.goto(pageOf(ws, ws.route))
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  // its own connection has no prices: that of the organisation takes its place
  await onlySharedModels(page)
  // the events of GitHub that the workspace itself looks for come with its next look at its pull requests
  await startThreadsWithoutAsking(page, ws.route, { prPollMinutes: 1 })
  const rpc = await openRpc(page, { ...org, workspaceId: ws.workspace.id })
  const engine = await engineWorkspace(rpc)
  const [project] = await rpc.call<Array<{ config: { id: string } }>>('projects:get', engine)
  const nameOf = (type: string) => `${type.replaceAll('_', ' ')}, task ${tag}`
  const make = (type: string, more: object) => rpc.call<{ id: string }>('automations:createSchedule', { workspaceId: engine, projectId: project!.config.id, name: nameOf(type), prompt: `Look into {{event.title}} for ${type} ${tag}.`, cron: '', ...more })
  for (const type of ['address', ...TYPES]) await make(type, { noTimes: true })
  await make('github_event', { noTimes: true, githubTrigger: { event: 'pr_opened', filters: [{ field: 'title', op: 'contains', value: 'old event' }], requireWriteAccess: false } })
  const ids = new Map<string, string>()
  for (const type of ['address', 'github_event', ...TYPES]) ids.set(type, await taskId(ws, nameOf(type)))
  for (const type of TYPES) await add(ws, ids.get(type)!, ways[type].trigger)
  const url = await addressByApi(ws, ids.get('address')!)
  // a change of a pull request is seen by comparing with the last look: the first one comes some seconds after the start was made
  const unseen = async () => (await Promise.all(TYPES.map(async (type) => {
    const { look, madeAt } = (await overviewOf(ws, ids.get(type)!)).triggers[0]!
    return look && !(look.at && look.at > madeAt) ? type : null
  }))).filter(Boolean)
  await expect.poll(unseen, { timeout: 120_000, message: 'every repository was looked at once since its start was made' }).toEqual([])

  // what waits for five quiet minutes comes first, and the times of a task come by themselves
  const SLOW = TYPES.filter((type) => type.endsWith('_edited'))
  const told = new Map<string, string[]>()
  const tell = async (type: string, happens: Happening['happens'], n: number) => void told.set(type, [...(told.get(type) ?? []), await happens(n)])
  const all: Array<[string, Happening['happens']]> = [
    ...[...SLOW, ...TYPES.filter((type) => !SLOW.includes(type))].map((type): [string, Happening['happens']] => [type, ways[type].happens]),
    ['address', async (n) => {
      const title = `address ${n} ${tag}`
      expect((await send(url, { title })).status).toBe(202)
      return title
    }],
  ]
  await make('schedule', { cron: '* * * * *' })
  for (const n of [1, 2, 3]) await make(`once ${n}`, { runAt: minuteOf(Date.now() + n * 60_000).toISOString() })
  for (const n of [1, 2, 3]) {
    for (const [type, happens] of all) await tell(type, happens, n)
    await fakeGithub.openPullRequest(repository!.fullName, { title: `old event ${n} ${tag}`, head: `old-event-${n}-${tag}`, files: { [`old/${n}-${tag}.md`]: `${n}\n` } })
  }

  const seen = new Map<string, TaskOverview>()
  const missing = async () => {
    const open: string[] = []
    for (const [type] of all) {
      if (seen.has(type)) continue
      const now = await overviewOf(ws, ids.get(type)!)
      if (now.messages.filter(({ state }) => state === 'finished').length >= 3) seen.set(type, now)
      else open.push(`${type}: ${now.messages.map(({ state, reason, title }) => `${state}${reason ? ` (${reason})` : ''} ${title}`).join(', ') || 'nothing came'}`)
    }
    return open
  }
  // some hundred runs, a few at a time: 9 minutes on a fast machine, and 23 on one with four processors
  await expect.poll(missing, { timeout: 1_800_000, intervals: [5_000], message: 'every way started its task three times' }).toEqual([])
  // nothing comes a second time
  const came = async () => (await Promise.all(all.map(([type]) => overviewOf(ws, ids.get(type)!)))).reduce((sum, { messages }) => sum + messages.length, 0)
  await holds(came, all.length * 3, 20_000, 'the runs that came')
  const askedOf = (type: string) => heard.filter((words) => words.includes(`for ${type} ${tag}`))
  for (const [type] of all) {
    const { messages } = await overviewOf(ws, ids.get(type)!)
    expect([type, messages.map(({ state, times, spentUsd }) => [state, times, spentUsd])]).toEqual([type, [1, 2, 3].map(() => ['finished', 1, RUN_USD])])
    expect([type, askedOf(type).length]).toEqual([type, 3])
    if (type !== 'address') expect([type, messages.map(({ trigger }) => trigger?.type)]).toEqual([type, [type, type, type]])
    for (const words of told.get(type)!) expect([type, words, [...messages.map(({ title }) => title), ...askedOf(type)].some((text) => text?.includes(words))]).toEqual([type, words, true])
  }
  // the workspace's own look at its pull requests: its runs wait for their place behind all the others
  await expect.poll(() => [1, 2, 3].map((n) => askedOf('github_event').filter((words) => words.includes(`old event ${n} ${tag}`)).length), { timeout: 240_000, message: 'the task of the earlier kind' }).toEqual([1, 1, 1])
  await expect.poll(() => [1, 2, 3].map((n) => askedOf(`once ${n}`).length), { timeout: 240_000, message: 'the three tasks that have one time' }).toEqual([1, 1, 1])
  // a time that comes while a run of the task still waits for its place is skipped: now there is room
  await expect.poll(() => askedOf('schedule').length, { timeout: 240_000, message: 'the task of each minute' }).toBeGreaterThanOrEqual(3)

  // what a person sees of each
  for (const [type] of all) {
    await openTask(page, ws, ids.get(type)!)
    for (const n of [1, 2, 3]) await expect(row(page, n)).toHaveAttribute('data-task-message-state', 'finished')
    await row(page, 3).getByRole('button').first().click()
    const message = page.locator('[data-task-dialog="message"]')
    await expect(message).toContainText(`$${RUN_USD.toFixed(2)}`)
    await page.keyboard.press('Escape')
    await expect(message).toBeHidden()
    if (type !== 'address') await expect(start(page, type)).toBeVisible()
    await expectNoSidewaysScroll(page, type)
    await shot(page, `trigger-${type}`)
  }
  console.log(`[walk] ${all.length + 3} ways to start a task, three times each: ${heard.length} runs`)
})

/** Tab alone, as far as `target`. */
async function tabTo(page: Page, target: Locator, most = 120): Promise<void> {
  await expect(target).toBeVisible({ timeout: 30_000 })
  for (let i = 0; i < most; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab did not reach it in ${most} steps; the focus is at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))}`)
}
const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status)

test('@slow the tasks, a goal and the incidents as somebody who may not, on a phone, with the keyboard alone, and with the switches off', async ({ page, startsWorkspace: ws, addMember, consoleGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  consoleGuard.allow(/status of 40[34]/)
  const tag = hex()
  const org = { orgId: ws.org.id }
  const at3 = { ...org, workspaceId: ws.workspace.id }
  ws.script(looks)
  await signInAs(page, ws.org.owner.email, pageOf(ws, ws.route))
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await setIncidents(page.request, ws.org, true)
  await setFlag(GOAL_FLAG, '--enabled', 'true', '--allow-org', ws.org.slug)
  const slug = ws.route.split('/').at(-1)!
  const incidents = (id = '') => `/o/${ws.org.slug}/agents/incidents${id}`
  const task = (id: string) => pageOf(ws, `automations/scheduled/automation/${id}`)
  const goal = goalAddress(ws, slug)

  // one of each: a task that an alarm starts, a goal of eight weeks, and an incident that was looked into
  const rpc = await openRpc(page, at3)
  const engine = await engineWorkspace(rpc)
  const [project] = await rpc.call<Array<{ config: { id: string } }>>('projects:get', engine)
  await rpc.call('automations:createSchedule', { workspaceId: engine, projectId: project!.config.id, name: `Look ${tag}`, prompt: `Look into {{event.title}} ${tag}.`, cron: '', noTimes: true })
  const id = await taskId(ws, `Look ${tag}`)
  const url = await addressByApi(ws, id)
  const shop = await asOwner(ws.org, (client) => client.call('specs.projects.create', { params: org, body: { name: `Desk ${tag}`, key: `D${tag.slice(0, 5).toUpperCase()}`, visibility: 'private', description: null } }))
  await add(ws, id, { type: 'alarm', projectId: shop.id })
  expect((await send(url, { title: `Seen ${tag}` })).status).toBe(202)
  writeGoal(ws.workspace.id, slug, goalOf(EIGHT_WEEKS))
  // the workspace was awake before the switch was turned on, and hears of it within a minute
  await expect.poll(async () => (await runnerCall(page, at3, 'threads:getGoal', [engine, slug])) as { result?: unknown }, { timeout: 90_000 }).toMatchObject({ kind: 'result', result: { file: { version: 1 } } })
  // the one of the workspace: the walk above connects more of them
  const repository = (await asOwner(ws.org, (client) => client.call('repositories.list', { params: org, query: { limit: 10 } }))).items.find(({ fullName }) => fullName.endsWith('/hello-world'))
  const world = { org: ws.org, project: shop, repositories: [repository!], workspace: ws.workspace, address: '' } as never
  const agent = await agentOf(page.request, world)
  const [incident] = await madeUpIncidents(world, agent.id, [{ title: `Nobody can pay ${tag}`, state: 'not_looked', why: 'day_full' }])

  // the keyboard alone: an incident from the list, a start of the task, the goal
  await page.goto(incidents())
  await tabTo(page, page.locator('[data-incident] a, a[data-incident]').first())
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/incidents/${incident}`))
  await expect(page.locator('[data-look-now]')).toBeVisible()
  await openTask(page, ws, id)
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  await tabTo(page, page.locator('[data-start-search]'), 200)
  await page.keyboard.type('new work item')
  await expect(offer(page, 'work_item_created')).toBeVisible()
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown')
  await expect(offer(page, 'work_item_created')).toBeFocused()
  await page.keyboard.press('Enter')
  const form = page.locator('[data-task-dialog="trigger"]')
  await expect(form).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()
  await page.goto(goal)
  await expect(at(page, 'goal-title')).toBeVisible({ timeout: 90_000 })
  await tabTo(page, at(page, 'goal-change'), 200)
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-form-title')).toBeVisible()
  await page.keyboard.press('Escape')

  // a phone, light and dark
  await page.setViewportSize({ width: 390, height: 844 })
  const pages: Array<[string, string, Locator]> = [
    ['task', task(id), start(page, 'alarm')],
    ['goal', goal, at(page, 'goal-title')],
    ['incidents', incidents(), page.locator('[data-incident]').first()],
    ['incident', incidents(`/${incident}`), page.locator('[data-look-now]')],
    ['agent', incidents('/set-up'), page.locator('[data-agent-form]')],
  ]
  for (const [name, address, shown] of pages) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.goto(address)
      await expect(shown).toBeVisible({ timeout: 90_000 })
      await expectNoSidewaysScroll(page, address)
      await expectNoSeriousViolations(page)
      await shot(page, `phone-${name}-${colorScheme}`)
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1440, height: 900 })

  // somebody who only looks: everything is read, and nothing is offered
  const viewer = await addMember(ws.org, 'viewer@acme.test', 'viewer')
  await asOwner(ws.org, (client) => client.call('workspaces.access.set', { params: { ...at3, userId: viewer }, body: { role: 'viewer' } }))
  await page.context().clearCookies()
  await signInAs(page, 'viewer@acme.test')
  await openTask(page, ws, id)
  await expect(row(page, 1)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-start-search], [data-start-menu], [data-task-address-new], [data-task-address-remove], [data-task-change]')).toHaveCount(0)
  await page.goto(goal)
  await expect(at(page, 'goal-title')).toBeVisible({ timeout: 90_000 })
  for (const button of ['goal-pause', 'goal-change', 'goal-end', 'goal-round-now']) await expect(at(page, button)).toHaveCount(0)
  await page.goto(incidents(`/${incident}`))
  await expect(page.locator('[data-incident-page], h1').first()).toBeVisible()
  for (const name of ['[data-look-now]', '[data-change-agent]', '[data-turn-agent]']) await expect(page.locator(name)).toHaveCount(0)
  const own = platformClient(page.request)
  const place = { ...at3, taskId: id }
  const refused = [
    own.call('tasks.address.make', { params: place, body: { madeAt: null } }), own.call('tasks.triggers.add', { params: place, body: { trigger: { type: 'work_item_created', projectId: shop.id } } }),
    own.call('incidents.look', { params: { ...org, incidentId: incident! } }), own.call('incidents.agents.remove', { params: { ...org, agentId: agent.id } }),
  ]
  expect(await Promise.all(refused.map(statusOf))).toEqual([403, 403, 403, 403])
  expect(await runnerCall(page, at3, 'threads:setGoal', [engine, slug, goalOf([{ value: 1 }]).goal, 1])).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
  // somebody of another organisation finds nothing
  const stranger = await signedInRequestContext('owner@globex.test')
  for (const path of [`workspaces/${ws.workspace.id}/tasks/${id}`, `workspaces/${ws.workspace.id}/tasks`, 'incidents', `incidents/${incident}`, 'incident-agents']) expect([path, (await stranger.request.get(`/api/v1/orgs/${org.orgId}/${path}`)).status()]).toEqual([path, 404])
  await stranger.request.dispose()

  // the switches off: the task has its times and its limits and nothing else, and there is no goal and no page for alarms
  await page.context().clearCookies()
  await signInAs(page, ws.org.owner.email)
  await setIncidents(page.request, ws.org, false)
  await setFlag(GOAL_FLAG, '--remove-allow-org', ws.org.slug)
  await setFlag(TASK_STARTS_FLAG, '--deny-org', ws.org.slug)
  try {
    await expect.poll(async () => (await send(url, { title: `Off ${tag}` })).status, { timeout: 30_000 }).toBe(403)
    await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: org })).flags[GOAL_FLAG], { timeout: 30_000 }).toBe(false)
    await page.goto(task(id))
    await expect(page.getByText(en('automations.sectionWhen'), { exact: true }).first()).toBeVisible({ timeout: 60_000 })
    // its limits hold for its times too, and stay
    await expect(page.getByTestId('task-limits')).toBeVisible()
    for (const part of ['[data-testid="task-starts"]', '[data-task-check]']) await expect(page.locator(part)).toHaveCount(0)
    await shot(page, 'off-task')
    await expect.poll(() => runnerCall(page, at3, 'threads:getGoal', [engine, slug]), { timeout: 60_000 }).toMatchObject({ kind: 'error', code: 'FEATURE_DISABLED' })
    await page.goto(goal)
    await expect(at(page, 'project-workspace')).toBeVisible({ timeout: 90_000 })
    await holds(() => at(page, 'project-goal-button').count(), 0, 5_000, 'the button Goal')
    await page.goto(incidents())
    await expect(page.locator('[data-incidents-page]')).toHaveCount(0)
    await page.goto(`/o/${ws.org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-open-incidents]')).toHaveCount(0)
  } finally {
    await setFlag(TASK_STARTS_FLAG, '--remove-deny-org', ws.org.slug, '--allow-org', ws.org.slug)
  }
  // on again: what was there is there
  await openTask(page, ws, id)
  await expect(start(page, 'alarm')).toBeVisible({ timeout: 30_000 })
  await expect(row(page, 1)).toContainText(`Seen ${tag}`)
})
