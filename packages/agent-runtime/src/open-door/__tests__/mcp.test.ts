/**
 * The open door over the wire (ADK-7): clients that other people wrote speak to it, one of the protocol 2026-07-28 and two of the older
 * way with `initialize`. The libraries of the clients are only for tests.
 */
import { Client as NewerClient, StreamableHTTPClientTransport as NewerTransport } from '@modelcontextprotocol/client'
import { Client as OlderClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport as OlderTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { jsonSchemaOf } from '@nexgile/agent-spec/schema'
import { afterEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { MAY_HAVE_HAPPENED, NEEDS_CASE } from '../door.ts'
import { until } from '../../testing/cases.ts'
import { ANSWER_WITHIN_MS, APPROVAL_TOOL, CASE_HEADER, CLOSE_TOOL, createDoorHandler, MOST_BODY_BYTES, NOT_ANSWERED, TAKES_LONG } from '../mcp.ts'
import { CLERK, DIGEST, examplePackage, NOT_CHECKED, refund, world, type World } from './world.ts'

/** A made-up access key. The real ones are checked by the Runtime's program; here the test server stands for it. */
const KEY = 'made-up-key-of-the-clerk'

interface Tool { name: string; title?: string; description?: string; inputSchema: unknown; annotations?: { readOnlyHint?: boolean } }
interface Result { content: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }
interface Speaker {
  /** The version that client and server agreed on. */
  version: string | undefined
  list(): Promise<Tool[]>
  call(name: string, input: JsonObject): Promise<Result>
  close(): Promise<void>
}

const CLIENTS: Record<string, (url: string, headers: Record<string, string>) => Promise<Speaker>> = {
  'the official client of 2026-07-28': async (url, headers) => {
    const client = new NewerClient({ name: 'a-kit', version: '1.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } })
    await client.connect(new NewerTransport(new URL(url), { requestInit: { headers } }))
    return { version: client.getNegotiatedProtocolVersion(), list: async () => (await client.listTools()).tools as Tool[], call: async (name, input) => (await client.callTool({ name, arguments: input })) as Result, close: () => client.close() }
  },
  'the official client of 2026-07-28 that greets first, as before': async (url, headers) => {
    const client = new NewerClient({ name: 'a-kit', version: '1.0.0' }, { versionNegotiation: { mode: 'legacy' } })
    await client.connect(new NewerTransport(new URL(url), { requestInit: { headers } }))
    return { version: client.getNegotiatedProtocolVersion(), list: async () => (await client.listTools()).tools as Tool[], call: async (name, input) => (await client.callTool({ name, arguments: input })) as Result, close: () => client.close() }
  },
  'the official client of 2025-11-25': async (url, headers) => {
    const client = new OlderClient({ name: 'a-kit', version: '1.0.0' })
    const transport = new OlderTransport(new URL(url), { requestInit: { headers } })
    await client.connect(transport)
    return { version: transport.protocolVersion, list: async () => (await client.listTools()).tools as Tool[], call: async (name, input) => (await client.callTool({ name, arguments: input })) as Result, close: () => client.close() }
  },
}

const closing: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

/** The door of a made-up area behind a port of this machine. */
function served(w: World = world(), answerWithinMs?: number): { w: World; url: string; errors: Error[]; seen: Array<{ method: string; version: string | null; mcpMethod: string | null }> } {
  const errors: Error[] = []
  const seen: Array<{ method: string; version: string | null; mcpMethod: string | null }> = []
  const handler = createDoorHandler(w.door, { version: '0.0.0-test', onError: (error) => void errors.push(error), ...(answerWithinMs === undefined ? {} : { answerWithinMs }) })
  const http = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      if (request.headers.get('authorization') !== `Bearer ${KEY}`) return new Response(null, { status: 401 })
      seen.push({ method: request.method, version: request.headers.get('mcp-protocol-version'), mcpMethod: request.headers.get('mcp-method') })
      // the program around the door has words of its own for what the door could not do at all
      return handler.fetch(request, CLERK).catch((error: Error) => {
        errors.push(error)
        return new Response('not now', { status: 503 })
      })
    },
  })
  closing.push(() => http.stop(true))
  return { w, url: `http://127.0.0.1:${http.port}/mcp`, errors, seen }
}

async function speaker(kind: string, url: string, caseId?: string): Promise<Speaker> {
  const one = await CLIENTS[kind]!(url, { authorization: `Bearer ${KEY}`, ...(caseId === undefined ? {} : { [CASE_HEADER]: caseId }) })
  closing.push(() => one.close())
  return one
}

const answerOf = (result: Result): Record<string, unknown> => {
  // the same answer twice: as text for a model, and as data for a program
  expect(result.content.length).toBe(1)
  expect(JSON.parse(result.content[0]!.text!)).toEqual(result.structuredContent)
  return result.structuredContent!
}

for (const kind of Object.keys(CLIENTS)) {
  describe(kind, () => {
    test('speaks the version that it is made for', async () => {
      const { url, seen } = served()
      const client = await speaker(kind, url)
      await client.list()
      expect(client.version).toEqual(kind.includes('2025') ? '2025-11-25' : kind.includes('greets') ? expect.stringMatching(/^2025-/) : '2026-07-28')
      // the newer way knows no greeting; the older one begins with it
      expect(seen.some(({ mcpMethod }) => mcpMethod !== null)).toBe(kind === 'the official client of 2026-07-28')
    })

    test('sees the tools of its agent with the words of the package, plain schemas, and the two tools of the door', async () => {
      const { w, url } = served()
      const tools = await (await speaker(kind, url, 'case-1')).list()
      expect(tools.map(({ name }) => name)).toEqual(['get-invoice', 'book-refund', APPROVAL_TOOL, CLOSE_TOOL])
      expect(tools[0]).toMatchObject({ title: 'Read an invoice', description: 'Gives one invoice by its id, with its total and what was paid back already.', annotations: { readOnlyHint: true } })
      expect(tools[1]).toMatchObject({ title: 'Book a refund', annotations: { readOnlyHint: false } })
      expect(tools[0]!.inputSchema).toEqual(jsonSchemaOf(w.pkg.reads['get-invoice']!.input))
      expect(tools[1]!.inputSchema).toEqual(jsonSchemaOf(w.pkg.actions['book-refund']!.input))
      // without a case there is nothing to close
      expect((await (await speaker(kind, url)).list()).map(({ name }) => name)).toEqual(['get-invoice', 'book-refund', APPROVAL_TOOL])
    })

    test('the refund task: the small refund is done, the large one waits and is done after the yes, the one above the limit is refused', async () => {
      const { w, url, errors } = served()
      const client = await speaker(kind, url, 'case-1')
      const invoice = await client.call('get-invoice', { invoiceId: 'inv-1' })
      expect(answerOf(invoice)).toEqual({ state: 'done', output: { id: 'inv-1', customerId: 'cus-1', total: '900.00', currency: 'EUR', status: 'paid', refunded: '0.00' }, receipt: 'observation-1' })
      expect(invoice.isError ?? false).toBe(false)

      const small = await client.call('book-refund', refund('inv-1', '120.00'))
      expect(answerOf(small)).toEqual({ state: 'done', output: { id: 'rf-1' }, receipt: expect.any(String) })
      expect(w.gateway.requests[1]).toMatchObject({ agentId: 'refund-clerk', scope: { areaId: 'finance', caseId: 'case-1' }, observationIds: ['observation-1'] })

      const large = await client.call('book-refund', refund('inv-2', '700.00'))
      expect(answerOf(large)).toEqual({ state: 'waits_for_approval', approvalId: 'approval-1', message: expect.any(String) })
      // waiting is no error: a kit that stops at an error would give up here
      expect(large.isError ?? false).toBe(false)
      expect(answerOf(await client.call(APPROVAL_TOOL, { approvalId: 'approval-1' }))).toMatchObject({ state: 'waits_for_approval', approvalId: 'approval-1' })
      expect(w.booked.length).toBe(1)
      w.gateway.decide('approval-1', 'given')
      expect(answerOf(await client.call(APPROVAL_TOOL, { approvalId: 'approval-1' }))).toEqual({ state: 'done', output: { id: 'rf-2' }, receipt: expect.any(String) })

      const over = await client.call('book-refund', refund('inv-3', '250.00'))
      expect(answerOf(over)).toMatchObject({ state: 'refused', code: 'over_limit' })
      expect(over.isError).toBe(true)
      expect(w.booked).toEqual([refund('inv-1', '120.00'), refund('inv-2', '700.00')])

      expect(answerOf(await client.call(CLOSE_TOOL, {}))).toEqual({ state: 'done', output: null, receipt: 'case-1' })
      expect(errors).toEqual([])
    })

    test('a case with signs that programs send in different ways is refused with what to do, and never becomes two cases (#1512)', async () => {
      const { w, url, errors } = served()
      // "ü" as a program in TypeScript sends it, and as one in Python does: in UTF-8, which arrives as two signs
      for (const name of ['Brief M\u00fcller 4711', 'Brief M\u00c3\u00bcller 4711', '\u00e9']) {
        const client = await speaker(kind, url, name)
        // a program that asks for the tools first hears it at its first call
        expect((await client.list()).map((tool) => tool.name)).toEqual(['get-invoice', 'book-refund', APPROVAL_TOOL])
        for (const [tool, input] of [['get-invoice', { invoiceId: 'inv-1' }], ['book-refund', refund('inv-1', '10.00')]] as const) {
          const answer = await client.call(tool, input)
          expect([answerOf(answer), answer.isError]).toEqual([{ state: 'refused', code: 'bad_input', message: expect.stringContaining('only the letters a to z, digits and signs') }, true])
        }
      }
      expect([w.runs.runs, w.gateway.requests, errors]).toEqual([[], [], []])
      expect(answerOf(await (await speaker(kind, url, 'Brief Mueller 4711 / #7 ~')).call('get-invoice', { invoiceId: 'inv-1' })).state).toBe('done')
    })

    test('the same call again, as a kit sends it after its own timeout, books once', async () => {
      const { w, url } = served()
      const client = await speaker(kind, url, 'case-1')
      const answers = [await client.call('book-refund', refund('inv-1', '120.00')), await client.call('book-refund', refund('inv-1', '120.00')), await (await speaker(kind, url, 'case-1')).call('book-refund', refund('inv-1', '120.00'))]
      expect(answers.map((answer) => answerOf(answer))).toEqual(Array.from({ length: 3 }, () => ({ state: 'done', output: { id: 'rf-1' }, receipt: expect.any(String) })))
      expect(w.booked.length).toBe(1)
    })

    test('after a new release the list of an open case has the fields of its own release, and a new case and no case have the new ones (#1473)', async () => {
      const { w, url } = served()
      const open = await speaker(kind, url, 'open case')
      await open.call('get-invoice', { invoiceId: 'inv-1' })
      const before = jsonSchemaOf(w.pkg.actions['book-refund']!.input)
      const newer = examplePackage()
      const input = newer.actions['book-refund']!.input as unknown as { properties: Record<string, unknown>; required: string[] }
      input.properties.note = { type: 'string' }
      input.required.push('note')
      w.activate(newer, 'd'.repeat(64))

      expect((await open.list())[1]!.inputSchema).toEqual(before)
      for (const other of [await speaker(kind, url, 'new case'), await speaker(kind, url)]) expect((await other.list())[1]!.inputSchema).toEqual(jsonSchemaOf(newer.actions['book-refund']!.input))
      // what the list of the open case says is what its calls are checked by: the call goes to the gateway with the release of its run
      await open.call('book-refund', refund('inv-1', '10.00'))
      expect(w.gateway.requests.at(-1)!.scope).toMatchObject({ caseId: 'open case', releaseDigest: DIGEST })
    })

    test('an action that is done once for each case: without the header the list says so and the call is refused, with it it is done once (#1465)', async () => {
      const { w, url, errors } = served()
      w.pkg.actions['book-refund'] = { ...w.pkg.actions['book-refund']!, key: ['${run.caseId}'] }
      const words = w.pkg.actions['book-refund']!.description!
      const none = await speaker(kind, url)
      const [read, action] = await none.list()
      expect(action!.description).toBe(`${words} It is done once for each case, so it is refused without one: the request has to carry the header Nexgile-Case with the id of the case.`)
      expect(CASE_HEADER).toBe('nexgile-case')
      // a read is read again in every case, so nothing is added to its words
      expect(read!.description).toBe('Gives one invoice by its id, with its total and what was paid back already.')
      for (const _ of [1, 2]) {
        const refused = await none.call('book-refund', refund('inv-1', '120.00'))
        expect([answerOf(refused), refused.isError]).toEqual([{ state: 'refused', code: 'bad_input', message: NEEDS_CASE }, true])
      }
      expect([w.booked, w.gateway.requests, w.runs.runs]).toEqual([[], [], []])

      const named = await speaker(kind, url, 'month-end-12')
      expect((await named.list())[1]!.description).toBe(words)
      const answers = [await named.call('book-refund', refund('inv-1', '120.00')), await named.call('book-refund', refund('inv-1', '120.00'))]
      expect(answers.map((answer) => answerOf(answer))).toEqual([{ state: 'done', output: { id: 'rf-1' }, receipt: expect.any(String) }, { state: 'done', output: { id: 'rf-1' }, receipt: expect.any(String) }])
      expect(w.booked.length).toBe(1)
      expect(errors).toEqual([])
    })

    test('the kit asks again while the gateway cannot check: "not known yet", and never that nothing happened (#1465)', async () => {
      const { w, url } = served()
      const client = await speaker(kind, url, 'case-1')
      const first = answerOf(await client.call('book-refund', refund('inv-1', '120.00')))
      expect(first).toMatchObject({ state: 'done' })
      w.cannotCheck = true
      const again = await client.call('book-refund', refund('inv-1', '120.00'))
      expect(answerOf(again)).toEqual({ state: 'not_known_yet', code: 'unavailable', message: `${NOT_CHECKED} ${MAY_HAVE_HAPPENED}` })
      // an error for the kit: no result came. What the agent reads says that it may have happened
      expect(again.isError).toBe(true)
      expect(again.content[0]!.text).toContain('it may have happened')
      w.cannotCheck = false
      expect(answerOf(await client.call('book-refund', refund('inv-1', '120.00')))).toEqual(first)
      expect(w.booked.length).toBe(1)
    })

    test('the header says the case: the calls of one case share a run, and without it each call has its own', async () => {
      const { w, url } = served()
      const first = await speaker(kind, url, 'refund 17')
      await first.call('get-invoice', { invoiceId: 'inv-1' })
      await first.call('get-invoice', { invoiceId: 'inv-2' })
      // another connection of the same program with the same case
      await (await speaker(kind, url, 'refund 17')).call('get-invoice', { invoiceId: 'inv-3' })
      const none = await speaker(kind, url)
      await none.call('get-invoice', { invoiceId: 'inv-1' })
      await none.call('get-invoice', { invoiceId: 'inv-1' })
      expect(w.gateway.requests.map(({ scope }) => [scope.runId, scope.caseId])).toEqual([['door-run-1', 'refund 17'], ['door-run-1', 'refund 17'], ['door-run-1', 'refund 17'], ['door-run-2', 'door-call-2'], ['door-run-3', 'door-call-3']])
    })

    test('a tool that is not named for the agent cannot be called, and the gateway hears nothing of it', async () => {
      const { w, url } = served()
      w.pkg.actions['delete-invoice'] = { ...w.pkg.actions['book-refund']!, id: 'delete-invoice' }
      const client = await speaker(kind, url, 'case-1')
      for (const name of ['delete-invoice', 'pay-salary', 'read-get-invoice', 'read.get-invoice', '']) {
        const said = await client.call(name, { invoiceId: 'inv-1' }).then((result) => (result.isError ? 'refused' : 'done'), () => 'refused')
        expect([name, said]).toEqual([name, 'refused'])
      }
      // and the tool to close a case is not there for a client that named none
      expect(await (await speaker(kind, url)).call(CLOSE_TOOL, {}).then((result) => (result.isError ? 'refused' : 'done'), () => 'refused')).toBe('refused')
      expect(w.gateway.requests).toEqual([])
      expect(w.runs.runs).toEqual([])
    })

    test('an input that does not fit goes to the gateway, which refuses it and has it on record', async () => {
      const { w, url } = served()
      const client = await speaker(kind, url, 'case-1')
      for (const input of [{}, { invoiceId: 'inv-1' }, { invoiceId: 'inv-1', amount: 120, reason: 'broken' }, { ...refund('inv-1', '120.00'), more: true }] as JsonObject[]) {
        const result = await client.call('book-refund', input)
        expect([input, answerOf(result).state, answerOf(result).code, result.isError]).toEqual([input, 'refused', 'bad_input', true])
      }
      expect(w.gateway.requests.length).toBe(4)
      expect(w.booked).toEqual([])
    })

    test('the tool for approvals wants the id of an approval of this agent', async () => {
      const { w, url } = served()
      const client = await speaker(kind, url)
      for (const input of [{}, { approvalId: '' }, { approvalId: 7 }, { approvalId: 'x'.repeat(201) }] as JsonObject[]) expect([input, answerOf(await client.call(APPROVAL_TOOL, input)).code]).toEqual([input, 'bad_input'])
      expect(answerOf(await client.call(APPROVAL_TOOL, { approvalId: 'approval-1' }))).toEqual({ state: 'refused', code: 'not_valid', message: 'There is no such approval for you.' })
      expect(w.gateway.requests).toEqual([])
    })

    test('100 calls at the same moment: each is booked once, the limit of the day is full to the cent, and the next one is refused', async () => {
      const { w, url, errors } = served()
      for (let n = 1; n <= 101; n++) w.refunded.set(`many-${n}`, '0.00')
      const clients = await Promise.all(Array.from({ length: 10 }, (_, n) => speaker(kind, url, `case-${n}`)))
      const results = await Promise.all(Array.from({ length: 100 }, (_, n) => clients[n % 10]!.call('book-refund', refund(`many-${n + 1}`, '10.00'))))
      expect(results.map((result) => answerOf(result).state)).toEqual(Array.from({ length: 100 }, () => 'done'))
      expect(new Set(w.booked.map(({ invoiceId }) => invoiceId)).size).toBe(100)
      expect(w.booked.length).toBe(100)
      expect(answerOf(await clients[0]!.call('book-refund', refund('many-101', '0.01')))).toMatchObject({ state: 'refused', code: 'over_limit' })
      expect(w.runs.runs.length).toBe(10)
      expect(errors).toEqual([])
    })

    test('a call that is not over in time is answered "not known yet" in the words of the door, an action that has left is brought to its end, and the same call again says how it ended', async () => {
      const { w, url, errors } = served(world(), 150)
      let answer!: () => void
      // the business system takes the booking and answers when the test lets it
      w.answersAfter = new Promise<void>((resolve) => (answer = resolve))
      const client = await speaker(kind, url, 'case-1')
      const began = Date.now()
      const early = await client.call('book-refund', refund('inv-1', '120.00'))
      expect(answerOf(early)).toEqual({ state: 'not_known_yet', code: 'takes_long', message: TAKES_LONG })
      expect(early.isError).toBe(true)
      // in time: long before a kit gives up by itself, so no kit makes "failed" of it
      expect(Date.now() - began).toBeLessThan(3_000)
      expect(w.gateway.calls.filter(({ kind }) => kind === 'action').length).toBe(1)
      expect(w.booked).toEqual([])
      // the same call again waits its time and hears the same, and nothing is sent a second time
      expect(answerOf(await client.call('book-refund', refund('inv-1', '120.00')))).toEqual({ state: 'not_known_yet', code: 'takes_long', message: TAKES_LONG })
      expect(w.gateway.calls.filter(({ kind }) => kind === 'action').length).toBe(1)
      answer()
      // nobody waits for it any more, and it is brought to its end
      await until('the refund is booked after the door has answered', () => w.booked.length === 1, 4_000)
      w.answersAfter = null
      expect(answerOf(await client.call('book-refund', refund('inv-1', '120.00')))).toMatchObject({ state: 'done', output: { id: 'rf-1' } })
      // three calls, one booking, and nothing for the log: a call that takes long is no error
      expect(w.booked).toEqual([refund('inv-1', '120.00')])
      expect(w.gateway.calls.filter(({ kind }) => kind === 'action').length).toBe(1)
      expect(errors).toEqual([])
    })
  })
}

describe('the wire', () => {
  const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'by-hand', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }
  const post = (url: string, body: string, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body })
  /** A request as the protocol 2026-07-28 writes it. */
  const newer = (url: string, method: string, params: JsonObject = {}) => post(url, JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: META } }), { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}) })
  /** The message of an answer, which is one JSON body or the one event of a stream. */
  type Message = { result?: Record<string, any>; error?: { code: number; message: string } }
  const said = async (answer: Response): Promise<Message> => messageIn(answer, await answer.text())
  function messageIn(answer: Response, text: string): Message {
    if (!answer.headers.get('content-type')?.startsWith('text/event-stream')) return JSON.parse(text)
    const events = text.split('\n').filter((line) => line.startsWith('data: '))
    expect(events.length).toBe(1)
    return JSON.parse(events[0]!.slice(6))
  }

  test('no session is kept: an older client is greeted without one, and nothing can be listened to or ended', async () => {
    const { url, errors } = served()
    const greeting = await post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'by-hand', version: '1' } } }))
    expect(greeting.status).toBe(200)
    expect(greeting.headers.get('mcp-session-id')).toBeNull()
    expect((await said(greeting)).result).toMatchObject({ protocolVersion: '2025-11-25', serverInfo: { name: 'nexgile-open-door', version: '0.0.0-test' }, capabilities: { tools: { listChanged: false } }, instructions: expect.stringContaining('waits_for_approval') })
    // what the server tells every agent about its answers: only "done" says that it happened, and nothing says "nothing happened" about a call that may have (#1465)
    const { instructions } = (await said(await post(url, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'by-hand', version: '1' } } })))).result as { instructions: string }
    expect(instructions).toContain('"not_known_yet": it could not be checked now, or it takes longer than a call waits. It may have happened, in this call or in an earlier one for the same, so do not say that it did not. Ask for the same again later: it is done at most once.')
    expect(instructions).toContain('"unknown": nobody knows yet whether it happened, and a person looks at it. Do not ask for it in another way. Ask for the same again later to hear how it ended.')
    expect(instructions).toContain('"refused": a rule said no, and this call did nothing')
    expect(instructions).toContain('"failed": this call did nothing, and you may ask again.')
    expect(instructions).toContain('stands for a value that you may not see. "[person 1 ...]" and "[person 1.2 ...]" are one person, whose name is written in two ways. Where the value belongs in an input, write the whole sign exactly as you read it.')
    expect(instructions).not.toMatch(/nothing happened|do not ask again/i)
    for (const method of ['GET', 'DELETE']) {
      const answer = await fetch(url, { method, headers: { authorization: `Bearer ${KEY}`, accept: 'text/event-stream' } })
      expect([method, answer.status]).toEqual([method, 405])
      await answer.body?.cancel()
    }
    // the newer way to listen is refused too: the door tells nobody when its list changes, and says so
    const discovered = (await said(await newer(url, 'server/discover'))).result!
    expect(discovered).toMatchObject({ supportedVersions: ['2026-07-28'], capabilities: { tools: { listChanged: false } } })
    const listen = await newer(url, 'subscriptions/listen')
    expect(listen.headers.get('content-type')).toContain('application/json')
    expect((await said(listen)).error).toMatchObject({ code: -32603 })
    expect(errors.map(({ message }) => message)).toEqual(['subscriptions/listen refused: subscription limit reached (0)'])
  })

  test('nothing on the way may keep an answer, whichever way it comes', async () => {
    const { url } = served()
    const answers = [await newer(url, 'tools/list'), await newer(url, 'tools/call', { name: 'get-invoice', arguments: { invoiceId: 'inv-1' } }), await post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })), await post(url, '{'), await fetch(url, { headers: { authorization: `Bearer ${KEY}` } })]
    expect(answers.map((answer) => [answer.status, answer.headers.get('content-type')?.split(';')[0], answer.headers.get('cache-control')])).toEqual([[200, 'application/json', 'no-store'], [200, 'application/json', 'no-store'], [200, 'text/event-stream', 'no-store'], [400, 'application/json', 'no-store'], [405, 'application/json', 'no-store']])
    for (const answer of answers) await answer.body?.cancel()
  })

  test('a client of 2026-07-28 gets one JSON body for each request', async () => {
    const { url } = served()
    const list = await newer(url, 'tools/list')
    expect([list.status, list.headers.get('content-type')]).toEqual([200, 'application/json'])
    expect((await said(list)).result!.tools.map(({ name }: { name: string }) => name)).toEqual(['get-invoice', 'book-refund', APPROVAL_TOOL])
    const call = await newer(url, 'tools/call', { name: 'get-invoice', arguments: { invoiceId: 'inv-1' } })
    expect([call.status, call.headers.get('content-type')]).toEqual([200, 'application/json'])
    expect((await said(call)).result).toMatchObject({ structuredContent: { state: 'done', receipt: 'observation-1' } })
    // what the door does not have is said in the words of the protocol
    for (const method of ['resources/list', 'prompts/list', 'tasks/list', 'made/up']) expect([method, (await said(await newer(url, method))).error?.code]).toEqual([method, -32601])
  })

  test('a body that is no request of the protocol gets an error of the protocol, and the next request is answered', async () => {
    const { w, url } = served()
    const call = (more: JsonObject) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'book-refund', ...more } })
    for (const [body, code] of [['', -32700], ['{', -32700], ['[]', -32600], ['"text"', -32600], [JSON.stringify({ jsonrpc: '2.0', id: 1 }), -32600], [call({ arguments: 'no object' }), -32602], [call({ arguments: [1, 2] }), -32602], [call({ arguments: null }), -32602]] as const) {
      const answer = await post(url, body)
      expect([body, answer.status < 500, (await said(answer)).error?.code]).toEqual([body, true, code])
    }
    for (const more of [{ arguments: 'no object' }, { arguments: [1, 2] }] as JsonObject[]) expect((await said(await newer(url, 'tools/call', { name: 'book-refund', ...more }))).error?.code).toBe(-32602)
    expect(w.gateway.requests).toEqual([])
    const client = await speaker('the official client of 2026-07-28', url)
    expect(answerOf(await client.call('get-invoice', { invoiceId: 'inv-1' })).state).toBe('done')
  })

  test('a body of more than a megabyte is refused before it is read', async () => {
    const { w, url } = served()
    const body = (bytes: number) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'book-refund', arguments: { invoiceId: 'inv-1', amount: '1.00', reason: 'x'.repeat(bytes) } } })
    expect((await post(url, body(MOST_BODY_BYTES))).status).toBe(413)
    expect(w.gateway.requests).toEqual([])
    // just under it the gateway gets the request, and decides
    const under = await post(url, body(MOST_BODY_BYTES - 200))
    expect(under.status).toBe(200)
    await under.text()
    expect(w.gateway.requests.length).toBe(1)
  })

  test('a call without a tool, or with the arguments left out, changes nothing', async () => {
    const { w, url } = served()
    expect((await said(await newer(url, 'tools/call', {}))).error).toBeDefined()
    // no arguments are an empty input, which the gateway refuses for this action
    const none = (await said(await newer(url, 'tools/call', { name: 'book-refund' }))).result!
    expect(none).toMatchObject({ isError: true, structuredContent: { state: 'refused', code: 'bad_input' } })
    expect(w.booked).toEqual([])
  })

  test('a case id that cannot be one is refused before anything is asked', async () => {
    const { w, url } = served()
    for (const caseId of ['x'.repeat(201), 'a\tb']) {
      const client = await speaker('the official client of 2026-07-28', url, caseId)
      expect((await client.list()).map(({ name }) => name)).not.toContain(CLOSE_TOOL)
      const result = await client.call('get-invoice', { invoiceId: 'inv-1' })
      expect([caseId, result.isError, answerOf(result).code]).toEqual([caseId, true, 'bad_input'])
    }
    expect(w.gateway.requests).toEqual([])
    // blanks around an id are not the id: HTTP itself takes them away. A header with only blanks is no case id
    await (await speaker('the official client of 2026-07-28', url, ' case-1 ')).call('get-invoice', { invoiceId: 'inv-1' })
    await (await speaker('the official client of 2026-07-28', url, ' ')).call('get-invoice', { invoiceId: 'inv-1' })
    expect(w.gateway.requests.map(({ scope }) => scope.caseId)).toEqual(['case-1', 'door-call-2'])
  })

  test('what goes wrong inside is not told to the agent in its own words, and is reported for the log', async () => {
    const { w, url, errors } = served()
    const act = w.gateway.act.bind(w.gateway)
    const secret = new Error('the password of the database is made-up-secret')
    w.gateway.act = async () => {
      throw secret
    }
    for (const send of [() => newer(url, 'tools/call', { name: 'get-invoice', arguments: { invoiceId: 'inv-1' } }), () => post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'book-refund', arguments: refund('inv-1', '10.00') } }))]) {
      const answer = await send()
      const text = await answer.text()
      expect(text).not.toContain('made-up-secret')
      // not "failed", which says that nothing happened: nobody looked at where the error came from
      expect(messageIn(answer, text).result).toMatchObject({ isError: true, structuredContent: { state: 'not_known_yet', code: 'unavailable', message: NOT_ANSWERED } })
    }
    expect(NOT_ANSWERED).toBe('This could not be answered now, and it may have happened. Ask for the same again later to hear how it stands: it is done at most once.')
    expect(errors).toEqual([secret, secret])
    // the same request later is answered, and done once
    w.gateway.act = act
    expect((await said(await newer(url, 'tools/call', { name: 'book-refund', arguments: refund('inv-1', '10.00') }))).result).toMatchObject({ structuredContent: { state: 'done' } })
    expect(w.booked.length).toBe(1)

    // an error after the gateway did it: the refund is booked, and the answer must not say that nothing happened (#1465)
    const close = w.runs.close.bind(w.runs)
    w.runs.close = async () => {
      throw secret
    }
    const lost = (await said(await newer(url, 'tools/call', { name: 'book-refund', arguments: refund('inv-2', '20.00') }))).result!
    expect(lost).toMatchObject({ isError: true, structuredContent: { state: 'not_known_yet', code: 'unavailable', message: NOT_ANSWERED } })
    expect(w.booked.length).toBe(2)
    w.runs.close = close
    // the agent asks for the same again, as the words say: it hears that it is done, and no second refund leaves
    expect((await said(await newer(url, 'tools/call', { name: 'book-refund', arguments: refund('inv-2', '20.00') }))).result).toMatchObject({ structuredContent: { state: 'done', output: { id: 'rf-2' } } })
    expect(w.booked.length).toBe(2)

    // when the list of tools cannot be made, as while the disk of the database is full, no tool was asked: the program around the door hears why
    // and answers it, instead of an "Internal server error" that says nothing. No empty list that looks like "you have no tools"
    w.hasDoor = false
    errors.length = 0
    w.door.tools = async () => {
      throw secret
    }
    for (const send of [() => newer(url, 'tools/list'), () => newer(url, 'tools/call', { name: 'get-invoice', arguments: { invoiceId: 'inv-1' } }), () => post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))]) {
      const answer = await send()
      const text = await answer.text()
      expect([answer.status, text]).toEqual([503, 'not now'])
    }
    expect(new Set(errors)).toEqual(new Set([secret]))
  })

  test('a call that has not left yet when the door answers does not leave any more, as when the caller had gone away: asking again does it once', async () => {
    const { w, url, errors } = served(world(), 150)
    const act = w.gateway.act.bind(w.gateway)
    let goOn!: () => void
    const held = new Promise<void>((resolve) => (goOn = resolve))
    const ended: boolean[] = []
    // the Runtime itself is slow before anything leaves, as when it waits for its database
    w.gateway.act = async (request, signal) => {
      await held
      ended.push(signal?.aborted === true)
      return act(request, signal)
    }
    expect((await said(await newer(url, 'tools/call', { name: 'book-refund', arguments: refund('inv-1', '120.00') }))).result).toMatchObject({ isError: true, structuredContent: { state: 'not_known_yet', code: 'takes_long', message: TAKES_LONG } })
    goOn()
    await until('the gateway goes on', () => ended.length === 1, 4_000)
    // the door has told the gateway that nobody waits, and the gateway sent nothing
    expect(ended).toEqual([true])
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(w.booked).toEqual([])
    expect(w.gateway.calls).toEqual([])
    // that end of the wait is the door's own doing, and no error for the log
    expect(errors).toEqual([])
    // the agent asks for the same again, as the words say
    w.gateway.act = act
    expect((await said(await newer(url, 'tools/call', { name: 'book-refund', arguments: refund('inv-1', '120.00') }))).result).toMatchObject({ structuredContent: { state: 'done', output: { id: 'rf-1' } } })
    expect(w.booked).toEqual([refund('inv-1', '120.00')])
  })

  test('a read that takes too long gets the same words, as does the tool for approvals, an error that comes after the answer still reaches the log, and an answer in time is not held', async () => {
    const { w, url, errors } = served(world(), 150)
    const act = w.gateway.act.bind(w.gateway)
    const secret = new Error('the password of the database is made-up-secret')
    let fail!: () => void
    const held = new Promise<void>((resolve) => (fail = resolve))
    w.gateway.act = async () => {
      await held
      throw secret
    }
    const late = await newer(url, 'tools/call', { name: 'get-invoice', arguments: { invoiceId: 'inv-1' } })
    expect(late.status).toBe(200)
    expect((await said(late)).result).toMatchObject({ isError: true, structuredContent: { state: 'not_known_yet', code: 'takes_long', message: TAKES_LONG } })
    expect(errors).toEqual([])
    fail()
    await until('the late error is reported', () => errors.length === 1, 4_000)
    expect(errors).toEqual([secret])

    // the tool that asks about an approval does the action after the yes, and that can take as long
    w.gateway.act = act
    const waits = (await said(await newer(url, 'tools/call', { name: 'book-refund', arguments: refund('inv-2', '700.00') }))).result!.structuredContent as { state: string; approvalId: string }
    expect(waits.state).toBe('waits_for_approval')
    w.gateway.decide(waits.approvalId, 'given')
    let answer!: () => void
    w.answersAfter = new Promise<void>((resolve) => (answer = resolve))
    expect((await said(await newer(url, 'tools/call', { name: APPROVAL_TOOL, arguments: { approvalId: waits.approvalId } }))).result).toMatchObject({ isError: true, structuredContent: { state: 'not_known_yet', code: 'takes_long' } })
    answer()
    await until('the approved refund is booked', () => w.booked.length === 1, 4_000)
    w.answersAfter = null
    expect((await said(await newer(url, 'tools/call', { name: APPROVAL_TOOL, arguments: { approvalId: waits.approvalId } }))).result).toMatchObject({ structuredContent: { state: 'done' } })
    expect(w.booked).toEqual([refund('inv-2', '700.00')])

    // an answer in time comes as before, without the wait
    const began = Date.now()
    expect((await said(await newer(url, 'tools/call', { name: 'get-invoice', arguments: { invoiceId: 'inv-1' } }))).result).toMatchObject({ structuredContent: { state: 'done' } })
    expect(Date.now() - began).toBeLessThan(140)
    expect(errors).toEqual([secret])

    // the number and the words are what the guide says: who changes one changes the other
    expect(ANSWER_WITHIN_MS).toBe(25_000)
    expect(TAKES_LONG).toBe('This is not answered yet: it takes longer than a call waits here. It may have happened, or may still happen. Ask for the same again later to hear how it stands: it is done at most once.')
  })
})
