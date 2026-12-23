/** The fake Jira (JSY-1.1, #1087): what a token sees, how a search goes from page to page, and what a change does. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createFakeJira, EPIC_LINK, jiraText } from './fakes/fake-jira.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'

let clock = Date.parse('2026-12-01T10:00:00Z')
const now = () => clock
const cloud = createFakeJira({ now })
const own = createFakeJira({ product: 'datacenter', address: 'https://jira.fabrikam.test/tracker', now })
const jiras = { cloud, own }
let server: SourceServer
beforeAll(async () => {
  server = await serveSources([cloud, own])
  for (const jira of [cloud, own]) {
    const reader = jira.person('Reader', 'reader@fabrikam.test', { timeZone: 'America/New_York' })
    jira.token('reads', { account: reader, ...(jira === cloud ? { scopes: ['read:jira-work', 'read:jira-user'] } : {}) })
    jira.token('works-only', { account: reader, ...(jira === cloud ? { scopes: ['read:jira-work'] } : {}) })
    jira.token('ended', { account: reader, expiresAt: clock - 1, ...(jira === cloud ? { scopes: ['read:jira-work'] } : {}) })
    jira.token('writes', { account: jira.person('Writer', 'writer@fabrikam.test', { editor: true }), ...(jira === cloud ? { scopes: ['read:jira-work', 'write:jira-work'] } : {}) })
  }
})
afterAll(() => server.stop())

async function ask(of: keyof typeof jiras, path: string, body?: object, token = 'reads'): Promise<{ status: number; body: any }> {
  const root = of === 'cloud' ? `https://api.atlassian.com/ex/jira/${cloud.cloudId}/rest/api/3` : `${own.address}/rest/api/2`
  const res = await server.ask(`${root}${path}`, { headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  return { status: res.status, body: await res.json() }
}

describe('who sees what', () => {
  test('a token that is unknown, ended or without the scope; a project that does not let the account in', async () => {
    for (const of of ['cloud', 'own'] as const) {
      const jira = jiras[of]
      jira.project('OPEN', 'Open')
      jira.project('SHUT', 'Shut', { readers: [jira.person('Eddie', 'eddie@fabrikam.test')] })
      expect((await ask(of, '/project/OPEN', undefined, 'nobody')).status).toBe(401)
      expect((await ask(of, '/project/OPEN', undefined, 'ended')).status).toBe(401)
      expect((await ask(of, '/project/SHUT')).status).toBe(404)
      expect((await ask(of, '/project')).body.map((p: any) => p.key)).toEqual(['OPEN'])
      expect((await ask(of, of === 'cloud' ? '/search/jql' : '/search', { jql: 'project = SHUT' })).body.errorMessages).toEqual(["The value 'SHUT' does not exist for the field 'project'."])
    }
    expect(await ask('cloud', '/myself', undefined, 'works-only')).toEqual({ status: 401, body: { code: 401, message: 'Unauthorized; scope does not match' } })
  })

  test('a scoped token does not work at the site, and a ticket is made only by one that may', async () => {
    const res = await server.ask(`${cloud.address}/rest/api/3/myself`, { headers: { authorization: 'Bearer reads' } })
    expect(res.status).toBe(401)
    expect((await ask('cloud', '/issue', { fields: {} })).status).toBe(401)
    expect((await ask('cloud', '/issue', { fields: {} }, 'writes')).status).toBe(400)
    expect((await ask('own', '/mypermissions?projectKey=OPEN')).body.permissions.EDIT_ISSUES.havePermission).toBe(false)
    expect((await ask('own', '/mypermissions?projectKey=OPEN', undefined, 'writes')).body.permissions.EDIT_ISSUES.havePermission).toBe(true)
  })
})

describe('the search', () => {
  test('Cloud: page after page by token, ids 5,000 at a time, and the ways it refuses', async () => {
    const keys = cloud.project('MANY', 'Many').fill({ tickets: 250 })
    const read: string[] = []
    let token: string | undefined
    let pages = 0
    do {
      const { body } = await ask('cloud', '/search/jql', { jql: 'project = MANY ORDER BY id ASC', fields: ['summary'], maxResults: 100, ...(token ? { nextPageToken: token } : {}) })
      read.push(...body.issues.map((i: any) => i.key))
      token = body.nextPageToken
      pages++
      expect(body.isLast).toBe(token === undefined)
    } while (token)
    expect([read, pages]).toEqual([keys, 3])
    const ids = (await ask('cloud', '/search/jql', { jql: 'project = MANY ORDER BY id ASC', maxResults: 5000 })).body
    expect([ids.issues.length, Object.keys(ids.issues[0])]).toEqual([250, ['id']])
    expect((await ask('cloud', '/search/approximate-count', { jql: 'project = MANY' })).body).toEqual({ count: 250 })
    expect((await ask('cloud', '/search/jql', { jql: 'ORDER BY id' })).status).toBe(400)
    expect((await ask('cloud', '/search', { jql: 'project = MANY' })).status).toBe(410)
    const first = (await ask('cloud', '/search/jql', { jql: 'project = MANY ORDER BY id ASC', maxResults: 1 })).body
    cloud.expirePages()
    expect((await ask('cloud', '/search/jql', { jql: 'project = MANY ORDER BY id ASC', maxResults: 1, nextPageToken: first.nextPageToken })).status).toBe(400)
  })

  test('Data Center: by position, up to 10,000 tickets deep', async () => {
    own.project('MANY', 'Many').fill({ tickets: 30 })
    const { body } = await ask('own', '/search', { jql: 'project = MANY ORDER BY id ASC', startAt: 20, maxResults: 20, fields: ['summary'] })
    expect([body.total, body.issues.length, body.issues[0].key]).toEqual([30, 10, 'MANY-21'])
    expect((await ask('own', '/search', { jql: 'project = MANY', startAt: 9_990, maxResults: 20 })).status).toBe(400)
  })

  test('a date is read in the time zone of the account', async () => {
    const project = cloud.project('TIME', 'Time')
    const key = project.addTicket({ title: 'Changed at 10:00 in UTC', at: clock })
    const found = async (at: string) => (await ask('cloud', '/search/jql', { jql: `project = TIME AND updated >= "${at}"`, fields: ['key'] })).body.issues.length
    // 10:00 in UTC is 05:00 in New York in winter
    expect([await found('2026/12/01 05:00'), await found('2026/12/01 05:01'), await found('2026/12/01 10:00')]).toEqual([1, 0, 0])
    clock += 3_600_000
    cloud.change(key, { status: 'Done' })
    expect(await found('2026/12/01 06:00')).toBe(1)
  })
})

describe('tickets', () => {
  test('text, the epic, links and changes, as each product says them', async () => {
    for (const of of ['cloud', 'own'] as const) {
      const jira = jiras[of]
      const project = jira.project('TEXT', 'Text')
      const epic = project.addTicket({ title: 'Shop', type: 'Epic' })
      const story = project.addTicket({ title: 'Refunds', parent: epic, text: jiraText('Within 14 days & no later.') })
      const task = project.addTicket({ title: 'Form', type: 'Sub-task', parent: story })
      jira.link(story, 'Blocks', task)
      jira.change(story, { status: 'Done' })
      const { issues } = (await ask(of, of === 'cloud' ? '/search/jql' : '/search', { jql: 'project = TEXT ORDER BY id ASC', fields: ['*all'], expand: of === 'cloud' ? 'changelog' : ['changelog', 'renderedFields'] })).body
      const [, s, t] = issues
      if (of === 'cloud') expect([s.fields.description.type, s.fields.parent.key, t.fields.parent.key]).toEqual(['doc', epic, story])
      else expect([s.renderedFields.description, s.fields[EPIC_LINK], s.fields.parent, t.fields.parent.key]).toEqual(['<p>Within 14 days &amp; no later.</p>', epic, undefined, story])
      expect(s.fields.issuelinks.map((l: any) => l.outwardIssue.key)).toEqual([task])
      expect(s.changelog.histories.at(-1).items.map((i: any) => [i.field, i.fromString, i.toString])).toEqual([['status', 'To Do', 'Done'], ['resolution', null, 'Done']])
    }
  })

  test('a move gives a new key and keeps the id; a deleted ticket is gone from its links', async () => {
    const from = cloud.project('FROM', 'From')
    cloud.project('INTO', 'Into')
    const [a, b] = [from.addTicket({ title: 'A' }), from.addTicket({ title: 'B' })]
    cloud.link(a, 'Relates', b)
    const { id } = (await ask('cloud', '/search/jql', { jql: `key = ${a}`, fields: ['key'] })).body.issues[0]
    expect(cloud.move(a, 'INTO')).toBe('INTO-1')
    expect((await ask('cloud', '/search/jql', { jql: 'project = INTO', fields: ['summary'] })).body.issues[0]).toMatchObject({ id, key: 'INTO-1' })
    cloud.remove(b)
    expect(cloud.keys('FROM')).toEqual([])
    expect((await ask('cloud', '/search/jql', { jql: `id in (${id})`, fields: ['issuelinks'] })).body.issues[0].fields.issuelinks).toEqual([])
  })
})

describe('what a ticket takes (JSY-2.2, #1091)', () => {
  async function send(of: keyof typeof jiras, method: string, path: string, body: object, token = 'writes'): Promise<{ status: number; body: any; headers: Headers }> {
    const root = of === 'cloud' ? `https://api.atlassian.com/ex/jira/${cloud.cloudId}/rest/api/3` : `${own.address}/rest/api/2`
    const res = await server.ask(`${root}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers }
  }

  test('fields: all of them or none, and what each product refuses', async () => {
    for (const of of ['cloud', 'own'] as const) {
      const jira = jiras[of]
      const key = jira.project('TAKE', 'Take').addTicket({ title: 'A' })
      const text = of === 'cloud' ? jiraText('One').adf : 'One'
      expect((await send(of, 'PUT', `/issue/${key}`, { fields: { summary: 'B', description: text, labels: ['x'], duedate: '2027-01-01' } })).status).toBe(204)
      expect(jira.see(key)).toMatchObject({ title: 'B', text: 'One', labels: ['x'], due: '2027-01-01' })
      const bad = await send(of, 'PUT', `/issue/${key}`, { fields: { summary: 'x'.repeat(256), labels: ['a b'], duedate: 'soon', priority: { name: 'Moon' }, description: of === 'cloud' ? 'One' : jiraText('One').adf } })
      expect([bad.status, Object.keys(bad.body.errors).toSorted()]).toEqual([400, ['description', 'duedate', 'labels', 'priority', 'summary']])
      expect(jira.see(key).title).toBe('B')
      expect((await send(of, 'PUT', `/issue/${key}`, { fields: { assignee: of === 'cloud' ? { name: 'reader' } : { accountId: 'x' } } })).status).toBe(400)
      expect((await send(of, 'PUT', `/issue/${key}`, { fields: { summary: 'C' } }, 'reads')).status).toBe(of === 'cloud' ? 401 : 403)
      expect((await send(of, 'PUT', '/issue/NONE-1', { fields: { summary: 'C' } })).status).toBe(404)
    }
  })

  test('a workflow: only the ways out of a status, the fields they want, and the resolution', async () => {
    cloud.workflow([{ from: 'To Do', to: 'In Progress' }, { from: 'In Progress', to: 'Done', needs: [{ id: 'customfield_10900', name: 'Cause' }], resolution: 'must' }, { to: 'To Do', refuses: 'Not back.' }])
    const key = cloud.project('FLOW', 'Flow').addTicket({ title: 'A' })
    const ways = async () => (await ask('cloud', `/issue/${key}/transitions?expand=transitions.fields`, undefined, 'writes')).body.transitions as Array<{ id: string; to: { name: string }; fields: Record<string, { required: boolean }> }>
    const [start, back] = await ways()
    expect([start!.to.name, back!.to.name]).toEqual(['In Progress', 'To Do'])
    expect((await send('cloud', 'POST', `/issue/${key}/transitions`, { transition: { id: start!.id } })).status).toBe(204)
    expect((await send('cloud', 'POST', `/issue/${key}/transitions`, { transition: { id: start!.id } })).status).toBe(400)
    expect((await send('cloud', 'POST', `/issue/${key}/transitions`, { transition: { id: back!.id } })).body.errorMessages).toEqual(['Not back.'])
    const done = (await ways()).find((t) => t.to.name === 'Done')!
    expect(Object.entries(done.fields).map(([id, f]) => [id, f.required])).toEqual([['customfield_10900', true], ['resolution', true]])
    expect((await send('cloud', 'POST', `/issue/${key}/transitions`, { transition: { id: done.id } })).body.errors).toEqual({ customfield_10900: 'Cause is required.', resolution: 'Resolution is required.' })
    expect((await send('cloud', 'POST', `/issue/${key}/transitions`, { transition: { id: done.id }, fields: { customfield_10900: 'x', resolution: { name: 'Done' } } })).status).toBe(204)
    expect(cloud.see(key)).toMatchObject({ status: 'Done', resolution: 'Done' })
  })

  test('20 changes of one ticket in two seconds, then it says how long to wait', async () => {
    const key = cloud.project('FAST', 'Fast').addTicket({ title: 'A' })
    const answers = await Promise.all(Array.from({ length: 21 }, (_, i) => send('cloud', 'PUT', `/issue/${key}`, { fields: { summary: `A${i}` } })))
    expect(answers.filter((a) => a.status === 204)).toHaveLength(20)
    expect(answers.find((a) => a.status !== 204)!.headers.get('retry-after')).toBe('2')
  })
})
