/**
 * AUT-5 (#2352, docs/cloud/task-limits.md): what one task may use at most, in a real workspace with the scripted model, whose price the organisation entered at
 * its connection: one answer costs what the test says.
 *
 * One workspace is prepared per file and browser (a worker fixture, as in `task-starts.e2e.ts`). Each test makes a task of its own.
 *
 * - the normal way: so many runs in an hour, more messages than that, **Raise for today**, and the others go on; with two sets of values;
 * - each limit once: the cost of a run (stopped after the step that reached it), a day, a month, runs at once;
 * - a task switches itself off, says so, and its owner switches it on;
 * - a thousand messages: as many runs as the limit says and one message to the owner; the page is there in less than a second;
 * - who may not: an editor starts and changes nothing, a viewer changes nothing, with and without the page; another organisation finds nothing;
 * - two people at the same moment; an answer that fails or is slow; a press twice;
 * - 1440, 1280, 390 and 360 pixels, light and dark, and with the keyboard only.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { TaskOverview, Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { deleteOrg, expect, fakeGithubHelpers, signInAs, startScriptedModel, test as base, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { recordOrg } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, gate, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces, runnerCall, shareModels, trustRepositories } from './support/workspace.ts'

const FLAG = 'cloud.task_starts'
/** 10,000 tokens at 100 US dollars for a million. */
const PRICE = { inputPrice: 0, outputPrice: 100, contextWindow: 200_000, maxOutputTokens: 16_000 }
const dollars = (usd: number) => ({ prompt_tokens: 0, completion_tokens: Math.round(usd * 10_000) })

interface LimitsWorkspace {
  org: TestOrg
  workspace: Workspace
  /** The project's `route` (`projects/project/<slug>`). */
  route: string
  script(respond: FakeResponder): void
  requests(): Array<{ body: unknown }>
}

const pageOf = (ws: Pick<LimitsWorkspace, 'org' | 'workspace'>, route = '') => `/o/${ws.org.slug}/agents/w/${ws.workspace.id}${route && `?route=${encodeURIComponent(route)}`}`

const test = base.extend<object, { limitsWorkspace: LimitsWorkspace }>({
  limitsWorkspace: [async ({ browser }, use, workerInfo) => {
    let respond: FakeResponder = () => undefined
    const model = await startScriptedModel((body) => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      const turn = respond(body)
      if (turn) return turn
      return askedBy(body) === 'coordinator' ? { content: 'NO_REPLY' } : undefined
    }, { reply: 'OK.' })
    const fake = fakeGithubHelpers()
    const context = await browser.newContext({ baseURL: stack.web })
    const page = await context.newPage()
    const owner = await signInAs(page, 'owner@acme.test')
    const hex = randomBytes(4).toString('hex')
    const made = (await platformClient(page.request).call('orgs.create', { body: { name: `E2E ${workerInfo.workerIndex} limits ${hex}`, slug: `e2e-${workerInfo.workerIndex}-limits-${hex}` } })).org
    const org: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: owner.email, userId: owner.id } }
    recordOrg(org)
    try {
      await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
      await shareModels(org, model, { [model.model]: PRICE }, model.model)
      const installed = await fake.helpers.installApp(org, { repositories: ['hello-world'] })
      const workspace = await asOwner(org, async (client) => {
        const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] } })).workspace
        await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 180_000, intervals: [500, 1_000] }).toBe('running')
        return created
      })
      await loadUntilShown(page, () => page.goto(pageOf({ org, workspace })), page.locator('[data-workspace-app]'), { timeout: 120_000 })
      await trustRepositories(page)
      const route = new URL(page.url()).searchParams.get('route')!
      await context.close()
      await use({ org, workspace, route, script: (next) => { respond = next }, requests: () => model.requests })
    } finally {
      await context.close().catch(() => {})
      await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
      await deleteWorkspaces(org).catch(() => {})
      await deleteOrg(org).catch((error: unknown) => console.warn(`[task-limits] organisation ${org.slug} not deleted:`, error))
      await fake.dispose()
      await model.close()
    }
  }, { scope: 'worker', timeout: 600_000 }],
})
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(240_000)

