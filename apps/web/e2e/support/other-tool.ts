/** Another AI tool that a person connected (USE-8): it speaks to `/mcp` with the client that such tools are built with, and has the tools of the company map. `access` is what `oauth-client.ts` got for it. */
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { MAP_MCP_TOOL_NAMES, type MapMcpToolInput, type MapMcpToolName, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import { expect } from './fixtures.ts'
import { stack } from './stack.ts'

export async function connected(access: string) {
  const client = new McpClient({ name: 'desk-assistant', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${stack.web}/mcp`), { requestInit: { headers: { authorization: `Bearer ${access}` } } }))
  const ask = async (name: string, input: object) => (await client.callTool({ name, arguments: input as Record<string, unknown> })) as { isError?: boolean; structuredContent?: unknown; content: Array<{ text: string }> }
  return {
    client,
    names: async () => (await client.listTools()).tools.map(({ name }) => name).filter((name) => (MAP_MCP_TOOL_NAMES as string[]).includes(name)),
    call: async <N extends MapMcpToolName>(name: N, input: MapMcpToolInput<N>) => {
      const answer = await ask(name, input)
      expect(answer.isError, answer.content[0]?.text).toBeFalsy()
      return { ...(answer.structuredContent as MapMcpToolOutput<N>), text: answer.content[0]!.text }
    },
    refused: async <N extends MapMcpToolName>(name: N, input: MapMcpToolInput<N>) => {
      const answer = await ask(name, input)
      expect(answer.isError).toBe(true)
      return answer.content[0]!.text
    },
  }
}
