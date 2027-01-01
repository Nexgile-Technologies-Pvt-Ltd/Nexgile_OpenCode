/** JSY-4 (#1093): the service hooks of a project, against the made-up Azure DevOps, and what a message of them says. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { FakeAzureBoards } from '../../../../test/fakes/fake-azure-boards.ts'
import { createFakeAzureDevOps, type FakeAzureOrganisation } from '../../../../test/fakes/fake-azure-devops.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import { NotAllowed } from '../../webhooks.ts'
import { AZURE_EVENTS, azureWebhooks, holdsSecret, SECRET_HEADER, workItemOf } from '../webhooks.ts'

const azure = createFakeAzureDevOps()
let server: SourceServer
let org: FakeAzureOrganisation
let boards: FakeAzureBoards
let project = ''
let names = 0
const URL_HERE = 'https://app.nexgile.test/api/v1/webhooks/azure-boards/1'

beforeAll(async () => {
  server = await serveSources([azure])
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  org = azure.organisation(`fabrikam-${++names}`)
  boards = org.boards
  project = org.project('Shop').id
  org.project('Else')
  org.user('admin@fabrikam.test', { projects: { Shop: 'contributor', Else: 'contributor' } })
  org.token('token', { person: 'admin@fabrikam.test', scopes: ['vso.project', 'vso.work'] })
  boards.hooksFor('admin@fabrikam.test', true)
})
const session = () => openSession('azure_devops', { address: `https://dev.azure.com/${org.name}`, credential: 'token', places: [] }, { token: 'token' }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } })
const make = () => azureWebhooks.make(session(), { url: URL_HERE, secret: 'made-up-secret', project })

test('one for each kind of event, for this project alone; each brings a message with the secret, and only that of a change has a word of the work item', async () => {
  const ids = await make()
  expect(ids.split(',')).toHaveLength(AZURE_EVENTS.length)
  expect(boards.subscriptions.map((s) => [s.event, s.project, s.url])).toEqual(AZURE_EVENTS.map((event) => [event, project, URL_HERE]))
  boards.add('Else', { title: 'Not ours' })
  const id = boards.add('Shop', { title: 'Very secret title' })
  boards.change(id, { state: 'Active' })
  boards.comment(id, { text: 'Very secret words' })
  boards.remove(id)
  boards.restore(id)
  const messages = boards.messages()
  expect(messages.map((m) => [m.url, (JSON.parse(m.body) as { eventType: string }).eventType, workItemOf(JSON.parse(m.body))])).toEqual(['created', 'updated', 'commented', 'deleted', 'restored'].map((e) => [URL_HERE, `workitem.${e}`, String(id)]))
  expect(messages.every((m) => holdsSecret(m.headers[SECRET_HEADER.toLowerCase()] ?? null, 'made-up-secret') === 'valid')).toBe(true)
  // the message of a change alone has details: only it says who put a tag on (CWK-6)
  const [changes, others] = [messages.filter((m) => m.body.includes('"workitem.updated"')), messages.filter((m) => !m.body.includes('"workitem.updated"'))]
  expect([changes.length, others.length]).toEqual([1, 4])
  expect(JSON.stringify(others)).not.toContain('Very secret')
  expect(JSON.stringify(changes)).not.toContain('Very secret words')
  expect(await azureWebhooks.look(session(), ids, URL_HERE)).toBe('there')
  await azureWebhooks.remove(session(), ids)
  expect(boards.subscriptions).toEqual([])
  // gone already
  await azureWebhooks.remove(session(), ids)
})

test('one that Azure DevOps turned off is made again, one that a person turned off is not, and one that was changed is not ours', async () => {
  const ids = await make()
  boards.subscriptions[1]!.status = 'onProbation'
  expect(await azureWebhooks.look(session(), ids, URL_HERE)).toBe('there')
  boards.subscriptions[1]!.status = 'disabledByUser'
  expect(await azureWebhooks.look(session(), ids, URL_HERE)).toBe('off')
  expect(boards.subscriptions).toHaveLength(5)
  for (const status of ['disabledBySystem', 'disabledByInactiveIdentity'] as const) {
    const again = boards.subscriptions.length === 5 ? ids : await make()
    boards.subscriptions[1]!.status = status
    expect(await azureWebhooks.look(session(), again, URL_HERE)).toBe('gone')
    // the other four would be there twice
    expect(boards.subscriptions).toEqual([])
  }
  const some = await make()
  boards.subscriptions.splice(2, 1)
  expect(await azureWebhooks.look(session(), some, URL_HERE)).toBe('gone')
  expect(await azureWebhooks.look(session(), await make(), 'https://app.nexgile.test/other')).toBe('gone')
})

test('one whose answer got lost goes with the others', async () => {
  for (const skip of [0, 2, AZURE_EVENTS.length - 1]) {
    server.fail({ method: 'POST', path: '/hooks/subscriptions', skip }, { kind: 'cut', afterBytes: 0 })
    await expect(make()).rejects.toMatchObject({ code: 'unreachable' })
    expect([skip, boards.subscriptions]).toEqual([skip, []])
  }
})

test('an account that may not make them; one that fails half way leaves none behind', async () => {
  boards.hooksFor('admin@fabrikam.test', false)
  await expect(make()).rejects.toBeInstanceOf(NotAllowed)
  boards.hooksFor('admin@fabrikam.test', true)
  server.fail({ path: '/hooks/', method: 'POST', skip: 3 }, { kind: 'status', status: 200, body: { hello: 1 } })
  await expect(make()).rejects.toThrow()
  expect(boards.subscriptions).toEqual([])
})

describe('a message', () => {
  test('the header with the secret', () => {
    expect([holdsSecret('made-up-secret', 'made-up-secret'), holdsSecret(' made-up-secret ', 'made-up-secret'), holdsSecret('made-up-secre', 'made-up-secret'), holdsSecret('', 'made-up-secret'), holdsSecret(null, 'made-up-secret')]).toEqual(['valid', 'valid', 'invalid', 'missing', 'missing'])
  })

  test('the work item: also in the form that Azure DevOps documents, where an update has the id of the work item', () => {
    const url = 'https://dev.azure.com/fabrikam-fiber-inc/DefaultCollection/_apis/wit/workItems/5'
    expect(workItemOf({ eventType: 'workitem.updated', resource: { id: 5, rev: 1, url } })).toBe('5')
    expect(workItemOf({ eventType: 'workitem.updated', resource: { id: 2, workItemId: 5, url: `${url}/updates/2` } })).toBe('5')
    expect(workItemOf({ eventType: 'workitem.updated', resource: { id: 2, revision: { id: 5 } } })).toBe('5')
    expect(workItemOf({ eventType: 'workitem.updated', resource: { id: 2, url: `${url}/updates/2` } })).toBe('5')
    expect(workItemOf({ eventType: 'workitem.created', resource: { id: 5 } })).toBe('5')
    expect(workItemOf({ eventType: 'workitem.deleted', resource: { url } })).toBe('5')
    for (const odd of [null, [], 'x', {}, { eventType: 'git.push', resource: { id: 5 } }, { eventType: 'workitem.created' }, { eventType: 'workitem.created', resource: { id: '../x' } }, { eventType: 'workitem.updated', resource: { id: 2 } }]) expect(workItemOf(odd)).toBeNull()
  })
})
