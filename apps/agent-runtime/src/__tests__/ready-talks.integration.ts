/** A key for one example of an agent (TLK-3): with it a program talks with this one agent over A2A or MCP, in the name of whoever has made it. The example "helpdesk". */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { ProgramMay } from '@nexgile/agent-runtime/store'
import { type AskedWorld, askedWorld } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, withDamage } from './helpdesk.ts'
import { TokenService } from './token-service.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let service: TokenService
let w: AskedWorld
/** Makes keys and talks with the agent. */
let mia: Talker
/** Makes keys and does not talk with it. */
let ada: TestCaller
let olga: TestCaller

const AREA = '/api/v1/areas/finance'
beforeAll(async () => {
  service = await TokenService.start()
  const settings = (text: string): string => world.settings(service.settings(text)).replace(/^ {4}features: \[chat\]\n/gm, '')
  w = await askedWorld(settings, undefined, ['a2a', 'answer_sources', 'files', 'chat', 'budgets', 'settings', 'programs'])
  await helpdeskIn(w.program, withDamage())
  mia = new Talker(() => w.program, await addPerson(w.program, 'Mia', { finance: ['administrator', 'employee'] }))
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  olga = await addPerson(w.program, 'Olga', { finance: ['operator'] })
})
afterAll(async () => {
  await w?.drop()
  await Promise.all([world.stop(), service?.stop()])
})
beforeEach(() => {
  world.script = () => 'Good morning.'
  world.heard.length = 0
})

