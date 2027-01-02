/**
 * AUT-2 (#2349) on PostgreSQL: pushes of the four Git hosts, alarms of monitoring tools through their address, and tickets of a tracker as its copy is
 * written start the tasks that wait for them: the filters, once for each thing that happened, nothing from before the trigger was made, what starts
 * nothing, and many at once. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FEEDBACK_ALARM_LIMITS } from '@nexgile/platform-client'
import { example } from '../../../feedback/alarms/__tests__/examples.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { HOUR, MINUTE } from '../../task-starts/__tests__/world.ts'
import { ALARMS_JOB } from '../alarms-queue.ts'
import { taskTriggersEnvOf } from '../env.ts'
import { startTasks, type Hit } from '../event.ts'
import { PUSH_FILES_JOB } from '../push.ts'
import { listenersOf } from '../store.ts'
import { TICKETS_JOB } from '../tickets-queue.ts'
import { triggersWorld, type Project, type TriggersWorld } from './triggers-world.ts'

setDefaultTimeout(60_000)

let t: TriggersWorld
beforeAll(async () => {
  t = await triggersWorld('aut2o')
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const why = async (ws: string, taskId = 't1') => (await t.overview(ws, taskId)).messages.map((m) => m.trigger?.why)
const reasons = async (ws: string, taskId = 't1') => (await t.messages(ws, taskId)).map((m) => [m.number, m.state, m.reason])

describe('pushes', () => {
  for (const provider of ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const satisfies readonly GitEvent['provider'][]) {
    test(`a push at ${provider}: to the default branch, once for each push`, async () => {
      const ws = await t.tasks()
      const repo = await t.repository({ provider })
      const one = await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id })
      expect(one).toMatchObject({ problem: null, source: { name: repo.fullName, project: null, system: provider } })
      const deliveryId = crypto.randomUUID()
      await t.push(repo, 'main', { deliveryId, files: ['src/checkout.ts', 'src/receipt.ts'] })
      await t.push(repo, 'main', { deliveryId, files: ['src/checkout.ts', 'src/receipt.ts'] })
      await t.push(repo, 'feature/x')
      await t.settle()
      expect(t.runs(ws)).toHaveLength(1)
      expect(t.fields(t.runs(ws)[0])).toMatchObject({
        trigger: 'code_push', happened: 'a push to a repository', title: `${repo.fullName}: push to main`, repository: repo.fullName, branch: 'main', commit: 'b'.repeat(40), files: 'src/checkout.ts, src/receipt.ts', host: provider,
        link: expect.stringContaining('b'.repeat(40)),
      })
      expect(await why(ws)).toEqual([[{ filter: 'branches', found: ['main'] }]])
      await t.push(repo, 'main', { after: 'c'.repeat(40) })
      await t.settle()
      expect(t.runs(ws)).toHaveLength(2)
    })
  }
  test('branches that match; a tag, a branch that is gone and those of our own threads start nothing', async () => {
    const ws = await t.tasks()
    const repo = await t.repository()
    await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id, branches: ['release/*', '*'] })
    await t.push(repo, 'release/5')
    await t.push(repo, 'release/5', { change: 'deleted' })
    await t.push(repo, 'nexgile/thread-abc')
    // #2305: of a thread in another workspace, whose project names its branches otherwise
    const other = await t.tasks()
    await t.w.t.admin`insert into runner_watches (org_id, workspace_id, kind, repo, event) values (${t.A}, ${other}, 'own_branch', ${repo.fullName.toLowerCase()}, 'release/ABC-1-voucher'), (${t.A}, ${other}, 'own_branch', ${repo.fullName.toLowerCase()}, 'main')`
    await t.push(repo, 'release/ABC-1-voucher')
    await t.push(repo, 'release/ABC-2-by-a-person')
    await t.push(repo, 'main', { change: 'created' })
    await t.settle()
    expect(t.runs(ws).map((r) => t.fields(r).branch)).toEqual(['release/5', 'release/ABC-2-by-a-person', 'main'])
  })
  test('a program that pushes to a branch again and again is a loop at the eleventh time, people on the main branch are none', async () => {
    const ws = await t.tasks()
    const repo = await t.repository()
    await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id })
    for (let i = 0; i < 12; i++) await t.push(repo, 'main', { sender: 'Bot' })
    for (let i = 0; i < 12; i++) await t.push(repo, 'main', { sender: 'User' })
    await t.settle()
    expect(t.runs(ws)).toHaveLength(22)
    expect(t.must(await t.call(t.P.owner, 'GET', t.path(ws, 't1', '/messages?limit=100'))).messages.filter((m: { reason: string }) => m.reason === 'loop_guard').map((m: { times: number }) => m.times)).toEqual([2])
  })
  test('only the files that a document links: the message names them, or the host is asked', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const repo = await t.repository({ projects: [p] })
    await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id, projectId: p.id, linkedFilesOnly: true })
    await t.push(repo, 'main', { files: ['README.md'] })
    await t.settle()
    expect(t.runs(ws)).toHaveLength(0)
    // the message does not name them all: a job asks the host, which cannot be reached here, and at the last try the task starts without them
    await t.push(repo, 'main', { files: ['README.md'], complete: false })
    expect(await t.queued(PUSH_FILES_JOB)).toBe(1)
    const [job] = (await t.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${PUSH_FILES_JOB} and status = 'queued' returning payload`) as unknown as Array<{ payload: Record<string, unknown> }>
    const run = (attempt: number) =>
      t.registry.get(PUSH_FILES_JOB)!.handler(job!.payload, { jobId: 'x', kind: PUSH_FILES_JOB, orgId: t.A, attempt, maxAttempts: 4, log: t.app.deps.logger, signal: new AbortController().signal, db: t.w.t.db, queue: {} as never, now: () => new Date(t.w.clock.now) })
    await run(4)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
  })
  test('a repository that was taken away from the platform, or suspended, starts nothing and says so', async () => {
    const ws = await t.tasks()
    const repo = await t.repository()
    await t.add(ws, 't1', { type: 'code_push', repositoryId: repo.id })
    await t.w.t.admin`update git_installations set suspended_at = now() where id = ${repo.installation}`
    await t.push(repo, 'main')
    await t.settle()
    expect(t.runs(ws)).toEqual([])
    expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ problem: 'not_connected' }])
  })
})

/** The address for the alarms of a project, as a person of it makes it. */
async function alarmsOf(p: Project): Promise<(body: unknown) => Promise<void>> {
  const made = t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/feedback-alarms`, { madeAt: null }), 201)
  const path = new URL(made.url).pathname
  return async (body) => void t.must(await t.send(path, body as object), 200)
}
const alarm = (name: string, more: Record<string, unknown> = {}) => ({ name, title: `${name} is over its limit`, service: 'checkout', environment: 'production', severity: 'critical', ...more })

describe('alarms', () => {
  test('of a monitoring tool, by its severity, once however often it comes; when it is back it starts again', async () => {
    const p = await t.project()
    const send = await alarmsOf(p)
    const ws = await t.tasks(['t1', 'new', 'low'])
    const one = await t.add(ws, 't1', { type: 'alarm', projectId: p.id, severities: ['Critical'], services: ['checkout'] })
    await t.add(ws, 'new', { type: 'alarm', projectId: p.id, onlyNew: true })
    await t.add(ws, 'low', { type: 'alarm', projectId: p.id, severities: ['warning'] })
    expect(one).toMatchObject({ problem: null, source: { name: expect.any(String) } })
    for (let i = 0; i < 3; i++) await send(alarm('Errors'))
    await t.settle()
    expect([t.runs(ws).length, t.runs(ws, 'new').length, t.runs(ws, 'low').length]).toEqual([1, 1, 0])
    expect(t.fields(t.runs(ws)[0])).toMatchObject({ trigger: 'alarm', title: 'checkout: Errors is over its limit', tool: 'own', severity: 'critical', service: 'checkout', environment: 'production', state: 'firing', feedback: 'FB-1', link: expect.stringContaining('/feedback/FB-1') })
    expect(await why(ws)).toEqual([[{ filter: 'severities', found: ['critical'] }, { filter: 'services', found: ['checkout'] }]])
    t.later(MINUTE)
    await send(alarm('Errors', { state: 'resolved' }))
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
    t.later(MINUTE)
    await send(alarm('Errors'))
    await t.settle()
    expect([t.runs(ws).length, t.runs(ws, 'new').length]).toEqual([2, 1])
    expect(t.fields(t.runs(ws)[1])).toMatchObject({ isBack: 'true' })
  })
  test('the five tools as they send it: the tool, its severity, its words', async () => {
    const p = await t.project()
    const send = await alarmsOf(p)
    const ws = await t.tasks(['all', 'grafana', 'words'])
    await t.add(ws, 'all', { type: 'alarm', projectId: p.id })
    await t.add(ws, 'grafana', { type: 'alarm', projectId: p.id, tools: ['grafana', 'pagerduty'] })
    await t.add(ws, 'words', { type: 'alarm', projectId: p.id, words: ['a word that stands nowhere'] })
    for (const name of ['alertmanager-1-firing', 'grafana-1-firing', 'sentry-1-issue-alert', 'datadog-1-usual-form', 'pagerduty-1-triggered']) await send(example(name))
    await t.settle()
    expect(t.runs(ws, 'all').map((r) => t.fields(r).tool)).toEqual(['alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty'])
    expect(t.runs(ws, 'grafana').map((r) => t.fields(r).tool)).toEqual(['grafana', 'pagerduty'])
    expect(t.runs(ws, 'words')).toEqual([])
  })
  test('a task that waits for new feedback and for alarms starts once', async () => {
    const p = await t.project()
    const send = await alarmsOf(p)
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'feedback_created', projectId: p.id })
    t.later(1_000)
    await t.add(ws, 't1', { type: 'alarm', projectId: p.id })
    await send(alarm('Once'))
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
  })
  test('more at once than get an item of their own: each of them starts the task by its own severity', async () => {
    const p = await t.project()
    const send = await alarmsOf(p)
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'alarm', projectId: p.id, severities: ['critical'] })
    const many = FEEDBACK_ALARM_LIMITS.differentAnHour + 20
    await send({ alarms: Array.from({ length: many }, (_, i) => alarm(`Alarm ${i}`, { severity: i % 2 ? 'critical' : 'low' })) })
    await t.settle()
    const titles = t.runs(ws).map((r) => t.fields(r).title!)
    expect(new Set(titles).size).toBe(titles.length)
    expect(titles.filter((title) => /Alarm \d+ is over/.test(title))).toHaveLength(many / 2)
  })
  test('a trigger that is removed or switched off while an event is on its way to it starts nothing', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const { id } = await t.add(ws, 't1', { type: 'alarm', projectId: p.id })
    const hit = async (key: string): Promise<Hit> => {
      const [listener] = await t.w.t.db.withOrg(t.A, (tx) => listenersOf(tx, [p.id], ['alarm']))
      return { listener: listener!, why: [], event: { key, type: 'alarm', subject: null, title: 'Checkout answers 500', fields: { title: 'Checkout answers 500' }, chainDepth: 0, by: null } }
    }
    const [first, second, third] = [await hit('a'), await hit('b'), await hit('c')]
    expect(await startTasks(taskTriggersEnvOf(t.app.deps), t.A, [first])).toBe(1)
    t.must(await t.call(t.P.owner, 'PATCH', t.path(ws, 't1', `/triggers/${id}`), { version: 1, enabled: false }))
    expect(await startTasks(taskTriggersEnvOf(t.app.deps), t.A, [second])).toBe(0)
    t.must(await t.call(t.P.owner, 'DELETE', t.path(ws, 't1', `/triggers/${id}`)))
    expect(await startTasks(taskTriggersEnvOf(t.app.deps), t.A, [third])).toBe(0)
    expect((await t.messages(ws, 't1')).length).toBe(1)
  })
  test('a role on a part of the project hears nothing of it: neither its documents nor its alarms', async () => {
    const p = await t.project({ editor: 'editor' })
    const ws = await t.tasks()
    await t.own(ws, t.P.none)
    const org = `/api/v1/orgs/${t.A}`
    const feature = t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/documents`, { kind: 'feature', name: 'shipping', title: 'Shipping' }), 201).id as string
    await t.w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${t.A}, ${p.id}, ${t.P.none.userId}, 'editor', now(), now())`
    await t.w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${t.A}, ${p.id}, ${t.P.none.userId}, ${feature})`
    // they do have that part
    expect((await t.w.call(t.P.none, 'GET', `${org}/spec-projects/${p.id}`)).status).toBe(200)
    for (const trigger of [{ type: 'document_edited', projectId: p.id }, { type: 'alarm', projectId: p.id }])
      expect((await t.call(t.P.none, 'POST', t.path(ws, 't1', '/triggers'), { trigger })).status, trigger.type).toBe(400)
    expect(t.must(await t.call(t.P.none, 'GET', t.path(ws, 't1', '/triggers/choices?of=projects'))).choices).toEqual([])
  })
  test('nobody waits: nothing is queued; the address of the project is switched off: the trigger says so', async () => {
    const p = await t.project()
    const send = await alarmsOf(p)
    await send(alarm('Quiet'))
    expect(await t.queued(ALARMS_JOB)).toBe(0)
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'alarm', projectId: p.id })
    await t.w.t.admin`update feedback_alarm_addresses set enabled = false where project_id = ${p.id}`
    expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ problem: 'not_connected' }])
  })
})

