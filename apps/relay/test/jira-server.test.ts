/** What the relay asks a Jira of the network, with a made-up one: only of projects its file lists, with its own tokens, and what the answer may say. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { JiraConfig } from '../src/config.ts'
import { GitFailure } from '../src/git/failure.ts'
import type { GitOrder } from '../src/git/server.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { jiraServer, type JiraServer } from '../src/jira/server.ts'
import { networkOf } from '../src/network.ts'

const READS = 'made-up-token-that-reads'
const WRITES = 'made-up-token-that-writes'
interface Seen {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}
let seen: Seen[]
let answers: Record<string, () => Response>
let server: Bun.Server<undefined>
const json = (value: unknown, headers: Record<string, string> = {}) => Response.json(value, { headers })
const PROJECTS = [{ id: '10010', key: 'SHOP', name: 'Shop', archived: false, projectTypeKey: 'software', lead: { name: 'ada' } }, { id: '10011', key: 'HR', name: 'People' }, { id: '10012', key: 'LAB', name: 'Lab' }]

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const path = `${url.pathname}${url.search}`.replace(/^\/jira/, '')
      seen.push({ method: req.method, path, headers: Object.fromEntries(req.headers), body: await req.text() })
      return (answers[`${req.method} ${path}`] ?? answers[path])?.() ?? Response.json({ errorMessages: ['Not there.'] }, { status: 404 })
    },
  })
})
afterAll(() => server.stop(true))
beforeEach(() => {
  seen = []
  answers = {
    '/rest/api/2/myself': () => json({ key: 'JIRAUSER1', name: 'svc-relay', displayName: 'Relay', timeZone: 'Asia/Kolkata', emailAddress: 'relay@example.test', groups: { size: 40 } }),
    '/rest/api/2/project': () => json(PROJECTS),
    ...Object.fromEntries(PROJECTS.flatMap((p) => [p.id, p.key].map((ref) => [`/rest/api/2/project/${ref}`, () => json(p)]))),
    '/rest/api/2/issue/SHOP-7?fields=project': () => json({ id: '1', key: 'SHOP-7', fields: { project: { id: '10010', key: 'SHOP' } } }),
    '/rest/api/2/issue/LAB-1?fields=project': () => json({ id: '2', key: 'LAB-1', fields: { project: { id: '10012', key: 'LAB' } } }),
    '/rest/api/2/issue/HR-1?fields=project': () => json({ id: '3', key: 'HR-1', fields: { project: { id: '10011', key: 'HR' } } }),
  }
})

const never = new AbortController().signal
const of = (over: Partial<JiraConfig> = {}, hosts = [`127.0.0.1:${server.port}`], now?: () => number): JiraServer =>
  jiraServer({ ref: 'jira', name: 'Jira of the plant', address: `http://127.0.0.1:${server.port}/jira`, token: READS, projects: [{ key: 'SHOP', write: true }, { key: 'LAB', write: false }], ...over }, networkOf(hosts.map((h) => hostEntryOf(h)!)), now)
async function asked(one: JiraServer, method: GitOrder['method'], path: string, body: unknown = null) {
  const res = await one.request({ do: 'git', id: crypto.randomUUID(), source: 'jira', method, path, headers: { authorization: 'Bearer intruder', cookie: 'a=b' }, body: null }, body === null ? null : new TextEncoder().encode(JSON.stringify(body)), never)
  const text = await new Response(res.body).text()
  return { status: res.status, headers: res.headers, text }
}
async function failed(once: Promise<unknown>): Promise<string> {
  const err = await once.then(() => null, (e: unknown) => e)
  if (!(err instanceof GitFailure)) throw new Error(`no failure: ${String(err)}`)
  return err.word
}
const paths = () => seen.map((s) => `${s.method} ${s.path}`)

describe('a question', () => {
  test('goes to Jira with the token of the file, without what came along, and only two headers come back', async () => {
    answers['/rest/api/2/status'] = () => json([{ id: '1', name: 'To Do' }], { 'set-cookie': 'JSESSIONID=1', 'x-ausername': 'svc-relay', 'retry-after': '3' })
    const got = await asked(of(), 'GET', '/rest/api/2/status')
    expect(got).toEqual({ status: 200, headers: { 'content-type': expect.stringContaining('application/json'), 'retry-after': '3' }, text: '[{"id":"1","name":"To Do"}]' })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.headers).toMatchObject({ authorization: `Bearer ${READS}`, accept: 'application/json' })
    expect(seen[0]!.headers.cookie).toBeUndefined()
  })

  test('of the projects, those of the file are told, and of a person the name', async () => {
    const one = of()
    expect(JSON.parse((await asked(one, 'GET', '/rest/api/2/project')).text)).toEqual([{ id: '10010', key: 'SHOP', name: 'Shop', archived: false, projectTypeKey: 'software' }, { id: '10012', key: 'LAB', name: 'Lab' }])
    expect(JSON.parse((await asked(one, 'GET', '/rest/api/2/myself')).text)).toEqual({ displayName: 'Relay', timeZone: 'Asia/Kolkata', emailAddress: 'relay@example.test' })
    answers['/rest/api/2/user?key=JIRAUSER7'] = () => json({ key: 'JIRAUSER7', name: 'ada', displayName: 'Ada', emailAddress: 'ada@example.test' })
    expect(JSON.parse((await asked(one, 'GET', '/rest/api/2/user?key=JIRAUSER7')).text)).toEqual({ key: 'JIRAUSER7', name: 'ada' })
  })

  test('about a project is asked by its key, in any letters, or by its number, which is looked up once a minute', async () => {
    let clock = 0
    answers['/rest/api/2/project/10010/statuses'] = answers['/rest/api/2/project/shop/statuses'] = () => json([])
    const one = of({}, undefined, () => clock)
    expect((await asked(one, 'GET', '/rest/api/2/project/10010/statuses')).status).toBe(200)
    expect((await asked(one, 'GET', '/rest/api/2/project/10010/statuses')).status).toBe(200)
    expect(paths()).toEqual(['GET /rest/api/2/project/10010', 'GET /rest/api/2/project/10010/statuses', 'GET /rest/api/2/project/10010/statuses'])
    // its key was changed to one that the file does not have
    answers['/rest/api/2/project/10010'] = () => json({ id: '10010', key: 'STORE' })
    clock += 61_000
    expect(await failed(asked(one, 'GET', '/rest/api/2/project/10010/statuses'))).toBe('project_not_listed')
  })

  test('of a project that is not listed is refused: by its key without a question, by its number after one', async () => {
    const one = of()
    expect(await failed(asked(one, 'GET', '/rest/api/2/project/HR'))).toBe('project_not_listed')
    expect(paths()).toEqual([])
    expect(await failed(asked(one, 'POST', '/rest/api/2/search', { jql: 'project = 10011', startAt: 0, maxResults: 10, fields: ['summary'] }))).toBe('project_not_listed')
    expect(paths()).toEqual(['GET /rest/api/2/project/10011'])
    expect(await failed(asked(one, 'GET', '/rest/api/2/issue/HR-1/comment'))).toBe('project_not_listed')
    expect(paths().at(-1)).toBe('GET /rest/api/2/issue/HR-1?fields=project')
  })

  test('"*" lists each project that the account sees, and a line of its own comes before it', async () => {
    const one = of({ projects: [{ key: '*', write: false }, { key: 'SHOP', write: true }] })
    expect((await asked(one, 'GET', '/rest/api/2/project/HR')).status).toBe(200)
    answers['PUT /rest/api/2/issue/SHOP-7'] = () => new Response(null, { status: 204 })
    expect((await asked(one, 'PUT', '/rest/api/2/issue/SHOP-7', { fields: { summary: 'Other' } })).status).toBe(204)
    expect(await failed(asked(one, 'PUT', '/rest/api/2/issue/HR-1', { fields: { summary: 'Other' } }))).toBe('write_not_allowed')
  })

  test('what Jira has not is told as it says it, and a redirect is not followed', async () => {
    const one = of()
    expect(await asked(one, 'GET', '/rest/api/2/issue/SHOP-99/comment')).toMatchObject({ status: 404, text: '{"errorMessages":["Not there."]}' })
    answers['/rest/api/2/status'] = () => new Response(null, { status: 302, headers: { location: '/jira/login.jsp' } })
    expect(await asked(one, 'GET', '/rest/api/2/status')).toEqual({ status: 302, headers: {}, text: '' })
    expect(paths()).not.toContain('GET /login.jsp')
  })

  test('that Nexgile never asks is refused before Jira is called', async () => {
    for (const [method, path] of [['GET', '/rest/api/2/filter/1'], ['GET', '/rest/api/2/issue/SHOP-7?fields=*all'], ['DELETE', '/rest/api/2/issue/SHOP-7'], ['GET', '/plugins/servlet/upm']] as const) expect(await failed(asked(of(), method as GitOrder['method'], path))).toBe('request_not_allowed')
    expect(seen).toEqual([])
  })
})

describe('a file', () => {
  test('is one of the ticket that is named, and comes as it is', async () => {
    answers['/rest/api/2/issue/SHOP-7?fields=project,attachment'] = () => json({ fields: { project: { key: 'SHOP' }, attachment: [{ id: '501' }] } })
    answers['/secure/attachment/501/plan.pdf'] = () => new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } })
    expect(await asked(of(), 'GET', '/secure/attachment/501/plan.pdf?issue=SHOP-7')).toEqual({ status: 200, headers: { 'content-type': 'application/pdf' }, text: '%PDF-1.7' })
    expect(paths()).toEqual(['GET /rest/api/2/issue/SHOP-7?fields=project,attachment', 'GET /secure/attachment/501/plan.pdf'])
    // the number of a file of another project, asked for with a ticket of a listed one
    seen = []
    expect((await asked(of(), 'GET', '/secure/attachment/777/plan.pdf?issue=SHOP-7')).status).toBe(404)
    expect(paths()).toEqual(['GET /rest/api/2/issue/SHOP-7?fields=project,attachment'])
  })
})

describe('a change', () => {
  const ticket = { fields: { project: { id: '10010' }, issuetype: { id: '7' }, summary: 'New' } }

  test('is made with the token that may write, and everything else is read with the other', async () => {
    answers['POST /rest/api/2/issue'] = () => json({ id: '9', key: 'SHOP-9' })
    answers['/rest/api/2/issue/createmeta/10010/issuetypes/7'] = () => json({ values: [] })
    const one = of({ writeToken: WRITES })
    expect(await asked(one, 'POST', '/rest/api/2/issue', ticket)).toMatchObject({ status: 200, text: '{"id":"9","key":"SHOP-9"}' })
    await asked(one, 'GET', '/rest/api/2/issue/createmeta/10010/issuetypes/7')
    expect(seen.map((s) => [s.path, s.headers.authorization])).toEqual([['/rest/api/2/project/10010', `Bearer ${READS}`], ['/rest/api/2/issue', `Bearer ${WRITES}`], ['/rest/api/2/issue/createmeta/10010/issuetypes/7', `Bearer ${WRITES}`]])
    expect(seen[1]).toMatchObject({ method: 'POST', body: JSON.stringify(ticket), headers: { 'content-type': 'application/json' } })
  })

  test('without a second token the one of the file does both', async () => {
    answers['POST /rest/api/2/issue'] = () => json({ id: '9', key: 'SHOP-9' })
    await asked(of(), 'POST', '/rest/api/2/issue', ticket)
    expect(seen.at(-1)!.headers.authorization).toBe(`Bearer ${READS}`)
  })

  test('is refused in a project that is only read, and nothing of the kind is asked there', async () => {
    const one = of({ writeToken: WRITES })
    for (const [method, path, body] of [
      ['PUT', '/rest/api/2/issue/LAB-1', { fields: { summary: 'Other' } }],
      ['POST', '/rest/api/2/issue/LAB-1/comment', { body: 'Done' }],
      ['POST', '/rest/api/2/issue', { fields: { ...ticket.fields, project: { id: '10012' } } }],
      ['GET', '/rest/api/2/issue/LAB-1/transitions', null],
      ['GET', '/rest/api/2/mypermissions?projectKey=LAB', null],
    ] as const)
      expect([path, await failed(asked(one, method, path, body))]).toEqual([path, 'write_not_allowed'])
    expect(seen.every((s) => s.headers.authorization === `Bearer ${READS}`)).toBeTrue()
    // where nothing may be changed at all, nobody is looked up either
    expect(await failed(asked(of({ projects: [{ key: 'SHOP', write: false }] }), 'GET', '/rest/api/2/user?key=JIRAUSER7'))).toBe('write_not_allowed')
  })
})

describe('the tokens', () => {
  test('never come back in an answer', async () => {
    for (const token of [READS, WRITES]) {
      answers['/rest/api/2/field'] = () => json([{ id: 'x', name: `The token is ${token}` }])
      const res = await of({ writeToken: WRITES }).request({ do: 'git', id: crypto.randomUUID(), source: 'jira', method: 'GET', path: '/rest/api/2/field', headers: {}, body: null }, null, never)
      const text = new Uint8Array(await new Response(res.body).arrayBuffer())
      expect(() => { res.search.pass(text); res.search.rest() }).toThrow()
    }
  })

  test('are refused by name when Jira does not take one, or the file has none', async () => {
    answers['/rest/api/2/status'] = () => new Response('', { status: 401 })
    expect(await failed(asked(of(), 'GET', '/rest/api/2/status'))).toBe('credential_refused')
    expect(await failed(asked(of({ token: { env: 'THERE_IS_NO_SUCH_NAME' } }), 'GET', '/rest/api/2/status'))).toBe('credential_refused')
  })
})

describe('how it is', () => {
  test('a Jira that knows the account is good, and anything else has its word', async () => {
    expect(of().told).toEqual({ ref: 'jira', kind: 'jira', name: 'Jira of the plant', address: `http://127.0.0.1:${server.port}/jira` })
    expect(await of().check(never)).toBeNull()
    for (const [answer, word] of [
      [() => new Response('', { status: 401 }), 'credential_refused'],
      [() => new Response('', { status: 403 }), 'credential_refused'],
      [() => new Response('', { status: 503 }), 'unreachable'],
      [() => new Response('<html>Welcome</html>'), 'not_jira'],
      [() => json({ user: 'x' }), 'not_jira'],
      [() => new Response('', { status: 302, headers: { location: '/login.jsp' } }), 'not_jira'],
    ] as const) {
      answers['/rest/api/2/myself'] = answer
      expect(await of().check(never)).toBe(word)
    }
    expect(await of({}, ['elsewhere.test']).check(never)).toBe('host_not_listed')
    expect(await of({ address: 'http://127.0.0.1:1' }, ['127.0.0.1:1']).check(never)).toBe('unreachable')
  })

  test('the projects of the file, with those that are not there, and whether the second token is good', async () => {
    const one = of({ writeToken: WRITES, projects: [{ key: 'shop', write: true }, { key: 'GONE', write: false }, { key: '*', write: false }] })
    expect(await one.projects(never)).toEqual([{ listed: 'shop', key: 'SHOP', write: true }, { listed: 'GONE', key: null, write: false }, { listed: '*', key: 'HR', write: false }, { listed: '*', key: 'LAB', write: false }])
    expect([await one.writes(never), await of().writes(never)]).toEqual([true, null])
    answers['/rest/api/2/myself'] = () => new Response('', { status: 401 })
    expect(await one.writes(never)).toBe(false)
  })
})
