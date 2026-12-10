/**
 * MCP clients as a coding agent runs them against the Specs MCP endpoint (OPS-08's L7, HND-01): JSON-RPC over
 * streamable HTTP to `/mcp`, stateless (any instance answers any request), each client with a personal API token of
 * its own (HND-04, `specs:read` and `specs:write`), as an agent that cannot sign in through OAuth has.
 *
 * - **Targets** (`ensureMcpTarget`): a spec project `LOADM` in each organisation (made once), the load people as its
 *   editors, and per run `ITEMS_PER_CLIENT` work items assigned to each client's person, deleted at the end.
 * - **Tokens** are made through the person's own session for the run (1 day) and revoked at the end. A token is held
 *   in memory only: it is never logged or written to the result.
 * - **Calls** (`mcpCall`): `initialize` once per client, then `tools/call` of `list_work_items`, `get_work_item` and
 *   `update_work_item_status` in `MCP_MIX`. An error is an HTTP status other than 200, a JSON-RPC error, or a tool
 *   result with `isError` (the tool's own error code is kept for the notes).
 */
import { call, callOk, type Session } from '../../tests/isolation/helpers/http.ts'
import type { IsolationTarget } from '../../tests/isolation/helpers/target.ts'
import type { OrgRef } from './local.ts'

export const MCP_PROJECT_KEY = 'LOADM'
export const ITEMS_PER_CLIENT = 4
/** The protocol version the driver asks for; the server's answer to `initialize` is what it sends afterwards. */
export const MCP_PROTOCOL_VERSION = '2025-06-18'

/**
 * What a client calls, in order, repeating: reads first, as an agent reads its items before it says where it is, and
 * one status change in five calls (HND-01 counts writes on their own: 60 an hour a grant, times the local factor).
 */
export const MCP_MIX = ['list_work_items', 'get_work_item', 'get_work_item', 'list_work_items', 'update_work_item_status'] as const
export type McpTool = (typeof MCP_MIX)[number]
export const toolAt = (i: number): McpTool => MCP_MIX[i % MCP_MIX.length]!

type Page<T> = { items: T[]; nextCursor: string | null }

export interface McpClient {
  org: OrgRef
  person: Session
  tokenId: string
  /** The bearer token: memory only. */
  token: string
  items: string[]
  protocolVersion: string
  /** The status each item was last set to (the next change flips it). */
  statuses: Map<string, 'in_progress' | 'in_review'>
}

export interface McpTarget {
  org: OrgRef
  projectId: string
  clients: McpClient[]
}

/** The organisation's `LOADM` project (made when missing), `people` as its editors, and their items for this run. */
export async function ensureMcpTarget(target: IsolationTarget, org: OrgRef, people: readonly Session[], runLabel: string): Promise<McpTarget> {
  const base = `/api/v1/orgs/${org.id}`
  const projects = await callOk<Page<{ id: string; key: string }>>(target, org.owner, 'GET', `${base}/spec-projects?limit=100`)
  let project = projects.items.find((p) => p.key === MCP_PROJECT_KEY)
  if (!project) project = await callOk<{ id: string; key: string }>(target, org.owner, 'POST', `${base}/spec-projects`, { name: 'Load test MCP', key: MCP_PROJECT_KEY, visibility: 'organisation' }, 201)
  const t: McpTarget = { org, projectId: project.id, clients: [] }
  for (const person of people) {
    await callOk(target, org.owner, 'PUT', `${base}/spec-projects/${project.id}/members/${person.userId}`, { role: 'editor' })
    const items: string[] = []
    for (let i = 0; i < ITEMS_PER_CLIENT; i++) {
      const item = await callOk<{ key: string }>(target, org.owner, 'POST', `${base}/spec-projects/${project.id}/work-items`, { title: `Load MCP ${runLabel} ${person.email.slice(0, 9)} #${i + 1}`, status: 'ready', assigneeId: person.userId }, 201)
      items.push(item.key)
    }
    const made = await callOk<{ token: string; apiToken: { id: string } }>(target, person, 'POST', `${base}/me/api-tokens`, { name: `Load MCP ${runLabel}`, scopes: ['specs:read', 'specs:write'], expiresInDays: 1 }, 201)
    t.clients.push({ org, person, tokenId: made.apiToken.id, token: made.token, items, protocolVersion: MCP_PROTOCOL_VERSION, statuses: new Map() })
  }
  return t
}

