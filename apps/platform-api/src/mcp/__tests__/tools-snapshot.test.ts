/**
 * HND-01 step 8 and 10: what clients see of the Specs MCP server's tools. The snapshot fails when a tool's name,
 * title, description, annotations or input or output schema changes, so such a change is deliberate: update the
 * snapshot (`bun test --update-snapshots src/mcp/__tests__/tools-snapshot.test.ts`) and note the change under
 * "Changes" in docs/specs/mcp.md. A removed or renamed tool keeps its old name as an alias for one release.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { SPECS_MCP_TOOL_NAMES, SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { createCapturingLogger } from '../../observability/logger.ts'
import { newCallScope } from '../audit.ts'
import type { McpToolContext, McpToolDeps } from '../tools/define.ts'
import { registerSpecsMcpTools } from '../tools/index.ts'
import { principal } from './helpers.ts'

const REPO = join(import.meta.dir, '../../../../..')

async function listedTools(): Promise<Array<Record<string, unknown>>> {
  const server = new McpServer({ name: 't', version: '0' }, { capabilities: { tools: {} } })
  const ctx: McpToolContext = {
    principal: principal(),
    actor: { userId: 'u', source: 'mcp' },
    client: null,
    requestId: 'r',
    meta: {},
    log: createCapturingLogger().logger,
    signal: new AbortController().signal,
    scope: newCallScope(),
  }
  registerSpecsMcpTools(server, {} as McpToolDeps, ctx)
  const handlers = (server.server as unknown as { _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>> })._requestHandlers
  const list = (await handlers.get('tools/list')!({ method: 'tools/list', params: {} }, {})) as { tools: Array<Record<string, unknown>> }
  // as the wire carries it
  return JSON.parse(JSON.stringify(list.tools)) as Array<Record<string, unknown>>
}

describe('the tools clients see', () => {
  test('tools/list matches the snapshot', async () => {
    const tools = await listedTools()
    expect(tools.map((t) => t.name)).toEqual([...SPECS_MCP_TOOL_NAMES])
    expect(tools).toMatchSnapshot()
  })

  test('docs/specs/mcp.md describes every tool and keeps a Changes list', () => {
    const doc = readFileSync(join(REPO, 'docs/specs/mcp.md'), 'utf8')
    for (const name of Object.keys(SPECS_MCP_TOOLS)) expect(doc).toContain(`### \`${name}\``)
    expect(doc).toMatch(/^## Changes$/m)
  })
})
