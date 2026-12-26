/**
 * JSY-2.2 (#1091): what the calls that change a ticket say to Jira Cloud and to Data Center, and what is made of the answers,
 * also of ones that nobody documented.
 */
import { describe, expect, test } from 'bun:test'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../../knowledge/connections/session.ts'
import type { SafeResponse } from '../../../http/safe-fetch.ts'
import { jiraWriter, WRITER_PERMISSIONS } from '../writer.ts'

type Asked = [method: string, path: string, body: unknown]
function jira(kind: 'jira_cloud' | 'jira_datacenter', answer: (path: string, method: string) => [status: number, body?: unknown] | Error) {
  const asked: Asked[] = []
  const session = {
    kind,
    async request(path: string, init?: { method?: string; body?: string; headers?: Record<string, string> }): Promise<SafeResponse> {
      const method = init?.method ?? 'GET'
      asked.push([method, path, init?.body === undefined ? undefined : JSON.parse(init.body)])
      const out = answer(path, method)
      if (out instanceof Error) throw out
      const text = out[1] === undefined ? '' : typeof out[1] === 'string' ? out[1] : JSON.stringify(out[1])
      return { status: out[0], headers: new Headers(), body: new TextEncoder().encode(text), text: () => text, json: () => JSON.parse(text) }
    },
  } as unknown as ConnectionSession
  return { to: jiraWriter(session), asked }
}

