/** A system with one record behind a made-up MCP server, and a connector to it. */
import { readTool } from '@nexgile/agent-spec/mcp'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { createMcpConnector, type McpConnection, type McpConnector, type McpConnectorOptions } from '../index.ts'
import { NEWER, OLDER } from '../settings.ts'
import { MadeUpServer, type Given, type MadeUpTool, type ServerOptions } from '../../../testing/made-up-mcp-server.ts'

export const TOKEN = 'made-up-token-7Qx2'
export const BOTH = [NEWER, OLDER] as const

export const GET: MadeUpTool = {
  name: 'get_record',
  description: 'Gives one record.',
  inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  annotations: { readOnlyHint: true },
}
export const ADD: MadeUpTool = {
  name: 'add_record',
  description: 'Adds a record.',
  inputSchema: { type: 'object', properties: { id: { type: 'string', 'x-mcp-header': 'Record' }, key: { type: 'string' } }, required: ['id'] },
}
export const RECORD_SCHEMA: JsonObject = { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } }, required: ['id', 'name'] }

/** The digest that a person has approved. */
export const digestOf = async (tool: MadeUpTool): Promise<string> => (await readTool(tool))!.digest!

export interface World {
  server: MadeUpServer
  connector: McpConnector
  /** What the area has stored for the connection. */
  connection: McpConnection
  records: Map<string, { name: string; key: string | null }>
  call(tool: MadeUpTool, input: JsonObject, more?: Partial<ToolCall>): Promise<ToolCall>
  close(): Promise<void>
}

export type WorldOptions = Partial<ServerOptions> & { settings?: JsonObject; connector?: Partial<McpConnectorOptions> }

export async function openWorld({ settings, connector: more, ...options }: WorldOptions = {}): Promise<World> {
  const records: World['records'] = new Map([['r-1', { name: 'Ada ✓ 你好', key: null }]])
  const gives = (id: string): Given => ({ result: { content: [], structuredContent: { id, name: records.get(id)!.name, internal: 'not for others' } } })
  const run = (name: string, input: JsonObject): Given => {
    const id = String(input.id)
    if (name === GET.name) return records.has(id) ? gives(id) : { result: { content: [{ type: 'text', text: `There is no record ${id}` }], isError: true } }
    const key = typeof input.key === 'string' ? input.key : null
    if (key !== null && records.get(id)?.key === key) return gives(id)
    if (records.has(id)) return { error: { code: -32602, message: `There is a record ${id}` } }
    records.set(id, { name: 'New', key })
    return gives(id)
  }
  const server = await new MadeUpServer({ protocol: NEWER, tools: [GET, ADD], run, signIn: `Bearer ${TOKEN}`, ...options }).open()
  const connection: McpConnection = { settings: { url: server.url, sign_in: 'bearer', ...settings }, secret: TOKEN }
  const connector = createMcpConnector({ connectionOf: async (areaId, name) => (areaId === 'finance' && name === 'tools' ? connection : null), ...more })
  return {
    server,
    connector,
    connection,
    records,
    call: async (tool, input, given = {}) => ({ areaId: 'finance', connection: 'tools', operation: { tool: tool.name, digest: await digestOf(tool) }, input, outputSchema: RECORD_SCHEMA, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...given }),
    async close() {
      await connector.close()
      await server.close()
    },
  }
}
