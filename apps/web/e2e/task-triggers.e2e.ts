/**
 * AUT-2 (#2349): one list of all that starts a task, "When …", with a search, a form for each start and "Try it", in a real workspace with the scripted model.
 *
 * - the normal way: a task without times, an alarm of Grafana as its vendor documents it, "Try it" with a made-up and with the real last one, its run, why it
 *   began, change, switch off, remove;
 * - a label in Jira and an alarm on one task: either of them starts it; one work item that two triggers hear starts it once;
 * - who may not: a viewer reads that there are some and nothing of a project that is closed to them; another organisation finds nothing;
 * - an answer that fails or is slow, a press twice, two tabs, a sign-in that ends in the middle of a form;
 * - ten starts with long names and lists of a thousand; 1440, 1280, 390 and 360 pixels, light and dark; the keyboard.
 *
 * What each kind of trigger starts, with every filter, is in `apps/platform-api/src/cowork/task-triggers/__tests__`. With the switch off:
 * `task-starts.e2e.ts`. Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { TASK_TRIGGER_LIMITS, type ShownTaskTrigger, type TaskOverview, type TaskTrigger } from '@nexgile/platform-client'
import { allMessagesText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs } from './support/fixtures.ts'
import { pressUntilFocused } from './support/keys.ts'
import { signInEnds } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { addressPart, askedWith, dialogOf, doneAtOnce, hex, makeTask, openTask, overviewOf, pageOf, row, taskId, test, type StartsWorkspace } from './support/task-starts.ts'
import { asOwner } from './support/workspace.ts'
import { connected, copied, inStep, order, ownJira } from './specs/support/own-jira.ts'
import type { SpecsTeam } from './specs/support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(180_000)

const T = 'cloud.taskStarts.triggers.'
const when = (page: Page) => page.locator('[data-task-when]')
const search = (page: Page) => page.locator('[data-start-search]')
const offer = (page: Page, type: string) => page.locator(`[data-start-offer="${type}"]`)
const start = (page: Page, type: string) => page.locator(`[data-start="${type}"]`)
const form = (page: Page) => dialogOf(page, 'trigger')
const field = (page: Page, name: string) => form(page).locator(`[data-trigger-field="${name}"]`)
const saveNew = (page: Page) => form(page).getByRole('button', { name: en(`${T}add`), exact: true })
const placeOf = (ws: StartsWorkspace, id: string) => ({ orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id })
const add = (ws: StartsWorkspace, id: string, trigger: TaskTrigger): Promise<ShownTaskTrigger> => asOwner(ws.org, async (client) => (await client.call('tasks.triggers.add', { params: placeOf(ws, id), body: { trigger } })).trigger)
const TASK_PAGE = /automations.*scheduled/

/** A private project of Specs of the owner, made anew for a test. */
const project = (ws: StartsWorkspace, name: string): Promise<{ id: string; key: string; name: string }> =>
  asOwner(ws.org, async (client) => {
    const key = `T${hex().slice(0, 5).toUpperCase()}`
    const { id } = await client.call('specs.projects.create', { params: { orgId: ws.org.id }, body: { name, key, visibility: 'private', description: null } })
    return { id, key, name }
  })

/** An alarm of Grafana as its documentation shows it, with this test's words in it. */
const EXAMPLE = readFileSync(fileURLToPath(new URL('../../platform-api/src/feedback/alarms/__tests__/examples/grafana-1-firing.json', import.meta.url)), 'utf8')
function grafana(o: { summary: string; severity?: string; state?: 'firing' | 'resolved' }): unknown {
  const message = JSON.parse(EXAMPLE) as { status: string; alerts: Array<{ status: string; labels: Record<string, string>; annotations: Record<string, string>; fingerprint: string }> }
  const [alert] = message.alerts
  Object.assign(alert!, { status: o.state ?? 'firing', fingerprint: `${o.summary}` })
  Object.assign(alert!.labels, { alertname: o.summary, severity: o.severity ?? 'critical' })
  alert!.annotations.summary = o.summary
  return { ...message, status: o.state ?? 'firing', title: `[FIRING:1] ${o.summary}` }
}
/** The address of a project for alarms; resolves with what sends one there, as the tool does. */
async function alarmsOf(ws: StartsWorkspace, projectId: string): Promise<(message: unknown) => Promise<number>> {
  const { url } = await asOwner(ws.org, (client) => client.call('specs.feedbackAlarms.make', { params: { orgId: ws.org.id, projectId }, body: { madeAt: null } }))
  const address = `${stack.web}${new URL(url).pathname}`
  return async (message) => (await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message) })).status
}
const item = (ws: StartsWorkspace, projectId: string, title: string, labels: string[] = []) =>
  asOwner(ws.org, (client) => client.call('specs.workItems.create', { params: { orgId: ws.org.id, projectId }, body: { title, status: 'ready', labels } }, { idempotencyKey: randomUUID() }))

