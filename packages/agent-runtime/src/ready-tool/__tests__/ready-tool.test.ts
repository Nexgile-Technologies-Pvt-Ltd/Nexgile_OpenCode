/** One workflow or one agent as a tool, over the wire (TLK-3): the official clients of the protocol 2026-07-28 and of the older versions speak with it. What the tool does is made up here. */
import { afterEach, describe, expect, test } from 'bun:test'
import { Client as NewerClient, StreamableHTTPClientTransport as NewerTransport } from '@modelcontextprotocol/client'
import { Client as OlderClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport as OlderTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { JsonObject } from '../../contracts/index.ts'
import { createToolHandler, MOST_BODY_BYTES, NOT_ANSWERED, type ReadyServer, type ReadyTool } from '../index.ts'

interface Result { content: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown>; isError?: boolean }
interface Speaker {
  list(): Promise<Array<{ name: string; title?: string; inputSchema: unknown; annotations?: { readOnlyHint?: boolean } }>>
  call(name: string, input: JsonObject): Promise<Result>
  about(): { name?: string; instructions?: string | undefined }
  close(): Promise<void>
}
const newer = (mode: { pin: '2026-07-28' } | 'legacy') => async (url: URL): Promise<Speaker> => {
  const client = new NewerClient({ name: 'a-kit', version: '1.0.0' }, { versionNegotiation: { mode } })
  await client.connect(new NewerTransport(url))
  return { list: async () => (await client.listTools()).tools, call: async (name, input) => (await client.callTool({ name, arguments: input })) as Result, about: () => ({ name: client.getServerVersion()?.name ?? '', instructions: client.getInstructions() }), close: () => client.close() }
}
const CLIENTS: Record<string, (url: URL) => Promise<Speaker>> = {
  'the official client of 2026-07-28': newer({ pin: '2026-07-28' }),
  'the same client that greets first, as before': newer('legacy'),
  'the official client of 2025-11-25': async (url) => {
    const client = new OlderClient({ name: 'a-kit', version: '1.0.0' })
    await client.connect(new OlderTransport(url))
    return { list: async () => (await client.listTools()).tools, call: async (name, input) => (await client.callTool({ name, arguments: input })) as Result, about: () => ({ name: client.getServerVersion()?.name ?? '', instructions: client.getInstructions() }), close: () => client.close() }
  },
}

const closing: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

const INPUT: JsonObject = { type: 'object', properties: { order: { type: 'string', maxLength: 5 } }, required: ['order'], additionalProperties: false }
/** What the tool was asked with, and what it does. */
function served(call: ReadyTool['call'] = async ({ order }) => ({ answer: { state: 'done', output: { order: order ?? null } }, isError: false }), answerWithinMs?: number) {
  const asked: JsonObject[] = []
  const errors: Error[] = []
  const tool = (name: string, isReadOnly: boolean, does: ReadyTool['call']): ReadyTool => ({ name, title: `Title of ${name}`, description: `What ${name} does.`, input: INPUT, isReadOnly, call: does })
  const server = (name: string): ReadyServer => ({ name, instructions: 'Every answer has a "state".', tools: [tool(name, false, (input) => (asked.push(input), call(input))), tool('state_of_run', true, async () => ({ answer: { state: 'working' }, isError: false }))] })
  const handler = createToolHandler({ version: '0.0.0-test', onError: (error) => void errors.push(error), ...(answerWithinMs !== undefined && { answerWithinMs }) })
  const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => handler.fetch(request, server(new URL(request.url).pathname.slice(1))) })
  closing.push(() => http.stop(true))
  return { url: (name = 'refund') => new URL(`http://127.0.0.1:${http.port}/${name}`), asked, errors }
}
const speaker = async (kind: string, url: URL): Promise<Speaker> => {
  const one = await CLIENTS[kind]!(url)
  closing.push(() => one.close())
  return one
}
const answerOf = ({ content, structuredContent }: Result): Record<string, unknown> => {
  // the same answer twice: as text for a model, and as data for a program
  expect(content.map(({ text }) => JSON.parse(text!))).toEqual([structuredContent])
  return structuredContent!
}

