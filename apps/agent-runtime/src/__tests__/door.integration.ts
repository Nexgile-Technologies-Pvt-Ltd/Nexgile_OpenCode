/**
 * The open door in the real program (ADK-7): an administrator gives an agent of another kit its identity and its key, and the agent
 * does the refund task with an official MCP client. Behind the gateway stands the made-up Ledgerly of `infra/dev`.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { Client as OlderClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport as OlderTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { addAccessKey, sha256 } from '@nexgile/agent-runtime/store'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, described, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund-clerk')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const GRANT = { package: 'refund-clerk', agent: 'refund-clerk', workflow: 'refunds-by-clerk' }
const IDENTITY = '/api/v1/areas/finance/identities/agent/refund-clerk/refund-clerk'

let business: FakeBusiness
let ledgerly: World
let t: TestInstallation
let program: Program
let administrator: TestCaller
let lead: TestCaller
let operator: TestCaller
let auditor: TestCaller
let releaseId: string
/** The access key of the clerk, as the route gave it once. */
let key: string
let day: string
const closing: Array<() => Promise<void>> = []

interface Answer { state: string; code?: string; message?: string; approvalId?: string; output?: Record<string, unknown>; receipt?: string }
interface Agent {
  tools(): Promise<string[]>
  /** The fields that a tool says it needs, as the list of this agent has it. */
  needs(tool: string): Promise<string[]>
  call(tool: string, input: Record<string, unknown>): Promise<Answer & { isError: boolean }>
}

/** The agent of another kit: a program with the official MCP client, which says the case in a header. */
async function agent(caseId: string | null, more: { key?: string; older?: boolean; at?: Program } = {}): Promise<Agent> {
  const headers = { authorization: `Bearer ${more.key ?? key}`, ...(caseId === null ? {} : { 'nexgile-case': caseId }) }
  const url = new URL(`${(more.at ?? program).url}/api/v1/door/mcp`)
  const client = more.older ? new OlderClient({ name: 'a-kit', version: '1.0.0' }) : new Client({ name: 'a-kit', version: '1.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } })
  if (client instanceof OlderClient) await client.connect(new OlderTransport(url, { requestInit: { headers } }))
  else await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
  closing.push(() => client.close())
  return {
    tools: async () => (await client.listTools()).tools.map(({ name }) => name),
    needs: async (tool) => ((await client.listTools()).tools.find(({ name }) => name === tool)!.inputSchema as { required?: string[] }).required ?? [],
    call: async (name, input) => {
      const result = (await client.callTool({ name, arguments: input })) as { structuredContent?: Answer; isError?: boolean }
      return { ...result.structuredContent!, isError: result.isError === true }
    },
  }
}

const refund = (invoiceId: string, amount: string) => ({ invoiceId, amount, reason: 'broken' })
/** What Ledgerly booked, in its order. */
const booked = (): string[] => ledgerly.calls.filter(({ method, path, status }) => method === 'POST' && path === '/refunds' && status < 300).map(({ path }) => path)
const runsOfDoor = async (): Promise<Array<{ id: string; state: string; key: string; by: string }>> =>
  [...((await t.owner`
    select r.id, r.state, c.key, r.started_by_kind || ':' || r.started_by as by from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
    where r.door_agent is not null order by r.created_at, r.id`) as Array<{ id: string; state: string; key: string; by: string }>)]
/** What the record of a run holds, as an auditor reads it through the API. */
const typesOf = async (runId: string): Promise<string[]> => ((await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)).body.events as Array<{ event: { type: string } }>).map(({ event }) => event.type)
const until = async (what: string, look: () => Promise<boolean>): Promise<void> => {
  const end = performance.now() + 20_000
  while (!(await look())) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(50)
  }
}

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  ledgerly = business.openWorld({ ledgerly: { customers: [{ id: 'cus-1' }], invoices: Array.from({ length: 15 }, (_, n) => ({ id: `inv-${n + 1}`, customerId: 'cus-1', total: '900.00', description: 'Sofa' })) } })
  t = await createInstallation((text) =>
    // the package names a model for its agent, so the area must have one; the Runtime never calls it for an agent of another kit
    `${text}network: { noProxy: [127.0.0.1] }\nmodels:\n  connections:\n    own: { kind: openai-compatible, address: "http://127.0.0.1:1/v1", key: none }\n  areas:\n    finance:\n      main: { connection: own, model: made-up }\n`.replace(
      '    roles:\n      administrator: { people: [owner@acme.test] }\n',
      `    connections:\n      ledgerly: { kind: http, settings: { url: "${ledgerly.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`,
    ),
  )
  t.env.LEDGERLY_KEY = DEV_LEDGERLY.apiKeys.clerk
  program = await t.start({ env: t.env })
  administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  operator = await addPerson(program, 'Olga', { finance: ['operator'] })
  auditor = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  releaseId = await installedRelease(program, { files, version: '1.0.0' })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (active.kind === 'refused') throw new Error(active.message)
  day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)

  // what an administrator does for an agent of another kit: its identity with a sponsor, and its key
  const identity = await call(program, administrator, 'PUT', IDENTITY, { sponsor: lead.id, until: day, connections: { ledgerly: 'ledgerly' } })
  expect([identity.status, identity.body.error]).toEqual([200, undefined])
  const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'The refund clerk of the other kit', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString() })
  expect([made.status, made.body.error]).toEqual([201, undefined])
  key = made.body.key
})
afterAll(async () => {
  for (const close of closing.splice(0)) await close().catch(() => {})
  await t?.drop()
  await business?.stop()
})

