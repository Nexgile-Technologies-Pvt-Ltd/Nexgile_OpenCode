/** The headers of a request that starts a run reach the MCP servers whose settings name them, through the whole program (CNX-11). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readTool } from '@nexgile/agent-spec/mcp'
import { MadeUpServer, ManualClock, type MadeUpTool } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { callerKey, serve } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const GET: MadeUpTool = { name: 'get_part', description: 'Gives a part.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }, annotations: { readOnlyHint: true } }
const files = async (): Promise<Map<string, Uint8Array>> => {
  const digest = (await readTool(GET))!.digest!
  const read = (id: string, connection: string) => `id: ${id}
title: Look for a part
connection: ${connection}
call: { tool: get_part, digest: "${digest}" }
input: { type: object, properties: { id: { type: string } }, required: [id] }
output: { type: object, properties: { id: { type: string } }, required: [id] }
state: approved
source: { kind: tool, ref: ${connection} }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
  const flow = (id: string, triggers: string, steps: string) => `id: ${id}
title: Look for a part
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
${triggers}input: { type: object, properties: { id: { type: string } }, required: [id] }
steps:
${steps}  - { id: done, title: Done, kind: end, result: found }
deadline: 1d
`
  const inside = (id: string, connection: string) => `  - { id: ${id}, title: Look there, kind: read, read: ${id}, with: { id: "\${input.id}" } }\n`
  return packageOf({
    'workflows/look.yaml': flow('look', 'triggers:\n  - { id: by-program, kind: api }\n  - { id: by-hand, kind: manual }\n  - { id: partner, kind: event, proof: access_key }\n', `${inside('get-part', 'tools')}${inside('get-other', 'others')}  - { id: inner, title: Look again, kind: workflow, workflow: look-inside, with: { id: "\${input.id}" } }\n`),
    'workflows/look-inside.yaml': flow('look-inside', 'triggers: []\n', inside('get-part', 'tools')),
    'connections.yaml': 'connections:\n  tools: { kind: mcp, title: Tools, access: itself }\n  others: { kind: mcp, title: Others, access: itself }\n',
    'ontology/reads/get-part.yaml': read('get-part', 'tools'),
    'ontology/reads/get-other.yaml': read('get-other', 'others'),
    'policies/look.cedar': 'permit (principal, action in [Action::"get-part", Action::"get-other"], resource);\n',
    'tests/comes-back.yaml': 'id: comes-back\ntitle: A part\nworkflow: look\ninput: { id: "A-1" }\nmust: true\nexpect: { result: found }\n',
  })
}

let t: TestInstallation
let servers: MadeUpServer[]
let program: Program
let key: TestCaller
let olga: TestCaller
beforeAll(async () => {
  const server = () => new MadeUpServer({ protocol: '2026-07-28', tools: [GET], run: (_, input) => ({ result: { content: [], structuredContent: { id: String(input.id) } } }) }).open()
  servers = await Promise.all([server(), server()])
  const connections = `    connections:\n      tools: { kind: mcp, settings: { url: "${servers[0]!.url}", sign_in: none, pass_on: [X-Acme-Tenant, x-request-language] } }\n      others: { kind: mcp, settings: { url: "${servers[1]!.url}", sign_in: none } }\n    forTests: true\n`
  t = await createInstallation((text) => withFeatures('mcp', 'a2a')(text).replace('  sales:\n', `${connections}  sales:\n`))
  program = await t.start({ clock: new ManualClock(new Date('2027-01-04T09:00:00Z')) })
  const releaseId = await installedRelease(program, { files: await files() })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
  expect(active).toMatchObject({ kind: 'active' })
  ;[key, olga] = [await addKey(program, 'finance', 'operator'), await addPerson(program, 'Olga', { finance: ['operator'] })]
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all((servers ?? []).map((one) => one.close()))
})

const seenAt = (server: MadeUpServer, from: number) => server.asked.slice(from).filter(({ method }) => method === 'tools/call').map(({ headers }) => ['x-acme-tenant', 'x-request-language', 'x-other'].flatMap((name) => (headers[name] === undefined ? [] : [`${name}: ${headers[name]}`])))
async function look(caller: TestCaller, id: string, headers: Record<string, string>, event = false) {
  const before = servers.map(({ asked }) => asked.length)
  const { status, body } = event ? await call(program, caller, 'POST', '/api/v1/events/finance.orders.look.partner', { id }, headers) : await call(program, caller, 'POST', '/api/v1/areas/finance/workflows/look/runs', { input: { id } }, headers)
  if (status >= 300) return { status, body, seen: [] }
  const run = async () => (await call(program, olga, 'GET', `/api/v1/areas/finance/runs/${body.runId}`)).body
  await until('the run is over', async () => ['done', 'failed'].includes((await run()).state))
  return { status, body: await run(), seen: servers.map((server, i) => seenAt(server, before[i]!)) }
}

const BOTH = ['x-acme-tenant: north', 'x-request-language: de']
test('the server gets what its settings name with every call, also from the run inside, and another server gets nothing', async () => {
  const { body, seen } = await look(key, 'A-1', { 'X-Acme-Tenant': 'north', 'X-Request-Language': 'de', 'X-Other': 'no' })
  expect(body).toMatchObject({ state: 'done' })
  expect(seen).toEqual([[BOTH, BOTH], [[]]])
  // the record says what went along
  const { body: record } = await call(program, olga, 'GET', `/api/v1/areas/finance/runs/${body.id}/events`)
  expect(record.events[0].event).toMatchObject({ type: 'run.started', v: 2, headers: { 'x-acme-tenant': 'north', 'x-request-language': 'de' } })
})

test('an event that shows an access key brings them, and a person who starts by hand without them brings none', async () => {
  expect((await look(key, 'A-2', { 'x-acme-tenant': 'south' }, true)).seen[0]).toEqual([['x-acme-tenant: south'], ['x-acme-tenant: south']])
  const { body, seen } = await look(olga, 'A-3', {})
  expect(seen[0]).toEqual([[], []])
  const { body: record } = await call(program, olga, 'GET', `/api/v1/areas/finance/runs/${body.id}/events`)
  expect(record.events[0].event).toMatchObject({ type: 'run.started', v: 2, headers: {} })
})

test('a program of another platform that asks over A2A brings them too (OPN-4)', async () => {
  const partner = await callerKey(program)
  await serve(program, ['look'], [partner])
  const before = servers.map(({ asked }) => asked.length)
  const ask = async (id: string, headers: Record<string, string>) =>
    (await call(program, partner, 'POST', '/a2a/finance/look/message:send', { message: { messageId: id, role: 'ROLE_USER', parts: [{ data: { id } }] } }, { 'a2a-version': '1.0', ...headers })).body
  expect((await ask('A-5', { 'X-Acme-Tenant': 'west', 'X-Request-Language': 'de', 'X-Other': 'no' })).task.status.state).toBe('TASK_STATE_COMPLETED')
  expect(servers.map((server, i) => seenAt(server, before[i]!))).toEqual([[WEST, WEST], [[]]])
  expect((await ask('A-6', { 'x-acme-tenant': 'w\u00e9st' })).error).toMatchObject({ code: 400, message: expect.stringContaining('x-acme-tenant') })
})
const WEST = ['x-acme-tenant: west', 'x-request-language: de']

test('one that no server can get starts nothing', async () => {
  expect(await look(key, 'A-4', { 'x-acme-tenant': 'n\u00f6rth' })).toMatchObject({ status: 400, body: { error: { reason: 'header_wrong' } } })
  expect(await look(key, 'A-4', { 'x-acme-tenant': 'x'.repeat(1001) })).toMatchObject({ status: 400, body: { error: { reason: 'header_wrong', message: 'The header "x-acme-tenant" has more than 1000 characters.' } } })
})
