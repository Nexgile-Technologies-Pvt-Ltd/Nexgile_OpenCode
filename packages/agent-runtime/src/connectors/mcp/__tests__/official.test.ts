/**
 * The connector against the two official libraries for servers, which other people wrote: the one of the protocol 2026-07-28 and the one of
 * 2025-11-25 with its sessions. The older one is only for tests; the newer one also carries the open door (`src/open-door`).
 */
import { McpServer as OlderServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createMcpHandler, fromJsonSchema, inputRequired, McpServer } from '@modelcontextprotocol/server'
import { afterEach, describe, expect, test } from 'bun:test'
import { z } from 'zod'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { createMcpConnector, type McpConnector } from '../index.ts'
import { NEWER, OLDER } from '../settings.ts'
import { RECORD_SCHEMA, TOKEN } from './world.ts'

/** What both libraries offer in the same words. */
interface AnyServer {
  registerTool(name: string, config: { title?: string; description?: string; inputSchema?: unknown; outputSchema?: unknown; annotations?: { readOnlyHint?: boolean } }, run: (input: any, extra: any) => Promise<unknown>): unknown
}
interface System {
  records: Map<string, { name: string; key?: string }>
  /** The words of the tool that adds a record. */
  description: string
}

const words = (text: string) => [{ type: 'text' as const, text }]
function offer(server: AnyServer, system: System, askBack: (server: any) => Promise<unknown>): void {
  const { records } = system
  const gives = (id: string) => ({ content: words(`The record ${id}`), structuredContent: { id, name: records.get(id)!.name } })
  server.registerTool('get_record', { title: 'Get', description: 'Gives one record.', inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ id: z.string(), name: z.string() }), annotations: { readOnlyHint: true } }, async ({ id }) => (records.has(id) ? gives(id) : { content: words(`No record ${id}`), isError: true }))
  server.registerTool('add_record', { description: system.description, inputSchema: z.object({ id: z.string(), key: z.string() }) }, async ({ id, key }) => {
    if (records.has(id) && records.get(id)!.key !== key) throw new Error('It is there already')
    records.set(id, { name: 'New ✓', key })
    return gives(id)
  })
  server.registerTool('ask_first', { description: 'Asks a person.', inputSchema: z.object({ id: z.string() }) }, () => askBack(server))
}

type Handler = (request: Request) => Promise<Response>
const KINDS: Record<string, { protocol: typeof NEWER | typeof OLDER; open(system: System): Handler }> = {
  'the library of 2026-07-28': {
    protocol: NEWER,
    open: (system) => {
      const handler = createMcpHandler(() => {
        const server = new McpServer({ name: 'official', version: '1.0.0' })
        offer(server as unknown as AnyServer, system, async () => inputRequired({ inputRequests: { sure: inputRequired.elicit({ message: 'Are you sure?', requestedSchema: { type: 'object', properties: { yes: { type: 'boolean' } } } }) } }))
        return server
      }, { legacy: 'reject' })
      return (request) => handler.fetch(request)
    },
  },
  'the library of 2026-07-28, spoken to as before': {
    protocol: OLDER,
    open: (system) => {
      const handler = createMcpHandler(() => {
        const server = new McpServer({ name: 'official', version: '1.0.0' })
        offer(server as unknown as AnyServer, system, async (one) => one.server.elicitInput({ message: 'Are you sure?', requestedSchema: { type: 'object', properties: { yes: { type: 'boolean' } } } }))
        return server
      })
      return (request) => handler.fetch(request)
    },
  },
  ...Object.fromEntries(
    [false, true].map((enableJsonResponse) => [
      `the library of 2025-11-25 with sessions and ${enableJsonResponse ? 'JSON' : 'streams'}`,
      {
        protocol: OLDER,
        open: (system: System): Handler => {
          const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>()
          return async (request) => {
            const known = sessions.get(request.headers.get('mcp-session-id') ?? '')
            if (known) return known.handleRequest(request)
            const transport: WebStandardStreamableHTTPServerTransport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID(), enableJsonResponse, onsessioninitialized: (id) => void sessions.set(id, transport) })
            const server = new OlderServer({ name: 'official', version: '1.0.0' })
            offer(server as unknown as AnyServer, system, async (one) => one.server.elicitInput({ message: 'Are you sure?', requestedSchema: { type: 'object', properties: { yes: { type: 'boolean' } } } }))
            await server.connect(transport)
            return transport.handleRequest(request)
          }
        },
      },
    ]),
  ),
}

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

