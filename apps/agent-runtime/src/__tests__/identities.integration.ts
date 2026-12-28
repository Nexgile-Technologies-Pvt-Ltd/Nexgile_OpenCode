/** Identities through HTTP, and what the program looks at each hour: sponsors, and the tools of a made-up MCP server. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionRequest, RunScope } from '@nexgile/agent-runtime/contracts'
import { activateRelease, getActiveRelease, listTroubles, putConnection, takeRole } from '@nexgile/agent-runtime/store'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import { MadeUpServer, ManualClock, type MadeUpTool } from '@nexgile/agent-runtime/testing'
import { readTool } from '@nexgile/agent-spec/mcp'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const HOUR = 3_600_000
const PATH = '/api/v1/areas/finance/identities'
const READER = `${PATH}/agent/refund/letter-reader`
const GET: MadeUpTool = { name: 'get_record', description: 'Gives one record.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }, annotations: { readOnlyHint: true } }
/** The digest that a person has approved. */
const GET_DIGEST = (await readTool(GET))!.digest!
const READ = `id: get-record
title: Read a record
connection: tools
call: { tool: get_record, digest: "${GET_DIGEST}" }
input: { type: object, properties: { id: { type: string } }, required: [id] }
output: { type: object, properties: { id: { type: string }, name: { type: string } }, required: [id, name] }
state: approved
source: { kind: tool, ref: tools }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`

const MAY_READ = 'permit (principal == Agent::"letter-reader", action == Action::"get-record", resource);\n'

let t: TestInstallation
let mcp: MadeUpServer
let program: Program
let admin: TestCaller
let ann: TestCaller
const clock = new ManualClock(new Date('2027-01-04T09:00:00Z'))
beforeAll(async () => {
  ;[t, mcp] = await Promise.all([createInstallation(), new MadeUpServer({ protocol: '2026-07-28', tools: [GET], run: (_, input) => ({ result: { content: [], structuredContent: { id: String(input.id), name: 'Ada' } } }) }).open()])
  // without the engine, of which one process can have only one
  program = await t.start({ clock, connectionsIn: 'database', parts: ({ watch }) => [watch] })
  admin = await addPerson(program, 'Olivia', { finance: ['administrator'] }, { endsAt: new Date('2027-12-01T00:00:00Z') })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  const { store } = program.runtime
  const at = clock.now()
  const releaseId = await installedRelease(program, {
    change: { 'agents/letter-reader.yaml': ['  - read:get-invoice', '  - read:get-record'] },
    add: { 'ontology/reads/get-record.yaml': READ, 'policies/records.cedar': MAY_READ, 'connections.yaml': 'connections:\n  ledgerly: { kind: http, title: Ledgerly, access: itself }\n  tools: { kind: mcp, title: Tools, access: itself }\n' },
  })
  await store.inArea('finance', async (tx) => {
    for (const name of ['tools', 'tools-of-reader']) await putConnection(tx, { name, kind: 'mcp', settings: { url: mcp.url, sign_in: 'none' }, by: 'test', at })
    await putConnection(tx, { name: 'ledgerly', kind: 'http', settings: { url: 'https://ledgerly.example.com', sign_in: 'none' }, by: 'test', at })
    expect(await activateRelease(tx, { releaseId, instead: null, by: 'test', reason: 'test', at })).toEqual({ isActive: true })
  })
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await mcp?.close()
})

const body = (change: object = {}) => ({ sponsor: ann.id, until: '2027-06-30', connections: { tools: 'tools-of-reader' }, ...change })
const list = async () => (await call(program, admin, 'GET', PATH)).body
const troubles = async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code }) => code).sort()
/** The part works in the background. Its hour can begin some minutes after that of the test, so the clock goes on when nothing happens. */
async function until(what: string, look: () => Promise<boolean>): Promise<void> {
  const end = performance.now() + 10_000
  for (let round = 1; !(await look()); round++) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    if (round % 50 === 0) await clock.advance(HOUR / 4)
    await Bun.sleep(20)
  }
}