describe('tickets', () => {
  test('a label is put on: by its name, however it is written; taken off and put on again it starts again', async () => {
    const p = await t.project()
    const tracker = await t.tracker(p)
    const ws = await t.tasks()
    const one = await t.add(ws, 't1', { type: 'ticket_labeled', trackerId: tracker, labels: ['Error'], types: ['bug'] })
    expect(one).toMatchObject({ problem: null, source: { name: 'Web shop', project: expect.stringContaining(p.key), system: 'jira' } })
    const step = async (number: number, more: Parameters<typeof t.ticket>[2]) => {
      t.later(MINUTE)
      await t.ticket(tracker, number, more)
      await t.settle()
    }
    await step(418, { title: 'Checkout answers 500', labels: ['checkout'], assignee: 'Mia Member' })
    expect(t.runs(ws)).toEqual([])
    await step(418, { title: 'Checkout answers 500', labels: ['checkout', 'error'], assignee: 'Mia Member' })
    expect(t.runs(ws)).toHaveLength(1)
    expect(t.fields(t.runs(ws)[0])).toMatchObject({ trigger: 'ticket_labeled', key: 'SHOP-418', title: 'Checkout answers 500', type: 'Bug', status: 'To Do', labels: 'checkout, error', label: 'error', assignee: 'Mia Member', text: 'Customers cannot pay.', system: 'jira', tracker: 'Web shop', link: 'https://acme.atlassian.example/browse/SHOP-418' })
    expect((await t.overview(ws, 't1')).messages[0]).toMatchObject({ title: 'SHOP-418: Checkout answers 500', trigger: { why: [{ filter: 'labels', found: ['error'] }, { filter: 'types', found: ['Bug'] }] } })
    // something else of it changes: that is no label
    await step(418, { title: 'Checkout answers 500 again', labels: ['checkout', 'error'], assignee: 'Mia Member' })
    expect(t.runs(ws)).toHaveLength(1)
    await step(418, { labels: ['checkout'] })
    await step(418, { labels: ['checkout', 'ERROR'] })
    expect(t.runs(ws)).toHaveLength(2)
    // another type
    await step(419, { type: 'Story', labels: ['error'] })
    expect(t.runs(ws)).toHaveLength(2)
    // new, with the label already on
    await step(420, { labels: ['error'] })
    expect(t.runs(ws)).toHaveLength(3)
  })
  test('it is assigned, to anybody or to one of some people, once for each person', async () => {
    const tracker = await t.tracker(await t.project(), { kind: 'linear' })
    const ws = await t.tasks(['any', 'mia'])
    await t.add(ws, 'any', { type: 'ticket_assigned', trackerId: tracker })
    await t.add(ws, 'mia', { type: 'ticket_assigned', trackerId: tracker, people: ['mia member'] })
    for (const [assignee, assigneeId] of [[null, null], ['Eddie Editor', 'e'], ['Eddie Editor', 'e'], ['Mia Member', 'm'], ['Mia New Name', 'm'], [null, null]] as const) {
      t.later(MINUTE)
      await t.ticket(tracker, 7, { assignee, assigneeId, title: `At ${t.w.clock.now}` })
      await t.settle()
    }
    expect([t.runs(ws, 'any').map((r) => t.fields(r).assignee), t.runs(ws, 'mia').map((r) => t.fields(r).assignee)]).toEqual([['Eddie Editor', 'Mia Member'], ['Mia Member']])
  })
  test('its status changes: to one, from one; a ticket that is new changed none', async () => {
    const tracker = await t.tracker(await t.project())
    const ws = await t.tasks(['to', 'from'])
    await t.add(ws, 'to', { type: 'ticket_status', trackerId: tracker, to: ['in progress'] })
    await t.add(ws, 'from', { type: 'ticket_status', trackerId: tracker, to: ['In Progress'], from: ['Done'] })
    for (const status of ['In Progress', 'Done', 'In Progress']) {
      t.later(MINUTE)
      await t.ticket(tracker, 9, { status })
      await t.settle()
    }
    expect([t.runs(ws, 'to').length, t.runs(ws, 'from').length]).toEqual([1, 1])
    expect(t.fields(t.runs(ws, 'to')[0])).toMatchObject({ status: 'In Progress', statusBefore: 'Done' })
  })
  test('one change that two triggers wait for starts the task once; the tracker is told twice: once too', async () => {
    const tracker = await t.tracker(await t.project())
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'ticket_status', trackerId: tracker, to: ['Done'] })
    t.later(1_000)
    await t.add(ws, 't1', { type: 'ticket_labeled', trackerId: tracker, labels: ['error'] })
    await t.ticket(tracker, 1, {})
    t.later(MINUTE)
    await t.ticket(tracker, 1, { status: 'Done', labels: ['error'] })
    await t.ticket(tracker, 1, { status: 'Done', labels: ['error'] })
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
    await t.w.t.admin`update jobs set status = 'queued', finished_at = null where kind = ${TICKETS_JOB} and org_id = ${t.A}`
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
  })
  test('what was there before the trigger, and old tickets that are read for the first time, are no news', async () => {
    const tracker = await t.tracker(await t.project())
    const ws = await t.tasks()
    await t.ticket(tracker, 1, { labels: ['error'] })
    expect(await t.queued(TICKETS_JOB)).toBe(0)
    t.later(MINUTE)
    await t.add(ws, 't1', { type: 'ticket_labeled', trackerId: tracker, labels: ['error'] })
    t.later(MINUTE)
    const old = new Date(t.w.clock.now - 26 * HOUR)
    await t.ticket(tracker, 2, { labels: ['error'], createdAt: old, changedAt: old })
    // it changed before somebody made the trigger, and is read after
    await t.ticket(tracker, 3, { labels: ['error'], changedAt: new Date(t.w.clock.now - 5 * MINUTE) })
    // old, but it changed now: it had the label for who knows how long
    await t.ticket(tracker, 4, { labels: ['error'], createdAt: old })
    await t.settle()
    expect(await reasons(ws)).toEqual([])
  })
  test('200 tickets that get the label in one look: each of them waits its turn, none is lost', async () => {
    const tracker = await t.tracker(await t.project())
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'ticket_labeled', trackerId: tracker, labels: ['error'] })
    t.later(1_000)
    await t.manyTickets(tracker, Array.from({ length: 200 }, (_, i) => i + 1), { labels: ['error'] })
    expect(await t.queued(TICKETS_JOB)).toBe(2)
    await t.settle()
    expect(new Set(t.runs(ws).map((r) => t.fields(r).key)).size).toBe(200)
  })
  test('the tracker is paused or its project is closed to whoever made the trigger', async () => {
    const p = await t.project({ none: 'viewer' })
    const tracker = await t.tracker(p)
    const ws = await t.tasks()
    await t.own(ws, t.P.none)
    await t.add(ws, 't1', { type: 'ticket_labeled', trackerId: tracker, labels: ['error'] }, t.P.none)
    await t.own(ws, t.P.owner)
    await t.w.t.admin`update tracker_projects set state = 'paused' where id = ${tracker}`
    expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ problem: 'paused' }])
    await t.w.t.admin`update tracker_projects set state = 'active' where id = ${tracker}`
    await t.w.t.admin`delete from spec_project_members where project_id = ${p.id} and user_id = ${t.P.none.userId}`
    t.later(MINUTE)
    await t.ticket(tracker, 5, { labels: ['error'] })
    await t.settle()
    expect(t.runs(ws)).toEqual([])
    expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ problem: 'rights' }])
  })
})