describe('the key of an outside agent', () => {
  test('is made by an administrator for one agent of one package, stands in the list without the key, and is in the record of the area', async () => {
    const { body } = await call(program, auditor, 'GET', '/api/v1/areas/finance/access-keys')
    const [listed] = body.keys.filter(({ role }: { role: string }) => role === 'agent')
    expect(listed).toMatchObject({ name: 'The refund clerk of the other kit', role: 'agent', agent: GRANT, worker: null, createdBy: administrator.id, revokedAt: null })
    expect(JSON.stringify(body)).not.toContain(key)
    const events = (await t.owner`select details from area_events where area_id = 'finance' and type = 'key.created' order by number desc limit 1`) as Array<{ details: { agent: unknown; role: string } }>
    expect(events[0]!.details).toMatchObject({ role: 'agent', agent: GRANT })
  })

  test('begins with other letters than every other key, so a program from before the open door does not know it', async () => {
    expect(key).toMatch(/^nxd_[A-Za-z0-9_-]{43}$/)
    const other = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'An auditor', role: 'auditor', endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect(other.body.key).toMatch(/^nxr_[A-Za-z0-9_-]{43}$/)
    // rows that this program did not make: the role agent behind a key of the other kind, and the other way round
    const [asOthers, asAgent] = [`nxr_${'b'.repeat(43)}`, `nxd_${'c'.repeat(43)}`]
    const at = new Date()
    await program.runtime.store.inArea('finance', async (tx) => {
      await addAccessKey(tx, { id: 'key-wrong-1', name: 'wrong', hash: sha256(asOthers), start: asOthers.slice(0, 10), role: 'agent', worker: null, agent: GRANT, by: 'test', at, endsAt: new Date(at.getTime() + 86_400_000) })
      await addAccessKey(tx, { id: 'key-wrong-2', name: 'wrong', hash: sha256(asAgent), start: asAgent.slice(0, 10), role: 'auditor', worker: null, agent: null, by: 'test', at, endsAt: new Date(at.getTime() + 86_400_000) })
    }, 'test')
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    for (const wrong of [asOthers, asAgent]) {
      const headers = { authorization: `Bearer ${wrong}` }
      expect((await call(program, { id: '', headers }, 'POST', '/api/v1/door/mcp', list, { accept: 'application/json, text/event-stream' })).status).toBe(401)
      expect((await call(program, { id: '', headers }, 'GET', '/api/v1/areas/finance/access-keys')).status).toBe(401)
    }
  })

  test('needs its agent, and no other role may name one', async () => {
    const endsAt = new Date(Date.now() + 86_400_000).toISOString()
    const post = (body: object) => call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'x', endsAt, ...body })
    for (const body of [{ role: 'agent' }, { role: 'agent', agent: { package: 'refund-clerk', agent: 'refund-clerk' } }, { role: 'agent', agent: { ...GRANT, workflow: 'Not An Id' } }, { role: 'agent', agent: { ...GRANT, more: 1 } }, { role: 'operator', agent: GRANT }, { role: 'agent', agent: GRANT, worker: { connection: 'prices', functions: ['f'] } }]) {
      const answer = await post(body)
      expect([body, answer.status, answer.body.error?.code]).toEqual([body, 400, 'bad_request'])
    }
    // only an administrator, and only a person
    expect((await call(program, operator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'x', role: 'agent', agent: GRANT, endsAt })).status).toBe(403)
    expect((await call(program, await addKey(program, 'finance', 'administrator'), 'POST', '/api/v1/areas/finance/access-keys', { name: 'x', role: 'agent', agent: GRANT, endsAt })).status).toBe(403)
  })

  test('opens the door and nothing else, and no other key opens the door', async () => {
    const asAgent: TestCaller = { id: '', headers: { authorization: `Bearer ${key}` } }
    for (const path of ['/api/v1/me', '/api/v1/areas/finance/runs', '/api/v1/areas/finance/access-keys', '/api/v1/areas/finance/connections', '/api/v1/areas/sales/runs']) {
      const answer = await call(program, asAgent, 'GET', path)
      expect([path, answer.status, answer.body.error.message]).toEqual([path, 403, 'This access key belongs to an agent of another kit. It can use its tools at the open door and do nothing else.'])
    }
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
    const accept = { accept: 'application/json, text/event-stream' }
    for (const caller of [administrator, operator, await addKey(program, 'finance', 'administrator'), await addKey(program, 'finance', 'operator')]) expect((await call(program, caller, 'POST', '/api/v1/door/mcp', list, accept)).status).toBe(403)
    const others: Array<Record<string, string>> = [{}, { authorization: 'Bearer nxr_' + 'A'.repeat(43) }, { authorization: `Bearer ${key}x` }, { authorization: `Basic ${btoa(`clerk:${key}`)}` }]
    for (const headers of others) expect((await call(program, { id: '', headers }, 'POST', '/api/v1/door/mcp', list, accept)).status).toBe(401)
    // what is no message is refused by its form, each with a status that the description of the API names
    const odd: Array<[number, unknown, Record<string, string>]> = [
      [400, new Blob(['{'], { type: 'application/json' }), accept],
      [400, { hello: 1 }, accept],
      [400, Array.from({ length: 101 }, (_, id) => ({ ...list, id })), accept],
      [400, list, { ...accept, 'mcp-protocol-version': '1999-01-01' }],
      [406, list, { accept: 'text/html' }],
      [413, { ...list, params: { x: 'x'.repeat(8_000_000) } }, accept],
      [415, new Blob([JSON.stringify(list)], { type: 'text/plain' }), accept],
    ]
    for (const [status, body, headers] of odd) expect([status, (await call(program, asAgent, 'POST', '/api/v1/door/mcp', body, headers)).status]).toEqual([status, status])
    // the door has one address and one way to ask
    for (const method of ['GET', 'DELETE', 'PUT']) expect([method, (await call(program, asAgent, method, '/api/v1/door/mcp')).status]).toEqual([method, 405])
  })
})