const report = (body: unknown, usd = 0) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'Looked into it.', did: 'Looked.' } }], usage: dollars(usd) })
/** Every thread reports at once that it is done, and that costs `usd`. */
const doneAtOnce = (usd = 0): FakeResponder => (body) =>
  askedBy(body) === 'thread' ? (lastMessageRole(body) === 'user' ? report(body, usd) : { content: 'Reported.', usage: dollars(0) }) : undefined

const amount = (usd: number) => (Number.isInteger(usd) ? String(usd) : usd.toFixed(2))
const hex = () => randomBytes(3).toString('hex')
const part = (page: Page) => page.getByTestId('task-limits')
const field = (page: Page, name: string) => part(page).locator(`[name="${name}"]`)
const full = (page: Page) => page.getByTestId('task-limits-full')
const row = (page: Page, number: number) => page.getByTestId('task-starts').locator(`[data-task-message="${number}"]`)
const raiseDialog = (page: Page) => page.getByTestId('raise-for-today')
const place = (ws: LimitsWorkspace, taskId: string) => ({ orgId: ws.org.id, workspaceId: ws.workspace.id, taskId })

/** The hour of the clock does not end while the test counts the runs in it. */
async function roomInTheHour(minutes: number): Promise<void> {
  const left = 60 - new Date().getUTCMinutes() - new Date().getUTCSeconds() / 60
  if (left < minutes) await new Promise(resolve => setTimeout(resolve, (left * 60 + 5) * 1_000))
}

/** Makes a task of the project with the form, as a person does; resolves with its id. */
async function makeTask(page: Page, ws: LimitsWorkspace, name: string, prompt = 'Look into {{event.title}}.'): Promise<string> {
  await signInAs(page, ws.org.owner.email, pageOf(ws, ws.route))
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('project-more-menu').click()
  await page.getByTestId('project-menu-schedules').click()
  await page.getByRole('button', { name: en('projectSchedules.newButton') }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder(en('projectSchedules.namePlaceholder')).fill(name)
  await dialog.getByPlaceholder(en('projectSchedules.promptPlaceholder')).fill(prompt)
  await dialog.getByRole('button', { name: en('projectSchedules.save') }).click()
  await expect(dialog).toBeHidden()
  let id: string | undefined
  await expect.poll(async () => {
    const { tasks } = await asOwner(ws.org, client => client.call('tasks.list', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id }, query: { limit: 100 } }))
    // (the platform takes the signs out of a name that make it read from right to left)
    id = tasks.find(task => task.name.endsWith(name.slice(-6)))?.id
    return id !== undefined
  }, { timeout: 30_000, message: `the platform knows the task ${name}` }).toBe(true)
  return id!
}
async function openTask(page: Page, ws: LimitsWorkspace, id: string): Promise<void> {
  await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await expect(part(page).locator('[data-limit="perHour"]')).toBeVisible({ timeout: 60_000 })
}
const addressOf = (ws: LimitsWorkspace, id: string) => asOwner(ws.org, async client => (await client.call('tasks.address.make', { params: place(ws, id), body: { madeAt: null } })).url)
const overviewOf = (ws: LimitsWorkspace, id: string): Promise<TaskOverview> => asOwner(ws.org, client => client.call('tasks.read', { params: place(ws, id) }))
async function send(url: string, title: string): Promise<{ status: number; skipped: boolean }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title }) })
  const body = await res.json() as { skipped?: boolean }
  return { status: res.status, skipped: body.skipped === true }
}
/** What the owner types and saves. */
async function setLimits(page: Page, values: Record<string, string>): Promise<void> {
  if ('atOnce' in values || 'offAfter' in values || 'whenFull' in values) {
    if (!(await field(page, 'atOnce').isVisible())) await page.getByTestId('task-limits-more').click()
  }
  for (const [name, value] of Object.entries(values)) {
    if (name === 'whenFull') await field(page, name).selectOption(value)
    else await field(page, name).fill(value)
  }
  await page.getByTestId('task-limits-save').click()
  await expect(page.getByTestId('task-limits-save')).toHaveCount(0)
}
/** The threads that were asked something in which these words are. */
const runsWith = (ws: LimitsWorkspace, words: string) => new Set(ws.requests().filter(r => askedBy(r.body) === 'thread' && lastMessageRole(r.body) === 'user' && allMessagesText(r.body).includes(words)).map(r => /Night \d+ \w+/.exec(allMessagesText(r.body))?.[0])).size
const states = async (ws: LimitsWorkspace, id: string) => (await overviewOf(ws, id)).messages.map(m => m.state).reverse()

