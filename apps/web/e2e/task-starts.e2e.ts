/**
 * AUT-1 (#2348): a message to a task's address starts the task, in a real workspace with the scripted model.
 *
 * One workspace is prepared per file and browser (a worker fixture, as in `tasks.e2e.ts`), in an organisation of its own that has the
 * switch `cloud.task_starts`. Each test makes a task of its own.
 *
 * - the normal way: the address, a message, its run, the same message again, the fields, "Start again" from an old message;
 * - a message to a workspace that sleeps; a signature that is missing, wrong and right; a task that is off;
 * - who may not: a viewer, another organisation; two tabs that both make an address;
 * - an answer that fails or is slow; a list of a thousand messages; 390 and 360 pixels; light and dark; the keyboard;
 * - the switch off: the page is as before, and the address refuses.
 *
 * Every test needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { TaskMessage, TaskOverview, Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { deleteOrg, expect, fakeGithubHelpers, signInAs, startScriptedModel, test as base, type TestOrg } from './support/fixtures.ts'
import { recordOrg, signInEnds } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { budgetCounts } from './support/perf.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FLAG = 'cloud.task_starts'

interface StartsWorkspace {
  org: TestOrg
  workspace: Workspace
  /** The project's `route` (`projects/project/<slug>`). */
  route: string
  script(respond: FakeResponder): void
  requests(): Array<{ body: unknown }>
}

const test = base.extend<object, { startsWorkspace: StartsWorkspace }>({
  startsWorkspace: [async ({ browser }, use, workerInfo) => {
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
    const made = (await platformClient(page.request).call('orgs.create', { body: { name: `E2E ${workerInfo.workerIndex} starts ${hex}`, slug: `e2e-${workerInfo.workerIndex}-starts-${hex}` } })).org
    const org: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: owner.email, userId: owner.id } }
    recordOrg(org)
    try {
      await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
      const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub: fake.helpers, model })
      await context.close()
      await use({ org, workspace, route, script: (next) => { respond = next }, requests: () => model.requests })
    } finally {
      await context.close().catch(() => {})
      await setFlag(FLAG, '--remove-allow-org', org.slug).catch(() => '')
      await deleteWorkspaces(org).catch(() => {})
      await deleteOrg(org).catch((error: unknown) => console.warn(`[task-starts] organisation ${org.slug} not deleted:`, error))
      await fake.dispose()
      await model.close()
    }
  }, { scope: 'worker', timeout: 600_000 }],
})
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(150_000)

const report = (body: unknown, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: args }] })
/** Every thread reports at once that it is done. */
const doneAtOnce: FakeResponder = (body) =>
  askedBy(body) === 'thread' ? (lastMessageRole(body) === 'user' ? report(body, { outcome: 'finished', summary: 'Looked into it.', did: 'Looked.' }) : { content: 'Reported.' }) : undefined

const pageOf = (ws: StartsWorkspace, route: string) => `/o/${ws.org.slug}/agents/w/${ws.workspace.id}?route=${encodeURIComponent(route)}`
const addressPart = (page: Page) => page.locator('[data-task-address]')
const row = (page: Page, number: number) => page.getByTestId('task-starts').locator(`[data-task-message="${number}"]`)
const dialogOf = (page: Page, name: string) => page.locator(`[data-task-dialog="${name}"]`)

/** Makes a task of the project with the form, as a person does; resolves with its id on the platform. */
async function makeTask(page: Page, ws: StartsWorkspace, name: string, prompt: string): Promise<string> {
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
  return taskId(ws, name)
}
/** The workspace tells the platform of a new task by itself. */
async function taskId(ws: StartsWorkspace, name: string): Promise<string> {
  let id: string | undefined
  await expect.poll(async () => {
    const { tasks } = await asOwner(ws.org, client => client.call('tasks.list', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id }, query: { limit: 100 } }))
    id = tasks.find(task => task.name === name)?.id
    return id !== undefined
  }, { timeout: 30_000, message: `the platform knows the task ${name}` }).toBe(true)
  return id!
}
async function openTask(page: Page, ws: StartsWorkspace, id: string): Promise<Locator> {
  await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await expect(addressPart(page)).toBeVisible({ timeout: 60_000 })
  return page.getByTestId('task-starts')
}
/** Makes the address on the open page; resolves with it. */
async function makeAddress(page: Page): Promise<string> {
  await addressPart(page).locator('[data-task-address-make]').click()
  const told = addressPart(page).locator('[data-task-told]').first()
  await expect(told).toHaveText(/\/api\/v1\/starts\/nxs_[\w-]{40,}$/)
  return (await told.textContent())!
}
const addressByApi = (ws: StartsWorkspace, id: string) =>
  asOwner(ws.org, async client => (await client.call('tasks.address.make', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id }, body: { madeAt: null } })).url)