test('an administrator sees who has no access yet, gives it, changes it and takes it back', async () => {
  const missing = { kind: 'agent', package: 'refund', id: 'letter-reader', title: 'Reads the letter of the customer', connections: ['tools'] }
  const workflow = { kind: 'workflow', package: 'refund', id: 'refund', title: expect.any(String), connections: ['ledgerly'] }
  expect(await list()).toEqual({ identities: [], shared: [], missing: [missing, workflow] })

  // a connection that it uses is not among those it gets
  expect(await call(program, admin, 'PUT', READER, body({ connections: { ledgerly: 'ledgerly' } }))).toMatchObject({ status: 200, body: { shared: [] } })
  expect((await list()).missing).toEqual([missing, workflow])
  expect((await call(program, admin, 'PUT', READER, body())).status).toBe(200)
  expect((await call(program, admin, 'PUT', `${PATH}/workflow/refund/refund`, body({ connections: { ledgerly: 'ledgerly', tools: 'tools-of-reader' } }))).body).toEqual({
    shared: [{ account: 'tools-of-reader', usedBy: [{ kind: 'agent', package: 'refund', id: 'letter-reader' }, { kind: 'workflow', package: 'refund', id: 'refund' }] }],
  })
  const all = await list()
  expect(all.missing).toEqual([])
  expect(all.identities[0]).toEqual({
    kind: 'agent', package: 'refund', id: 'letter-reader', title: 'Reads the letter of the customer', needs: ['tools'],
    sponsor: { id: ann.id, name: 'Ann', isHere: true }, until: '2027-06-30', connections: { tools: 'tools-of-reader' },
    state: 'active', pausesAt: null, changedBy: { id: admin.id, name: 'Olivia' }, changedAt: clock.now().toISOString(),
  })

  for (const [change, field] of [[{ sponsor: 'nobody' }, 'sponsor'], [{ until: '2030-01-01' }, 'until'], [{ until: 'soon' }, 'until'], [{ connections: { tools: 'crm' } }, 'connections']] as const) {
    expect(await call(program, admin, 'PUT', READER, body(change))).toMatchObject({ status: 400, body: { error: { fields: [{ field }] } } })
  }
  expect((await call(program, admin, 'PUT', READER, body({ rights: 'all' }))).status).toBe(400)
  expect((await call(program, admin, 'DELETE', `${PATH}/workflow/refund/refund`)).status).toBe(204)
  expect((await call(program, admin, 'DELETE', `${PATH}/workflow/refund/refund`)).status).toBe(404)
  expect((await list()).missing).toEqual([workflow])
})

test('who writes over what they did not see is told, and what stands there stays', async () => {
  const at = `${PATH}/agent/old/helper`
  const put = async (sponsor: string, seen?: string | null) => call(program, admin, 'PUT', at, body({ sponsor, connections: { ledgerly: 'ledgerly' }, ...(seen !== undefined && { seen }) }))
  const now = async () => (await list()).identities.find(({ id }: { id: string }) => id === 'helper')
  const changed = { status: 409, body: { error: { code: 'conflict', reason: 'changed' } } }

  // two begin at the same moment, and one is first
  const both = await Promise.all([put(ann.id, null), put(admin.id, null)])
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  const first = await now()
  expect(first).toMatchObject({ title: null, needs: [], sponsor: { id: both[0]!.status === 200 ? ann.id : admin.id } })
  expect(await put(ann.id, null)).toMatchObject(changed)

  // both have seen this one
  await clock.advance(HOUR)
  const next = await Promise.all([put(ann.id, first.changedAt), put(admin.id, first.changedAt)])
  expect(next.map(({ status }) => status).sort()).toEqual([200, 409])
  const second = await now()
  expect(second.sponsor.id).toBe(next[0]!.status === 200 ? ann.id : admin.id)
  expect(second.changedAt).not.toBe(first.changedAt)

  // somebody has taken it away meanwhile
  expect((await call(program, admin, 'DELETE', at)).status).toBe(204)
  expect(await put(ann.id, second.changedAt)).toMatchObject(changed)
  expect(await now()).toBeUndefined()
  // a program that does not say what it has seen puts it there, as before
  expect((await put(ann.id)).status).toBe(200)
  expect((await put(admin.id)).status).toBe(200)
  expect((await now()).sponsor.id).toBe(admin.id)
  expect((await call(program, admin, 'DELETE', at)).status).toBe(204)
})