describe('the refund task through the program', () => {
  test('the agent sees its two tools with the words of the package, and the tools of the door', async () => {
    expect(await (await agent('case-tools')).tools()).toEqual(['get-invoice', 'book-refund', 'state_of_approval', 'close_case'])
    expect(await (await agent(null)).tools()).toEqual(['get-invoice', 'book-refund', 'state_of_approval'])
    expect(await (await agent(null, { older: true })).tools()).toEqual(['get-invoice', 'book-refund', 'state_of_approval'])
  })

  test('a small refund goes through, a large one waits for a person and is booked after the yes, and one above the limit of the day is refused', async () => {
    const clerk = await agent('letter 17')
    const invoice = await clerk.call('get-invoice', { invoiceId: 'inv-1' })
    expect(invoice).toMatchObject({ state: 'done', output: { id: 'inv-1', total: '900.00', refunded: '0.00' }, isError: false })

    const small = await clerk.call('book-refund', refund('inv-1', '120.00'))
    expect(small).toMatchObject({ state: 'done', isError: false, output: { id: expect.any(String) } })
    expect(booked().length).toBe(1)

    const large = await (await agent('letter 18')).call('book-refund', refund('inv-2', '700.00'))
    const approvalId = large.approvalId!
    expect([large.state, large.isError, typeof approvalId]).toEqual(['waits_for_approval', false, 'string'])
    expect(booked().length).toBe(1)
    const asker = await agent(null)
    expect((await asker.call('state_of_approval', { approvalId })).state).toBe('waits_for_approval')

    // the lead finds it in the inbox and says yes
    const inbox = await call(program, lead, 'GET', '/api/v1/areas/finance/inbox')
    expect(JSON.stringify(inbox.body)).toContain(approvalId)
    const yes = await call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })
    expect([yes.status, yes.body.error]).toEqual([200, undefined])
    // nothing happens until the agent asks: no connection was held open
    expect(booked().length).toBe(1)
    expect(await asker.call('state_of_approval', { approvalId })).toMatchObject({ state: 'done', isError: false, output: { id: expect.any(String) } })
    expect((await asker.call('state_of_approval', { approvalId })).state).toBe('done')
    expect(booked().length).toBe(2)

    // 820 of 1,000 euros are used today
    const over = await (await agent('letter 19')).call('book-refund', refund('inv-3', '250.00'))
    expect(over).toMatchObject({ state: 'refused', code: 'over_limit', isError: true })
    expect(booked().length).toBe(2)
    const state = ledgerly.state() as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string }> } }
    expect(state.ledgerly.refunds.map(({ invoiceId, amount }) => [invoiceId, amount])).toEqual([['inv-1', '120.00'], ['inv-2', '700.00']])

    // the three cases are runs of the workflow, started by the key of the agent, and people with the right role see them
    expect((await runsOfDoor()).filter(({ key: caseKey }) => caseKey.startsWith('letter 1'))).toEqual(['letter 17', 'letter 18', 'letter 19'].map((caseKey) => ({ id: expect.any(String), state: 'running', key: caseKey, by: expect.stringMatching(/^api:/) })))
    const listed = await call(program, operator, 'GET', '/api/v1/areas/finance/runs')
    expect(listed.body.runs.filter(({ workflow }: { workflow: string }) => workflow === 'refunds-by-clerk').length).toBeGreaterThanOrEqual(3)
    const [{ id: runId }] = (await runsOfDoor()).filter(({ key: caseKey }) => caseKey === 'letter 18')
    expect(await typesOf(runId)).toEqual(['run.started', 'action.asked', 'approval.asked', 'approval.said', 'approval.decided', 'action.done'])
    // the record names the key of the agent as the one who began, by the name that the administrator gave it
    const told = await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)
    expect(Object.values(told.body.keys)).toEqual(['The refund clerk of the other kit'])
  })

  test('the same call again, as a kit sends it after its own timeout, books once at Ledgerly', async () => {
    const before = booked().length
    const clerk = await agent('letter 20')
    const answers = [await clerk.call('book-refund', refund('inv-4', '10.00')), await clerk.call('book-refund', refund('inv-4', '10.00')), ...(await Promise.all([clerk.call('book-refund', refund('inv-4', '10.00')), clerk.call('book-refund', refund('inv-4', '10.00'))]))]
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1)
    expect(answers[0]!.state).toBe('done')
    expect(booked().length).toBe(before + 1)
  })

  test('a client of the older MCP version does the same', async () => {
    const before = booked().length
    const clerk = await agent('letter 21', { older: true })
    expect(await clerk.call('book-refund', refund('inv-5', '10.00'))).toMatchObject({ state: 'done', isError: false })
    expect(await clerk.call('close_case', {})).toMatchObject({ state: 'done' })
    expect(booked().length).toBe(before + 1)
    expect((await runsOfDoor()).find(({ key: caseKey }) => caseKey === 'letter 21')!.state).toBe('done')
  })
})