/** The owner's notifications about this task. */
async function heardOf(ws: LimitsWorkspace, name: string): Promise<string[]> {
  const { items } = await asOwner(ws.org, client => client.call('me.notifications.list', { query: { orgId: ws.org.id, limit: 100 } }))
  return items.filter(item => item.payload.title === name).map(item => item.type)
}

/** The page's socket to the workspace, whose answers to one channel come late, or are a failure. */
async function answersTo(page: Page, channel: string) {
  const state = { answer: 'comes' as 'comes' | 'fails' | 'slow', asked: 0 }
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc(\?|$)/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      const text = String(message)
      if (text.includes(`"${channel}"`)) {
        state.asked++
        const { id } = JSON.parse(text) as { id: string }
        if (state.answer === 'fails') return ws.send(JSON.stringify({ id, type: 'response', channel, error: { code: 'HANDLER_ERROR', message: 'The disk is full.' } }))
        if (state.answer === 'slow') return void setTimeout(() => server.send(message), 5_000)
      }
      server.send(message)
    })
  })
  return state
}

for (const [perHour, sent, raisedTo] of [[2, 5, 5], [3, 7, 6]] as const) {
  test(`the normal way: ${perHour} runs an hour, ${sent} messages, raise for today, and the others go on`, async ({ page, limitsWorkspace: ws }) => {
    await roomInTheHour(4)
    const tag = hex()
    const name = `Alarms ${tag}`
    ws.script(doneAtOnce(0.5))
    const id = await makeTask(page, ws, name)
    const url = await addressOf(ws, id)
    await openTask(page, ws, id)
    // a task that something from outside starts has the stricter standards
    await expect(field(page, 'perHour')).toHaveValue('6')
    expect([await field(page, 'runUsd').inputValue(), await field(page, 'perDay').inputValue(), await field(page, 'monthUsd').inputValue()]).toEqual(['2.00', '20', '60'])
    await setLimits(page, { perHour: String(perHour) })

    const answers = []
    for (let n = 1; n <= sent; n++) answers.push(await send(url, `Night ${n} ${tag}`))
    expect(answers.every(a => a.status === 202)).toBe(true)
    const expected = Array.from({ length: sent }, (_, n) => (n < perHour ? 'finished' : 'skipped'))
    await expect.poll(() => states(ws, id), { timeout: 120_000, intervals: [1_000] }).toEqual(expected)
    await expect.poll(() => runsWith(ws, tag), { timeout: 30_000 }).toBe(perHour)
    await expect(full(page)).toHaveAttribute('data-full', 'hour')
    await expect(full(page)).toHaveText(`${en('automations.limits.full.hour')}: ${en('automations.limits.skipped_other', { count: sent - perHour })}`)
    await expect(part(page).locator('[data-limit="perHour"]')).toContainText(en('automations.limits.soFar', { count: perHour }))
    await expect(page.getByTestId('task-limits-month')).toHaveText(en('automations.limits.monthOf', { spent: amount(0.5 * perHour), limit: '60' }))
    await expect(row(page, sent)).toContainText(en('cloud.taskStarts.reason.limitHour'))
    await expectNoSeriousViolations(page)
    // one that the platform knows of now does not even reach the workspace
    expect(await send(url, `Night 99 ${tag}`)).toEqual({ status: 202, skipped: true })

    await page.getByTestId('task-limits-raise').click()
    await expect(raiseDialog(page)).toContainText(en('automations.limits.raiseDialog.skippedMessages'))
    await expect(raiseDialog(page).locator('[name="perHour"]')).toHaveValue(String(perHour * 2))
    await raiseDialog(page).locator('[name="perHour"]').fill(String(raisedTo))
    await expectNoSeriousViolations(page)
    await page.getByTestId('raise-for-today-save').click()
    await expect(raiseDialog(page)).toBeHidden()
    await expect(page.getByTestId('task-limits-raised')).toContainText(`${en('automations.limits.field.perHour')}: ${raisedTo}`)
    await expect(full(page)).toHaveCount(0)
    for (let n = perHour + 1; n <= raisedTo; n++) {
      await row(page, n).getByRole('button').first().click()
      await page.locator('[data-task-dialog="message"] [data-task-again]').click()
      await expect(page.locator('[data-task-dialog="message"]')).toBeHidden()
    }
    await expect.poll(() => runsWith(ws, tag), { timeout: 120_000 }).toBe(raisedTo)
    await expect(full(page)).toHaveAttribute('data-full', 'hour', { timeout: 60_000 })
    // the limit itself is as it was, and holds again at once when the raise is ended
    await page.getByTestId('task-limits-raise-end').click()
    await expect(page.getByTestId('task-limits-raised')).toHaveCount(0)
    await expect(field(page, 'perHour')).toHaveValue(String(perHour))
    await expect.poll(async () => (await send(url, `Night 98 ${tag}`)).skipped, { timeout: 30_000 }).toBe(true)
    // its owner heard of it once
    await expect.poll(() => heardOf(ws, name), { timeout: 120_000, intervals: [2_000] }).toEqual(['workspace.task_full'])
  })
}

