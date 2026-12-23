/**
 * The tools of a chat's turn without its runner: a question is asked, its answer stays streaming, and the test calls the
 * Specs MCP server with the token that platform-api hands a turn, as the agent would. The token is made with the stack's own
 * settings and never printed.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { platformScript } from '../../support/admin.ts'
import { stack } from '../../support/stack.ts'
import { clientOf, expect, type SpecsTeam } from './specs-fixtures.ts'

/** A chat of `email` with one question asked, and its streaming answer's id. */
export async function askedChat(team: SpecsTeam, email: string, projectId: string, text: string): Promise<{ chatId: string; messageId: string }> {
  const client = clientOf(team, team.people[email]!)
  const { chat } = await client.call('specs.agentChats.create', { params: { orgId: team.orgId, projectId }, body: {} }, { idempotencyKey: crypto.randomUUID() })
  await client.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text } }, { idempotencyKey: crypto.randomUUID() })
  let messageId = ''
  await expect
    .poll(async () => {
      const detail = await client.call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat.id } })
      const answer = detail.messages.find((m) => m.role === 'agent' && m.status === 'streaming')
      messageId = answer?.id ?? ''
      return messageId !== ''
    }, { timeout: 15_000 })
    .toBe(true)
  return { chatId: chat.id, messageId }
}

/** The token platform-api hands the runner for the turn, made with the stack's own settings (never printed). */
export async function turnToken(input: { userId: string; orgId: string; projectId: string; chatId: string; messageId: string }): Promise<string> {
  const code = [
    "import { loadConfig } from './src/config.ts'",
    "import { connectDatabase } from './src/database.ts'",
    "import { issueInternalAgentToken } from './src/modules/oauth/internal-agent.ts'",
    'const db = await connectDatabase(loadConfig(process.env))',
    `const input = ${JSON.stringify(input)}`,
    "const t = await issueInternalAgentToken(db, { userId: input.userId, orgId: input.orgId, projectId: input.projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(), turn: { chatId: input.chatId, messageId: input.messageId } })",
    'await db.close()',
    'console.log(JSON.stringify({ token: t.accessToken }))',
  ].join('\n')
  const out = await platformScript(['-e', code])
  return (JSON.parse(out.trim().split('\n').at(-1)!) as { token: string }).token
}

export interface ToolAnswer {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each call reads its own tool's fields
  structuredContent?: any
}

/** The turn's MCP client, as the runner connects it. */
export async function turnClient(token: string): Promise<Client> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', stack.web), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  return client
}

export const callTool = async (client: Client, name: string, args: Record<string, unknown>): Promise<ToolAnswer> => (await client.callTool({ name, arguments: args })) as ToolAnswer
