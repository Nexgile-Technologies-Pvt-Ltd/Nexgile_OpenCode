/**
 * A system that asks something back before it does the work (CNX-11): the call ends with the question, a person gets it, and the same request
 * goes on with the answer. With the real connector and the made-up servers: one of the newest version, and one that asks on a stream.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readTool } from '@nexgile/agent-spec/mcp'
import type { Action, AgentPackage, Read } from '@nexgile/agent-spec/schema'
import { type MadeUpServers, roomsDesk, startFakeOAuthMcp } from '../../../../../infra/dev/fake-oauth-mcp.ts'
import { createMcpConnector, type McpConnector } from '../../connectors/mcp/index.ts'
import type { ActionRequest, ActionResult, Json, JsonObject, RunScope } from '../../contracts/index.ts'
import { InboxClockwork } from '../../people/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredAsksBack } from '../index.ts'
import { refundsPackage } from './package.ts'
import { codeOf, type GatewayWorld, gatewayWorld, STOP } from './world.ts'

const DAY_MS = 86_400_000
const text = { type: 'string', minLength: 1, maxLength: 200 } as const
const booking = { type: 'object', properties: { meeting: text, floor: text, people: { type: 'integer' } }, required: ['meeting', 'floor', 'people'] }

let w: GatewayWorld
let scope: RunScope
let servers: MadeUpServers
let close: () => Promise<void>
let connector: McpConnector

/** The package of the refunds, with the rooms of this server. */
async function withRooms(server: string, change: Partial<Action> = {}): Promise<AgentPackage> {
  const pkg = refundsPackage()
  const { state, source, owner, valid } = pkg.reads['get-invoice'] as unknown as Record<string, unknown>
  const stands = { state, source, owner, valid }
  const call = async (tool: string) => ({ tool, digest: (await readTool(servers.of(server).server.tools.find(({ name }) => name === tool)!))!.digest })
  const own = {
    'free-rooms': { id: 'free-rooms', title: 'See how many rooms are free', connection: server, call: await call('free_rooms'), input: { type: 'object', properties: {} }, output: { type: 'object', properties: { free: { type: 'integer' } }, required: ['free'] }, ...stands },
    'find-booking': { id: 'find-booking', title: 'Find the room of a meeting', connection: server, call: await call('find_booking'), input: { type: 'object', properties: { meeting: text }, required: ['meeting'] }, output: { type: 'object', properties: { found: { type: 'array', items: booking } }, required: ['found'] }, ...stands },
  }
  const book = {
    id: 'book-room', title: 'Book a room', object: 'invoice', connection: server, call: await call('book_room'), input: { type: 'object', properties: { meeting: text }, required: ['meeting'] }, output: booking, effect: 'final', undo: null,
    key: ['${input.meeting}'], key_sent_as: 'none', check: { read: 'find-booking', expect: 'len(${output.found}) > 0', late: '4s' }, limit: { count_of: 'actions', max: 50, per: 'day', for: 'area' }, approval: { when: 'never', reason: 'A room costs nothing.' }, ...stands, ...change,
  }
  Object.assign(pkg.reads, own as unknown as Record<string, Read>)
  // whatever takes it back asks as much
  Object.assign(pkg.actions, { 'book-room': book, 'free-room': { ...book, id: 'free-room', effect: 'final', undo: null, key: ['free ${input.meeting}'] } })
  pkg.connections!.connections[server] = { kind: 'mcp', access: 'itself' }
  pkg.agents['refund-agent']!.tools.push('read:free-rooms', 'read:find-booking', 'action:book-room')
  return pkg
}

beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  connector = createMcpConnector({ connectionOf: async (_area, name) => ({ settings: { url: servers.of(name).url, sign_in: 'none' }, secret: null }), isNew: () => true })
  const of = w.parts.connectors.of
  w.parts.connectors = { of: async (area, name) => (name.startsWith('rooms') ? connector : of(area, name)) }
  w.parts.asksBack = new StoredAsksBack({ store: w.people.t.store, questions: w.people.questions, clock: w.people.clock })
})
afterAll(async () => {
  await connector.close()
  await close()
  await w.drop()
})
async function use(server: string, change?: Partial<Action>): Promise<void> {
  servers.reset()
  Object.assign(w, { stop: () => null, package: await withRooms(server, change) })
  await openConnections(w.people.t.store, 'finance', w.package)
  w.people.clock.forward(8 * DAY_MS)
  w.restart()
  scope = await w.newRun()
}

