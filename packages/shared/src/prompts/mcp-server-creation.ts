/**
 * Enable MCP Server Creation (MCP-09): the system prompt section that tells the agent how to
 * build a new MCP server and add it to the app. Present only while the setting is on
 * (`getMcpToolSettings().serverCreation`); turning it off leaves it out of new prompts, which is
 * the token saving the setting's hint describes.
 */

import { join } from 'node:path'
import { CONFIG_DIR } from '../config/paths.ts'
import { getMcpToolSettings } from '../mcp-config/tool-settings.ts'

/** The tag around the section, so tests and the agent can find where it starts and ends. */
export const MCP_SERVER_CREATION_TAG = 'mcp_server_creation'

/** The section, for the given config folder. */
export function formatMcpServerCreationSection(configDir: string = CONFIG_DIR): string {
  // The user mcp.json (mcp-config/index.ts getUserMcpConfigPath), named here to keep this module light
  const userConfig = join(configDir, 'mcp.json')
  const serversDir = join(configDir, 'mcp-servers')
  return `
<${MCP_SERVER_CREATION_TAG}>
## Creating MCP servers

The user can ask you to build a new MCP (Model Context Protocol) server: a small program that gives you new tools, for example for an internal API. When they do:

1. **Create the project** in its own folder, by default \`${serversDir}/<server-name>\` (the user may name another folder). Use the official SDK:
   - TypeScript: \`@modelcontextprotocol/sdk\` with \`McpServer\`, \`StdioServerTransport\` and \`zod\` schemas for each tool's input. Build it to JavaScript (\`tsc\`) so it runs with \`node\`.
   - Python: the \`mcp\` package (\`FastMCP\`), run with \`uv run\` or \`python\`.
   Give every tool a clear name, a one-line description and a typed input schema. Return text content; return \`isError: true\` with a readable message when a call fails.
2. **Keep secrets out of the code and the config file.** Read API keys from environment variables, and in the config write \`"env": { "API_KEY": "\${API_KEY}" }\` so the value comes from the user's environment.
3. **Add it to an mcp.json file** in this format:
   \`\`\`json
   { "mcpServers": { "<server-name>": { "command": "node", "args": ["<absolute path to build/index.js>"], "env": {} } } }
   \`\`\`
   - For every workspace: \`${userConfig}\`.
   - For one project folder only: \`<folder>/.nexgile/mcp.json\` (the user approves a project's servers before they run).
   Merge with the servers already in the file; never remove or rewrite other entries.
4. **Check it works.** Run the build, then tell the user the server is listed in Settings → MCP Servers, where they can start it, see its tools and read its logs. Once it is on in this session, call one of its tools to confirm.

Only build a server when the user asks for one. To connect a server that already exists, use the marketplace (Settings → MCP Servers → Add) or add its entry to mcp.json instead.
</${MCP_SERVER_CREATION_TAG}>
`
}

/** The section while Enable MCP Server Creation is on, else ''. */
export function getMcpServerCreationPromptSection(): string {
  return getMcpToolSettings().serverCreation ? formatMcpServerCreationSection() : ''
}