describe('a change', () => {
  const change = { title: 'x', purpose: '**b**', priority: '2', dueDate: null, labels: ['a'], assignee: 'who:1' }
  test('Cloud: version 3, the text as a document, an account by its id', async () => {
    const { to, asked } = jira('jira_cloud', () => [204])
    expect(await to.edit('7', change)).toBeNull()
    expect(asked).toEqual([['PUT', '/rest/api/3/issue/7', { fields: { summary: 'x', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b', marks: [{ type: 'strong' }] }] }] }, priority: { id: '2' }, duedate: null, labels: ['a'], assignee: { accountId: 'who:1' } } }]])
  })
  test('Data Center: version 2, the text in its own writing, a person by the name that belongs to the key, asked for once', async () => {
    const { to, asked } = jira('jira_datacenter', (path) => (path.includes('/user') ? [200, { key: 'JIRAUSER1', name: 'mia.m' }] : [204]))
    await to.edit('7', { ...change, assignee: 'JIRAUSER1' })
    await to.edit('8', { assignee: 'JIRAUSER1' })
    await to.edit('9', { assignee: null })
    expect(asked).toEqual([
      ['GET', '/rest/api/2/user?key=JIRAUSER1', undefined],
      ['PUT', '/rest/api/2/issue/7', { fields: { summary: 'x', description: '*b*', priority: { id: '2' }, duedate: null, labels: ['a'], assignee: { name: 'mia.m' } } }],
      ['PUT', '/rest/api/2/issue/8', { fields: { assignee: { name: 'mia.m' } } }],
      ['PUT', '/rest/api/2/issue/9', { fields: { assignee: null } }],
    ])
  })
  test("refused: all of Jira's words in one line, and by field; controls and long ones are cut", async () => {
    const refusal = async (status: number, body: unknown) => jira('jira_cloud', () => [status, body]).to.edit('7', { title: 'x' })
    expect(await refusal(400, { errorMessages: ['Not now.'], errors: { summary: 'Too\nlong.', customfield_1: 'Cause is required.' } })).toEqual({ gone: false, words: 'Not now. Too long. Cause is required.', fields: { title: 'Too long.' } })
    expect(await refusal(404, { errorMessages: ['Issue does not exist'], errors: {} })).toMatchObject({ gone: true, fields: {} })
    expect(await refusal(403, '<html>no</html>')).toEqual({ gone: false, words: '', fields: {} })
    for (const body of [[], null, { errorMessages: 'x', errors: [] }, { errorMessages: [1, null, {}], errors: { summary: 1, __proto__: 'x' } }]) expect(await refusal(422, body)).toEqual({ gone: false, words: '', fields: {} })
    expect((await refusal(400, { errors: { summary: 'x'.repeat(5_000) } }))!.words.length).toBeLessThanOrEqual(255)
    expect(await refusal(400, { errors: { toString: 'Odd', constructor: 'Odder' } })).toEqual({ gone: false, words: 'Odd Odder', fields: {} })
  })
  test('somebody else changes the ticket at the same moment: later again', async () => {
    const caught = await jira('jira_cloud', () => [409, {}]).to.edit('7', { title: 'x' }).catch((err) => err)
    expect(caught).toBeInstanceOf(ConnectionProblem)
    expect(caught.code).toBe('too_many_requests')
  })
})

describe('transitions', () => {
  test('where each leads, the fields it wants, and its resolutions; what cannot be read or used is left out', async () => {
    const field = (name: string, more: object = {}) => ({ name, required: true, ...more })
    const { to, asked } = jira('jira_cloud', () => [200, { transitions: [
      { id: '11', name: 'Start', to: { id: '2', name: 'In Progress' } },
      { id: 21, name: 'Close', to: { id: '3', name: 'Done' }, isAvailable: true, fields: { resolution: field('Resolution', { allowedValues: [{ id: '1', name: 'Done' }, { id: '2' }] }), customfield_1: field('Cause'), customfield_2: field('Team', { hasDefaultValue: true }), customfield_3: field('Note', { required: false }) } },
      { id: '31', to: { id: '4', name: 'Hidden' }, isAvailable: false },
      { id: '41' }, null, 'x', { id: '51', to: { id: '5' } },
    ] }])
    expect(await to.transitions('7')).toEqual([
      { id: '11', to: { id: '2', name: 'In Progress' }, needs: [], resolutions: [], needsResolution: false },
      { id: '21', to: { id: '3', name: 'Done' }, needs: ['Cause'], resolutions: [{ id: '1', name: 'Done' }], needsResolution: true },
    ])
    expect(asked[0]![1]).toBe('/rest/api/3/issue/7/transitions?expand=transitions.fields')
    expect(await jira('jira_cloud', () => [404, {}]).to.transitions('7')).toEqual([])
    await expect(jira('jira_cloud', () => [418, {}]).to.transitions('7')).rejects.toThrow()
  })
  test('#1116: all statuses of the type that the ticket has; none where Jira does not tell', async () => {
    const types = [{ id: '10', name: 'Story', statuses: [{ id: '1', name: 'To Do' }, { id: '4', name: 'In Review' }] }, { id: '11', name: 'Task', statuses: [{ id: '1', name: 'To Do' }, { id: '3', name: 'Done' }, { id: '5' }, null] }]
    const issue = { fields: { project: { id: '10000' }, issuetype: { id: '11' } } }
    const { to, asked } = jira('jira_cloud', (path) => [200, path.includes('/issue/') ? issue : types])
    expect(await to.statuses('7')).toEqual([{ id: '1', name: 'To Do' }, { id: '3', name: 'Done' }])
    expect(asked.map(([, path]) => path)).toEqual(['/rest/api/3/issue/7?fields=project,issuetype', '/rest/api/3/project/10000/statuses'])
    for (const answer of [[404, {}], [200, {}], [200, { fields: { project: null, issuetype: { id: '11' } } }]] as Array<[number, unknown]>) expect(await jira('jira_datacenter', () => answer).to.statuses('7')).toEqual([])
    for (const answer of [[403, {}], [200, {}], [200, [{ id: '10', statuses: [] }]], [200, [{ id: '11' }]]] as Array<[number, unknown]>)
      expect(await jira('jira_datacenter', (path) => (path.includes('/issue/') ? [200, issue] : answer)).to.statuses('7')).toEqual([])
    await expect(jira('jira_cloud', (path) => [200, path.includes('/issue/') ? issue : 'no list']).to.statuses('7')).rejects.toThrow()
  })
  test('moved, with a resolution or without; a comment; the priorities of this ticket', async () => {
    const { to, asked } = jira('jira_datacenter', (path) => (path.endsWith('/editmeta') ? [200, { fields: { priority: { allowedValues: [{ id: '1', name: 'Hoch' }, {}, 3] } } }] : [path.endsWith('/comment') ? 201 : 204]))
    expect([await to.move('7', '21', null), await to.move('7', '21', '1'), await to.comment('7', '**b**'), await to.priorities('7')]).toEqual([null, null, null, [{ id: '1', name: 'Hoch' }]])
    expect(asked.map((a) => a[2])).toEqual([{ transition: { id: '21' } }, { transition: { id: '21' }, fields: { resolution: { id: '1' } } }, { body: '*b*' }, undefined])
    expect(await jira('jira_cloud', () => [200, { fields: {} }]).to.priorities('7')).toEqual([])
  })
})

describe('making a ticket', () => {
  const of = { project: '10', type: '1', title: 'x', purpose: '' }
  test('its id and key, or the refusal; an answer without them is not understood', async () => {
    const { to, asked } = jira('jira_cloud', () => [201, { id: '10001', key: 'SHOP-9', self: 'https://x' }])
    expect(await to.create(of)).toEqual({ id: '10001', key: 'SHOP-9' })
    expect(asked[0]).toEqual(['POST', '/rest/api/3/issue', { fields: { project: { id: '10' }, issuetype: { id: '1' }, summary: 'x' } }])
    expect(await jira('jira_cloud', () => [400, { errors: { summary: 'No.' } }]).to.create(of)).toEqual({ gone: false, words: 'No.', fields: { title: 'No.' } })
    for (const body of [{}, { id: 'x', key: 'SHOP-9' }, { id: '1' }, [], '']) await expect(jira('jira_cloud', () => [201, body]).to.create(of)).rejects.toThrow()
  })
})

describe('what the token may do', () => {
  const may = (names: readonly string[]) => ({ permissions: Object.fromEntries(WRITER_PERMISSIONS.map((p) => [p, { havePermission: names.includes(p) }])) })
  const noScope = new ConnectionProblem('rights_missing', 'x')
  test('Cloud: the scopes first, found by calls that change nothing; then the permissions', async () => {
    const scoped = (scopes: string[], names: readonly string[] = WRITER_PERMISSIONS) => jira('jira_cloud', (path, method) => (method === 'POST' ? (scopes.includes('write') ? [400, {}] : noScope) : scopes.includes('read') ? [200, may(names)] : noScope))
    expect(await scoped(['read', 'write']).to.missing('SHOP')).toEqual([])
    expect(await scoped(['read']).to.missing('SHOP')).toEqual(['write:jira-work'])
    expect(await scoped([]).to.missing('SHOP')).toEqual(['read:jira-work', 'write:jira-work'])
    const some = scoped(['read', 'write'], ['BROWSE_PROJECTS'])
    expect(await some.to.missing('SHOP')).toEqual(WRITER_PERMISSIONS.slice(1))
    expect(some.asked.filter(([m]) => m !== 'GET')).toEqual([['POST', '/rest/api/3/issue', { fields: {} }]])
  })
  test('Data Center: only the permissions; an answer that says nothing is a no; another problem is one', async () => {
    const own = jira('jira_datacenter', () => [200, may(['BROWSE_PROJECTS', 'EDIT_ISSUES'])])
    expect(await own.to.missing('SHOP')).toEqual(WRITER_PERMISSIONS.slice(2))
    expect(own.asked).toHaveLength(1)
    expect(await jira('jira_datacenter', () => [200, []]).to.missing('SHOP')).toEqual([...WRITER_PERMISSIONS])
    await expect(jira('jira_cloud', () => new ConnectionProblem('unreachable', 'away')).to.missing('SHOP')).rejects.toThrow('away')
  })
})