const grant = (...may: ProgramMay[]) => ({ package: 'helpdesk', kind: 'agent', name: 'refunds', may })
const make = (program: object, by: TestCaller = mia.who) => call(w.program, by, 'POST', `${AREA}/access-keys`, { name: 'The till', role: 'program', program, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
async function keyFor(...may: ProgramMay[]): Promise<TestCaller> {
  const { status, body } = await make(grant(...may))
  if (status !== 201) throw new Error(JSON.stringify(body))
  return { id: body.id, headers: { authorization: `Bearer ${body.key}` } }
}
const talksOf = async (who: Talker): Promise<any[]> => (await who.ask('GET', '/conversations')).body.conversations
const address = `${AREA}/agents/helpdesk/refunds/mcp`
async function toolOf(who: TestCaller, mode: { pin: '2026-07-28' } | 'legacy' = { pin: '2026-07-28' }) {
  const client = new Client({ name: 'a-kit', version: '1.0.0' }, { versionNegotiation: { mode } })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${w.program.url}${address}`), { requestInit: { headers: who.headers } }))
  return {
    client,
    use: async (name: string, input: Record<string, unknown>): Promise<any> => {
      const { structuredContent, isError } = (await client.callTool({ name, arguments: input })) as any
      return { ...structuredContent, isError: isError === true }
    },
  }
}

describe('a key for an agent', () => {
  test('is made by somebody who may talk with it, and by nobody else', async () => {
    const { status, body } = await make(grant('talk'), ada)
    expect([status, body.error.message]).toEqual([400, 'The key speaks in your name, and you may not talk with this agent. Somebody who may talk with it makes the key.'])
    expect((await make(grant('start'))).status).toBe(400)
    expect((await make({ ...grant('tool'), name: 'nobody' })).status).toBe(400)
  })

  test('for A2A waits until an administrator has opened the agent, and then talks as whoever made it', async () => {
    expect((await make(grant('talk'))).body.error.reason).toBe('not_open_for_others')
    for (const [path, body] of [['asked/offers', { kind: 'agent', package: 'helpdesk', name: 'refunds', on: true, callers: [], seen: 0, reason: 'The till asks it.' }], ['asked/switch', { on: true, seen: 0, reason: 'The till asks it.' }]] as const) {
      expect((await call(w.program, ada, 'POST', `${AREA}/${path}`, body)).status).toBe(200)
    }
    const key = await keyFor('talk')
    const send = async (text: string, more: object = {}, who = key) => (await call(w.program, who, 'POST', '/a2a/finance/refunds', { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ text }], ...more } } }, { 'a2a-version': '1.0' })).body
    const { result: { task } } = await send('Good morning')
    expect(task).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ parts: [{ text: 'Good morning.' }] }] })
    world.script = ({ asked }) => `You have said ${asked.length} things.`
    const { result: { task: second } } = await send('And now?', { contextId: task.contextId })
    expect([second.contextId, second.artifacts[0].parts[0].text]).toEqual([task.contextId, 'You have said 2 things.'])
    // it is a conversation of hers, also in the Console
    expect((await talksOf(mia))[0]).toMatchObject({ agent: 'refunds', turns: 2 })
    // who looks after the area sees that a program spoke for her, and which one
    expect((await call(w.program, olga, 'GET', `${AREA}/runs/${second.id}`)).body).toMatchObject({ startedBy: { kind: 'person', id: mia.who.id }, throughKey: { id: key.id, name: 'The till' } })
    // the key does nothing else in her name, not even read what she can read
    for (const path of ['conversations', 'inbox', 'runs', `runs/${second.id}`, 'access-keys']) expect((await call(w.program, key, 'GET', `${AREA}/${path}`)).status).toBe(403)
    expect((await call(w.program, key, 'POST', address, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(403)
    // the key of a program that only has a role still talks with nobody
    const role = await addKey(w.program, 'finance', 'operator')
    expect((await send('Hello', {}, role)).error).toBeDefined()
  })
})

describe('the agent as a tool', () => {
  test.each([['the newest version', { pin: '2026-07-28' } as const], ['the older one', 'legacy' as const]])('talks with the official client of %s, and remembers what was said', async (_, mode) => {
    const key = await keyFor('tool')
    const { client, use } = await toolOf(key, mode)
    const { tools } = await client.listTools()
    expect(tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint])).toEqual([['refunds', false], ['state_of_answer', true]])
    expect(tools[0]!.inputSchema).toMatchObject({ required: ['message'] })
    world.script = ({ asked }) => `You have said ${asked.length} things.`
    const first = await use('refunds', { message: 'Good morning' })
    expect(first).toMatchObject({ state: 'answered', turn: 1, text: 'You have said 1 things.', isError: false })
    const second = await use('refunds', { message: 'And now?', conversation: first.conversation })
    expect(second).toMatchObject({ state: 'answered', conversation: first.conversation, turn: 2, text: 'You have said 2 things.' })
    expect(await use('state_of_answer', { conversation: first.conversation, turn: 1 })).toEqual(first)
    const [talk] = await talksOf(mia)
    expect(talk).toMatchObject({ id: first.conversation, turns: 2 })
    const run = (await w.t.owner`select run_id from conversation_turns where conversation_id = ${first.conversation} and number = 1`)[0].run_id
    expect((await call(w.program, olga, 'GET', `${AREA}/runs/${run}`)).body.throughKey).toEqual({ id: key.id, name: 'The till' })
    await client.close()
  })

  test('begins one conversation when the same call comes again after a lost answer, with the header Idempotency-Key', async () => {
    const key = await keyFor('tool')
    world.script = () => 'Good morning.'
    const say = async (message: string, name: string): Promise<{ conversation: string; turn: number }> => {
      const { status, body } = await call(w.program, key, 'POST', `${AREA}/agents/helpdesk/refunds/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'refunds', arguments: { message } } }, { accept: 'application/json, text/event-stream', 'idempotency-key': name })
      expect(status).toBe(200)
      return (typeof body === 'string' ? JSON.parse(/^data: (\{.*)$/m.exec(body)![1]!) : body).result.structuredContent
    }
    const first = await say('Hello again', 'call-1')
    expect(await say('Hello again', 'call-1')).toEqual(first)
    expect((await say('Hello again', 'call-2')).conversation).not.toBe(first.conversation)
  })
  test('goes on in no conversation with another agent, of somebody else, or that is not there', async () => {
    const { client, use } = await toolOf(await keyFor('tool'))
    const tom = new Talker(() => w.program, await addPerson(w.program, 'Tom', { finance: ['employee'] }))
    await tom.answer(await tom.begin('Hello'))
    const [theirs] = await talksOf(tom)
    for (const conversation of [theirs.id, 'nowhere', crypto.randomUUID()]) {
      expect(await use('refunds', { message: 'Hello', conversation })).toMatchObject({ state: 'refused', code: 'no_such_conversation', isError: true })
      expect(await use('state_of_answer', { conversation, turn: 1 })).toMatchObject({ state: 'refused', code: 'not_found' })
    }
    for (const input of [{}, { conversation: theirs.id }, { conversation: theirs.id, turn: 0 }, { conversation: theirs.id, turn: 1.5 }]) expect(await use('state_of_answer', input)).toMatchObject({ state: 'refused', code: 'bad_input' })
    expect((await use('refunds', { message: '' })).state).toBe('refused')
    expect((await talksOf(tom))[0].turns).toBe(1)
    await client.close()
  })

  test('is one for a person who may talk with it, and for nobody else', async () => {
    const list = (who: TestCaller) => call(w.program, who, 'POST', address, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { accept: 'application/json, text/event-stream' })
    expect((await list(mia.who)).status).toBe(200)
    expect((await list(ada)).status).toBe(403)
    const guest = await addPerson(w.program, 'Gus', { finance: ['warehouse'] })
    expect((await list(guest)).status).toBe(404)
    // whoever has made the key does not talk with it any more
    const eve = await addPerson(w.program, 'Eve', { finance: ['administrator', 'employee'] })
    const { body } = await make(grant('tool'), eve)
    const key = { id: body.id, headers: { authorization: `Bearer ${body.key}` } }
    expect((await list(key)).status).toBe(200)
    expect((await call(w.program, mia.who, 'DELETE', `${AREA}/people/${eve.id}/roles/employee`, { reason: 'She works elsewhere' })).status).toBeLessThan(300)
    expect((await list(key)).status).toBe(403)
  })
})

test('what an example of an agent has to know', async () => {
  const facts = async (who: TestCaller) => (await call(w.program, who, 'GET', `${AREA}/ready-code?kind=agent&package=helpdesk&name=refunds`)).body
  expect(await facts(mia.who)).toMatchObject({ kind: 'agent', title: 'Refunds', input: null, output: null, hasChat: true, starts: { api: [], manual: [] }, tool: `${w.at('').replace('/a2a/finance/', '')}${address}`, may: { talk: true, makeKey: true }, question: null })
  expect(await facts(ada)).toMatchObject({ may: { talk: false, makeKey: true } })
  expect(await facts(olga)).toMatchObject({ may: { talk: false, makeKey: false }, administrators: expect.arrayContaining(['Ada', 'Mia']) })
})