describe('what holds an outside agent back', () => {
  test('without its identity nothing leaves the Runtime, and with it again the calls go on', async () => {
    const clerk = await agent('letter 30')
    expect((await call(program, administrator, 'DELETE', IDENTITY)).status).toBe(204)
    const before = ledgerly.calls.length
    const refused = await clerk.call('get-invoice', { invoiceId: 'inv-6' })
    expect(refused).toMatchObject({ state: 'refused', isError: true })
    expect((await clerk.call('book-refund', refund('inv-6', '10.00'))).state).toBe('refused')
    expect(ledgerly.calls.length).toBe(before)
    expect((await call(program, administrator, 'PUT', IDENTITY, { sponsor: lead.id, until: day, connections: { ledgerly: 'ledgerly' } })).status).toBe(200)
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-6' })).state).toBe('done')
  })

  test('a stop of the agent holds at its next call, and after it is lifted the case goes on in the same run', async () => {
    const clerk = await agent('letter 40')
    expect((await clerk.call('book-refund', refund('inv-7', '10.00'))).state).toBe('done')
    const [before, callsBefore] = [booked().length, ledgerly.calls.length]
    // "end" ends the runs that came to the agent inside the Runtime. A run of an agent of another kit is refused and stays open
    const set = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'agent', id: 'refund-clerk', form: 'end', reason: 'The clerk books too much.' })
    expect([set.status, set.body.error]).toEqual([201, undefined])
    expect(await clerk.call('book-refund', refund('inv-8', '10.00'))).toMatchObject({ state: 'refused', code: 'stopped', isError: true })
    expect(await clerk.call('get-invoice', { invoiceId: 'inv-8' })).toMatchObject({ state: 'refused', code: 'stopped' })
    // a new case does not get around it
    expect(await (await agent('letter 41')).call('book-refund', refund('inv-8', '10.00'))).toMatchObject({ state: 'refused', code: 'stopped' })
    expect([booked().length, ledgerly.calls.length]).toEqual([before, callsBefore])

    expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${set.body.stop.stopId}`, { reason: 'It is repaired.' })).status).toBeLessThan(300)
    expect((await clerk.call('book-refund', refund('inv-8', '10.00'))).state).toBe('done')
    expect((await runsOfDoor()).filter(({ key: caseKey }) => caseKey === 'letter 40').map(({ state }) => state)).toEqual(['running'])
  })

  test('an operator ends one run of the agent, or every run of its workflow: the record says who, and the case goes on with a new run', async () => {
    const clerk = await agent('letter 42')
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-9' })).state).toBe('done')
    const { id: runId } = (await runsOfDoor()).find(({ key: caseKey }) => caseKey === 'letter 42')!
    const one = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'run', id: runId, form: 'end', reason: 'This letter was a mistake.' })
    expect([one.status, one.body.error]).toEqual([201, undefined])
    await until('the run is canceled', async () => (await runsOfDoor()).find(({ id }) => id === runId)!.state === 'canceled')
    // the read, then the stop of the operator, then the end
    expect(await typesOf(runId)).toEqual(['run.started', 'action.asked', 'action.done', 'run.stopped', 'run.finished'])
    // the agent works on: its case has a new run
    await until('the stop of the run that is over is closed', async () => ((await call(program, operator, 'GET', '/api/v1/areas/finance/stops')).body.stops as Array<{ stopId: string }>).every(({ stopId }) => stopId !== one.body.stop.stopId))
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-9' })).state).toBe('done')
    expect((await runsOfDoor()).filter(({ key: caseKey }) => caseKey === 'letter 42').map(({ state }) => state)).toEqual(['canceled', 'running'])

    const all = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'workflow', id: 'refunds-by-clerk', form: 'end', reason: 'The whole thing is looked at.' })
    expect([all.status, all.body.error]).toEqual([201, undefined])
    await until('the open runs of the workflow are ended', async () => (await runsOfDoor()).every(({ state }) => state !== 'running' && state !== 'queued'))
    const before = ledgerly.calls.length
    expect(await clerk.call('get-invoice', { invoiceId: 'inv-9' })).toMatchObject({ state: 'refused', code: 'stopped' })
    expect(ledgerly.calls.length).toBe(before)
    expect((await call(program, operator, 'DELETE', `/api/v1/areas/finance/stops/${all.body.stop.stopId}`, { reason: 'It is in order.' })).status).toBeLessThan(300)
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-9' })).state).toBe('done')
  })

  test('a run has the deadline of its workflow, and the part of the program ends one whose time is over', async () => {
    const clerk = await agent('letter 60')
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-11' })).state).toBe('done')
    const { id: runId } = (await runsOfDoor()).find(({ key: caseKey }) => caseKey === 'letter 60')!
    // three days from the first call, as the workflow of the package says
    expect((await t.owner`select round(extract(epoch from deadline_at - created_at))::int as seconds from runs where id = ${runId}`) as Array<{ seconds: number }>).toEqual([{ seconds: 3 * 86_400 }])
    expect((await t.owner`update runs set deadline_at = now() - interval '1 minute' where id = ${runId} returning id`).length).toBe(1)
    // a second program beside the first, with this part alone: it looks at its start
    const second = await t.start({ env: t.env, parts: ({ door }) => [door] })
    try {
      await until('the run is overdue', async () => (await runsOfDoor()).find(({ id }) => id === runId)!.state === 'overdue')
    } finally {
      await second.stop()
    }
    expect(await typesOf(runId)).toEqual(['run.started', 'action.asked', 'action.done', 'run.finished'])
    // the case goes on with a new run and a new deadline
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-11' })).state).toBe('done')
    expect((await runsOfDoor()).filter(({ key: caseKey }) => caseKey === 'letter 60').map(({ state }) => state)).toEqual(['overdue', 'running'])
  })

  test('what the door sends back before it reads the message is an error of the protocol, with the same status and headers, and other addresses answer as before', async () => {
    const list = { jsonrpc: '2.0', id: 7, method: 'tools/list' }
    const accept = { accept: 'application/json, text/event-stream' }
    const asked = async (headers: Record<string, string>) => {
      const answer = await fetch(`${program.url}/api/v1/door/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...accept, ...headers }, body: JSON.stringify(list) })
      return { status: answer.status, type: answer.headers.get('content-type'), challenge: answer.headers.get('www-authenticate'), body: (await answer.json()) as { jsonrpc?: string; id?: unknown; error: { code: unknown; message: string; data?: Record<string, unknown> } } }
    }
    const operatorKey = await addKey(program, 'finance', 'operator')
    const cases = [
      { headers: {} as Record<string, string>, status: 401, code: 'not_signed_in', message: 'Sign in first, or send an access key.' },
      { headers: { authorization: `Bearer nxd_${'z'.repeat(43)}` }, status: 401, code: 'not_signed_in', message: 'This access key is not known here, or it has ended.' },
      { headers: operatorKey.headers as Record<string, string>, status: 403, code: 'forbidden', message: expect.any(String) },
    ]
    for (const { headers, status, code, message } of cases) {
      const answer = await asked(headers)
      expect([answer.status, answer.type]).toEqual([status, 'application/json;charset=utf-8'])
      // the client of the Model Context Protocol for Python reads exactly this: an error of JSON-RPC 2.0 with a whole number and words.
      // The number is the HTTP status: a kit that shows its model the number alone says "429" then, and not "the connection was closed"
      expect(answer.body).toEqual({ jsonrpc: '2.0', id: null, error: { code: status, message, data: { code, requestId: expect.any(String) } } })
    }
    // who sends no key is still told how to come: the header of HTTP stays
    expect((await asked({})).challenge).toBe('Bearer')
    // the kit of the protocol answers its own refusals in the same form, with its own numbers, so every error at this address is read in one way.
    // The description of the API names each of these answers: `described` fails for one that does not stand there
    const sent = async (body: string, headers: Record<string, string> = {}) => {
      const answer = await fetch(`${program.url}/api/v1/door/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...accept, authorization: `Bearer ${key}`, ...headers }, body })
      described('POST', '/api/v1/door/mcp', answer.status)
      const text = await answer.text()
      return [answer.status, text === '' ? null : JSON.parse(text)]
    }
    const itsOwn = (code: number, words: string) => ({ jsonrpc: '2.0', id: null, error: { code, message: expect.stringContaining(words) } })
    expect(await sent(JSON.stringify(list), { accept: 'application/json' })).toEqual([406, itsOwn(-32000, 'Not Acceptable')])
    expect(await sent(JSON.stringify(list), { 'content-type': 'text/plain' })).toEqual([415, itsOwn(-32000, 'Unsupported Media Type')])
    expect(await sent('{no json')).toEqual([400, itsOwn(-32700, 'Parse error')])
    expect(await sent(JSON.stringify({ hello: 1 }))).toEqual([400, itsOwn(-32600, 'not a valid JSON-RPC message')])
    expect(await sent(JSON.stringify(Array.from({ length: 101 }, (_, id) => ({ ...list, id }))))).toEqual([400, itsOwn(-32600, 'must not exceed 100')])
    expect(await sent(JSON.stringify(list), { 'mcp-protocol-version': '1999-01-01' })).toEqual([400, itsOwn(-32000, 'Unsupported protocol version')])
    expect(await sent(JSON.stringify({ ...list, params: { more: 'x'.repeat(1_100_000) } }))).toEqual([413, itsOwn(-32000, 'Payload Too Large')])
    // a notification gets no answer, as the protocol says
    expect(await sent(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).toEqual([202, null])
    // every other address of the Runtime keeps the form that its programs read
    const elsewhere = await call(program, { id: '', headers: { authorization: `Bearer nxd_${'z'.repeat(43)}` } }, 'GET', '/api/v1/areas/finance/access-keys')
    expect([elsewhere.status, elsewhere.body]).toEqual([401, { error: { code: 'not_signed_in', message: 'This access key is not known here, or it has ended.', requestId: expect.any(String) } }])
    // a GET is no request of the protocol that the door reads: a client asks so for a stream, and the answer 405 tells it that there is none
    const stream = await fetch(`${program.url}/api/v1/door/mcp`, { headers: { accept: 'text/event-stream', authorization: `Bearer ${key}` } })
    expect([stream.status, stream.headers.get('allow')]).toEqual([405, 'POST'])
  })

  test('a key that was revoked is refused at the next request', async () => {
    const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'A second key of the clerk', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    const second = await agent('letter 50', { key: made.body.key })
    expect((await second.call('get-invoice', { invoiceId: 'inv-10' })).state).toBe('done')
    expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/access-keys/${made.body.id}`)).status).toBe(204)
    const refused = await second.call('get-invoice', { invoiceId: 'inv-10' }).then(() => 'answered', (error: Error) => error.message)
    expect(refused).toMatch(/401|not known here|Unauthorized/i)
  })

  test('a program that is about to end sends the agent away, so that it asks the next one', async () => {
    const clerk = await agent('letter 70')
    const before = ledgerly.calls.length
    program.runtime.stopping = true
    try {
      const answer = await call(program, { id: '', headers: { authorization: `Bearer ${key}` } }, 'POST', '/api/v1/door/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { accept: 'application/json, text/event-stream' })
      expect([answer.status, answer.headers.get('retry-after'), answer.body.error.data.code]).toEqual([503, '1', 'unavailable'])
      // in the form of the protocol, so that the client of a kit shows these words and not only "the server returned an error"
      expect(answer.body).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: 503, message: 'This Runtime ends. Ask again in a moment.' } })
      expect(await clerk.call('get-invoice', { invoiceId: 'inv-12' }).then(() => 'answered', () => 'not answered')).toBe('not answered')
    } finally {
      program.runtime.stopping = false
    }
    expect(ledgerly.calls.length).toBe(before)
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-12' })).state).toBe('done')
  })

  test('the key of another area gets nothing of this one', async () => {
    // the same package and agent, said by a key of the area `sales`, where nothing is installed
    const other = await addKey(program, 'sales', 'agent', { agent: GRANT })
    const stranger = await agent('letter 17', { key: other.headers.authorization!.slice('Bearer '.length) })
    expect(await stranger.tools()).toEqual(['state_of_approval', 'close_case'])
    const before = ledgerly.calls.length
    expect(await stranger.call('get-invoice', { invoiceId: 'inv-1' }).then(({ isError }) => (isError ? 'refused' : 'done'), () => 'refused')).toBe('refused')
    expect((await stranger.call('close_case', {})).state).toBe('refused')
    const [waiting] = (await t.owner`select id from approvals where area_id = 'finance' limit 1`) as Array<{ id: string }>
    expect(await stranger.call('state_of_approval', { approvalId: waiting!.id })).toMatchObject({ state: 'refused', code: 'not_valid', message: 'There is no such approval for you.' })
    expect(ledgerly.calls.length).toBe(before)
    expect((await t.owner`select count(*)::int as n from runs where area_id = 'sales'`) as Array<{ n: number }>).toEqual([{ n: 0 }])
  })
})