/** Finds a start by words and opens its form. */
async function find(page: Page, words: string, type: string): Promise<void> {
  await search(page).click()
  await search(page).fill(words)
  await offer(page, type).click()
  await expect(form(page)).toBeVisible()
}

test('the normal way: a task without times gets an alarm of Grafana, is tried, starts, says why, and is changed, switched off and removed', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  // the page is there a moment before the platform heard of the task from its workspace, and asks again
  consoleGuard.allow(/\/tasks\/[0-9a-z]+$/)
  const tag = hex()
  ws.script(doneAtOnce)
  // a task that only something else starts: saving it leads to its page
  await signInAs(page, ws.org.owner.email, pageOf(ws, ws.route))
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })
  await page.getByTestId('project-more-menu').click()
  await page.getByTestId('project-menu-schedules').click()
  await page.getByRole('button', { name: en('projectSchedules.newButton') }).click()
  const making = page.getByRole('dialog')
  await making.getByPlaceholder(en('projectSchedules.namePlaceholder')).fill(`Alarms ${tag}`)
  await making.getByPlaceholder(en('projectSchedules.promptPlaceholder')).fill(`Look into {{event.title}} for ${tag}.`)
  await making.getByRole('radio', { name: en('projectSchedules.noTimes') }).click()
  await expect(making.getByTestId('schedule-no-times')).toBeVisible()
  await expectNoSeriousViolations(page)
  await making.getByRole('button', { name: en('projectSchedules.save') }).click()
  await expect(page).toHaveURL(TASK_PAGE, { timeout: 30_000 })
  const id = await taskId(ws, `Alarms ${tag}`)
  await expect(page.locator('[data-start-empty]')).toHaveText(en(`${T}none`), { timeout: 30_000 })

  const p = await project(ws, `Shop ${tag}`)
  const alarm = await alarmsOf(ws, p.id)
  await find(page, 'grafana', 'alarm')
  await expect(form(page)).toContainText(en(`${T}formTitle`, { name: en(`${T}name.alarmOf`, { system: 'Grafana' }) }))
  await expect(field(page, 'tools').getByRole('checkbox', { name: 'Grafana' })).toBeChecked()
  // saved too early: what is missing is said at its field, and nothing is sent
  await saveNew(page).click()
  await expect(field(page, 'projectId').getByRole('alert')).toHaveText(en(`${T}fieldProblem.project`))
  await field(page, 'projectId').getByRole('button', { name: p.name }).click()
  await field(page, 'severities').getByRole('textbox').fill('critical')
  await page.keyboard.press('Enter')
  await expect(field(page, 'severities').getByRole('listitem')).toHaveText(['critical'])
  await form(page).locator('[data-trigger-try]').click()
  const tried = page.locator('[data-trigger-tried-starts]')
  await expect(tried).toHaveAttribute('data-trigger-tried-starts', 'yes')
  await expect(tried).toContainText(en(`${T}tried.example`))
  await expect(tried).toContainText(en(`${T}tried.nothingStarted`))
  await expectNoSeriousViolations(page)
  await saveNew(page).click()
  await expect(form(page)).toBeHidden()
  await expect(start(page, 'alarm')).toContainText(en(`${T}name.alarmOf`, { system: 'Grafana' }))
  await expect(start(page, 'alarm').locator('[data-start-details]')).toHaveText(`${p.name} · ${en(`${T}filter.severities`, { values: 'critical' })}`)
  await expectNoSeriousViolations(page)

  expect(await alarm(grafana({ summary: `Slow search ${tag}`, severity: 'warning' }))).toBe(200)
  expect(await alarm(grafana({ summary: `Checkout is down ${tag}` }))).toBe(200)
  await expect(row(page, 1)).toContainText(`Checkout is down ${tag}`, { timeout: 30_000 })
  await expect(row(page, 1)).toContainText(`${en(`${T}name.alarmOf`, { system: 'Grafana' })} · ${en(`${T}filter.severities`, { values: 'critical' })}`)
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  expect(askedWith(ws, `Checkout is down ${tag}`)[0]).toContain(`Look into [event.title] for ${tag}.`)
  expect(askedWith(ws, `Slow search ${tag}`)).toEqual([])
  expect((await overviewOf(ws, id)).messages).toHaveLength(1)

  // the last one that really came, and what of it the run would get
  await start(page, 'alarm').locator('[data-start-try]').click()
  await expect(dialogOf(page, 'try').locator('[data-trigger-tried-starts="yes"]')).toContainText(`Checkout is down ${tag}`)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialogOf(page, 'try')).toBeHidden()

  // its run says what started it
  await row(page, 1).locator('[data-task-open-run]').click()
  await expect(page.getByTestId('thread-pane').getByTestId('thread-started')).toHaveAttribute('data-start-kind', 'trigger', { timeout: 30_000 })
  await page.getByTestId('thread-pane').getByTestId('thread-started-task').click()

  // changed: the milder ones too
  const menu = async (words: string) => {
    await start(page, 'alarm').locator('[data-start-menu]').click()
    await page.getByRole('menuitem', { name: en(words), exact: true }).click()
  }
  await menu('cloud.taskStarts.change')
  await expect(field(page, 'projectId').locator('[data-trigger-chosen]')).toHaveText(p.name)
  await field(page, 'severities').getByRole('textbox').fill('warning')
  // what stands in the field when it is saved is not lost
  await form(page).getByRole('button', { name: en('cloud.taskStarts.save'), exact: true }).click()
  await expect(form(page)).toBeHidden()
  await expect(start(page, 'alarm').locator('[data-start-details]')).toContainText(en(`${T}filter.severities`, { values: 'critical or warning' }))
  await menu(`${T}switchOff`)
  await expect(start(page, 'alarm')).toHaveAttribute('data-start-enabled', 'no')
  expect(await alarm(grafana({ summary: `While off ${tag}` }))).toBe(200)
  await menu(`${T}switchOn`)
  await expect(start(page, 'alarm')).toHaveAttribute('data-start-enabled', 'yes')
  expect(await alarm(grafana({ summary: `Milder ${tag}`, severity: 'warning' }))).toBe(200)
  await expect(row(page, 2)).toContainText(`Milder ${tag}`, { timeout: 30_000 })
  await menu(`${T}remove`)
  await dialogOf(page, 'remove-trigger').getByRole('button', { name: en(`${T}remove`), exact: true }).click()
  await expect(start(page, 'alarm')).toHaveCount(0)
  // what came in through it stays, and says so
  await expect(row(page, 2)).toContainText(en(`${T}name.alarmOf`, { system: 'Grafana' }))
  await expect(row(page, 2)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  expect((await overviewOf(ws, id)).messages.map((m) => m.title)).toEqual([`Milder ${tag}`, `Checkout is down ${tag}`].map((title) => expect.stringContaining(title) as unknown as string))
})