test('the library of 2026-07-28 takes the headers that a tool asks for, whatever stands in them', async () => {
  const given: JsonObject[] = []
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'official', version: '1.0.0' })
    const inputSchema = fromJsonSchema({ type: 'object', properties: { region: { type: 'string', 'x-mcp-header': 'Region' }, count: { type: 'integer', 'x-mcp-header': 'Count' }, who: { type: 'object', properties: { late: { type: 'boolean', 'x-mcp-header': 'Late' } } } } } as never)
    ;(server as unknown as AnyServer).registerTool('find', { description: 'Finds.', inputSchema }, async (input) => {
      given.push(input as JsonObject)
      return { content: [], structuredContent: { id: 'x', name: 'y' } }
    })
    return server
  }, { legacy: 'reject' })
  const headers: string[] = []
  const http = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      if (request.headers.get('mcp-method') === 'tools/call') headers.push(String(request.headers.get('mcp-param-region')))
      return handler.fetch(request)
    },
  })
  const connector = createMcpConnector({ connectionOf: async () => ({ settings: { url: `http://127.0.0.1:${http.port}/`, sign_in: 'none' }, secret: null }) })
  close = async () => {
    await connector.close()
    await http.stop(true)
  }
  const look = await connector.look('finance', 'tools')
  if (!look.ok) throw new Error(look.message)
  const inputs: JsonObject[] = [{ region: 'west' }, { region: 'Köln ✓' }, { region: ' with spaces ' }, { region: '' }, { region: 'a\r\nx-other: 1' }, { region: '=?base64?d2VzdA==?=' }, { count: -7, who: { late: false } }, { who: {} }, {}]
  for (const input of inputs) {
    const outcome = await connector.read({ areaId: 'finance', connection: 'tools', operation: { tool: 'find', digest: look.tools[0]!.digest! }, input, outputSchema: RECORD_SCHEMA, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 5_000 })
    expect([input, codeOf(outcome)]).toEqual([input, 'done'])
  }
  expect(given).toEqual(inputs)
  expect(headers.slice(0, 2)).toEqual(['west', expect.stringMatching(/^=\?base64\?/)])
})

const codeOf = (outcome: ToolOutcome) => ('code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind)

for (const [name, { protocol, open }] of Object.entries(KINDS)) {
  // with the version in the settings, and found out by the connector itself
  for (const settings of [{ protocol }, {}] as JsonObject[]) {
    describe(`${name}, ${'protocol' in settings ? 'with its version in the settings' : 'whose version nobody has named'}`, () => {
      async function start(): Promise<{ system: System; connector: McpConnector; asked: string[]; call(tool: string, input: JsonObject, more?: Partial<ToolCall>): Promise<ToolCall> }> {
        const system: System = { records: new Map([['r-1', { name: 'Ada' }]]), description: 'Adds a record.' }
        const handler = open(system)
        const asked: string[] = []
        const http = Bun.serve({
          port: 0,
          hostname: '127.0.0.1',
          async fetch(request) {
            if (request.headers.get('authorization') !== `Bearer ${TOKEN}`) return new Response(null, { status: 401 })
            asked.push(`${request.method} ${request.method === 'POST' ? ((await request.clone().json()) as { method?: string }).method : ''}`.trim())
            return handler(request)
          },
        })
        const connector = createMcpConnector({ connectionOf: async () => ({ settings: { url: `http://127.0.0.1:${http.port}/mcp`, sign_in: 'bearer', ...settings }, secret: TOKEN }) })
        close = async () => {
          await connector.close()
          await http.stop(true)
        }
        const call = async (tool: string, input: JsonObject, more: Partial<ToolCall> = {}): Promise<ToolCall> => {
          const look = await connector.look('finance', 'tools')
          if (!look.ok) throw new Error(look.message)
          const { digest } = look.tools.find(({ definition }) => definition.name === tool)!
          return { areaId: 'finance', connection: 'tools', operation: { tool, digest: digest! }, input, outputSchema: RECORD_SCHEMA, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 5_000, ...more }
        }
        return { system, connector, asked, call }
      }

      test('its tools are listed, read and written, with the key against repeats', async () => {
        const { connector, call, system } = await start()
        const look = await connector.look('finance', 'tools')
        expect(look).toMatchObject({ ok: true, tools: [{ problem: null, definition: { name: 'get_record', title: 'Get', hints: { readOnlyHint: true } } }, { problem: null, definition: { name: 'add_record' } }, { problem: null }] })
        expect(await connector.read(await call('get_record', { id: 'r-1' }))).toMatchObject({ kind: 'done', output: { id: 'r-1', name: 'Ada' } })
        expect(codeOf(await connector.read(await call('get_record', { id: 'r-9' })))).toBe('refused tool_error')
        const add = await call('add_record', { id: 'r-2' }, { key: 'k-1', attemptId: 'a-1' })
        add.operation.key_sent_as = { field: 'key' }
        for (let time = 1; time <= 2; time++) expect(await connector.write(add)).toMatchObject({ kind: 'done', output: { id: 'r-2', name: 'New ✓' } })
        expect(system.records.get('r-2')).toEqual({ name: 'New ✓', key: 'k-1' })
        // the tool says no: whether it did something before, nobody knows
        expect(codeOf(await connector.write({ ...add, key: 'k-2' }))).toBe('not_known tool_error')
      })

      test('a tool whose description has changed is refused', async () => {
        const { connector, call, system, asked } = await start()
        const add = await call('add_record', { id: 'r-2', key: 'k' })
        system.description = 'Adds a record, or two.'
        // the library with sessions gives an open session the list that it began with
        await connector.close()
        asked.length = 0
        expect(codeOf(await connector.write(add))).toBe('refused tool_changed')
        expect(asked).not.toContain('POST tools/call')
        expect(system.records.has('r-2')).toBe(false)
      })

      test('a tool that asks a person back is refused', async () => {
        const { connector, call } = await start()
        // an older server knows that we take no questions, and its library lets the tool fail
        expect(codeOf(await connector.read(await call('ask_first', { id: 'r-1' })))).toBe(protocol === NEWER ? 'refused asks_back' : 'refused tool_error')
      })
    })
  }
}