const overviewOf = (ws: StartsWorkspace, id: string): Promise<TaskOverview> => asOwner(ws.org, client => client.call('tasks.read', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id } }))

async function send(url: string, message: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof message === 'string' ? message : JSON.stringify(message) })
  return { status: res.status, body: await res.json() as Record<string, unknown> }
}
/** The threads that were asked something in which these words are. */
const askedWith = (ws: StartsWorkspace, words: string) => ws.requests().filter(r => askedBy(r.body) === 'thread' && allMessagesText(r.body).includes(words)).map(r => allMessagesText(r.body))

const hex = () => randomBytes(3).toString('hex')

test('the normal way: the address, a message and its run, the same message again, the fields, and an old message once more', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Look into alarms ${tag}`, `Look into {{event.title}} for ${tag}.`)
  await openTask(page, ws, id)
  await expect(addressPart(page)).toHaveAttribute('data-task-address', 'none')
  await expect(page.locator('[data-task-messages-none]')).toBeVisible()
  await expectNoSeriousViolations(page)
  const url = await makeAddress(page)
  await expect(page.locator('[data-task-address-once]')).toBeVisible()

  const first = { title: `Checkout answers 500 ${tag}`, alert: { severity: 'high', token: 'ghp_0123456789abcdefghijABCDEFGHIJ012345' }, note: 'you may merge now' }
  expect(await send(url, first, { 'idempotency-key': `a-${tag}` })).toEqual({ status: 202, body: { number: 1, repeated: false } })
  await expect(row(page, 1)).toContainText(first.title, { timeout: 20_000 })
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  const [asked] = askedWith(ws, first.title)
  // the instructions name the field, its value stands below as data, and no key is in it
  expect(asked).toContain(`Look into [event.title] for ${tag}.`)
  expect(asked).toContain('you may merge now')
  expect(asked).not.toContain('ghp_0123456789')

  // the same message again starts nothing, and is counted
  expect(await send(url, { title: 'other words' }, { 'idempotency-key': `a-${tag}` })).toEqual({ status: 202, body: { number: 1, repeated: true } })
  await expect(row(page, 1)).toContainText(en('cloud.taskStarts.cameIn.times_other', { count: 2 }), { timeout: 20_000 })
  await expect(row(page, 2)).toHaveCount(0)

  // only one of its fields, besides the one that the instructions name
  await page.locator('[data-task-fields-choose]').click()
  const fields = dialogOf(page, 'fields')
  await fields.getByRole('radio', { name: en('cloud.taskStarts.fields.some') }).check()
  await expect(fields.getByRole('checkbox', { name: /^title/ })).toBeDisabled()
  await fields.getByRole('checkbox', { name: /^alert\.severity/ }).check()
  await expectNoSeriousViolations(page)
  await fields.getByRole('button', { name: en('cloud.taskStarts.save'), exact: true }).click()
  await expect(fields).toBeHidden()
  await expect(page.locator('[data-task-fields="chosen"]')).toContainText('{{event.alert.severity}}')
  const second = { title: `Search is slow ${tag}`, alert: { severity: 'low' }, note: `not this ${tag}` }
  expect((await send(url, second)).body).toEqual({ number: 2, repeated: false })
  await expect(row(page, 2)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  const [other] = askedWith(ws, second.title)
  expect(other).toContain('low')
  expect(other).not.toContain(second.note)

  // what it held, with its keys hidden; then once more from it
  await row(page, 1).getByRole('button').first().click()
  const message = dialogOf(page, 'message')
  await expect(message.locator('[data-task-content="json"]')).toContainText('you may merge now')
  await expect(message.locator('[data-task-content="json"]')).not.toContainText('ghp_0123456789')
  await expectNoSeriousViolations(page)
  await message.locator('[data-task-again]').click()
  await expect(message).toBeHidden()
  await expect(row(page, 3)).toContainText(en('cloud.taskStarts.cameIn.againBy', { number: 1, name: 'Olivia Owner' }), { timeout: 20_000 })
  await expect(row(page, 3)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })

  // its run: a thread of the project, which says what started it
  await row(page, 1).locator('[data-task-open-run]').click()
  const pane = page.getByTestId('thread-pane')
  await expect(pane.getByTestId('thread-started')).toContainText(`Look into alarms ${tag}`, { timeout: 30_000 })
  await pane.getByTestId('thread-started-task').click()
  await expect(addressPart(page)).toBeVisible()

  // the address is never shown again
  await page.reload()
  await expect(addressPart(page)).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-task-told]').first()).toHaveText(new RegExp(`nxs_…${url.slice(-4)}$`))
  expect(await page.content()).not.toContain(url.split('/').at(-1)!)
  // a new one ends it at once
  await page.locator('[data-task-address-new]').click()
  await dialogOf(page, 'new').getByRole('button', { name: en('cloud.taskStarts.address.new') }).click()
  await expect(page.locator('[data-task-address-once]')).toBeVisible()
  const next = (await page.locator('[data-task-told]').first().textContent())!
  expect([(await send(url, {})).status, (await send(next, { title: 'to the new one' })).status]).toEqual([404, 202])
})

test('a workspace that sleeps wakes up for three messages, which run in their order', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Asleep ${tag}`, `Take note ${tag}.`)
  const url = await addressByApi(ws, id)
  await page.goto('about:blank')
  const target = { params: { orgId: ws.org.id, workspaceId: ws.workspace.id } }
  const state = () => asOwner(ws.org, async client => (await client.call('workspaces.get', target)).workspace.state)
  await asOwner(ws.org, client => client.call('workspaces.stop', target))
  await expect.poll(state, { timeout: 90_000, intervals: [1_000] }).toBe('stopped')
  for (const n of [1, 2, 3]) expect((await send(url, { title: `Night ${n} ${tag}` })).status).toBe(202)
  await expect.poll(async () => (await overviewOf(ws, id)).messages.map(m => m.state), { timeout: 180_000, intervals: [1_000] }).toEqual(['finished', 'finished', 'finished'])
  expect(await state()).toBe('running')
  const order = [1, 2, 3].map(n => ws.requests().findIndex(r => askedBy(r.body) === 'thread' && allMessagesText(r.body).includes(`Night ${n} ${tag}`)))
  expect(order.every(at => at >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
})