describe('more than one key of an agent (#1473)', () => {
  test('an administrator who approves too makes a second key and asks with it in an open case: their yes is refused, and the record names the key of each call', async () => {
    // a new day for the limit of the agent, which the tests above have used up
    await t.owner`update limit_counters set reserved = 0, spent = 0`
    const otis = await addPerson(program, 'Otis', { finance: ['administrator', 'finance-lead'] })
    const made = await call(program, otis, 'POST', '/api/v1/areas/finance/access-keys', { name: 'The key that Otis made', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect([made.status, made.body.error]).toEqual([201, undefined])
    const before = booked().length

    // the agent begins its case with the key that Ada made, and the second key asks for the refund in the same case
    expect((await (await agent('letter 73')).call('get-invoice', { invoiceId: 'inv-9' })).state).toBe('done')
    const second = await agent('letter 73', { key: made.body.key })
    const large = await second.call('book-refund', refund('inv-9', '700.00'))
    const approvalId = large.approvalId!
    expect([large.state, typeof approvalId]).toEqual(['waits_for_approval', 'string'])
    const runs = (await runsOfDoor()).filter(({ key: caseKey }) => caseKey === 'letter 73')
    expect(runs.length).toBe(1)
    const runId = runs[0]!.id

    // Otis made the key that asked: no yes of theirs. Lena made no key
    const own = await call(program, otis, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })
    expect([own.status, own.body.outcome, own.body.problem?.code]).toEqual([200, 'refused', 'own'])
    expect((await second.call('state_of_approval', { approvalId })).state).toBe('waits_for_approval')
    expect(booked().length).toBe(before)
    const yes = await call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })
    expect([yes.status, yes.body.outcome, yes.body.problem]).toEqual([200, 'taken', null])
    expect((await second.call('state_of_approval', { approvalId })).state).toBe('done')
    expect(booked().length).toBe(before + 1)

    // an auditor reads who asked with which key, by the names that the administrators gave the keys
    const told = await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)
    const events = told.body.events as Array<{ actor: { kind: string; id?: string; key?: string }; event: { type: string } }>
    expect(events.map(({ actor, event }) => `${event.type}: ${actor.key === undefined ? actor.kind : told.body.keys[actor.key]}`)).toEqual([
      'run.started: system',
      'action.asked: The refund clerk of the other kit',
      'action.done: The refund clerk of the other kit',
      'action.asked: The key that Otis made',
      'approval.asked: system',
      'approval.said: person',
      'approval.decided: person',
      'action.done: The key that Otis made',
    ])
    expect(events.filter(({ actor }) => actor.key !== undefined).every(({ actor }) => actor.kind === 'agent' && actor.id === 'refund-clerk')).toBe(true)
    // the key itself is in no answer, only its id and its name
    expect(JSON.stringify(told.body)).not.toContain(made.body.key)
    expect(JSON.stringify(told.body)).not.toContain(key)
  })
})

