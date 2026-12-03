/**
 * The Specs MCP server (HND-01 steps 3 and 9): one `McpServer` per request, named `nexgile-specs` with the release
 * version, holding the tools the token's client may call, acting as the token's person.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { SPECS_MCP_SERVER_NAME } from '@nexgile/platform-client/mcp-tools'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { registerSpecsMcpTools } from './tools/index.ts'

export function createSpecsMcpServer(deps: McpToolDeps, ctx: McpToolContext): McpServer {
  const server = new McpServer({ name: SPECS_MCP_SERVER_NAME, version: deps.app.config.version }, { capabilities: { tools: {} } })
  registerSpecsMcpTools(server, deps, ctx)
  return server
}
