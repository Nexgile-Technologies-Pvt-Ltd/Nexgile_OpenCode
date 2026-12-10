/**
 * HND-01 steps 2.5 and 3: a write tool needs `specs:write`, checked message by message for an array body, with the
 * challenge a client follows to ask for more; a client on the allow-list (client-tools.ts) gets `forbidden` from the
 * server instead, and lists only its tools.
 */
import { describe, expect, test } from 'bun:test'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { SPECS_MCP_READ_TOOLS, SPECS_MCP_TOOL_NAMES, SPECS_MCP_TOOLS, SPECS_MCP_WRITE_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { createCapturingLogger } from '../../observability/logger.ts'
import { newCallScope } from '../audit.ts'
import { allowListProblems, CLIENT_TOOL_ALLOW_LIST, clientMayCall, SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { insufficientScope, writeToolsCalled } from '../route.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from '../tools/define.ts'
import { registerSpecsMcpTools } from '../tools/index.ts'
import { principal, setup } from './helpers.ts'

const call = (name: string, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } })
const PUBLIC_URL = 'https://nexgile.example'

describe('writeToolsCalled', () => {
  test('a single body: the write tool it calls; a read tool, another method or a malformed call: none', () => {
    expect(writeToolsCalled(call('update_work_item_status'), 'c')).toEqual(['update_work_item_status'])
    expect(writeToolsCalled(call('get_work_item'), 'c')).toEqual([])
    expect(writeToolsCalled({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'c')).toEqual([])
    expect(writeToolsCalled({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 7 } }, 'c')).toEqual([])
    expect(writeToolsCalled(null, 'c')).toEqual([])
    expect(writeToolsCalled('tools/call', 'c')).toEqual([])
  })

  test('an array body is checked message by message, so a batch cannot slip a write past the gate', () => {
    const batch = [{ jsonrpc: '2.0', id: 1, method: 'ping' }, call('get_work_item', 2), call('add_comment', 3), call('suggest_spec_change', 4)]
    expect(writeToolsCalled(batch, 'c')).toEqual(['add_comment', 'suggest_spec_change'])
    expect(writeToolsCalled([call('list_projects'), call('whoami', 2)], 'c')).toEqual([])
  })

  test('a write tool the allow-list refuses is left to the server (forbidden), not the scope challenge', () => {
    expect(writeToolsCalled(call('update_work_item_status'), SPECS_AGENT_CLIENT_ID)).toEqual([])
    expect(writeToolsCalled([call('add_comment'), call('get_work_item', 2)], SPECS_AGENT_CLIENT_ID)).toEqual([])
  })

  test('every write tool of SPECS_MCP_TOOLS is gated', () => {
    for (const name of SPECS_MCP_WRITE_TOOLS) expect(writeToolsCalled(call(name), 'c')).toEqual([name])
    expect(SPECS_MCP_WRITE_TOOLS).toEqual(['update_work_item_status', 'link_pull_request', 'add_comment', 'suggest_spec_change', 'submit_feedback'])
  })
})

describe('insufficientScope', () => {
  test('403 forbidden with the insufficient_scope challenge naming both scopes and the resource metadata', () => {
    const err = insufficientScope(PUBLIC_URL, ['add_comment'])
    expect(err.status).toBe(403)
    expect(err.code).toBe('forbidden')
    expect(err.headers['WWW-Authenticate']).toBe(
      `Bearer error="insufficient_scope", scope="specs:read specs:write", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`,
    )
    expect(err.details).toEqual({ requiredScopes: ['specs:read', 'specs:write'], tools: ['add_comment'] })
  })
})

describe('POST /mcp with a specs:read token', () => {
  test('a write tool answers HTTP 403 insufficient_scope; in an array body too; reads pass', async () => {
    const s = await setup({ scopes: ['specs:read'] })
    const single = await s.request({ body: call('update_work_item_status') })
    expect(single.status).toBe(403)
    expect(single.headers.get('www-authenticate')).toContain('error="insufficient_scope"')
    expect(single.headers.get('www-authenticate')).toContain('scope="specs:read specs:write"')
    const batch = await s.request({ body: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, call('link_pull_request', 2)] })
    expect(batch.status).toBe(403)
    const read = await s.request({ body: call('whoami') })
    expect(read.status).toBe(200)
    // nothing was read or written for the refused calls
    expect(s.store.whoamiCalls).toBe(1)
  })

  test('a specs:write token passes the gate', async () => {
    const s = await setup({ scopes: ['specs:write'] })
    const res = await s.request({ body: call('whoami') })
    // the route takes either scope; whoami itself only reads
    expect(res.status).toBe(200)
  })
})

describe('CLIENT_TOOL_ALLOW_LIST', () => {
  test('the specs agent client may call the read tools only, and the list names only tools that exist', () => {
    expect(allowListProblems()).toEqual([])
    const tools = CLIENT_TOOL_ALLOW_LIST[SPECS_AGENT_CLIENT_ID]!
    expect([...tools].sort()).toEqual([...SPECS_MCP_READ_TOOLS].sort())
    for (const t of tools) expect(SPECS_MCP_TOOLS[t as keyof typeof SPECS_MCP_TOOLS].access).toBe('read')
    for (const t of SPECS_MCP_WRITE_TOOLS) expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t)).toBe(false)
    for (const t of SPECS_MCP_TOOL_NAMES) expect(clientMayCall('any-registered-client', t)).toBe(true)
  })

  test('tools/list of an allow-listed client holds only its tools, and a call of another answers forbidden', async () => {
    // Stub modules for every tool, so the test does not depend on which tools have landed.
    const modules = SPECS_MCP_TOOL_NAMES.map((name) => defineSpecsTool(name, async () => ({ result: {} as never, text: name })))
    const listed = async (clientId: string) => {
      const server = new McpServer({ name: 't', version: '0' }, { capabilities: { tools: {} } })
      const ctx: McpToolContext = {
        principal: principal(['specs:read', 'specs:write'], clientId),
        actor: { userId: 'u', source: 'mcp' },
        client: null,
        requestId: 'r',
        meta: { requestId: 'r' },
        log: createCapturingLogger().logger,
        signal: new AbortController().signal,
        scope: newCallScope(),
      }
      registerSpecsMcpTools(server, {} as McpToolDeps, ctx, modules)
      const handlers = (server.server as unknown as { _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>> })._requestHandlers
      const list = (await handlers.get('tools/list')!({ method: 'tools/list', params: {} }, {})) as { tools: Array<{ name: string }> }
      const forbidden = (await handlers.get('tools/call')!({ method: 'tools/call', params: { name: 'add_comment', arguments: {} } }, {})) as {
        isError?: boolean
        structuredContent?: { code: string }
      }
      return { names: list.tools.map((t) => t.name), forbidden }
    }
    const agent = await listed(SPECS_AGENT_CLIENT_ID)
    expect(agent.names.sort()).toEqual([...SPECS_MCP_READ_TOOLS].sort())
    expect(agent.forbidden.isError).toBe(true)
    expect(agent.forbidden.structuredContent?.code).toBe('forbidden')
    const other = await listed('client-1')
    expect(other.names.sort()).toEqual([...SPECS_MCP_TOOL_NAMES].sort())
  })
})