for (const kind of Object.keys(CLIENTS)) {
  describe(kind, () => {
    test('sees the tools with their own fields, uses one, and hears how to read the answers', async () => {
      const { url, asked, errors } = served()
      const client = await speaker(kind, url())
      const tools = await client.list()
      expect(tools.map(({ name, title, annotations }) => [name, title, annotations?.readOnlyHint])).toEqual([['refund', 'Title of refund', false], ['state_of_run', 'Title of state_of_run', true]])
      expect(tools[0]!.inputSchema).toEqual(INPUT)
      const result = await client.call('refund', { order: 'A-1' })
      expect([answerOf(result), result.isError ?? false]).toEqual([{ state: 'done', output: { order: 'A-1' } }, false])
      expect(asked).toEqual([{ order: 'A-1' }])
      expect(client.about()).toEqual({ name: 'refund', instructions: 'Every answer has a "state".' })
      expect(errors).toEqual([])
    })

    test('hands every object on as it came, so that the Runtime itself says what does not fit', async () => {
      const { url, asked } = served()
      const client = await speaker(kind, url())
      for (const input of [{}, { order: 'much too long' }, { order: 7, other: ['x'] }] as JsonObject[]) await client.call('refund', input)
      expect(asked).toEqual([{}, { order: 'much too long' }, { order: 7, other: ['x'] }])
    })

    test('an error of ours is told without its words, which go to the log', async () => {
      const { url, errors } = served(async () => { throw new Error('relation "runs" at db.internal') })
      const result = await (await speaker(kind, url())).call('refund', { order: 'A-1' })
      expect([answerOf(result), result.isError]).toEqual([{ state: 'not_known_yet', message: NOT_ANSWERED }, true])
      expect(errors.map(({ message }) => message)).toEqual(['relation "runs" at db.internal'])
    })

    test('two at the same address are two servers, each with its own tool', async () => {
      const { url } = served()
      const [one, other] = [await speaker(kind, url('refund')), await speaker(kind, url('claim'))]
      expect([(await one.list())[0]!.name, (await other.list())[0]!.name]).toEqual(['refund', 'claim'])
      // the tool of the other one is not there
      const result = await one.call('claim', { order: 'A-1' }).then((said) => said.isError, () => 'refused')
      expect(result === true || result === 'refused').toBe(true)
    })
  })
}

test('a caller does not wait for ever', async () => {
  const { url } = served(() => new Promise(() => {}), 50)
  const began = Date.now()
  const result = await (await speaker('the official client of 2026-07-28', url())).call('refund', { order: 'A-1' })
  expect([answerOf(result).state, result.isError]).toEqual(['not_known_yet', true])
  expect(Date.now() - began).toBeLessThan(2000)
})

const post = (url: URL, body: string, headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body })
test('nothing on the way keeps an answer', async () => {
  const response = await post(served().url(), JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  expect([response.status, response.headers.get('cache-control'), response.headers.get('mcp-session-id')]).toEqual([200, 'no-store', null])
})
test.each<[string, string, Record<string, string>, number]>([
  ['no JSON', '{', {}, 400],
  ['more than a request may have', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'refund', arguments: { order: 'x'.repeat(MOST_BODY_BYTES) } } }), {}, 413],
  ['another kind of body', 'order=1', { 'content-type': 'application/x-www-form-urlencoded' }, 415],
  ['a client that takes no such answer', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), { accept: 'text/html' }, 406],
])('%s is refused, and no tool is used', async (_, body, headers, status) => {
  const { url, asked } = served()
  expect((await post(url(), body, headers)).status).toBe(status)
  expect(asked).toEqual([])
})