describe('a yes for a run that is ended (#1473)', () => {
  test('a person says yes, and an operator ends the run before the agent asks again: the yes is taken back, nothing is booked, and the agent hears a no', async () => {
    await t.owner`update limit_counters set reserved = 0, spent = 0`
    const before = booked().length
    const clerk = await agent('letter 88')
    // an invoice that no other test of this file has a refund for: a second refund of one invoice is another matter (`key_reused`)
    expect((await clerk.call('get-invoice', { invoiceId: 'inv-13' })).state).toBe('done')
    const large = await clerk.call('book-refund', refund('inv-13', '650.00'))
    const approvalId = large.approvalId!
    expect([large.state, large.code]).toEqual(['waits_for_approval', undefined])
    const runId = (await runsOfDoor()).find(({ key: caseKey }) => caseKey === 'letter 88')!.id
    const yes = await call(program, lead, 'POST', `/api/v1/areas/finance/approvals/${approvalId}/decide`, { answer: 'yes' })
    expect([yes.status, yes.body.outcome]).toEqual([200, 'taken'])

    const end = await call(program, operator, 'POST', '/api/v1/areas/finance/stops', { covers: 'run', id: runId, form: 'end', reason: 'This letter was a mistake.' })
    expect([end.status, end.body.error]).toEqual([201, undefined])
    await until('the run is canceled', async () => (await runsOfDoor()).find(({ id }) => id === runId)!.state === 'canceled')
    await until('the stop of the run that is over is closed', async () => ((await call(program, operator, 'GET', '/api/v1/areas/finance/stops')).body.stops as Array<{ stopId: string }>).every(({ stopId }) => stopId !== end.body.stop.stopId))

    expect(await clerk.call('state_of_approval', { approvalId })).toMatchObject({ state: 'refused', code: 'approval_refused', isError: true })
    expect(booked().length).toBe(before)
    expect((await t.owner`select state from approvals where id = ${approvalId}`) as Array<{ state: string }>).toEqual([{ state: 'withdrawn' }])
    // the record has the yes, the end by the operator, that the yes was taken back, and the no to the agent
    expect((await typesOf(runId)).slice(4)).toEqual(['approval.asked', 'approval.said', 'approval.decided', 'run.stopped', 'approval.decided', 'run.finished', 'action.refused'])
    // nothing of the limit of the day is used or held
    expect((await t.owner`select reserved, spent from limit_counters`) as Array<{ reserved: string; spent: string }>).toEqual([{ reserved: expect.stringMatching(/^0(\.0+)?$/), spent: expect.stringMatching(/^0(\.0+)?$/) }])
  })
})

describe('a new release while a case is open (#1473)', () => {
  test('the list of the open case keeps the fields of its release and its calls go through as that list says, and a new case gets the new fields', async () => {
    await t.owner`update limit_counters set reserved = 0, spent = 0`
    const before = booked().length
    const open = await agent('letter 90')
    expect((await open.call('get-invoice', { invoiceId: 'inv-12' })).state).toBe('done')
    expect(await open.needs('book-refund')).toEqual(['invoiceId', 'amount', 'reason'])

    // the next release of the package: a refund wants a note too
    const action = 'ontology/actions/book-refund.yaml'
    const newerId = await installedRelease(program, {
      files,
      version: '1.1.0',
      change: { [action]: ['  required: [invoiceId, amount, reason]\noutput:', '    note: { type: string, maxLength: 200 }\n  required: [invoiceId, amount, reason, note]\noutput:'] },
    })
    const by = { actor: { kind: 'person', id: 'test' }, reason: 'For a test' } as const
    expect((await program.runtime.releases.activate({ areaId: 'finance', releaseId: newerId, ...by })).kind).not.toBe('refused')
    try {
      for (const older of [false, true]) {
        const [same, fresh, bare] = [await agent('letter 90', { older }), await agent(`letter 91 ${older}`, { older }), await agent(null, { older })]
        expect([older, await same.needs('book-refund')]).toEqual([older, ['invoiceId', 'amount', 'reason']])
        expect([older, await fresh.needs('book-refund')]).toEqual([older, ['invoiceId', 'amount', 'reason', 'note']])
        expect([older, await bare.needs('book-refund')]).toEqual([older, ['invoiceId', 'amount', 'reason', 'note']])
      }
      // the open case, as its list says: booked. A new case, as its list says: booked. A new case with the fields of before: refused
      expect((await open.call('book-refund', refund('inv-12', '10.00'))).state).toBe('done')
      const fresh = await agent('letter 92')
      expect((await fresh.call('book-refund', { ...refund('inv-11', '10.00'), note: 'As agreed on the phone' })).state).toBe('done')
      expect(await (await agent('letter 93')).call('book-refund', refund('inv-10', '10.00'))).toMatchObject({ state: 'refused', code: 'bad_input', isError: true })
      expect(booked().length).toBe(before + 2)
      const versions = (await t.owner`
        select c.key, l.version from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join releases l on l.area_id = r.area_id and l.id = r.release_id
        where c.key in ('letter 90', 'letter 92') and r.ended_at is null order by c.key`) as Array<{ key: string; version: string }>
      expect(versions.map(({ key: caseKey, version }) => [caseKey, version])).toEqual([['letter 90', '1.0.0'], ['letter 92', '1.1.0']])

      // the agent closes its case: the next list of this case is the new one
      expect((await (await agent('letter 90')).call('close_case', {})).state).toBe('done')
      expect(await (await agent('letter 90')).needs('book-refund')).toEqual(['invoiceId', 'amount', 'reason', 'note'])
    } finally {
      const back = await program.runtime.releases.activate({ areaId: 'finance', releaseId, ...by })
      expect(back.kind).not.toBe('refused')
    }
    // with the first release active again, the case that began with the newer one keeps the newer fields
    expect(await (await agent('letter 92')).needs('book-refund')).toEqual(['invoiceId', 'amount', 'reason', 'note'])
    expect(await (await agent('letter 94')).needs('book-refund')).toEqual(['invoiceId', 'amount', 'reason'])
  })
})

