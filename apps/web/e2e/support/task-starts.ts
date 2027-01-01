/**
 * What the browser tests of a task's page share (AUT-1 `task-starts.e2e.ts`, AUT-2 `task-triggers.e2e.ts`): one real workspace with the scripted model for each
 * file and browser (a worker fixture, as in `tasks.e2e.ts`), in an organisation of its own that has the switch `cloud.task_starts`, and the ways through the
 * page. Each test makes a task of its own.
 */
import { randomBytes } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { ShownTaskTrigger, TaskOverview, TaskTrigger, Workspace } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, type FakeResponder } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { deleteOrg, expect, fakeGithubHelpers, signInAs, startScriptedModel, test as base, type TestOrg } from './fixtures.ts'
import { recordOrg } from './people.ts'
import { platformClient } from './platform.ts'
import { askedBy } from './scripted.ts'
import { en } from './session-checks.ts'
import { stack } from './stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './workspace.ts'

export const TASK_STARTS_FLAG = 'cloud.task_starts'

export interface StartsWorkspace {
  org: TestOrg
  workspace: Workspace
  /** The project's `route` (`projects/project/<slug>`). */
  route: string
  script(respond: FakeResponder): void
  requests(): Array<{ body: unknown }>
  /** Where the scripted model answers. */
  model: Awaited<ReturnType<typeof startScriptedModel>>
}

export const test = base.extend<object, { startsWorkspace: StartsWorkspace }>({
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
      await setFlag(TASK_STARTS_FLAG, '--enabled', 'true', '--allow-org', org.slug)
      const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub: fake.helpers, model })
      await context.close()
      await use({ org, workspace, route, script: (next) => { respond = next }, requests: () => model.requests, model })
    } finally {
      await context.close().catch(() => {})
      await setFlag(TASK_STARTS_FLAG, '--remove-allow-org', org.slug).catch(() => '')
      await deleteWorkspaces(org).catch(() => {})
      await deleteOrg(org).catch((error: unknown) => console.warn(`[task-starts] organisation ${org.slug} not deleted:`, error))
      await fake.dispose()
      await model.close()
    }
  }, { scope: 'worker', timeout: 600_000 }],
})

export const report = (body: unknown, args: Record<string, unknown>) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: args }] })
/** Every thread reports at once that it is done. */
export const doneAtOnce: FakeResponder = (body) =>
  askedBy(body) === 'thread' ? (lastMessageRole(body) === 'user' ? report(body, { outcome: 'finished', summary: 'Looked into it.', did: 'Looked.' }) : { content: 'Reported.' }) : undefined

export const pageOf = (ws: StartsWorkspace, route: string) => `/o/${ws.org.slug}/agents/w/${ws.workspace.id}?route=${encodeURIComponent(route)}`
export const addressPart = (page: Page) => page.locator('[data-task-address]')
export const row = (page: Page, number: number) => page.getByTestId('task-starts').locator(`[data-task-message="${number}"]`)
export const dialogOf = (page: Page, name: string) => page.locator(`[data-task-dialog="${name}"]`)

/** Makes a task of the project with the form, as a person does; resolves with its id on the platform. */
export async function makeTask(page: Page, ws: StartsWorkspace, name: string, prompt: string): Promise<string> {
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
export async function taskId(ws: StartsWorkspace, name: string): Promise<string> {
  let id: string | undefined
  await expect.poll(async () => {
    const { tasks } = await asOwner(ws.org, client => client.call('tasks.list', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id }, query: { limit: 100 } }))
    id = tasks.find(task => task.name === name)?.id
    return id !== undefined
  }, { timeout: 30_000, message: `the platform knows the task ${name}` }).toBe(true)
  return id!
}
export async function openTask(page: Page, ws: StartsWorkspace, id: string): Promise<Locator> {
  await page.goto(pageOf(ws, `automations/scheduled/automation/${id}`))
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await expect(addressPart(page)).toBeVisible({ timeout: 60_000 })
  return page.getByTestId('task-starts')
}
/** Makes the address on the open page; resolves with it. */
export async function makeAddress(page: Page): Promise<string> {
  await addressPart(page).locator('[data-task-address-make]').click()
  const told = addressPart(page).locator('[data-task-told]').first()
  await expect(told).toHaveText(/\/api\/v1\/starts\/nxs_[\w-]{40,}$/)
  return (await told.textContent())!
}
export const addressByApi = (ws: StartsWorkspace, id: string) =>
  asOwner(ws.org, async client => (await client.call('tasks.address.make', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id }, body: { madeAt: null } })).url)
export const overviewOf = (ws: StartsWorkspace, id: string): Promise<TaskOverview> => asOwner(ws.org, client => client.call('tasks.read', { params: { orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id } }))

export async function send(url: string, message: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof message === 'string' ? message : JSON.stringify(message) })
  return { status: res.status, body: await res.json() as Record<string, unknown> }
}
/** The threads that were asked something in which these words are. */
export const askedWith = (ws: StartsWorkspace, words: string) => ws.requests().filter(r => askedBy(r.body) === 'thread' && allMessagesText(r.body).includes(words)).map(r => allMessagesText(r.body))

export const hex = () => randomBytes(3).toString('hex')

/** The list of the starts of a task (AUT-2), `T`: its words. */
export const T = 'cloud.taskStarts.triggers.'
export const when = (page: Page) => page.locator('[data-task-when]')
export const search = (page: Page) => page.locator('[data-start-search]')
export const offer = (page: Page, type: string) => page.locator(`[data-start-offer="${type}"]`)
export const start = (page: Page, type: string) => page.locator(`[data-start="${type}"]`)
export const form = (page: Page) => dialogOf(page, 'trigger')
export const field = (page: Page, name: string) => form(page).locator(`[data-trigger-field="${name}"]`)
export const saveNew = (page: Page) => form(page).getByRole('button', { name: en(`${T}add`), exact: true })
export const placeOf = (ws: StartsWorkspace, id: string) => ({ orgId: ws.org.id, workspaceId: ws.workspace.id, taskId: id })
export const add = (ws: StartsWorkspace, id: string, trigger: TaskTrigger): Promise<ShownTaskTrigger> => asOwner(ws.org, async (client) => (await client.call('tasks.triggers.add', { params: placeOf(ws, id), body: { trigger } })).trigger)
/** Finds a start by words and opens its form. */
export async function find(page: Page, words: string, type: string): Promise<void> {
  await search(page).click()
  await search(page).fill(words)
  await offer(page, type).click()
  await expect(form(page)).toBeVisible()
}