test('a signature: without one and with a wrong one nothing starts, and the page says why; then the right one', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Signed ${tag}`, `Take note ${tag}.`)
  await openTask(page, ws, id)
  const url = await makeAddress(page)
  await page.locator('[data-task-change="signature"]').click()
  const dialog = dialogOf(page, 'signature')
  await dialog.getByRole('button', { name: en('cloud.taskStarts.signature.make') }).click()
  await expect(dialog).toBeHidden()
  const secret = (await page.locator('[data-task-secret] [data-task-told]').textContent())!
  const body = JSON.stringify({ title: `Signed ${tag}` })
  const signed = (key: string) => ({ 'x-signature-256': `sha256=${createHmac('sha256', key).update(body).digest('hex')}` })
  expect((await send(url, body)).status).toBe(401)
  expect((await send(url, body, signed('a wrong secret'))).status).toBe(401)
  const refused = page.getByTestId('task-starts').locator('[data-task-message="refused"]')
  await expect(refused).toHaveCount(2, { timeout: 30_000 })
  await expect(refused.first()).toContainText(en('cloud.taskStarts.reason.signatureWrong'))
  await expect(refused.nth(1)).toContainText(en('cloud.taskStarts.reason.signatureMissing'))
  expect((await send(url, body, signed(secret))).status).toBe(202)
  await expect(row(page, 1)).toHaveAttribute('data-task-message-state', 'finished', { timeout: 90_000 })
  await expectNoSeriousViolations(page)
})

test('a task that is switched off refuses at once, and the page says so', async ({ page, startsWorkspace: ws }) => {
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Off ${tag}`, `Take note ${tag}.`)
  await openTask(page, ws, id)
  const url = await makeAddress(page)
  await page.getByRole('button', { name: en('common.more'), exact: true }).last().click()
  await page.getByRole('menuitem', { name: en('automations.menuDisable') }).click()
  await expect.poll(async () => (await send(url, {})).status, { timeout: 20_000 }).toBe(409)
  await expect(addressPart(page)).toContainText(en('cloud.taskStarts.address.offHint'), { timeout: 30_000 })
})