describe('what the Console is told about it', () => {
  const agentsOf = async (area: string) => (await call(program, operator, 'GET', `/api/v1/areas/${area}/agents`)).body.agents as Array<{ id: string; level: string; door: { keys: number; runs: number; runsWithoutCase: number } | null }>
  /** What the database has of the runs of the door, counted by hand. */
  const counted = async (): Promise<{ runs: number; bare: number; keys: number }> =>
    ((await t.owner`
      select count(*)::int as runs, count(*) filter (where not door_case)::int as bare, (select count(*)::int from access_keys where area_id = 'finance' and role = 'agent' and revoked_at is null and ends_at > now()) as keys
      from runs where area_id = 'finance' and door_agent = 'refund-clerk'`) as Array<{ runs: number; bare: number; keys: number }>)[0]!

  test('the agent is "governed", with its keys that are valid and how often it came without a case id', async () => {
    const before = await counted()
    // two calls of a program that names no case, and one case with two calls
    const bare = await agent(null)
    expect((await bare.call('get-invoice', { invoiceId: 'inv-11' })).state).toBe('done')
    expect((await bare.call('get-invoice', { invoiceId: 'inv-11' })).state).toBe('done')
    const named = await agent('letter 90')
    expect((await named.call('get-invoice', { invoiceId: 'inv-11' })).state).toBe('done')
    expect((await named.call('get-invoice', { invoiceId: 'inv-12' })).state).toBe('done')
    const now = await counted()
    expect([now.runs - before.runs, now.bare - before.bare]).toEqual([3, 2])

    const [clerk] = await agentsOf('finance')
    // the keys of the tests above that were revoked do not count
    expect(now.keys).toBeGreaterThan(0)
    expect(clerk).toMatchObject({ id: 'refund-clerk', level: 'governed', door: { keys: now.keys, runs: now.runs, runsWithoutCase: now.bare } })
    const one = (await call(program, auditor, 'GET', '/api/v1/areas/finance/agents/refund-clerk/refund-clerk')).body.agent
    expect([one.level, one.door]).toEqual(['governed', { keys: now.keys, runs: now.runs, runsWithoutCase: now.bare }])
  })

  test('a run of the door is marked in the list and on its own, with whether the agent named a case', async () => {
    const { runs } = (await call(program, auditor, 'GET', '/api/v1/areas/finance/runs?limit=200')).body as { runs: Array<{ id: string; caseKey: string; door: { agent: string; namedCase: boolean } | null }> }
    const rows = (await t.owner`select id, door_case as named from runs where area_id = 'finance' order by id`) as Array<{ id: string; named: boolean }>
    expect(runs.map(({ id, door }) => [id, door]).sort()).toEqual(rows.map(({ id, named }) => [id, { agent: 'refund-clerk', namedCase: named }]).sort())
    expect(runs.some(({ door }) => door?.namedCase === false) && runs.some(({ door }) => door?.namedCase === true)).toBe(true)
    const bare = runs.find(({ door }) => door?.namedCase === false)!
    expect((await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${bare.id}`)).body).toMatchObject({ id: bare.id, caseKey: `call ${bare.id}`, door: { agent: 'refund-clerk', namedCase: false } })
    const named = runs.find(({ caseKey }) => caseKey === 'letter 90')!
    expect((await call(program, auditor, 'GET', `/api/v1/areas/finance/runs/${named.id}`)).body).toMatchObject({ door: { agent: 'refund-clerk', namedCase: true } })
  })

  test('a key that is revoked counts no more, and what came through the door before is still told', async () => {
    const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name: 'A key for one moment', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    const { keys, runs } = await counted()
    expect((await agentsOf('finance'))[0]!.door!.keys).toBe(keys)
    expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/access-keys/${made.body.id}`)).status).toBe(204)
    expect((await agentsOf('finance'))[0]).toMatchObject({ level: 'governed', door: { keys: keys - 1, runs } })
    // a key whose last day is over: the clock of the database is not moved here, so the store's own test has it (areas.integration.ts)
  })
})

