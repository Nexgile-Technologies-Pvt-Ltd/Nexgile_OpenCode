/**
 * A server that asks something back before it answers (CNX-11): a person needs hours for it, so the call ends with the question, and the same
 * call is sent once more with the answer. A server that wants the model of the caller gets a no.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { ServerResponse } from 'node:http'
import { readTool } from '@nexgile/agent-spec/mcp'
import { type MadeUpKind, type MadeUpServers, roomsDesk, startFakeOAuthMcp } from '../../../../../../infra/dev/fake-oauth-mcp.ts'
import type { AnsweredBack, AskedBack, JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { createMcpConnector, type McpConnector } from '../index.ts'

let servers: MadeUpServers
let close: () => Promise<void>
let connector: McpConnector
let isNew: boolean

beforeEach(async () => {
  ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  isNew = true
  connector = createMcpConnector({ connectionOf: async (_area, name) => ({ settings: { url: servers.of(name).url, sign_in: 'none' }, secret: null }), isNew: () => isNew })
})
afterEach(async () => {
  await connector.close()
  await close()
})

async function use(server: string, tool: string, input: JsonObject, answers: AnsweredBack[] = [], { timeoutMs = 10_000 } = {}): Promise<ToolOutcome> {
  const { digest } = (await readTool(servers.of(server).server.tools.find(({ name }) => name === tool)!))!
  return connector[tool === 'book_room' ? 'write' : 'read']({ areaId: 'finance', connection: server, operation: { tool, digest }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs, ...(answers.length > 0 && { answers }) })
}
/** What a person writes into the form. */
const answered = ({ requests, state }: AskedBack, content: JsonObject, action = 'accept'): AnsweredBack => ({ requests, state, responses: Object.fromEntries(Object.keys(requests).map((name): [string, JsonObject] => [name, action === 'accept' ? { action, content } : { action }])) })
const asksOf = (outcome: ToolOutcome): AskedBack => {
  if (!('asks' in outcome) || !outcome.asks) throw new Error(`It asks nothing: ${JSON.stringify(outcome)}`)
  return outcome.asks
}
const booked = (server: string) => [...(servers.of(server).kind.content as ReturnType<typeof roomsDesk>).booked]

describe.each(['rooms', 'rooms-older', 'rooms-elsewhere'])('%s', (server) => {
  beforeEach(() => {
    // some servers ask on the stream beside the call
    if (server === 'rooms-elsewhere') servers.add(server, { ...servers.of('rooms-older').kind, content: roomsDesk(), asksElsewhere: true } as MadeUpKind)
  })

  test('a read ends with the question, and the next call brings the answer', async () => {
    const first = await use(server, 'free_rooms', {})
    expect(first).toMatchObject({ code: 'asks_back', message: `The server "${server}" asks something back before it answers.` })
    const asks = asksOf(first)
    expect(Object.values(asks.requests)).toEqual([{ method: 'elicitation/create', params: expect.objectContaining({ mode: 'form', message: 'For which floor?', requestedSchema: expect.objectContaining({ required: ['floor'] }) }) }])
    expect(await use(server, 'free_rooms', {}, [answered(asks, { floor: 'ground' })])).toMatchObject({ kind: 'done', output: { free: 2 } })
    expect(await use(server, 'free_rooms', {}, [answered(asks, { floor: 'first' })])).toMatchObject({ kind: 'done', output: { free: 0 } })
  })

  test('a write has done nothing before the answer, and does it once with it', async () => {
    const asks = asksOf(await use(server, 'book_room', { meeting: 'm-1' }))
    expect(booked(server)).toEqual([])
    const answers = [answered(asks, { floor: 'first', people: 4 })]
    expect(await use(server, 'book_room', { meeting: 'm-1' }, answers)).toMatchObject({ kind: 'done', output: { meeting: 'm-1', floor: 'first', people: 4 } })
    expect(booked(server)).toEqual([['m-1', { floor: 'first', people: 4 }]])
  })

  test('somebody who says no is told to the server, which then ends the call', async () => {
    const asks = asksOf(await use(server, 'book_room', { meeting: 'm-1' }))
    expect(await use(server, 'book_room', { meeting: 'm-1' }, [answered(asks, {}, 'decline')])).toMatchObject({ code: 'tool_error' })
    expect(booked(server)).toEqual([])
  })

  test('without the switch nobody is asked, and the call ends as it did before', async () => {
    isNew = false
    // one that asks beside the call waits until the time is over
    expect(await use(server, 'free_rooms', {}, [], { timeoutMs: 500 })).not.toHaveProperty('asks')
  })

  test('a server that wants the model of the caller is told no', async () => {
    const outcome = await use(server, 'write_summary', { text: 'x' })
    expect(outcome).toMatchObject({ code: 'wants_model', message: `The server "${server}" wants to use a model or the folders of whoever calls it. Nobody gets that here, so the call ends.` })
    expect(outcome).not.toHaveProperty('asks')
  })
})