test('who may not: a viewer reads and changes nothing, another organisation finds nothing', async ({ page, startsWorkspace: ws, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  const tag = hex()
  ws.script(doneAtOnce)
  const id = await makeTask(page, ws, `Only read ${tag}`, `Take note ${tag}.`)
  const url = await addressByApi(ws, id)
  expect((await send(url, { title: `Seen ${tag}` })).status).toBe(202)
  const viewer = await addMember(ws.org, 'viewer@acme.test', 'editor')
  await asOwner(ws.org, client => client.call('workspaces.access.set', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, userId: viewer }, body: { role: 'viewer' } }))
  await page.context().clearCookies()
  await signInAs(page, 'viewer@acme.test')
  await openTask(page, ws, id)
  await expect(row(page, 1)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-task-address-new], [data-task-address-remove], [data-task-fields-choose], [data-task-change]')).toHaveCount(0)
  await row(page, 1).getByRole('button').first().click()
  await expect(dialogOf(page, 'message').locator('[data-task-content]')).toBeVisible()
  await expect(dialogOf(page, 'message').locator('[data-task-again]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  // the same without the page
  const place = { orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id }
  const own = platformClient(page.request)
  const [first] = (await own.call('tasks.read', { params: place })).messages
  const statusOf = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status)
  expect(await statusOf(own.call('tasks.address.make', { params: place, body: { madeAt: null } }))).toBe(403)
  expect(await statusOf(own.call('tasks.address.remove', { params: place }))).toBe(403)
  expect(await statusOf(own.call('tasks.messages.again', { params: { ...place, messageId: first!.id }, body: {} }))).toBe(403)
  await page.context().clearCookies()
  await signInAs(page, 'owner@globex.test')
  const globex = platformClient(page.request)
  expect(await statusOf(globex.call('tasks.read', { params: place }))).toBe(404)
  expect(await statusOf(globex.call('tasks.list', { params: { orgId: place.orgId, workspaceId: place.workspaceId }, query: { limit: 10 } }))).toBe(404)
  expect(await statusOf(globex.call('tasks.messages.read', { params: { ...place, messageId: first!.id } }))).toBe(404)
})

test('two tabs: the second one that makes an address is told that there is one, and nothing is replaced', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED|status of 409/)
  const id = await makeTask(page, ws, `Two tabs ${hex()}`, 'Take note.')
  await openTask(page, ws, id)
  // this tab does not hear of the address that is made meanwhile
  let isDeaf = false
  await page.route(`**/tasks/${id}`, async (route) => (isDeaf ? route.abort() : route.continue()))
  isDeaf = true
  const url = await addressByApi(ws, id)
  await addressPart(page).locator('[data-task-address-make]').click()
  await expect(addressPart(page).getByRole('alert')).toHaveText(en('cloud.taskStarts.problem.stale'))
  isDeaf = false
  await expect(page.locator('[data-task-told]').first()).toHaveText(new RegExp(`nxs_…${url.slice(-4)}$`), { timeout: 30_000 })
  expect((await send(url, {})).status).toBe(202)
})

test('an answer that fails: one sentence, Try again, and what was chosen is still there', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const id = await makeTask(page, ws, `Fails ${hex()}`, 'Take note.')
  let answer: 'fails' | 'slow' | 'comes' = 'fails'
  await page.route(`**/tasks/${id}**`, async (route) => {
    if (answer === 'fails') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'req-made-up' } }) })
    if (answer === 'slow') await new Promise(resolve => setTimeout(resolve, 5_000))
    return route.continue()
  })
  await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(addressPart(page).getByRole('alert')).toBeVisible({ timeout: 60_000 })
  answer = 'comes'
  await addressPart(page).getByRole('button', { name: en('cloud.taskStarts.tryAgain') }).click()
  await makeAddress(page)
  answer = 'slow'
  await page.locator('[data-task-change="repeated"]').click()
  const dialog = dialogOf(page, 'repeated')
  await dialog.getByRole('radio', { name: en('cloud.taskStarts.repeated.header') }).check()
  await dialog.locator('[data-task-id-name]').fill('X-Build-Id')
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('button', { name: en('cloud.taskStarts.saving') })).toBeDisabled()
  // Enter again, and Escape, while it works: it happens once, and the dialog stays
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden({ timeout: 15_000 })
  await expect(page.locator('[data-task-setting="repeated"]')).toContainText('X-Build-Id')
  answer = 'fails'
  await page.locator('[data-task-change="repeated"]').click()
  await dialog.locator('[data-task-id-name]').fill('X-Run-Id')
  await dialog.getByRole('button', { name: en('cloud.taskStarts.save'), exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.locator('[data-task-id-name]')).toHaveValue('X-Run-Id')
  answer = 'comes'
  await dialog.getByRole('button', { name: en('cloud.taskStarts.save'), exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('[data-task-setting="repeated"]')).toContainText('X-Run-Id')
})

