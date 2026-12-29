/** Planner and To Do of the made-up Microsoft 365 (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/tasks.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { entraId, PEOPLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { notRefused, type Wrong } from './help.ts'

let apps: FakeApps
beforeAll(async () => void (apps = await startFakeApps({ port: 0 })))
afterAll(() => apps.stop())
const { asPerson, asApp, call } = graphOf(() => apps)
let mia = ''
let plan: any
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'Tasks.ReadWrite')
  plan = apps.state('microsoft').plans[0]
})
const get = (path: string, access = mia) => call(access, 'GET', path)
const post = (path: string, body: unknown, access = mia) => call(access, 'POST', path, body)
const patch = (path: string, body: unknown, etag?: string, more: Record<string, string> = {}, access = mia) => call(access, 'PATCH', path, body, { ...(etag === undefined ? {} : { 'if-match': etag }), ...more })
const user = (key: string) => entraId(PEOPLE.find(p => p.key === key)!)
const assigned = (...keys: string[]) => Object.fromEntries(keys.map(key => [user(key), { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: ' !' }]))
const task = async (more: Record<string, unknown> = {}) => (await post('/planner/tasks', { planId: plan.id, title: 'Check the invoices', ...more })).body
const tasks = () => apps.state('microsoft').plans[0].tasks

describe('Planner', () => {
  it('finds a plan by the team and by the person, and its tasks and parts', async () => {
    expect((await get('/me/planner/plans')).body.value).toMatchObject([{ id: plan.id, title: 'Month end', container: { type: 'group', containerId: plan.group } }])
    expect((await get(`/groups/${plan.group}/planner/plans`)).body.value).toHaveLength(1)
    expect((await get(`/planner/plans/${plan.id}`)).body.title).toBe('Month end')
    expect((await get(`/planner/plans/${plan.id}/buckets`)).body.value.map((b: any) => b.name)).toEqual(['To do', 'Doing', 'Done'])
    const made = await post('/planner/tasks', { planId: plan.id, title: 'Check', bucketId: plan.buckets[1].id, dueDateTime: '2027-01-31T12:00:00Z', assignments: assigned('mia', 'eddie') })
    expect(made).toMatchObject({ status: 201, body: { title: 'Check', percentComplete: 0, completedDateTime: null, dueDateTime: '2027-01-31T12:00:00Z', createdBy: { user: { id: user('mia') } }, assignments: { [user('eddie')]: { assignedBy: { user: { id: user('mia') } } } } } })
    expect(tasks()).toMatchObject([{ title: 'Check', bucket: 'Doing', assigned: ['eddie', 'mia'], by: 'mia' }])
    expect((await get('/me/planner/tasks')).body.value.map((t: any) => t.id)).toEqual([made.body.id])
    expect((await get(`/planner/plans/${plan.id}/tasks`)).body.value).toHaveLength(1)
    expect((await get('/me/planner/tasks', await asPerson('olivia', 'Tasks.Read'))).body.value).toHaveLength(0)
  })

  it('changes a task only with the version that the app knows', async () => {
    const made = await task()
    const path = `/planner/tasks/${made.id}`
    const first = made['@odata.etag']
    expect((await patch(path, { percentComplete: 50 })).status).toBe(412)
    expect((await patch(path, { percentComplete: 50 }, 'W/"made-up"')).status).toBe(412)
    expect((await call(mia, 'DELETE', path)).status).toBe(412)
    const done = await patch(path, { percentComplete: 100 }, first)
    expect([done.status, done.text]).toEqual([204, ''])
    expect((await get(path)).body).toMatchObject({ percentComplete: 100, completedBy: { user: { id: user('mia') } }, completedDateTime: expect.any(String) })
    // An older version may change what nobody else changed since, and nothing else
    expect((await patch(path, { title: 'Another name' }, first)).status).toBe(204)
    expect((await patch(path, { percentComplete: 0 }, first)).status).toBe(409)
    expect((await call(mia, 'DELETE', path, undefined, { 'if-match': first })).status).toBe(409)
    const now = (await get(path)).body['@odata.etag']
    expect(await patch(path, { percentComplete: 0 }, now, { prefer: 'return=representation' })).toMatchObject({ status: 200, body: { percentComplete: 0, completedDateTime: null, title: 'Another name' } })
    await apps.do('microsoft', 'task', { id: made.id, title: 'By a person', by: 'adam' })
    expect((await patch(path, { title: 'By the app' }, now)).status).toBe(409)
    expect((await call(mia, 'DELETE', path, undefined, { 'if-match': (await get(path)).body['@odata.etag'] })).status).toBe(204)
    expect((await get(path)).status).toBe(404)
  })

  it('has the text and the points of a task beside it, with a version of their own', async () => {
    const { id } = await task()
    const details = (await get(`/planner/tasks/${id}/details`)).body
    const point = (title: string, isChecked = false) => ({ '@odata.type': 'microsoft.graph.plannerChecklistItem', title, isChecked })
    expect((await patch(`/planner/tasks/${id}/details`, { description: 'All of them', checklist: { a: point('one'), b: point('two', true) } }, details['@odata.etag'])).status).toBe(204)
    expect((await get(`/planner/tasks/${id}`)).body).toMatchObject({ hasDescription: true, checklistItemCount: 2, activeChecklistItemCount: 1 })
    const now = (await get(`/planner/tasks/${id}/details`)).body['@odata.etag']
    const changed = await patch(`/planner/tasks/${id}/details`, { checklist: { a: null, b: { '@odata.type': '#microsoft.graph.plannerChecklistItem', isChecked: false } } }, now, { prefer: 'return=representation' })
    expect(changed.body.checklist).toEqual({ b: { '@odata.type': '#microsoft.graph.plannerChecklistItem', title: 'two', isChecked: false, orderHint: expect.any(String) } })
    // the place of a point is said by the sign of the one before it, and Planner makes signs of its own out of that
    const [behind, next] = [`${changed.body.checklist.b.orderHint} !`, changed.body['@odata.etag']]
    const sorted = await patch(`/planner/tasks/${id}/details`, { checklist: { d: { ...point('four'), orderHint: `${behind} !` }, c: { ...point('three'), orderHint: behind } } }, next, { prefer: 'return=representation' })
    const hints = Object.fromEntries(Object.entries(sorted.body.checklist as Record<string, { orderHint: string }>).map(([key, one]) => [key, one.orderHint]))
    expect(Object.keys(hints).sort((a, b) => hints[a]! < hints[b]! ? -1 : 1)).toEqual(['b', 'c', 'd'])
    expect(Object.values(hints).join()).not.toContain('!')
    expect((await patch(`/planner/tasks/${id}/details`, { checklist: { e: { ...point('five'), orderHint: 'last' } } }, sorted.body['@odata.etag'])).status).toBe(400)
    const latest = sorted.body['@odata.etag']
    expect((await patch(`/planner/tasks/${id}/details`, { checklist: { c: { title: 'without a type' } } }, latest)).status).toBe(400)
    expect(await refusal(patch(`/planner/tasks/${id}/details`, { checklist: Object.fromEntries(Array.from({ length: 21 }, (_x, i) => [`p${i}`, point('x')])) }, latest))).toEqual([403, 'MaximumChecklistItemsOnTask'])
    expect(await refusal(patch(`/planner/tasks/${id}/details`, { references: Object.fromEntries(Array.from({ length: 11 }, (_x, i) => [`https%3A//a${i}%2Etest`, { '@odata.type': 'microsoft.graph.plannerExternalReference', alias: 'x' }])) }, latest))).toEqual([403, 'MaximumReferencesOnTask'])
  })

  it('refuses a task that cannot be, and makes none', async () => {
    const wrong: Record<string, unknown>[] = [{ planId: undefined }, { title: undefined }, { title: '' }, { bucketId: 'made-up' }, { percentComplete: 101 }, { priority: 11 }, { startDateTime: '2027-02-01T00:00:00Z', dueDateTime: '2027-01-01T00:00:00Z' }, { dueDateTime: 'soon' }, { assignments: { [user('mia')]: {} } }, { assignments: { [user('mia')]: { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: '8584' } } }, { assignments: { 'made-up': { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: ' !' } } }, { colour: 'red' }]
    for (const more of wrong) expect((await post('/planner/tasks', { planId: plan.id, title: 'x', ...more })).status).toBe(400)
    expect((await post('/planner/tasks', { planId: 'made-up', title: 'x' })).status).toBe(404)
    await apps.do('microsoft', 'task', { full: true })
    expect(await refusal(post('/planner/tasks', { planId: plan.id, title: 'x' }))).toEqual([403, 'MaximumTasksInProject'])
    expect(tasks()).toEqual([])
  })

  it('opens for the members of the team only, and for an app that may all', async () => {
    const { id } = await task()
    const nora = await asPerson('nora', 'Tasks.ReadWrite')
    expect((await get('/me/planner/plans', nora)).body.value).toEqual([])
    for (const path of [`/planner/plans/${plan.id}`, `/planner/tasks/${id}`, `/groups/${plan.group}/planner/plans`]) expect((await get(path, nora)).status).toBe(403)
    expect((await post('/planner/tasks', { planId: plan.id, title: 'x' }, nora)).status).toBe(403)
    expect((await post('/planner/tasks', { planId: plan.id, title: 'x' }, await asPerson('mia', 'Tasks.Read'))).status).toBe(403)
    const app = await asApp('Tasks.ReadWrite.All')
    expect((await post('/planner/tasks', { planId: plan.id, title: 'by the app' }, app)).body.createdBy.user.id).toBeNull()
    expect((await get('/users/member@acme.test/planner/plans', app)).status).toBe(403)
    expect((await get('/groups/made-up/planner/plans', app)).status).toBe(404)
  })
})

describe('To Do', () => {
  const list = async () => (await get('/me/todo/lists')).body.value[0].id as string

  it('writes a task for the person, changes and deletes it', async () => {
    const id = await list()
    const made = await post(`/me/todo/lists/${id}/tasks`, { title: 'Call Northwind', importance: 'high', dueDateTime: { dateTime: '2027-01-31T12:00:00', timeZone: 'Europe/Berlin' } })
    expect(made).toMatchObject({ status: 201, body: { title: 'Call Northwind', status: 'notStarted', importance: 'high' } })
    const path = `/me/todo/lists/${id}/tasks/${made.body.id}`
    expect((await patch(path, { status: 'completed' })).body).toMatchObject({ status: 'completed', completedDateTime: { timeZone: 'UTC' } })
    expect((await patch(path, { status: 'notStarted' })).body.completedDateTime).toBeUndefined()
    expect((await get(`/me/todo/lists/${id}/tasks?$filter=status ne 'completed'`)).body.value).toHaveLength(1)
    // What a task leads to is asked for beside the task
    const linked = await post(`/me/todo/lists/${id}/tasks`, { title: 'Look at it', linkedResources: [{ applicationName: 'Agents', displayName: 'A run', externalId: 'run-1' }] })
    expect([linked.status, 'linkedResources' in linked.body]).toEqual([201, false])
    expect((await get(`/me/todo/lists/${id}/tasks/${linked.body.id}/linkedResources`)).body.value).toMatchObject([{ applicationName: 'Agents', externalId: 'run-1' }])
    expect((await get(`/me/todo/lists/${id}/tasks/${made.body.id}/linkedResources`)).body.value).toEqual([])
    expect(await refusal(post(`/me/todo/lists/${id}/tasks`, { title: 'x', linkedResources: [{ colour: 'red' }] }))).toEqual([400, 'invalidRequest'])
    expect((await call(mia, 'DELETE', `/me/todo/lists/${id}/tasks/${linked.body.id}`)).status).toBe(204)
    expect((await call(mia, 'DELETE', path)).status).toBe(204)
    expect(await refusal(get(path))).toEqual([404, 'ErrorItemNotFound'])
    const own = await post('/me/todo/lists', { displayName: 'Travel' })
    expect(own).toMatchObject({ status: 201, body: { displayName: 'Travel', wellknownListName: 'none' } })
    await post(`/me/todo/lists/${own.body.id}/tasks`, { title: 'Book' })
    expect(apps.state('microsoft').todo.mia).toMatchObject([{ name: 'Tasks', tasks: [] }, { name: 'Travel', tasks: [{ title: 'Book' }] }])
  })

  it('is the own one: no other person, and an app may read and not write', async () => {
    const id = await list()
    for (const body of [{}, { title: 5 }, { title: 'x', status: 'done' }, { title: 'x', importance: 'urgent' }, { title: 'x', dueDateTime: '2027-01-31' }, { title: 'x', colour: 'red' }]) expect(await refusal(post(`/me/todo/lists/${id}/tasks`, body))).toEqual([400, 'invalidRequest'])
    expect(await refusal(get('/users/admin@acme.test/todo/lists'))).toEqual([403, 'accessDenied'])
    expect((await post(`/me/todo/lists/${id}/tasks`, { title: 'x' }, await asPerson('mia', 'Tasks.Read'))).status).toBe(403)
    const app = await asApp('Tasks.ReadWrite.All')
    expect((await get('/users/member@acme.test/todo/lists', app)).status).toBe(200)
    expect((await post(`/users/member@acme.test/todo/lists/${id}/tasks`, { title: 'x' }, app)).status).toBe(403)
    expect(await refusal(get('/me/todo/lists/made-up/tasks'))).toEqual([404, 'ErrorItemNotFound'])
  })
})

it('says what is wrong in a call', async () => {
  const one = await task({ assignments: assigned('mia', 'eddie') })
  const details = (await get(`/planner/tasks/${one.id}/details`)).body['@odata.etag']
  const row = (what: string, fields: Record<string, unknown>, says: string, status = 400): Wrong => [what, () => patch(`/planner/tasks/${one.id}`, fields, one['@odata.etag']), status, says]
  const beside = (what: string, fields: Record<string, unknown>, says: string): Wrong => [what, () => patch(`/planner/tasks/${one.id}/details`, fields, details), 400, says]
  const all = await asApp('Tasks.ReadWrite.All')
  expect(await notRefused([
    ['a change without the version', () => patch(`/planner/tasks/${one.id}`, { title: 'x' }), 412, 'must be specified'],
    row('people that are a text', { assignments: user('mia') }, 'assignments is a record'),
    row('a person without a kind', { assignments: { [user('mia')]: {} } }, 'An assignment has'),
    row('21 people with the two of before', { assignments: Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`p${i}`, { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: ' !' }])) }, 'MaximumAssigneesInTasks', 403),
    row('another plan', { planId: 'another' }, 'cannot be moved into another plan'),
    beside('a field that is not there', { colour: 'red' }, "The property 'colour' does not exist"),
    beside('a text that is a number', { description: 7 }, 'description is a text'),
    ['a list without a name', () => post('/me/todo/lists', {}), 400, 'displayName is a text'],
    ['a list for a mailbox without a person', () => post('/users/invoices@fabrikam.test/todo/lists', { displayName: 'x' }, all), 404, 'ErrorItemNotFound'],
  ])).toEqual([])
  expect((await get(`/planner/tasks/${one.id}`)).body['@odata.etag']).toBe(one['@odata.etag'])
})