describe('too many requests of one key (#1473)', () => {
  const MOST = 5
  const accept = { accept: 'application/json, text/event-stream' }
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  /** A call whose input does not fit: without a case id each one is a case and a run of its own, and nothing ever makes two of them the same. */
  const doesNotFit = (n: number) => ({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name: 'book-refund', arguments: { invoiceId: n } } })
  const ask = (at: Program, bearer: string, body: unknown) => call(at, { id: '', headers: { authorization: `Bearer ${bearer}` } }, 'POST', '/api/v1/door/mcp', body, accept)
  const newKey = async (name: string): Promise<{ id: string; key: string }> => {
    const made = await call(program, administrator, 'POST', '/api/v1/areas/finance/access-keys', { name, role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
    expect(made.status).toBe(201)
    return { id: made.body.id, key: made.body.key }
  }
  /** The message of the protocol in an answer: a client that names no version gets it as the one event of a stream. */
  const messageOf = (body: unknown): { result?: unknown } => (typeof body === 'string' ? JSON.parse(body.split('\n').find((line) => line.startsWith('data: '))!.slice('data: '.length)) : body) as { result?: unknown }
  const linesOf = (keyId: string) => t.lines.filter(({ event, key: of }) => event === 'door_too_many_requests' && of === keyId)

  /** A second process of the same installation, whose area lets a key send five requests in a minute. Its clock stands ten seconds after a full minute. */
  let small: Program
  let clock: ManualClock
  beforeAll(async () => {
    clock = new ManualClock(new Date((Math.floor(Date.now() / 60_000) + 1) * 60_000 + 10_000))
    small = await t.start({ clock, env: t.env, parts: () => [] }, t.settings((text) => text.replace('areas:\n  finance:\n', `areas:\n  finance:\n    doorRequestsPerMinute: ${MOST}\n`)))
    expect(small.runtime.settings.areas.map(({ id, doorRequestsPerMinute }) => [id, doorRequestsPerMinute])).toEqual([['finance', MOST], ['sales', 300]])
  })

  test('100 calls at once that do not fit and name no case: five make a run, 95 get 429 with the seconds that are left of the minute and make nothing', async () => {
    const circle = await newKey('A clerk that runs in a circle')
    const [runsBefore, eventsBefore] = [(await runsOfDoor()).length, ((await t.owner`select count(*)::int as n from run_events`) as Array<{ n: number }>)[0]!.n]
    const answers = await Promise.all(Array.from({ length: 100 }, (_, n) => ask(small, circle.key, doesNotFit(n + 1))))
    const went = answers.filter(({ status }) => status === 200)
    const sentBack = answers.filter(({ status }) => status === 429)
    expect([went.length, sentBack.length]).toEqual([MOST, 100 - MOST])
    // what went on was answered by the gateway, as before: the input does not fit
    for (const { body } of went) expect(messageOf(body).result).toMatchObject({ isError: true, structuredContent: { state: 'refused', code: 'bad_input' } })
    for (const { headers, body } of sentBack) {
      expect(headers.get('retry-after')).toBe('50')
      expect(body).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: { code: 429, message: 'This access key has sent 5 requests in this minute. That is the most for one key. Ask again in 50 seconds.', data: { code: 'too_many', reason: 'door_requests', requestId: expect.any(String) } },
      })
    }
    const made = (await runsOfDoor()).slice(runsBefore)
    expect(made.map(({ by }) => by)).toEqual(Array.from({ length: MOST }, () => `api:${circle.id}`))
    // the 95 left nothing: no case, no run, no line in a record. The log of the program has one line for the key, not 95
    const events = ((await t.owner`select count(*)::int as n from run_events where run_id = any(${made.map(({ id }) => id)})`) as Array<{ n: number }>)[0]!.n
    expect(((await t.owner`select count(*)::int as n from run_events`) as Array<{ n: number }>)[0]!.n - eventsBefore).toBe(events)
    expect(linesOf(circle.id)).toEqual([expect.objectContaining({ level: 'warn', area: 'finance', key: circle.id, package: 'refund-clerk', agent: 'refund-clerk', mostInAMinute: MOST })])
    expect(JSON.stringify(linesOf(circle.id))).not.toContain(circle.key)

    // the other key of the same agent has its own count, and the other process counts for itself
    expect((await ask(small, key, list)).status).toBe(200)
    expect((await ask(program, circle.key, list)).status).toBe(200)

    // a list counts like a call. One second before the minute is over the answer says one second, and then the key has five again
    await clock.advance(49_000)
    expect([(await ask(small, circle.key, list)).status, (await ask(small, circle.key, list)).headers.get('retry-after')]).toEqual([429, '1'])
    await clock.advance(1000)
    const next = []
    for (let n = 0; n < MOST + 2; n += 1) next.push(await ask(small, circle.key, list))
    expect(next.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 429, 429])
    expect(next.at(-1)!.headers.get('retry-after')).toBe('60')
    expect(linesOf(circle.id)).toHaveLength(2)
    expect((await runsOfDoor()).length).toBe(runsBefore + MOST)
    expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/access-keys/${circle.id}`)).status).toBe(204)
  })

  test('a request with a key that is not valid is refused as before and uses up nothing of anybody', async () => {
    const mine = await newKey('A clerk beside a stranger')
    await clock.advance(60_000)
    const wrong = `nxd_${'z'.repeat(43)}`
    const strangers = await Promise.all(Array.from({ length: 30 }, () => ask(small, wrong, list)))
    expect([...new Set(strangers.map(({ status }) => status))]).toEqual([401])
    const own = []
    for (let n = 0; n < MOST; n += 1) own.push((await ask(small, mine.key, list)).status)
    expect(own).toEqual([200, 200, 200, 200, 200])
    // a key that was taken back is told so, and not to come again later
    expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/access-keys/${mine.id}`)).status).toBe(204)
    expect((await ask(small, mine.key, list)).status).toBe(401)
  })

  test('the official clients of both versions get an error of the connection and no answer of a tool, and go on in the next minute', async () => {
    for (const older of [false, true]) {
      const mine = await newKey(`A clerk with the ${older ? 'older' : 'newer'} client`)
      await clock.advance(60_000)
      const clerk = await agent(`letter 9${older ? 1 : 2}`, { key: mine.key, older, at: small })
      const told: string[] = []
      for (let n = 0; n < MOST + 1; n += 1) told.push(await clerk.call('get-invoice', { invoiceId: 'inv-11' }).then(({ state }) => state, (error: Error) => `error: ${error.message}`))
      // a client says hello before its first call: the newer one with one request, the older one with two. They count too
      const done = MOST - (older ? 2 : 1)
      expect(told.slice(0, done)).toEqual(Array.from({ length: done }, () => 'done'))
      for (const words of told.slice(done)) expect(words).toMatch(/^error: .*(429|too_many|Too Many)/i)
      // and the words of the door reach the program, with the seconds to wait
      for (const words of told.slice(done)) expect(words).toMatch(/This access key has sent 5 requests in this minute\. That is the most for one key\. Ask again in \d+ seconds?\./)
      await clock.advance(60_000)
      expect((await clerk.call('get-invoice', { invoiceId: 'inv-11' })).state).toBe('done')
      expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/access-keys/${mine.id}`)).status).toBe(204)
    }
  })

  test('without a setting a key has 300 requests in a minute, so 100 calls at once go through', async () => {
    expect(program.runtime.settings.areas.map(({ doorRequestsPerMinute }) => doorRequestsPerMinute)).toEqual([300, 300])
  })
})

describe('the program is told to stop while a booking is out at Ledgerly', () => {
  for (const older of [true, false]) {
    test(`a client of ${older ? 'an older version of the protocol, whose answer is written as a stream,' : 'the version 2026-07-28'} still gets its answer, and the refund is booked once`, async () => {
      // the tests above have used the limit of the day as they needed it
      await t.owner`update limit_counters set reserved = 0, spent = 0`
      // a second program beside the first, so that the stop is its own. It has the part that waits for calls that are out; the engine is
      // left out, because one process can have only one
      const second = await t.start({ env: t.env, parts: ({ actions, door }) => [actions, door] })
      try {
        const clerk = await agent(`letter at the stop, ${older ? 'older' : 'newer'} client`, { older, at: second })
        const slow = await fetch(`${ledgerly.url}/_dev/faults`, { method: 'POST', body: JSON.stringify({ fault: 'slow', ms: 1500, system: 'ledgerly', method: 'POST', path: '/refunds' }) })
        expect(slow.status).toBeLessThan(300)
        const before = booked().length
        const answer = clerk.call('book-refund', refund(older ? 'inv-14' : 'inv-15', '10.00')).catch((err: unknown) => ({ state: `no answer: ${String(err)}` }))
        await until('Ledgerly works on the call', async () => ((await (await fetch(`${ledgerly.url}/_dev/faults`)).json()) as { waiting: unknown[] }).waiting.length === 0)
        // as SIGTERM does it: the program waits for the call that is out, and then for the answers that are on their way
        const stopped = second.stop()
        expect(await answer).toMatchObject({ state: 'done', output: { id: expect.any(String) } })
        await stopped
        expect(booked().length - before).toBe(1)
      } finally {
        await second.stop()
      }
    })
  }
})