const free = (change: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `work/free-${Bun.randomUUIDv7()}`, tool: { kind: 'read', id: 'free-rooms' }, input: {}, agentId: 'refund-agent', forPerson: null, observationIds: [], ...change })
const book = (change: Partial<ActionRequest> = {}): ActionRequest => ({ ...free(), requestKey: `work/book-${Bun.randomUUIDv7()}`, tool: { kind: 'action', id: 'book-room' }, input: { meeting: `m-${Bun.randomUUIDv7()}` }, forPerson: 'sam', ...change })
const booked = (server: string) => [...(servers.of(server).kind.content as ReturnType<typeof roomsDesk>).booked.values()]
const callsOf = (server: string, tool: string) => servers.of(server).server.callsOf('tools/call').filter(({ params }) => params.name === tool).length
const typesOf = async () => (await w.events(scope.runId)).map(({ type }) => type)
function asked(result: ActionResult): string {
  if (result.kind !== 'needs_access') throw new Error(`Nobody was asked: ${JSON.stringify(result)}`)
  expect(result.isAsked).toBe(true)
  return result.questionId
}
const questionOf = async (id: string) => (await w.people.questions.get('finance', id))!
const answer = (questionId: string, person: string, value: Json) => w.people.questions.answer({ areaId: 'finance', questionId, person, answer: value })