/** **Run now** in the project's list of scheduled tasks, as a person does. */
async function runNow(page: Page, ws: LimitsWorkspace, name: string): Promise<void> {
  await page.goto(pageOf(ws, ws.route))
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('project-more-menu').click()
  await page.getByTestId('project-menu-schedules').click()
  await page.getByRole('button', { name: en('projectSchedules.runNowLabel', { name }) }).click()
}

test('the cost of a run: it stops after the step that reached it, only the owner gives it more, and it goes on', async ({ page, limitsWorkspace: ws, addMember }) => {
  const tag = hex()
  const name = `Dear ${tag}`
  let steps = 0
  ws.script((body) => {
    if (askedBy(body) !== 'thread' || !allMessagesText(body).includes(tag)) return undefined
    steps++
    return steps < 5 ? { toolCalls: [{ name: offeredToolName(body, /^bash$/i)!, arguments: { command: `echo step ${steps}`, description: 'Look' } }], usage: dollars(1) } : steps === 5 ? report(body, 1) : { content: 'Reported.', usage: dollars(0) }
  })
  const id = await makeTask(page, ws, name, `Look into it ${tag}.`)
  await openTask(page, ws, id)
  await setLimits(page, { runUsd: '2.50' })
  await runNow(page, ws, name)
  await expect.poll(() => steps, { timeout: 90_000 }).toBe(3)
  await openTask(page, ws, id)
  await expect(page.getByTestId('task-limits-month')).toHaveText(en('automations.limits.monthOf', { spent: '3', limit: '100' }), { timeout: 60_000 })
  // it stopped: at most the one step that it was in is above the limit
  expect(steps).toBe(3)

  const openRun = async () => {
    await page.goto(pageOf(ws, ws.route))
    await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('thread-budget-ask').first()).toBeVisible({ timeout: 60_000 })
  }
  // an editor sees that it stopped, and cannot give it more
  const editor = await addMember(ws.org, 'editor@acme.test', 'editor')
  await asOwner(ws.org, client => client.call('workspaces.access.set', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, userId: editor }, body: { role: 'editor' } }))
  await page.context().clearCookies()
  await signInAs(page, 'editor@acme.test')
  await openRun()
  await expect(page.getByTestId('thread-budget-owners').first()).toBeVisible()
  await expect(page.getByTestId('thread-budget-approve')).toHaveCount(0)
  await page.context().clearCookies()
  await signInAs(page, ws.org.owner.email)
  await openRun()
  await page.getByTestId('thread-budget-approve').first().click()
  await expect.poll(() => steps, { timeout: 90_000 }).toBeGreaterThanOrEqual(5)
})