/** Revokes the run's tokens and deletes its work items. Answers what could not be cleaned (never a token). */
export async function cleanMcpTarget(target: IsolationTarget, t: McpTarget): Promise<string[]> {
  const problems: string[] = []
  const base = `/api/v1/orgs/${t.org.id}`
  for (const c of t.clients) {
    const r = await call(target, c.person, 'DELETE', `${base}/me/api-tokens/${c.tokenId}`)
    if (r.status >= 300 && r.status !== 404) problems.push(`token ${c.tokenId}: ${r.status}`)
    for (const key of c.items) {
      const a = await call(target, t.org.owner, 'DELETE', `${base}/work-items/${key}`)
      if (a.status >= 300 && a.status !== 404) problems.push(`work item ${key}: ${a.status} ${a.text.slice(0, 120)}`)
    }
  }
  return problems
}

export interface McpOutcome {
  ok: boolean
  ms: number
  status: number
  /** Why it failed: `http <status>`, `rpc <code>`, or the tool's error code. */
  error?: string
}

let nextId = 1

/** One JSON-RPC request to `/mcp` as `client`; never throws. */
export async function mcpRequest(web: string, client: McpClient, method: string, params: unknown): Promise<McpOutcome & { result?: Record<string, unknown> }> {
  const t0 = performance.now()
  try {
    const res = await fetch(`${web}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${client.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': client.protocolVersion,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await res.text()
    const ms = performance.now() - t0
    if (res.status !== 200) return { ok: false, ms, status: res.status, error: `http ${res.status}${res.status === 429 ? ` (${res.headers.get('retry-after') ?? '?'} s)` : ''}` }
    const body = JSON.parse(text) as { error?: { code?: number }; result?: Record<string, unknown> & { isError?: boolean; structuredContent?: { code?: string } } }
    if (body.error) return { ok: false, ms, status: res.status, error: `rpc ${body.error.code ?? '?'}` }
    if (body.result?.isError) return { ok: false, ms, status: res.status, error: body.result.structuredContent?.code ?? 'tool error' }
    return { ok: true, ms, status: res.status, result: body.result }
  } catch (error) {
    return { ok: false, ms: performance.now() - t0, status: 0, error: error instanceof Error ? error.name : 'error' }
  }
}

/** `initialize`, keeping the protocol version the server chose. */
export async function mcpInitialize(web: string, client: McpClient): Promise<McpOutcome> {
  const out = await mcpRequest(web, client, 'initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'nexgile-load', version: '1.0.0' } })
  const version = out.result?.protocolVersion
  if (typeof version === 'string') client.protocolVersion = version
  return out
}

/** The arguments of call `i` of a client: its items in turn, and a status change that flips between two states. */
export function argumentsFor(tool: McpTool, client: Pick<McpClient, 'items' | 'statuses'>, i: number): Record<string, unknown> {
  const item = client.items[i % client.items.length]!
  switch (tool) {
    case 'list_work_items':
      return { project: MCP_PROJECT_KEY, limit: 20 }
    case 'get_work_item':
      return { item }
    case 'update_work_item_status': {
      const next = client.statuses.get(item) === 'in_progress' ? 'in_review' : 'in_progress'
      return { item, status: next, requestId: `load-${Date.now().toString(36)}-${i}` }
    }
  }
}

/** One tool call of the mix; a status change that succeeded is remembered for the next one. */
export async function mcpToolCall(web: string, client: McpClient, i: number): Promise<McpOutcome & { tool: McpTool }> {
  const tool = toolAt(i)
  const args = argumentsFor(tool, client, i)
  const out = await mcpRequest(web, client, 'tools/call', { name: tool, arguments: args })
  if (out.ok && tool === 'update_work_item_status') client.statuses.set(args.item as string, args.status as 'in_progress' | 'in_review')
  return { ok: out.ok, ms: out.ms, status: out.status, tool, ...(out.error ? { error: out.error } : {}) }
}