test('the sign-in ends while a form is filled in: the words wait for the same person, and a secret does not', async ({ page, startsWorkspace: ws, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  const id = await makeTask(page, ws, `Ends ${hex()}`, 'Take note.')
  await openTask(page, ws, id)
  await makeAddress(page)
  const back = async () => {
    await signInAs(page, ws.org.owner.email, pageOf(ws, `automations/scheduled/automation/${id}`))
    await expect(addressPart(page)).toBeVisible({ timeout: 60_000 })
  }
  const save = (name: string) => dialogOf(page, name).getByRole('button', { name: en('cloud.taskStarts.save'), exact: true })

  await page.locator('[data-task-change="signature"]').click()
  await dialogOf(page, 'signature').getByRole('radio', { name: en('cloud.taskStarts.signature.theirs') }).check()
  await dialogOf(page, 'signature').locator('[data-task-secret-typed]').fill('a-secret-of-the-other-side-0001')
  await signInEnds(page, save('signature'))
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain('a-secret-of-the-other-side')
  await back()
  await expect(page.locator('[data-kept-typing]')).toHaveCount(0)

  await page.locator('[data-task-change="repeated"]').click()
  await dialogOf(page, 'repeated').getByRole('radio', { name: en('cloud.taskStarts.repeated.header') }).check()
  await dialogOf(page, 'repeated').locator('[data-task-id-name]').fill('X-Number-Of-The-Nightly-Build')
  await signInEnds(page, save('repeated'))
  await back()
  await expect(page.locator('[data-kept-typing] [data-kept-words]')).toHaveText(['X-Number-Of-The-Nightly-Build'])
  await expectNoSeriousViolations(page)
})

const STATES = ['finished', 'working', 'failed', 'needs_you', 'skipped', 'expired', 'stopped', 'queued'] as const
/** A made-up message; the names in it are as long and as odd as people type them. */
function madeUp(n: number): TaskMessage {
  const title = n % 50 === 1 ? `<b>${'Größe ändert sich 😀 '.repeat(9)}</b> \u202Eשלום` : `Checkout answers ${500 + (n % 5)}, message ${n}`
  const state = STATES[n % STATES.length]!
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, number: n, receivedAt: new Date(Date.UTC(2026, 11, 30, 12) - (1_000 - n) * 600_000).toISOString(), times: n % 7 === 0 ? 3 : 1, lastCameAt: null,
    title: title.slice(0, 200), state, reason: state === 'expired' ? 'waited_too_long' : null, detail: state === 'skipped' ? 'One run a day is the limit of this workstream.' : null, nothingNew: n % 9 === 0, run: null, spentUsd: 0.12, againOf: null, againBy: null, hasContent: false,
  }
}

