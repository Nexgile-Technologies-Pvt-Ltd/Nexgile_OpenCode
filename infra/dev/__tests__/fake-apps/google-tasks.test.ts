/** The tasks of the made-up Google Workspace (ACT-9, #2143). What Google says of them is named in `infra/dev/fake-apps/google/tasks.ts`. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
const { asPerson, call } = googleOf(() => apps)
const V1 = 'tasks.googleapis.com/tasks/v1'
let mia = ''
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'tasks')
})
const order = (command: string, input: Record<string, unknown>) => apps.do('google', command, input)
const ask = (method: string, path: string, body?: unknown, access = mia) => call(access, method, `${V1}${path}`, body)
const titles = async (query = '', list = '@default') => ((await ask('GET', `/lists/${list}/tasks${query}`)).body.items ?? []).map((task: any) => task.title)
const make = async (body: Record<string, unknown>, query = '') => (await ask('POST', `/lists/@default/tasks${query}`, body)).body

it('keeps the lists of a person, and nobody else sees them', async () => {
  expect((await ask('GET', '/users/@me/lists')).body).toMatchObject({ kind: 'tasks#taskLists', items: [{ title: 'My Tasks' }] })
  const made = (await ask('POST', '/users/@me/lists', { title: 'Offer' })).body
  expect((await ask('PATCH', `/users/@me/lists/${made.id}`, { title: 'Offer 17' })).body.title).toBe('Offer 17')
  expect((await ask('GET', `/users/@me/lists/${made.id}`)).body.title).toBe('Offer 17')
  const eddie = await asPerson('eddie', 'tasks.readonly')
  expect(await refusal(ask('GET', `/users/@me/lists/${made.id}`, undefined, eddie))).toEqual([404, 'notFound'])
  expect(await refusal(ask('POST', '/users/@me/lists', { title: 'x' }, eddie))).toEqual([403, 'insufficientPermissions'])
  expect(await refusal(ask('POST', '/users/@me/lists', { title: ' ' }))).toEqual([400, 'required'])
  expect((await ask('DELETE', `/users/@me/lists/${made.id}`)).status).toBe(204)
  expect(await refusal(ask('DELETE', '/users/@me/lists/@default'))).toEqual([400, 'invalid'])
})

it('puts a new task first, or behind another one, and keeps only the day of a time', async () => {
  const one = await make({ title: 'One', due: '2027-01-31T23:30:00+02:00', notes: 'Two lines\nof text' })
  expect(one).toMatchObject({ kind: 'tasks#task', due: '2027-01-31T00:00:00.000Z', status: 'needsAction', notes: 'Two lines\nof text', position: '00000000000000000000' })
  await make({ title: 'Two' })
  await make({ title: 'Three' }, `?previous=${one.id}`)
  const below = await make({ title: 'Below' }, `?parent=${one.id}`)
  expect(await titles()).toEqual(['Two', 'One', 'Three', 'Below'])
  expect(below).toMatchObject({ parent: one.id, position: '00000000000000000000' })
  expect(await refusal(ask('POST', `/lists/@default/tasks?parent=${below.id}`, { title: 'x' }))).toEqual([400, 'invalid'])
  expect(await refusal(ask('POST', '/lists/@default/tasks', { title: 'x'.repeat(1025) }))).toEqual([400, 'invalid'])
  expect(await refusal(ask('POST', '/lists/@default/tasks', { title: 'x', due: 'tomorrow' }))).toEqual([400, 'invalid'])
  expect(await refusal(ask('POST', '/lists/@default/tasks', { titel: 'x' }))).toEqual([400, 'invalidArgument'])
  expect(await titles('?dueMin=2027-01-31T00:00:00Z&dueMax=2027-02-01T00:00:00Z')).toEqual(['One'])
  expect((await ask('GET', '/lists/@default/tasks?maxResults=2')).body.nextPageToken).toBeString()
})

it('finishes, opens, changes, moves, deletes and brings back', async () => {
  const [a, b] = [await make({ title: 'A' }), await make({ title: 'B' })]
  const done = (await ask('PATCH', `/lists/@default/tasks/${a.id}`, { status: 'completed' })).body
  expect([done.status, typeof done.completed, done.title]).toEqual(['completed', 'string', 'A'])
  expect(await titles('?showCompleted=false')).toEqual(['B'])
  const open = (await ask('PUT', `/lists/@default/tasks/${a.id}`, { id: a.id, title: 'A2' })).body
  expect([open.status, open.completed, open.title]).toEqual(['needsAction', undefined, 'A2'])
  expect((await ask('POST', `/lists/@default/tasks/${b.id}/move?previous=${a.id}`)).body.position).toBe('00000000000000000001')
  const list = (await ask('POST', '/users/@me/lists', { title: 'Other' })).body.id
  await ask('POST', `/lists/@default/tasks/${b.id}/move?parent=${a.id}`)
  await ask('POST', `/lists/@default/tasks/${a.id}/move?destinationTasklist=${list}`)
  expect([await titles(), await titles('', list)]).toEqual([[], ['A2', 'B']])
  expect((await ask('DELETE', `/lists/${list}/tasks/${a.id}`)).status).toBe(204)
  expect(await titles('', list)).toEqual([])
  expect(await titles('?showDeleted=true', list)).toEqual(['A2', 'B'])
  expect(await refusal(ask('DELETE', `/lists/${list}/tasks/${a.id}`))).toEqual([404, 'notFound'])
  expect((await ask('PATCH', `/lists/${list}/tasks/${a.id}`, { deleted: false })).status).toBe(200)
  expect(await titles('', list)).toEqual(['A2'])
})

it('hides what was finished in the app of Google and what was assigned, until somebody asks for it', async () => {
  await order('task', { title: 'Finished', done: true })
  await order('task', { title: 'From a document', from: 'document' })
  await order('task', { title: 'Plain', due: '2027-01-31' })
  expect(await titles()).toEqual(['Plain'])
  expect(await titles('?showHidden=true&showAssigned=true')).toEqual(['Finished', 'From a document', 'Plain'])
  const assigned = (await ask('GET', '/lists/@default/tasks?showAssigned=true')).body.items.find((task: any) => task.title === 'From a document')
  expect(assigned.assignmentInfo).toMatchObject({ surfaceType: 'DOCUMENT', driveResourceInfo: { driveFileId: 'made-up-document' } })
  expect(await refusal(ask('PATCH', `/lists/@default/tasks/${assigned.id}`, { deleted: true }))).toEqual([400, 'invalid'])
  expect(await refusal(ask('PATCH', `/lists/@default/tasks/${assigned.id}`, { notes: 'x' }))).toEqual([400, 'invalid'])
  expect(await refusal(ask('POST', `/lists/@default/tasks?parent=${assigned.id}`, { title: 'x' }))).toEqual([400, 'invalid'])
  await order('change_task', { task: 'Plain', done: true })
  await ask('POST', '/lists/@default/clear')
  expect(await titles('?showCompleted=true')).toEqual([])
})