test('the money of a month, the runs of a day and the runs at once: each holds, and says so', async ({ page, limitsWorkspace: ws }) => {
  await roomInTheHour(4)
  const tag = hex()
  const wait = gate()
  let holding = false
  ws.script((body) => {
    if (askedBy(body) !== 'thread') return undefined
    if (lastMessageRole(body) !== 'user') return { content: 'Reported.', usage: dollars(0) }
    return { ...report(body, 2), ...(holding ? { holdUntil: wait.promise } : {}) }
  })
  const id = await makeTask(page, ws, `Holds ${tag}`)
  const url = await addressOf(ws, id)
  await openTask(page, ws, id)
  const last = async (state: string) => expect.poll(async () => (await states(ws, id)).at(-1), { timeout: 90_000, intervals: [1_000] }).toBe(state)

  await setLimits(page, { monthUsd: '2' })
  await send(url, `Night 1 ${tag}`)
  await last('finished')
  await expect(full(page)).toHaveAttribute('data-full', 'month', { timeout: 60_000 })
  await send(url, `Night 2 ${tag}`)
  await last('skipped')
  await expect(row(page, 2)).toContainText(en('cloud.taskStarts.reason.limitMonth'), { timeout: 30_000 })

  await setLimits(page, { monthUsd: '50', perDay: '2' })
  await expect(full(page)).toHaveCount(0)
  await send(url, `Night 3 ${tag}`)
  await last('finished')
  await send(url, `Night 4 ${tag}`)
  await last('skipped')
  await expect(full(page)).toHaveAttribute('data-full', 'day', { timeout: 60_000 })
  await expect(row(page, 4)).toContainText(en('cloud.taskStarts.reason.limitDay'), { timeout: 30_000 })

  // two at once: the third waits, and starts when one of them ended; nothing is skipped
  await setLimits(page, { perDay: '', atOnce: '2' })
  holding = true
  for (const n of [5, 6, 7]) await send(url, `Night ${n} ${tag}`)
  await expect.poll(async () => (await states(ws, id)).slice(4), { timeout: 60_000 }).toEqual(['working', 'working', 'waiting'])
  await expect(full(page)).toHaveAttribute('data-full', 'at_once', { timeout: 60_000 })
  await expect(page.locator('[data-task-waits]')).toContainText(en('cloud.taskStarts.wait.limit'), { timeout: 60_000 })
  // lowered to zero while they work: they go on, and the third is skipped
  await setLimits(page, { atOnce: '0' })
  await last('skipped')
  holding = false
  wait.open()
  await expect.poll(async () => (await states(ws, id)).slice(4), { timeout: 90_000 }).toEqual(['finished', 'finished', 'skipped'])
  await expect(full(page)).toHaveAttribute('data-full', 'zero', { timeout: 60_000 })
})

test('it switches itself off after so many skipped messages in a row, says so, and its owner switches it on', async ({ page, limitsWorkspace: ws }) => {
  await roomInTheHour(3)
  const tag = hex()
  const name = `Off ${tag}`
  ws.script(doneAtOnce())
  const id = await makeTask(page, ws, name)
  const url = await addressOf(ws, id)
  await openTask(page, ws, id)
  await setLimits(page, { perHour: '1', offAfter: '3' })
  const answers: number[] = []
  for (let n = 1; n <= 6; n++) {
    answers.push((await send(url, `Night ${n} ${tag}`)).status)
    await expect.poll(async () => (await states(ws, id)).slice(0, n).every(state => state !== 'queued'), { timeout: 60_000 }).toBe(true)
  }
  // one ran, three were skipped, and then it takes no more
  await expect.poll(async () => (await send(url, `Night 9 ${tag}`)).status, { timeout: 60_000 }).toBe(409)
  expect(answers.slice(0, 4)).toEqual([202, 202, 202, 202])
  await expect.poll(() => runsWith(ws, tag), { timeout: 60_000 }).toBe(1)
  await expect(page.getByTestId('task-limits-off')).toContainText(en('automations.limits.off.skipped_other', { count: 3 }), { timeout: 60_000 })
  await expectNoSeriousViolations(page)
  await expect.poll(() => heardOf(ws, name), { timeout: 60_000 }).toContain('workspace.task_off')
  await page.getByTestId('task-limits-on').click()
  await expect(page.getByTestId('task-limits-off')).toHaveCount(0)
  await expect.poll(async () => (await send(url, `Night 10 ${tag}`)).status, { timeout: 30_000 }).toBe(202)
})

