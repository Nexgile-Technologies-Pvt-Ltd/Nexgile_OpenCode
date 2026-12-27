/** The Specs agent as it asks our MCP server, for tests of what an answer may read: over the protocol, with the token of its turn or job. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { issueInternalAgentToken } from '../../src/modules/oauth/internal-agent.ts'
import { BASE, type OrgsWorld, type WorldApp } from './two-orgs.ts'

export interface ToolResult {
  isError?: boolean
  structuredContent?: Record<string, unknown>
  content: Array<{ type: string; text?: string }>
}
export const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')
/** The code of a refusal; null: it was answered. */
export const refusal = (r: ToolResult) => (r.isError ? r.structuredContent!.code : null)

export type AskAgent = ReturnType<typeof agentWith>

export function agentWith(accessToken: string, via: WorldApp) {
  const as = async <T>(fn: (client: Client) => Promise<T>): Promise<T> => {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    try {
      return await fn(client)
    } finally {
      await client.close()
    }
  }
  return {
    call: (name: string, args: Record<string, unknown> = {}) => as(async (client) => (await client.callTool({ name, arguments: args })) as ToolResult),
    tools: () => as(async (client) => (await client.listTools()).tools.map((t) => t.name)),
  }
}

/** An answer of Ask the agent to a person, in a chat of its own. */
export async function answerTo(w: OrgsWorld, via: WorldApp, { orgId, projectId, userId }: { orgId: string; projectId: string; userId: string }): Promise<AskAgent> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${orgId}, ${projectId}, ${userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${orgId}, ${chatId}, 'agent', 'streaming', 0.5)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId, orgId, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return agentWith(accessToken, via)
}

/** A job of the agent, which a person started or an automation. */
export async function jobFor(w: OrgsWorld, via: WorldApp, { orgId, projectId, userId, source }: { orgId: string; projectId: string; userId: string; source: 'person' | 'automation' }): Promise<AskAgent> {
  const jobId = Bun.randomUUIDv7()
  await w.t.admin`insert into agent_jobs (id, org_id, project_id, kind, source, requested_by, status, max_cost_usd, base_versions) values (${jobId}, ${orgId}, ${projectId}, 'draft', ${source}, ${userId}, 'running', 1, '[]'::jsonb)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId, orgId, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), jobId })
  return agentWith(accessToken, via)
}