test('the gateway of the program calls with the account of the agent, and a tool that changed is outdated at once', async () => {
  const { store, gateway } = program.runtime
  const { releaseId } = (await store.inArea('finance', (tx) => getActiveRelease(tx, 'refund')))!
  const runId = await addTestRun(store, 'finance', { releaseId })
  const [run] = (await t.owner`select r.case_id as "caseId", l.digest as "releaseDigest" from runs r join releases l on l.id = r.release_id and l.area_id = r.area_id where r.id = ${runId}`) as Array<Pick<RunScope, 'caseId' | 'releaseDigest'>>
  const read = (requestKey: string): ActionRequest => ({ scope: { areaId: 'finance', runId, ...run! }, requestKey, tool: { kind: 'read', id: 'get-record' }, input: { id: 'r-1' }, agentId: 'letter-reader', forPerson: null, observationIds: [] })
  expect(await gateway.act(read('one'))).toMatchObject({ kind: 'done', output: { id: 'r-1', name: 'Ada' } })
  const calls = () => mcp.asked.filter(({ method }) => method === 'tools/call').length
  expect(calls()).toBe(1)
  await call(program, admin, 'DELETE', READER)
  expect(await gateway.act(read('two'))).toMatchObject({ kind: 'refused', code: 'no_access' })
  expect(calls()).toBe(1)
  await call(program, admin, 'PUT', READER, body())

  // the call itself: the connector meets another tool than the approved one, by the name of the account. Before a write it always looks
  mcp.tools = [{ ...GET, description: 'Gives every record.' }]
  const connector = (await program.runtime.connectors.of('finance', 'tools-of-reader'))!
  const outcome = await connector.write({ areaId: 'finance', connection: 'tools-of-reader', operation: { tool: 'get_record', digest: GET_DIGEST }, input: { id: 'r-1' }, outputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
  expect(outcome).toMatchObject({ kind: 'refused', code: 'tool_changed' })
  expect((await call(program, admin, 'GET', '/api/v1/areas/finance/tool-changes')).body.changes).toMatchObject([{ package: 'refund', entry: { kind: 'read', id: 'get-record' }, connection: 'tools', what: 'changed' }])
  expect(await gateway.act(read('three'))).toMatchObject({ kind: 'refused', code: 'outdated' })
})

test('each hour the program looks at the tools and at who answers', async () => {
  mcp.tools = [GET]
  await clock.advance(HOUR)
  await until('the right tool is seen', async () => (await call(program, admin, 'GET', '/api/v1/areas/finance/tool-changes')).body.changes.length === 0)
  mcp.tools = [{ ...GET, description: 'Gives every record.' }]
  await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: ann.id, role: 'operator' }))
  const before = await troubles()
  expect(before).not.toContain('identity.sponsor_gone')
  await clock.advance(HOUR)
  await until('the change is seen', async () => (await troubles()).includes('tools.changed') && t.lines.some(({ event }) => event === 'tools_changed'))
  await until('the sponsor is missed', async () => (await troubles()).includes('identity.sponsor_gone'))
  expect((await list()).identities).toMatchObject([{ state: 'sponsor_gone', sponsor: { isHere: false }, pausesAt: new Date(clock.now().getTime() + 14 * 24 * HOUR).toISOString() }])

  await clock.advance(14 * 24 * HOUR)
  await until('the agent pauses', async () => (await call(program, admin, 'GET', '/api/v1/areas/finance/stops')).body.stops.length === 1)
  expect((await call(program, admin, 'GET', '/api/v1/areas/finance/stops')).body.stops).toMatchObject([{ covers: 'agent', id: 'letter-reader', form: 'pause', by: 'server:identities', byName: 'identities' }])
  expect((await list()).identities).toMatchObject([{ state: 'paused' }])
  // the administrator answers for it from now on
  expect((await call(program, admin, 'PUT', READER, body({ sponsor: admin.id }))).status).toBe(200)
  expect((await call(program, admin, 'GET', '/api/v1/areas/finance/stops')).body.stops).toEqual([])
})

test('each hour the program looks at the access keys: the operators read which one ends soon, and once more when it is over', async () => {
  const keys = '/api/v1/areas/finance/access-keys'
  const inDays = (days: number) => new Date(clock.now().getTime() + days * 24 * HOUR)
  const olga = await addPerson(program, 'Olga', { finance: ['operator'] }, { endsAt: inDays(200) })
  const made = await call(program, admin, 'POST', keys, { name: 'Build server', role: 'operator', endsAt: inDays(20).toISOString() })
  expect(made.status).toBe(201)
  const uses = async () => (await fetch(`${program.url}/api/v1/areas/finance/troubles`, { headers: { authorization: `Bearer ${made.body.key}` } })).status
  const told = async () => ((await call(program, olga, 'GET', '/api/v1/areas/finance/troubles')).body.troubles as any[]).filter(({ code }) => code === 'key.ends_soon')
  expect([await uses(), await told()]).toEqual([200, []])
  await clock.advance(6 * 24 * HOUR)
  await until('the operators are told', async () => (await told()).length === 1)
  const [one] = await told()
  expect(one).toMatchObject({ about: { key: made.body.id, state: 'ends' }, times: 1, message: expect.stringMatching(/^The access key "Build server" \(nxr_.{6}…\) of a program with the role operator, made by Olivia, ends on /) })
  expect((await call(program, olga, 'POST', `/api/v1/areas/finance/troubles/${one.id}/note`, { times: 1 })).status).toBe(204)
  await clock.advance(10 * 24 * HOUR)
  expect([await uses(), await told()]).toEqual([200, []])
  await clock.advance(4 * 24 * HOUR)
  await until('the operators are told that it is over', async () => (await told()).length === 1)
  expect([await uses(), (await told())[0]]).toMatchObject([401, { about: { key: made.body.id, state: 'ended' }, times: 1, message: expect.stringContaining('Since then each call with it is refused.') }])
  // taken back: the next look finds it repaired
  expect((await call(program, admin, 'DELETE', `${keys}/${made.body.id}`)).status).toBe(204)
  await clock.advance(HOUR)
  await until('the entry is gone', async () => (await told()).length === 0)
})

test('an administrator says that who answers has left: the page says so at once, and not only in the next hour', async () => {
  const cy = await addPerson(program, 'Cy', { finance: ['operator'] })
  expect((await call(program, admin, 'PUT', READER, body({ sponsor: cy.id }))).status).toBe(200)
  expect((await list()).identities).toMatchObject([{ state: 'active', sponsor: { name: 'Cy', isHere: true } }])
  expect((await call(program, admin, 'DELETE', `/api/v1/areas/finance/people/${cy.id}`)).status).toBe(204)
  expect((await list()).identities).toMatchObject([{ state: 'sponsor_gone', sponsor: { name: 'Cy', isHere: false }, pausesAt: new Date(clock.now().getTime() + 14 * 24 * HOUR).toISOString() }])
})