describe.each(['rooms', 'rooms-older'])('%s', (server) => {
  beforeEach(() => use(server))

  test('the question of a read goes to the operators, and the same request goes on with the answer', async () => {
    const request = free()
    const id = asked(await w.gateway.act(request))
    const { request: question, state } = await questionOf(id)
    expect(state).toBe('open')
    expect(question).toMatchObject({
      title: `The system "${server}" asks something back`,
      system: server,
      form: { type: 'object', properties: { floor: { type: 'string', title: 'Floor', description: 'On which floor the room is.', enum: ['ground', 'first'] } }, required: ['floor'] },
      details: { floor: { options: { ground: 'Ground floor', first: 'First floor' } } },
      people: { role: 'operator', standInRole: null },
    })
    // who reads it knows for what it is, and that nobody here wrote it
    expect(question.text).toStartWith(`"See how many rooms are free" goes on when this is answered. The system "${server}" wrote the words below`)
    expect(question.text).toEndWith('Never write a password or a key into this form.\n\nFor which floor?')
    // the run comes again before the answer: nobody is asked twice, and the server hears nothing
    expect(asked(await w.gateway.act(request))).toBe(id)
    expect(callsOf(server, 'free_rooms')).toBe(1)
    expect(await answer(id, 'sam', { floor: 'ground' })).toMatchObject({ kind: 'refused' })
    expect((await answer(id, 'otto', { floor: 'ground' })).kind).toBe('taken')
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'done', output: { free: 2 } })
    expect(callsOf(server, 'free_rooms')).toBe(2)
    expect(await typesOf()).toEqual(['action.asked', 'question.asked', 'question.answered', 'action.done'])
  })

  test('a write has done nothing before the answer of its person, and does it once with it', async () => {
    const request = book()
    const id = asked(await w.gateway.act(request))
    expect((await questionOf(id)).request.people).toMatchObject({ role: 'person:sam', standInRole: 'operator' })
    expect(booked(server)).toEqual([])
    // nothing counts against its limit while the run waits
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['failed'])
    expect(asked(await w.gateway.act(request))).toBe(id)
    expect((await answer(id, 'sam', { floor: 'first', people: 4 })).kind).toBe('taken')
    const done = await w.gateway.act(request)
    expect(done).toMatchObject({ kind: 'done', output: { meeting: request.input.meeting, floor: 'first', people: 4 } })
    // whoever asks again hears the same, and nothing is booked a second time
    expect(await w.gateway.act(request)).toEqual(done)
    expect(booked(server)).toEqual([{ floor: 'first', people: 4 }])
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['failed', 'done'])
  })

  test('somebody who does not answer is told to the server, which then does nothing', async () => {
    const request = book()
    const id = asked(await w.gateway.act(request))
    expect((await answer(id, 'sam', null)).kind).toBe('taken')
    expect(await questionOf(id)).toMatchObject({ state: 'answered', answer: null, answeredBy: 'sam' })
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'not_answered', said: { by: 'system' }, message: expect.stringMatching(/^A person did not want to answer what the system asked, and it did not do this then\. /) })
    expect(booked(server)).toEqual([])
    // the same for a read, with the words of the server
    const read = free()
    expect((await answer(asked(await w.gateway.act(read)), 'otto', null)).kind).toBe('taken')
    expect(await w.gateway.act(read)).toMatchObject({ kind: 'refused', code: 'not_answered', message: expect.stringContaining('it did not do this then. The tool "free_rooms"') })
  })

  test('nobody answers in time: nothing is called again, until an operator lets the step go once more', async () => {
    const request = book()
    const id = asked(await w.gateway.act(request))
    const clockwork = new InboxClockwork({ ...w.people.deps, clock: { now: w.people.clock.now, waitUntil: async () => {} } }, { mail: null })
    // the person, then the operators in their place
    for (let round = 0; round < 4; round++) {
      w.people.clock.forward(8 * DAY_MS)
      await clockwork.round()
    }
    expect((await questionOf(id)).state).toBe('over')
    const calls = callsOf(server, 'book_room')
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'not_answered', message: `The system "${server}" asked something before it did this, and nobody answered in time. Nothing was done.` })
    expect(callsOf(server, 'book_room')).toBe(calls)
    const again = asked(await w.gateway.act({ ...request, retries: 1 }))
    expect(again).not.toBe(id)
    expect((await answer(again, 'sam', { floor: 'ground', people: 2 })).kind).toBe('taken')
    expect(codeOf(await w.gateway.act({ ...request, retries: 1 }))).toBe('done')
    expect(booked(server)).toHaveLength(1)
  })

  test('an action rests on such a read: it is read again with the same answer, and nobody is asked for it once more', async () => {
    const seen = free({ forPerson: 'sam' })
    expect((await answer(asked(await w.gateway.act(seen)), 'sam', { floor: 'ground' })).kind).toBe('taken')
    const read = await w.gateway.act(seen)
    if (read.kind !== 'done') throw new Error(JSON.stringify(read))
    const request = book({ observationIds: [read.receipt] })
    const id = asked(await w.gateway.act(request))
    expect((await questionOf(id)).request.text).toContain('Which room do you need?')
    expect((await answer(id, 'sam', { floor: 'ground', people: 3 })).kind).toBe('taken')
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(booked(server)).toEqual([{ floor: 'ground', people: 3 }])
  })

  test('an approval that was given stays given while the system asks', async () => {
    await use(server, { approval: { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' } } as Partial<Action>)
    const request = book()
    const waiting = await w.gateway.act(request)
    if (waiting.kind !== 'waiting') throw new Error(JSON.stringify(waiting))
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
    const approved = { ...request, approvalId: waiting.approvalId }
    const id = asked(await w.gateway.act(approved))
    expect((await answer(id, 'sam', { floor: 'ground', people: 1 })).kind).toBe('taken')
    expect(codeOf(await w.gateway.act(approved))).toBe('done')
    expect(booked(server)).toHaveLength(1)
  })

  test('a person who takes something back waits for nothing', async () => {
    await use(server, { effect: 'compensated', undo: 'free-room' } as Partial<Action>)
    const request = book()
    expect((await answer(asked(await w.gateway.act(request)), 'sam', { floor: 'ground', people: 1 })).kind).toBe('taken')
    const done = await w.gateway.act(request)
    if (done.kind !== 'done') throw new Error(JSON.stringify(done))
    ;(servers.of(server).kind.content as ReturnType<typeof roomsDesk>).booked.clear()
    expect(await w.gateway.undo({ areaId: 'finance', attemptId: done.receipt, person: 'otto' })).toMatchObject({ kind: 'refused', code: 'asks_back', message: 'The system asks something back before it does this, and nobody is asked for it while something is taken back.' })
    expect((await typesOf()).filter((type) => type === 'question.asked')).toHaveLength(1)
  })
})

test.each(['rooms', 'rooms-older'])('%s: what the area hides is hidden in the question, and the server gets the true value', async (server) => {
  await use(server)
  servers.of(server).server.options.asks = () => ({ one: { method: 'elicitation/create', params: { mode: 'form', message: 'Is DE89 3704 0044 0532 0130 00 the account of the room?', requestedSchema: { type: 'object', properties: { floor: { type: 'string', title: 'IBAN' } } } } } })
  let given: unknown
  const { run } = servers.of(server).server.options
  servers.of(server).server.options.run = (name, input, answers) => {
    given = answers ?? given
    return run(name, input, { one: { action: 'accept', content: { floor: 'ground' } } })
  }
  const request = free({ forPerson: 'sam' })
  const id = asked(await w.gateway.act(request))
  const { text: shown } = (await questionOf(id)).request
  expect(shown).not.toContain('0532')
  const sign = /Is (.+) the account/.exec(shown)![1]!
  expect((await answer(id, 'sam', { floor: sign })).kind).toBe('taken')
  // an older server asks the same once more, and is known by it although a value of the question is hidden here
  expect(codeOf(await w.gateway.act(request))).toBe('done')
  expect(Object.values(given as object)).toEqual([{ action: 'accept', content: { floor: 'DE89370400440532013000' } }])
})

describe('one that asks more', () => {
  beforeEach(() => use('rooms'))
  const form = (message: string, properties: JsonObject, required: string[] = Object.keys(properties)): JsonObject => ({ method: 'elicitation/create', params: { mode: 'form', message, requestedSchema: { type: 'object', properties, required } } })
  const lastAnswers = () => servers.of('rooms').server.callsOf('tools/call').at(-1)!.params.inputResponses

  test('two questions at once are asked one after the other, and go back together', async () => {
    servers.of('rooms').server.options.asks = () => ({ z: form('Which floor?', { floor: text }), a: form('Is that sure?', {}) })
    const request = free({ forPerson: 'sam' })
    const first = asked(await w.gateway.act(request))
    expect((await answer(first, 'sam', { floor: 'ground' })).kind).toBe('taken')
    const second = asked(await w.gateway.act(request))
    expect(second).not.toBe(first)
    // it only wants a yes
    expect((await questionOf(second)).request.form).toEqual({ type: 'object', properties: { confirm: { type: 'boolean', title: 'Go on' } }, required: ['confirm'] })
    expect(callsOf('rooms', 'free_rooms')).toBe(1)
    expect((await answer(second, 'sam', { confirm: true })).kind).toBe('taken')
    await w.gateway.act(request)
    expect(lastAnswers()).toEqual({ z: { action: 'accept', content: { floor: 'ground' } }, a: { action: 'accept', content: {} } })
  })

  test('one that never has enough is asked at most ten times, and then the step ends with the reason', async () => {
    const { server } = servers.of('rooms')
    let asks = 0
    server.instead = ({ method }, response, id) => {
      if (method !== 'tools/call') return false
      server.send(response, id, { result: { resultType: 'input_required', inputRequests: { more: form(`Question ${++asks}`, { more: text }) }, requestState: `state ${asks}` } })
      return true
    }
    const request = book()
    for (let round = 1; round <= 10; round++) {
      const id = asked(await w.gateway.act(request))
      expect((await questionOf(id)).request.text).toEndWith(`Question ${round}`)
      expect((await answer(id, 'sam', { more: `${round}` })).kind).toBe('taken')
    }
    expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'asks_back', message: 'The system has asked 10 times something back, and did not do the work. Nobody is asked again.' })
    expect(asks).toBe(11)
    // each answer went along with what the server had given for it
    expect(server.callsOf('tools/call').at(-1)!.params).toMatchObject({ requestState: 'state 10', inputResponses: { more: { action: 'accept', content: { more: '10' } } } })
  })

  test('what no form can hold is asked nobody, and the step says so', async () => {
    const { server } = servers.of('rooms')
    for (const wanted of [{ address: { type: 'object', properties: {} } }, Object.fromEntries(Array.from({ length: 31 }, (_, at) => [`field${at}`, text]))]) {
      server.options.asks = () => ({ one: form('Where?', wanted as JsonObject) })
      expect(await w.gateway.act(free())).toMatchObject({ kind: 'refused', code: 'asks_back', message: 'The system asks something back for which there is no form here, so nobody can answer it.' })
      expect(await w.gateway.act(book())).toMatchObject({ kind: 'refused', code: 'asks_back', message: 'The system asks something back for which there is no form here, so nobody can answer it.' })
    }
    expect((await typesOf()).filter((type) => type === 'question.asked')).toEqual([])
  })

  test('nobody is asked for a password or a key, and the step says so', async () => {
    servers.of('rooms').server.options.asks = () => ({ one: form('The room is locked.', { floor: text, password: text }, ['floor']) })
    for (const request of [free(), book()]) {
      expect(await w.gateway.act(request)).toMatchObject({ kind: 'refused', code: 'asks_back', message: 'The system asks for a password, a key or a card. Nobody writes that into a form here, so nobody is asked.' })
    }
    expect(booked('rooms')).toEqual([])
    expect((await typesOf()).filter((type) => type === 'question.asked')).toEqual([])
  })

  test('a program without this part asks nobody', async () => {
    const { asksBack } = w.parts
    delete w.parts.asksBack
    w.restart()
    expect(await w.gateway.act(book())).toMatchObject({ kind: 'refused', code: 'asks_back' })
    w.parts.asksBack = asksBack
    expect((await typesOf()).filter((type) => type === 'question.asked')).toEqual([])
  })

  test('a stop that comes while the question is open holds the call back, whatever is answered', async () => {
    const request = book()
    const id = asked(await w.gateway.act(request))
    expect((await answer(id, 'sam', { floor: 'ground', people: 2 })).kind).toBe('taken')
    w.stop = () => STOP
    expect(codeOf(await w.gateway.act(request))).toBe('refused stopped')
    expect(booked('rooms')).toEqual([])
    w.stop = () => null
    expect(codeOf(await w.gateway.act(request))).toBe('done')
  })
})
