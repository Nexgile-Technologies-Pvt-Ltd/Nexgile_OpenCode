/**
 * The Specs MCP server (HND-01 steps 3, 5 and 9): one `McpServer` per request, named `nexgile-specs` with the release
 * version and the server instructions (instructions.ts), holding the tools the token's client may call, acting as the
 * token's person. The servers share one JSON Schema validator: the SDK would otherwise build an Ajv instance for each
 * request (about a tenth of a call's time under load, bench/mcp.ts); it is only used to check a client's elicitation
 * answers, which these tools never ask for.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { SPECS_MCP_SERVER_NAME } from '@nexgile/platform-client/mcp-tools'
import { SPECS_MCP_INSTRUCTIONS } from './instructions.ts'
import type { McpToolContext, McpToolDeps } from './tools/define.ts'
import { registerSpecsMcpTools } from './tools/index.ts'

let validator: AjvJsonSchemaValidator | undefined

export function createSpecsMcpServer(deps: McpToolDeps, ctx: McpToolContext): McpServer {
  const server = new McpServer({ name: SPECS_MCP_SERVER_NAME, version: deps.app.config.version }, {
    instructions: SPECS_MCP_INSTRUCTIONS,
    capabilities: { tools: {} },
    jsonSchemaValidator: (validator ??= new AjvJsonSchemaValidator()),
  })
  registerSpecsMcpTools(server, deps, ctx)
  return server
}