test('a newer server gets back what it gave, letter by letter, and is asked for nothing else', async () => {
  const asks = asksOf(await use('rooms', 'free_rooms', {}))
  await use('rooms', 'free_rooms', {}, [answered(asks, { floor: 'ground' })])
  const [first, second] = servers.of('rooms').server.callsOf('tools/call')
  expect(first!.params).not.toHaveProperty('requestState')
  expect(second!.params).toMatchObject({ requestState: asks.state, inputResponses: { floor: { action: 'accept', content: { floor: 'ground' } } } })
  // in the newer version the client says with each request what it can do, and this one can neither lend a model nor show folders
  expect((second!.params._meta as JsonObject)['io.modelcontextprotocol/clientCapabilities']).toEqual({ elicitation: { form: {} } })
})

test('a server that only wants to be asked again is asked again, up to a limit', async () => {
  const { server } = servers.of('rooms')
  let left = 3
  server.instead = ({ method }, response: ServerResponse, id) => {
    if (method !== 'tools/call' || left-- <= 0) return false
    server.send(response, id, { result: { resultType: 'input_required', requestState: `wait-${left}` } })
    return true
  }
  const asks = asksOf(await use('rooms', 'free_rooms', {}))
  expect(Object.keys(asks.requests)).toEqual(['floor'])
  expect(server.callsOf('tools/call').map(({ params }) => params.requestState ?? null)).toEqual([null, 'wait-2', 'wait-1', 'wait-0'])
  left = 1000
  expect(await use('rooms', 'free_rooms', {})).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('times to come again, and gave no answer') })
})

test('a question that is no form is not asked: nobody is sent to an address that a server names', async () => {
  const { server } = servers.of('rooms')
  server.options.asks = () => ({ page: { method: 'roots/list', params: {} } })
  expect(await use('rooms', 'free_rooms', {})).toMatchObject({ code: 'wants_model' })
  const pages: JsonObject[] = [{ method: 'other/thing', params: {} }, { method: 'elicitation/create', params: { mode: 'url', message: 'Pay here', url: 'https://pay.example.com', elicitationId: 'e-1' } }]
  for (const page of pages) {
    server.options.asks = () => ({ page })
    const outcome = await use('rooms', 'free_rooms', {})
    expect(outcome).toMatchObject({ code: 'asks_back', message: expect.stringContaining('Here nobody can answer that') })
    expect(outcome).not.toHaveProperty('asks')
  }
})

test('a stream that breaks off is asked for its rest, and the call is not sent a second time', async () => {
  const { server } = servers.of('rooms-older')
  const { digest } = (await readTool(server.tools.find(({ name }) => name === 'find_booking')!))!
  let resumedWith: string | undefined
  server.instead = ({ method, headers }, response, id) => {
    if (method === 'GET' && headers['last-event-id'] !== undefined) {
      resumedWith = headers['last-event-id']
      response.writeHead(200, { 'content-type': 'text/event-stream' }).end(`id: e-2\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: Number(resumedWith.split('-')[1]), result: { content: [], structuredContent: { found: [] } } })}\n\n`)
      return true
    }
    if (method !== 'tools/call') return false
    response.writeHead(200, { 'content-type': 'text/event-stream' }).end(`id: e-${id}\nretry: 10\ndata: \n\n`)
    return true
  }
  expect(await connector.read({ areaId: 'finance', connection: 'rooms-older', operation: { tool: 'find_booking', digest }, input: { meeting: 'm-1' }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 5_000 })).toMatchObject({ kind: 'done', output: { found: [] } })
  expect(resumedWith).toStartWith('e-')
  expect(server.callsOf('tools/call')).toHaveLength(1)
})