test('@speed a thousand messages: six runs, one message to its owner, and its page is there in less than a second', async ({ page, limitsWorkspace: ws }) => {
  test.setTimeout(420_000)
  await roomInTheHour(6)
  const tag = hex()
  const name = `Noisy ${tag}`
  ws.script(doneAtOnce())
  const id = await makeTask(page, ws, name)
  const url = await addressOf(ws, id)
  await openTask(page, ws, id)
  await setLimits(page, { offAfter: '' })
  const answers = new Map<string, number>()
  const began = Date.now()
  let next = 0
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (next < 1_000) {
      const n = ++next
      const { status, skipped } = await send(url, `Night ${n} ${tag}`)
      const key = `${status}${skipped ? ' skipped' : ''}`
      answers.set(key, (answers.get(key) ?? 0) + 1)
      await new Promise(resolve => setTimeout(resolve, Math.max(0, began + n * 45 - Date.now())))
    }
  }))
  expect([...answers.keys()].filter(key => !key.startsWith('202'))).toEqual([])
  expect(Date.now() - began).toBeLessThan(60_000)
  await expect.poll(async () => (await overviewOf(ws, id)).waiting?.count ?? 0, { timeout: 120_000 }).toBe(0)
  await expect.poll(() => runsWith(ws, tag), { timeout: 60_000 }).toBe(6)
  await expect(full(page)).toContainText('994', { timeout: 60_000 })
  await expect.poll(() => heardOf(ws, name), { timeout: 120_000, intervals: [2_000] }).toEqual(['workspace.task_full'])

  // from the press to what the page is about
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.goto(pageOf(ws, 'automations/scheduled'))
    const entry = page.getByText(name, { exact: true }).first()
    await expect(entry).toBeVisible({ timeout: 60_000 })
    // by the clock of the page: looking at it from outside comes at steps of up to half a second
    const took = page.evaluate(() => new Promise<number>((resolve) => {
      const isThere = () => document.querySelector<HTMLInputElement>('[name="perHour"]')?.value === '6' && document.querySelector('[data-testid="task-limits-full"]') && document.querySelector('[data-testid="task-starts"] [data-task-message]')
      window.addEventListener('mousedown', () => {
        const pressed = performance.now()
        const look = () => (isThere() ? resolve(Math.round(performance.now() - pressed)) : void requestAnimationFrame(look))
        look()
      }, { capture: true, once: true })
    }))
    await entry.click()
    times.push(await took)
    await expect(field(page, 'perHour')).toBeVisible()
  }
  const p95 = times.sort((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${p95} ms of ${times.join(', ')}` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  // and after those times the owner was still told once
  expect(await heardOf(ws, name)).toEqual(['workspace.task_full'])
})

test('who may not: an editor starts and changes no limit, a viewer changes nothing, another organisation finds nothing', async ({ page, limitsWorkspace: ws, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  const tag = hex()
  ws.script(doneAtOnce())
  const id = await makeTask(page, ws, `Only read ${tag}`)
  const url = await addressOf(ws, id)
  await openTask(page, ws, id)
  await setLimits(page, { perHour: '1' })
  await send(url, `Night 1 ${tag}`)
  await expect.poll(() => states(ws, id), { timeout: 60_000 }).toEqual(['finished'])
  await send(url, `Night 2 ${tag}`)
  const target = { orgId: ws.org.id, workspaceId: ws.workspace.id }
  // the workspace's own id of itself
  const inside = await page.evaluate(async () => (await (globalThis as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)
  const limitsNow = async (): Promise<Record<string, unknown>> => {
    const answer = await runnerCall(page, target, 'automations:getLimits', [inside, id])
    if (answer.kind !== 'result') throw new Error(JSON.stringify(answer))
    return (answer.result as { limits: Record<string, unknown> }).limits
  }
  const limits = await limitsNow()
  expect(limits).toMatchObject({ perHour: 1, perDay: 20 })
  for (const role of ['editor', 'viewer'] as const) {
    const email = role === 'editor' ? 'member@acme.test' : 'viewer@acme.test'
    const person = await addMember(ws.org, email, 'editor')
    await asOwner(ws.org, client => client.call('workspaces.access.set', { params: { ...target, userId: person }, body: { role } }))
    await page.context().clearCookies()
    await signInAs(page, email)
    await openTask(page, ws, id)
    await expect(part(page)).toContainText(en('automations.limits.ownersOnly'))
    await expect(part(page).locator('[data-limit="perHour"]')).toContainText('1')
    await expect(part(page).locator('input, select')).toHaveCount(0)
    await expect(page.locator('[data-testid="task-limits-raise"], [data-testid="task-limits-save"], [data-testid="task-limits-keep"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    // the same without the page
    for (const [channel, args] of [['automations:setLimits', [inside, id, { ...limits, perHour: 50 }, limits]], ['automations:raiseLimits', [inside, id, { perHour: 50 }]]] as const) {
      const answer = await runnerCall(page, target, channel, [...args])
      expect([role, channel, answer.kind]).toEqual([role, channel, 'error'])
    }
    expect(await limitsNow()).toEqual(limits)
  }
  await page.context().clearCookies()
  await signInAs(page, 'owner@globex.test')
  const status = await platformClient(page.request).call('tasks.read', { params: { ...target, taskId: id } }).then(() => 200, (error: { status?: number }) => error.status)
  expect(status).toBe(404)
  // who changed it stands in the audit log, with the numbers
  const { items } = await asOwner(ws.org, client => client.call('audit.list', { params: { orgId: ws.org.id }, query: { action: 'workspace.task_limits_changed', limit: 50 } }))
  expect(items.filter(item => item.details.task_id === id).map(item => [item.actor.type, item.actor.id, item.details.change, item.details.runs_per_hour])).toEqual([['runner', ws.org.owner.userId, 'set', 1]])
})

test('two people at the same moment: the second one is told before anything goes over it', async ({ page, limitsWorkspace: ws, browser }) => {
  ws.script(doneAtOnce())
  const id = await makeTask(page, ws, `Two ${hex()}`)
  await openTask(page, ws, id)
  const context = await browser.newContext({ baseURL: stack.web })
  try {
    const other = await context.newPage()
    await signInAs(other, ws.org.owner.email)
    await openTask(other, ws, id)
    await field(page, 'perDay').fill('33')
    await field(other, 'perDay').fill('44')
    await field(other, 'perHour').fill('9')
    await other.getByTestId('task-limits-save').click()
    await expect(page.getByTestId('task-limits-theirs')).toContainText(`${en('automations.limits.field.perDay')}: 44`, { timeout: 15_000 })
    // what was typed here is still there, and what only the other one changed is taken over
    await expect(field(page, 'perDay')).toHaveValue('33')
    await expect(field(page, 'perHour')).toHaveValue('9')
    await page.getByTestId('task-limits-save').click()
    await expect(field(other, 'perDay')).toHaveValue('33', { timeout: 15_000 })
    await expect(field(other, 'perHour')).toHaveValue('9')
  } finally {
    await context.close()
  }
})

test('an answer that fails or is slow: one sentence, what was typed is still there, and a second press does nothing', async ({ page, limitsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/The disk is full|limits/i)
  const id = await makeTask(page, ws, `Fails ${hex()}`)
  const saves = await answersTo(page, 'automations:setLimits')
  await openTask(page, ws, id)
  await field(page, 'perHour').fill('many')
  await expect(part(page).getByRole('alert')).toHaveText(en('automations.limits.problem.number'))
  await page.keyboard.press('Enter')
  expect(saves.asked).toBe(0)
  await field(page, 'perHour').fill('4')
  saves.answer = 'fails'
  await page.keyboard.press('Enter')
  await expect(part(page).getByRole('alert')).toContainText('The disk is full.')
  await expect(field(page, 'perHour')).toHaveValue('4')
  await expectNoSeriousViolations(page)
  saves.answer = 'slow'
  const before = saves.asked
  await page.getByTestId('task-limits-save').click()
  await expect(page.getByTestId('task-limits-save')).toHaveText(en('automations.limits.saving'))
  await expect(page.getByTestId('task-limits-save')).toBeDisabled()
  await field(page, 'perHour').press('Enter')
  await expect(page.getByTestId('task-limits-save')).toHaveCount(0, { timeout: 15_000 })
  expect(saves.asked - before).toBe(1)
  await page.reload()
  await expect(field(page, 'perHour')).toHaveValue('4', { timeout: 60_000 })
})

test('when the limits cannot be read: one sentence and Try again', async ({ page, limitsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/The disk is full|limits/i)
  const id = await makeTask(page, ws, `Unread ${hex()}`)
  const reads = await answersTo(page, 'automations:getLimits')
  reads.answer = 'fails'
  await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(part(page).getByRole('alert')).toHaveText(en('automations.limits.notRead'), { timeout: 60_000 })
  await expectNoSeriousViolations(page)
  reads.answer = 'comes'
  await part(page).getByRole('button', { name: en('automations.limits.tryAgain') }).click()
  await expect(field(page, 'perHour')).toHaveValue('12')
})

for (const look of [{ colorScheme: 'light', width: 1280 }, { colorScheme: 'dark', width: 1440 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 360 }] as const) {
  test(`${look.width} pixels, ${look.colorScheme}: everything is shown, nothing is cut and nothing goes sideways`, async ({ page, limitsWorkspace: ws }) => {
    await roomInTheHour(2)
    const tag = hex()
    ws.script(doneAtOnce(1_234.5))
    const name = `<b>${'Größe ändert sich 😀 '.repeat(4)}</b> \u202Eשלום ${tag}`.slice(0, 120)
    const id = await makeTask(page, ws, name)
    const url = await addressOf(ws, id)
    await openTask(page, ws, id)
    await setLimits(page, { runUsd: '999.99', perHour: '1', perDay: '99999', monthUsd: '99999.99', atOnce: '100', whenFull: 'wait', offAfter: '10000' })
    await send(url, `Night 1 ${tag}`)
    await expect.poll(async () => (await states(ws, id))[0], { timeout: 90_000 }).toMatch(/finished|needs_you/)
    await send(url, `Night 2 ${tag}`)
    await expect(full(page)).toHaveText(`${en('automations.limits.full.hour')}: ${en('automations.limits.waiting_one', { count: 1 })}`, { timeout: 60_000 })
    await page.emulateMedia({ colorScheme: look.colorScheme })
    await page.setViewportSize({ width: look.width, height: look.width < 500 ? 844 : 900 })
    await page.reload()
    await expect(field(page, 'perHour')).toHaveValue('1', { timeout: 60_000 })
    await page.getByTestId('task-limits-more').click()
    await expect(field(page, 'offAfter')).toBeVisible()
    expect(await sideways(page)).toEqual([])
    const cut = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="task-limits"] *, [data-testid="raise-for-today"] *')].filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('sr-only')).map(e => (e as HTMLElement).outerHTML.slice(0, 160)))
    expect(await cut()).toEqual([])
    await expectNoSeriousViolations(page)
    await part(page).screenshot({ path: test.info().outputPath(`limits-${look.width}.png`) })
    if (look.width < 500) {
      // a thumb hits each of them
      const small = await part(page).locator('button, input, select').evaluateAll(all => all.filter(e => e.getBoundingClientRect().height < 24).map(e => e.outerHTML.slice(0, 160)))
      expect(small).toEqual([])
    }
    await page.getByTestId('task-limits-raise').click()
    await expect(raiseDialog(page)).toBeVisible()
    expect(await sideways(page)).toEqual([])
    expect(await cut()).toEqual([])
    await expectNoSeriousViolations(page)
  })
}

test('with the keyboard only: change a limit, take a change back, raise for today and end that', async ({ page, limitsWorkspace: ws }) => {
  const id = await makeTask(page, ws, `Keys ${hex()}`)
  await openTask(page, ws, id)
  const focused = (selector: string) => page.evaluate(s => document.activeElement?.matches(s) === true, selector)
  /** Tab until the focus is there. */
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 80 && !(await focused(selector)); i++) await page.keyboard.press('Tab')
    expect(await focused(selector), selector).toBe(true)
  }
  await page.getByText(en('automations.limits.title'), { exact: true }).first().click()
  await tabTo('[name="perHour"]')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('77')
  await page.keyboard.press('Escape')
  await expect(field(page, 'perHour')).toHaveValue('12')
  expect(await focused('[name="perHour"]')).toBe(true)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('8')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('task-limits-save')).toHaveCount(0)
  await expect(field(page, 'perHour')).toHaveValue('8')
  await tabTo('[data-testid="task-limits-raise"]')
  await page.keyboard.press('Enter')
  await expect(raiseDialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(raiseDialog(page)).toBeHidden()
  await expect.poll(() => focused('[data-testid="task-limits-raise"]')).toBe(true)
  await page.keyboard.press('Enter')
  await expect(raiseDialog(page).locator('[name="perHour"]')).toHaveValue('16')
  await tabTo('[data-testid="raise-for-today-save"]')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('task-limits-raised')).toContainText(`${en('automations.limits.field.perHour')}: 16`)
  await tabTo('[data-testid="task-limits-raise-end"]')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('task-limits-raised')).toHaveCount(0)
})