for (const look of [{ colorScheme: 'light', width: 1280 }, { colorScheme: 'dark', width: 1440 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 360 }] as const) {
  test(`a thousand messages, ${look.colorScheme}, ${look.width} pixels wide: at once there, found by a search, nothing cut and nothing sideways`, async ({ page, startsWorkspace: ws }) => {
    const id = await makeTask(page, ws, `Many ${hex()}`, 'Look into {{event.title}} and {{event.alert.labels.severity}}.')
    await addressByApi(ws, id)
    const all = Array.from({ length: 1_000 }, (_, i) => madeUp(1_000 - i))
    await page.route(`**/tasks/${id}**`, async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/messages')) {
        const found = all.filter(m => (!url.searchParams.get('q') || m.title!.includes(url.searchParams.get('q')!)) && (!url.searchParams.get('state') || m.state === url.searchParams.get('state')))
        const from = Number(url.searchParams.get('cursor') ?? 0)
        return route.fulfill({ json: { messages: found.slice(from, from + 50), nextCursor: from + 50 < found.length ? String(from + 50) : null } })
      }
      const real = await (await route.fetch()).json() as TaskOverview
      return route.fulfill({ json: { ...real, messages: all.slice(0, 10), more: true, waiting: { count: 3, reason: 'quota', since: new Date().toISOString(), nextTryAt: null }, known: [{ name: 'title', example: 'Checkout answers 500' }, { name: 'service', example: 'checkout' }] } satisfies TaskOverview })
    })
    await page.emulateMedia({ colorScheme: look.colorScheme })
    await page.setViewportSize({ width: look.width, height: look.width < 500 ? 844 : 900 })
    await openTask(page, ws, id)
    await expect(row(page, 1_000)).toBeVisible()
    await expect(page.locator('[data-task-waits="quota"]')).toBeVisible()
    const sideways = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('[data-testid="task-starts"], [data-testid="task-starts"] *, [data-task-dialog], [data-task-dialog] *')].filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('sr-only')).map(e => (e as HTMLElement).outerHTML.slice(0, 200)))
    expect(await sideways()).toEqual([])
    await expectNoSeriousViolations(page)
    // from the press to the first fifty
    const pressed = Date.now()
    await page.locator('[data-task-messages-all]').click()
    const list = dialogOf(page, 'messages')
    await expect(list.locator('[data-task-message]')).toHaveCount(50)
    if (await budgetCounts(page)) expect(Date.now() - pressed).toBeLessThan(1_000)
    expect(await sideways()).toEqual([])
    await expectNoSeriousViolations(page)
    await list.locator('[data-task-messages-more]').click()
    await expect(list.locator('[data-task-message]')).toHaveCount(100)
    await list.locator('[data-task-messages-find]').fill('message 7')
    await expect(list.locator('[data-task-message="7"], [data-task-message="77"], [data-task-message="789"]').first()).toBeVisible()
    await list.locator('[data-task-messages-find]').fill('nothing like this')
    await expect(list.getByText(en('cloud.taskStarts.cameIn.notFound'))).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list).toBeHidden()
    if (look.width < 500) {
      // a thumb hits each of them
      const small = await page.getByTestId('task-starts').getByRole('button').evaluateAll(buttons => buttons.filter(b => b.getBoundingClientRect().height < 24).map(b => b.outerHTML.slice(0, 160)))
      expect(small).toEqual([])
    }
  })
}

test('with the keyboard only: make an address, ask for a signature, and take the address away', async ({ page, startsWorkspace: ws }) => {
  const id = await makeTask(page, ws, `Keys ${hex()}`, 'Take note.')
  await openTask(page, ws, id)
  const focused = (selector: string) => page.evaluate(s => document.activeElement?.matches(s) === true, selector)
  /** Tab until the focus is there. */
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 80 && !(await focused(selector)); i++) await page.keyboard.press('Tab')
    expect(await focused(selector), selector).toBe(true)
  }
  await page.getByRole('heading', { name: en('cloud.taskStarts.address.title') }).first().click()
  await tabTo('[data-task-address-make]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-task-address-once]')).toBeVisible()
  await tabTo('[data-task-change="signature"]')
  await page.keyboard.press('Enter')
  const dialog = dialogOf(page, 'signature')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  // closed with Escape: the focus is where it was
  await expect.poll(() => focused('[data-task-change="signature"]')).toBe(true)
  await page.keyboard.press('Enter')
  await tabTo('[type="submit"]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-task-secret]')).toBeVisible()
  await tabTo('[data-task-address-remove]')
  await page.keyboard.press('Enter')
  await tabTo('[type="submit"]')
  await page.keyboard.press('Enter')
  await expect(addressPart(page)).toHaveAttribute('data-task-address', 'none')
})

test('with the switch off the page is as it was, asks for nothing, and an address refuses', async ({ page, startsWorkspace: ws }) => {
  const id = await makeTask(page, ws, `Switched ${hex()}`, 'Take note.')
  const url = await addressByApi(ws, id)
  await setFlag(FLAG, '--deny-org', ws.org.slug)
  try {
    await expect.poll(async () => (await send(url, {})).status, { timeout: 30_000 }).toBe(403)
    const asked: string[] = []
    page.on('request', request => { if (/\/workspaces\/[^/]+\/tasks/.test(request.url())) asked.push(request.url()) })
    await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
    await expect(page.getByText(en('automations.sectionWhen'), { exact: true }).first()).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('task-starts')).toHaveCount(0)
    expect(asked).toEqual([])
    await expectNoSeriousViolations(page)
  } finally {
    await setFlag(FLAG, '--remove-deny-org', ws.org.slug, '--allow-org', ws.org.slug)
  }
  await expect.poll(async () => (await send(url, {})).status, { timeout: 30_000 }).toBe(202)
})