test('a label in Jira and an alarm start one task, each by itself; a work item that two triggers hear starts it once', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Both ${tag}`, `Look into {{event.title}} for ${tag}.`)
  const p = await project(ws, `Desk ${tag}`)
  const team = { orgId: ws.org.id, orgSlug: ws.org.slug, owner: { page }, people: {} } as unknown as SpecsTeam
  const jira = await ownJira()
  const { key } = await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, title: `The total is wrong ${tag}`, type: 'Bug' })
  await inStep(team, await copied(team, p.id, await connected(team, jira), jira, 1), jira)
  const alarm = await alarmsOf(ws, p.id)
  await openTask(page, ws, id)

  await find(page, 'ticket label', 'ticket_labeled')
  await field(page, 'trackerId').getByRole('button', { name: new RegExp(jira.name) }).click()
  await field(page, 'labels').getByRole('textbox').fill('error')
  await saveNew(page).click()
  await expect(start(page, 'ticket_labeled')).toContainText(en(`${T}name.ticketLabeledOf`, { system: 'Jira' }))
  await add(ws, id, { type: 'alarm', projectId: p.id, severities: ['critical'] })

  await order('ticket', { product: 'cloud', key, labels: ['later'] })
  await order('ticket', { product: 'cloud', key, labels: ['later', 'error'] })
  await expect(row(page, 1)).toContainText(`${en(`${T}name.ticketLabeled`)} · ${en(`${T}filter.labels`, { values: '“error”' })}`, { timeout: 60_000 })
  await expect(row(page, 1)).toContainText(`The total is wrong ${tag}`)
  expect(await alarm(grafana({ summary: `Checkout is down ${tag}` }))).toBe(200)
  await expect(row(page, 2)).toContainText(`Checkout is down ${tag}`, { timeout: 30_000 })
  await expect(row(page, 2)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })

  // two that hear the same: the first one that was added says why
  await add(ws, id, { type: 'work_item_created', projectId: p.id })
  await add(ws, id, { type: 'work_item_created', projectId: p.id, labels: ['error'] })
  await item(ws, p.id, `No receipt ${tag}`, ['error'])
  await expect(row(page, 3)).toContainText(`No receipt ${tag}`, { timeout: 30_000 })
  await expect(row(page, 3)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  expect((await overviewOf(ws, id)).messages.map((m) => [m.number, m.times])).toEqual([[3, 1], [2, 1], [1, 1]])
  expect(askedWith(ws, `No receipt ${tag}`).length).toBeGreaterThan(0)
  expect(new Set(ws.requests().filter((r) => askedBy(r.body) === 'thread').map((r) => /No receipt \w+/.exec(allMessagesText(r.body))?.[0]).filter(Boolean)).size).toBe(1)
})

test('its times and its address stand in the same search, and lead to where they are set', async ({ page, startsWorkspace: ws }) => {
  const id = await makeTask(page, ws, `Own ${hex()}`, 'Take note.')
  await openTask(page, ws, id)
  await expect(start(page, 'schedule').locator('[data-start-details]')).toContainText(en('projectSchedules.when.weekdays', { time: '09:00' }))
  await start(page, 'schedule').locator('[data-start-change="schedule"]').click()
  const editing = page.getByRole('dialog', { name: en('projectSchedules.editTitle') })
  await editing.getByRole('radio', { name: en('projectSchedules.noTimes') }).click()
  await editing.getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(editing).toBeHidden()
  await expect(start(page, 'schedule')).toHaveCount(0)
  await expect(page.locator('[data-start-empty]')).toBeVisible()
  // back again, through the search
  await search(page).click()
  await search(page).fill('weekly')
  await offer(page, 'schedule').click()
  await expect(editing.getByRole('radio', { name: en('projectSchedules.repeats') })).toBeChecked()
  await editing.getByRole('button', { name: en('common.save'), exact: true }).click()
  await expect(start(page, 'schedule')).toBeVisible()
  await search(page).click()
  await search(page).fill('webhook')
  await offer(page, 'address').click()
  await expect(addressPart(page).locator('[data-task-address-make]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-task-address-once]')).toBeVisible()
  await search(page).click()
  await search(page).fill('webhook')
  await expect(page.locator('[data-start-offer-state="there"]')).toContainText(en(`${T}offer.there`))
})

test('who may not: a viewer sees that there are starts, nothing of a project that is closed to them, and no button; another organisation finds nothing', async ({ page, startsWorkspace: ws, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  const tag = hex()
  const id = await makeTask(page, ws, `Only read ${tag}`, 'Take note.')
  const [closed, shared] = [await project(ws, `Closed ${tag}`), await project(ws, `Shared ${tag}`)]
  const mine = await add(ws, id, { type: 'document_created', projectId: closed.id })
  await add(ws, id, { type: 'bug_reported', projectId: shared.id })
  const viewer = await addMember(ws.org, 'viewer@acme.test', 'editor')
  await asOwner(ws.org, (client) => client.call('workspaces.access.set', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, userId: viewer }, body: { role: 'viewer' } }))
  await asOwner(ws.org, (client) => client.call('specs.members.put', { params: { orgId: ws.org.id, projectId: shared.id, userId: viewer }, body: { role: 'viewer' } }))
  await page.context().clearCookies()
  await signInAs(page, 'viewer@acme.test')
  await openTask(page, ws, id)
  await expect(start(page, 'document_created').locator('[data-start-details]')).toHaveText(en(`${T}closed`))
  await expect(start(page, 'bug_reported').locator('[data-start-details]')).toHaveText(shared.name)
  expect(await page.content()).not.toContain(closed.name)
  await expect(page.locator('[data-start-search], [data-start-add], [data-start-try], [data-start-menu], [data-start-change]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  // the same without the page
  const params = placeOf(ws, id)
  const trigger: TaskTrigger = { type: 'bug_reported', projectId: shared.id }
  const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status)
  const each = async () => {
    const own = platformClient(page.request)
    return Promise.all([
      statusOf(own.call('tasks.triggers.offer', { params })),
      statusOf(own.call('tasks.triggers.choices', { params, query: { of: 'projects' } })),
      statusOf(own.call('tasks.triggers.try', { params, body: { trigger } })),
      statusOf(own.call('tasks.triggers.add', { params, body: { trigger } })),
      statusOf(own.call('tasks.triggers.update', { params: { ...params, triggerId: mine.id }, body: { version: 1, enabled: false } })),
      statusOf(own.call('tasks.triggers.remove', { params: { ...params, triggerId: mine.id } })),
    ])
  }
  expect(await each()).toEqual(Array(6).fill(403))
  await page.context().clearCookies()
  await signInAs(page, 'owner@globex.test')
  expect(await each()).toEqual(Array(6).fill(404))
  expect((await overviewOf(ws, id)).triggers.map((one) => [one.type, one.enabled])).toEqual([['document_created', true], ['bug_reported', true]])
})

test('an answer that fails or is slow: one sentence, Try again, what was typed is still there, and a press twice adds one', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const tag = hex()
  const id = await makeTask(page, ws, `Fails ${tag}`, 'Take note.')
  const p = await project(ws, `Slow ${tag}`)
  await openTask(page, ws, id)
  let answer: 'fails' | 'slow' | 'comes' = 'fails'
  await page.route(`**/tasks/${id}/triggers**`, async (route) => {
    if (answer === 'fails') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'req-made-up' } }) })
    if (answer === 'slow') await new Promise((resolve) => setTimeout(resolve, 5_000))
    return route.continue()
  })
  await search(page).click()
  await expect(when(page).getByRole('alert')).toBeVisible()
  // what the task has of its own can be chosen all the same
  await expect(offer(page, 'address')).toBeVisible()
  answer = 'comes'
  await when(page).getByRole('button', { name: en('cloud.taskStarts.tryAgain') }).click()
  await offer(page, 'work_item_labeled').click()
  await field(page, 'projectId').getByRole('button', { name: p.name }).click()
  await field(page, 'labels').getByRole('textbox').fill('error, checkout, ')
  await expect(field(page, 'labels').getByRole('listitem')).toHaveText(['error', 'checkout'])
  await expect(field(page, 'labels').getByRole('textbox')).toHaveValue('')
  await field(page, 'labels').getByRole('button', { name: en(`${T}removeWord`, { name: 'checkout' }) }).click()
  await field(page, 'labels').getByRole('textbox').pressSequentially('Error,checkout,')
  await expect(field(page, 'labels').getByRole('listitem')).toHaveText(['error', 'checkout'])
  answer = 'fails'
  await saveNew(page).click()
  await expect(form(page).getByRole('alert')).toBeVisible()
  await expect(field(page, 'labels').getByRole('listitem')).toHaveText(['error', 'checkout'])
  answer = 'slow'
  await saveNew(page).click()
  await expect(form(page).getByRole('button', { name: en('cloud.taskStarts.saving') })).toBeDisabled()
  // Enter again, and Escape, while it works: it happens once, and the form stays
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(form(page)).toBeVisible()
  await expect(form(page)).toBeHidden({ timeout: 15_000 })
  await expect(start(page, 'work_item_labeled')).toHaveCount(1)
  // the same once more is refused in words
  answer = 'comes'
  consoleGuard.allow(/status of 409/)
  await find(page, 'work label', 'work_item_labeled')
  await field(page, 'projectId').getByRole('button', { name: p.name }).click()
  await field(page, 'labels').getByRole('textbox').pressSequentially('error,checkout,')
  await saveNew(page).click()
  await expect(form(page).getByRole('alert')).toHaveText(en(`${T}same`))
  expect((await overviewOf(ws, id)).triggers).toHaveLength(1)
})

test('two tabs: the second one that changes a start is told, sees what holds, and loses nothing of what was typed', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of 40[49]/)
  const tag = hex()
  const id = await makeTask(page, ws, `Two tabs ${tag}`, 'Take note.')
  const p = await project(ws, `Tabs ${tag}`)
  const made = await add(ws, id, { type: 'work_item_labeled', projectId: p.id, labels: ['error'] })
  await openTask(page, ws, id)
  const edit = async () => {
    await start(page, 'work_item_labeled').locator('[data-start-menu]').click()
    await page.getByRole('menuitem', { name: en('cloud.taskStarts.change'), exact: true }).click()
  }
  const save = form(page).getByRole('button', { name: en('cloud.taskStarts.save'), exact: true })
  await edit()
  const params = { ...placeOf(ws, id), triggerId: made.id }
  await asOwner(ws.org, (client) => client.call('tasks.triggers.update', { params, body: { version: 1, trigger: { type: 'work_item_labeled', projectId: p.id, labels: ['urgent'] } } }))
  await field(page, 'labels').getByRole('textbox').fill('checkout')
  await save.click()
  await expect(form(page).getByRole('alert')).toHaveText(en('cloud.taskStarts.problem.stale'))
  await expect(field(page, 'labels').getByRole('listitem')).toHaveText(['error', 'checkout'])
  await expect(start(page, 'work_item_labeled').locator('[data-start-details]')).toContainText('urgent')
  // saved again, now that they saw it
  await save.click()
  await expect(form(page)).toBeHidden()
  await expect(start(page, 'work_item_labeled').locator('[data-start-details]')).toContainText('“error” or “checkout”')
  // removed over there while it is open here
  await edit()
  await asOwner(ws.org, (client) => client.call('tasks.triggers.remove', { params }))
  await save.click()
  await expect(form(page).getByRole('alert')).toHaveText(en('cloud.taskStarts.problem.gone'))
  await page.keyboard.press('Escape')
  await expect(start(page, 'work_item_labeled')).toHaveCount(0, { timeout: 30_000 })
})

test('the sign-in ends while a form is filled in: the words wait for the same person', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  const tag = hex()
  const id = await makeTask(page, ws, `Ends ${tag}`, 'Take note.')
  const p = await project(ws, `Ends ${tag}`)
  await openTask(page, ws, id)
  await find(page, 'work label', 'work_item_labeled')
  await field(page, 'projectId').getByRole('button', { name: p.name }).click()
  await field(page, 'labels').getByRole('textbox').fill('a-label-that-took-long-to-find')
  await signInEnds(page, form(page).locator('[data-trigger-try]'))
  await signInAs(page, ws.org.owner.email, pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(form(page)).toBeVisible({ timeout: 60_000 })
  await expect(field(page, 'projectId').locator('[data-trigger-chosen]')).toHaveText(p.name)
  await expect(field(page, 'labels').getByRole('listitem')).toHaveText(['a-label-that-took-long-to-find'])
  await expectNoSeriousViolations(page)
  // a page that is loaded anew keeps what is half typed too
  await field(page, 'labels').getByRole('textbox').fill('half a w')
  await page.reload()
  await expect(field(page, 'labels').getByRole('textbox')).toHaveValue('half a w', { timeout: 60_000 })
  await saveNew(page).click()
  await expect(form(page)).toBeHidden()
  await expect(start(page, 'work_item_labeled')).toContainText('“half a w”')
  // saved: nothing waits any more
  await page.reload()
  await expect(start(page, 'work_item_labeled')).toBeVisible({ timeout: 60_000 })
  await expect(form(page)).toHaveCount(0)
})

const LONG = `${'Größe ändert sich 😀 '.repeat(8)}<b>שלום</b> ${'x'.repeat(30)}`.slice(0, 200)
/** Ten starts, with names as long and as odd as people type them, and one of each problem. */
function tenStarts(real: TaskOverview): ShownTaskTrigger[] {
  const at = new Date().toISOString()
  const one = (n: number, trigger: TaskTrigger, more: Partial<ShownTaskTrigger> = {}): ShownTaskTrigger => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, type: trigger.type, trigger, enabled: true, source: { name: n % 2 ? LONG : 'Shop', project: null, system: null, about: {} },
    problem: null, madeAt: at, madeBy: { id: real.triggers[0]?.madeBy?.id ?? '00000000-0000-4000-8000-000000000999', name: LONG }, lastUsedAt: n % 3 ? null : at, version: 1, ...more,
  })
  const projectId = '00000000-0000-4000-8000-0000000000aa'
  return [
    one(1, { type: 'alarm', projectId, tools: ['grafana'], severities: ['critical'], services: Array.from({ length: 20 }, (_, i) => `service-${i}-of-a-long-list`) }),
    one(2, { type: 'ticket_labeled', trackerId: projectId, labels: ['error'] }, { source: { name: 'SHOP', project: LONG, system: 'jira', about: {} } }),
    one(3, { type: 'code_push', repositoryId: projectId, branches: [`feature/${'y'.repeat(90)}`] }, { problem: 'not_connected' }),
    one(4, { type: 'document_edited', projectId, quietMinutes: 10 }, { enabled: false }),
    one(5, { type: 'work_item_status', projectId, to: ['ready', 'done'] }, { problem: 'maker_left' }),
    one(6, { type: 'ticket_status', trackerId: projectId, to: ['In Arbeit'] }, { problem: 'paused' }),
    one(7, { type: 'review_requested', projectId }, { trigger: null, source: null }),
    one(8, { type: 'bug_reported', projectId }, { problem: 'gone' }),
    one(9, { type: 'test_run_completed', projectId, failedOnly: true }, { problem: 'rights' }),
    one(10, { type: 'feedback_created', projectId }, { problem: 'off' }),
  ]
}

for (const look of [{ colorScheme: 'light', width: 1280 }, { colorScheme: 'dark', width: 1440 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 360 }] as const) {
  test(`long names, lists of a thousand and ten starts, ${look.colorScheme}, ${look.width} pixels wide: soon there, nothing cut and nothing sideways`, async ({ page, startsWorkspace: ws }) => {
    const id = await makeTask(page, ws, `Many ${hex()}`, 'Take note.')
    // one real project, so that what happens in one is offered
    await project(ws, 'Shop')
    const all = Array.from({ length: 1_000 }, (_, i) => ({ value: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: i === 0 ? LONG : `Project ${i}`, more: null, system: null }))
    let has: 'none' | 'ten' = 'none'
    await page.route(`**/tasks/${id}`, async (route) => {
      const real = (await (await route.fetch()).json()) as TaskOverview
      return route.fulfill({ json: { ...real, triggers: has === 'ten' ? tenStarts(real) : [] } })
    })
    await page.route(`**/tasks/${id}/triggers/choices?**`, (route) => {
      const params = new URL(route.request().url()).searchParams
      const found = all.filter((one) => one.name.toLowerCase().includes((params.get('q') ?? '').toLowerCase()))
      return route.fulfill({ json: { choices: found.slice(0, TASK_TRIGGER_LIMITS.choices), more: found.length > TASK_TRIGGER_LIMITS.choices } })
    })
    await page.emulateMedia({ colorScheme: look.colorScheme })
    await page.setViewportSize({ width: look.width, height: look.width < 500 ? 844 : 900 })
    await openTask(page, ws, id)
    const fine = async () => {
      expect(await sideways(page)).toEqual([])
      const wide = await page.evaluate(() => [...document.querySelectorAll('[data-task-when], [data-task-when] *, [data-task-dialog], [data-task-dialog] *')].filter((e) => !e.matches('.sr-only') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && e.clientWidth > 0).map((e) => e.outerHTML.slice(0, 200)))
      expect(wide).toEqual([])
      await expectNoSeriousViolations(page)
    }
    /** A thumb hits each of them. */
    const small = async () => (look.width < 500 ? page.locator('[data-task-when], [data-task-dialog]').getByRole('button').evaluateAll((buttons) => buttons.filter((b) => b.getBoundingClientRect().height < 24).map((b) => b.outerHTML.slice(0, 160))) : [])

    const opened = await page.evaluate(() => performance.now())
    await search(page).click()
    await expect(page.locator('[data-start-offers="ready"]')).toBeVisible()
    await expect(offer(page, 'document_created')).toBeAttached()
    if (await budgetCounts(page)) expect((await page.evaluate(() => performance.now())) - opened).toBeLessThan(1_500)
    await fine()
    expect(await small()).toEqual([])
    await search(page).fill('nothing like this')
    await expect(page.locator('[data-start-none]')).toBeVisible()
    await search(page).fill('label work')
    await offer(page, 'work_item_labeled').click()
    await expect(field(page, 'projectId').locator('[data-trigger-option]')).toHaveCount(TASK_TRIGGER_LIMITS.choices)
    await expect(field(page, 'projectId')).toContainText(en(`${T}moreChoices`))
    await fine()
    await field(page, 'projectId').getByRole('searchbox').fill('Project 987')
    await expect(field(page, 'projectId').locator('[data-trigger-option]')).toHaveCount(1)
    await field(page, 'projectId').getByRole('searchbox').fill('Größe')
    await field(page, 'projectId').locator('[data-trigger-option]').filter({ hasText: 'Größe' }).click()
    await expect(field(page, 'projectId').locator('[data-trigger-chosen]')).toHaveText(LONG)
    for (const word of ['error', LONG]) {
      await field(page, 'labels').getByRole('textbox').fill(word)
      await page.keyboard.press('Enter')
    }
    await fine()
    expect(await small()).toEqual([])
    await page.keyboard.press('Escape')
    await expect(form(page)).toBeHidden()

    has = 'ten'
    await page.reload()
    await expect(page.locator('[data-start-trigger]')).toHaveCount(10, { timeout: 60_000 })
    await expect(page.locator('[data-start-full]')).toContainText('10')
    await expect(page.locator('[data-start-problem]')).toHaveCount(6)
    await fine()
    expect(await small()).toEqual([])
  })
}

test('with the keyboard only: find a start, fill in its form, try it, add it, switch it off', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  const id = await makeTask(page, ws, `Keys ${tag}`, 'Take note.')
  const p = await project(ws, `Keys ${tag}`)
  await openTask(page, ws, id)
  const focused = (selector: string) => page.evaluate((s) => document.activeElement?.matches(s) === true, selector)
  /** Tab until the focus is there. */
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 80 && !(await focused(selector)); i++) await page.keyboard.press('Tab')
    expect(await focused(selector), selector).toBe(true)
  }
  await page.getByRole('heading', { name: en('automations.sectionWhenOpen') }).first().click()
  await tabTo('[data-start-add]')
  await page.keyboard.press('Enter')
  await expect(search(page)).toBeFocused()
  await expect(page.locator('[data-start-offers="ready"]')).toBeVisible()
  // Escape closes the list and leaves the focus where it was
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-start-offers]')).toHaveCount(0)
  await expect(search(page)).toBeFocused()
  await page.keyboard.type('bug report')
  await expect(offer(page, 'bug_reported')).toBeVisible()
  await pressUntilFocused(offer(page, 'bug_reported'), 'ArrowDown', 10)
  await expect(offer(page, 'bug_reported')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(form(page)).toBeVisible()
  await tabTo('[data-trigger-field="projectId"] [data-trigger-option], [data-trigger-field="projectId"] input')
  await pressUntilFocused(field(page, 'projectId').getByRole('button', { name: p.name }), 'ArrowDown', 60)
  await page.keyboard.press('Enter')
  await expect(field(page, 'projectId').locator('[data-trigger-chosen]')).toHaveText(p.name)
  // what was pressed is gone: the focus is at "Change", which opens the list at the one that is chosen
  await expect(field(page, 'projectId').locator('[data-trigger-choose]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(field(page, 'projectId').getByRole('button', { name: p.name, pressed: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo('[data-trigger-try]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-trigger-tried-starts="yes"]')).toBeVisible()
  await tabTo('[data-task-dialog] [type="submit"]')
  await page.keyboard.press('Enter')
  await expect(form(page)).toBeHidden()
  await expect(start(page, 'bug_reported')).toBeVisible()
  // closed: the focus is back at the search
  await expect(search(page)).toBeFocused()
  await tabTo('[data-start="bug_reported"] [data-start-menu]')
  await page.keyboard.press('Enter')
  const off = page.getByRole('menuitem', { name: en(`${T}switchOff`) })
  await pressUntilFocused(off, 'ArrowDown', 6)
  await page.keyboard.press('Enter')
  await expect(start(page, 'bug_reported')).toHaveAttribute('data-start-enabled', 'no')
})
