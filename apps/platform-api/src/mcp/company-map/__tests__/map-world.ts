/** The made-up company with two systems and its map (company-map/across), asked through `/mcp` as another AI tool does (USE-8): with a sign-in that a person allowed, or with an API token. */
import type { ApiTokenScope, OAuthScope } from '@nexgile/platform-client'
import { MAP_MCP_TOOLS, type MapMcpToolName, type MapMcpToolOutput } from '@nexgile/platform-client/company-map-mcp-tools'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { acrossWorld, type AcrossWorld } from '../../../company-map/across/__tests__/across-world.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { oauthHandlers } from '../../../modules/oauth/handlers.ts'
import { mcpHandlers } from '../../route.ts'

export const CLIENT_NAME = 'Desk assistant'
export const MAP: OAuthScope[] = ['company_map:read', 'data:read', 'company_map:write']

export interface SignIn { token: string; /** Whose limits a call counts on. */ key: string; id: string }
export interface McpAnswer { status: number; headers: Headers; body: any; /** What came before the answer. */ told: Array<{ method: string; params: any }> }
export interface Used<N extends MapMcpToolName> { answer: MapMcpToolOutput<N>; text: string; told: string[] }
export interface Refused { code: string; message: string; details: Record<string, any> }
type Fetches = { fetch(url: string, init?: RequestInit): Promise<Response> }
export interface How { signal?: AbortSignal; via?: Fetches; headers?: Record<string, string>; progressToken?: string | number; id?: string | number }

let messages = 0
export const call = (name: string, args: Record<string, unknown> = {}, { id = ++messages, progressToken }: Pick<How, 'id' | 'progressToken'> = {}) =>
  ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args, ...(progressToken === undefined ? {} : { _meta: { progressToken } }) } })

/** The messages of an answer, as JSON or as a stream. */
export function messagesIn(text: string, contentType: string | null): any[] {
  if (!contentType?.startsWith('text/event-stream')) return text ? [JSON.parse(text)] : []
  return text.split('\n\n').flatMap((event) => event.split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6))))
}

export async function mapWorld(more: (deps: AppDeps) => object = () => ({})) {
  let given!: AppDeps
  const handlers = (deps: AppDeps) => ({ ...mcpHandlers(deps), ...oauthHandlers(deps), ...more(deps) })
  const a: AcrossWorld = await acrossWorld(undefined, (deps) => { given = deps; return handlers(deps) })
  const { x } = a
  const registered = await x.api.fetch(`${BASE}/api/v1/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: ['http://localhost:7777/callback'], token_endpoint_auth_method: 'none' }),
  })
  if (registered.status !== 201) throw new Error(`the client was not registered: ${registered.status} ${await registered.text()}`)
  const clientId = ((await registered.json()) as { client_id: string }).client_id
  const now = (): Date => new Date(x.w.clock.now)

  const signIn = async (of: Person, scopes: OAuthScope[] = MAP): Promise<SignIn> => {
    const { accessToken, grantId } = await issueTestGrant({ db: x.w.t.db, userId: of.userId, clientId, scopes, resources: ['/mcp'], now: now() })
    return { token: accessToken, key: `oauth:${grantId}`, id: grantId }
  }
  /** `of` null: the token of a service. */
  const token = async (of: Person | null, scopes: ApiTokenScope[], orgId = x.A): Promise<SignIn> => {
    const { row, token: made } = await x.w.t.db.withOrg(orgId, (tx) => insertToken(tx, {
      kind: of ? 'personal' : 'service', userId: of?.userId ?? null, name: 'a program', scopes, serviceRole: of ? null : 'editor', createdBy: of?.userId ?? a.owner.userId, createdAt: now(), expiresAt: new Date(now().getTime() + 86_400_000),
    }))
    return { token: made, key: `token:${row.id}`, id: row.id }
  }
  const send = (who: SignIn | null, message: unknown, { signal, via = x.api, headers }: How = {}): Promise<Response> => via.fetch(`${BASE}/mcp`, {
    method: 'POST', body: typeof message === 'string' ? message : JSON.stringify(message), ...(signal ? { signal } : {}),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(who ? { authorization: `Bearer ${who.token}` } : {}), ...headers },
  })
  const mcp = async (who: SignIn | null, message: unknown, how: How = {}): Promise<McpAnswer> => {
    const res = await send(who, message, how)
    const all = messagesIn(await res.text(), res.headers.get('content-type'))
    return { status: res.status, headers: res.headers, body: all.find((one) => one.method === undefined) ?? null, told: all.filter((one) => one.method !== undefined) }
  }
  const result = async (who: SignIn, name: MapMcpToolName, args: Record<string, unknown>, how: How) => {
    const { status, body, told } = await mcp(who, call(name, args, how), how)
    if (status !== 200 || !body?.result) throw new Error(`${name}: ${status} ${JSON.stringify(body).slice(0, 600)}`)
    return { ...(body.result as { isError?: boolean; content: Array<{ text: string }>; structuredContent: any }), told: told.map(({ params }) => params.message as string) }
  }
  return {
    ...a, clientId, signIn, token, send, mcp, deps: () => given, handlers,
    tools: async (who: SignIn): Promise<string[]> => ((await mcp(who, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).body.result.tools as Array<{ name: string }>).map(({ name }) => name),
    async use<N extends MapMcpToolName>(who: SignIn, name: N, args: Record<string, unknown> = {}, how: How = {}): Promise<Used<N>> {
      const { isError, content, structuredContent, told } = await result(who, name, args, how)
      if (isError) throw new Error(`${name}: ${content[0]!.text}`)
      return { answer: MAP_MCP_TOOLS[name].output.parse(structuredContent) as never, text: content[0]!.text, told }
    },
    async refused(who: SignIn, name: MapMcpToolName, args: Record<string, unknown> = {}, how: How = {}): Promise<Refused> {
      const { isError, content, structuredContent } = await result(who, name, args, how)
      if (!isError) throw new Error(`${name} was not refused: ${content[0]!.text.slice(0, 400)}`)
      // a program gives its model one of the two
      if (content[0]!.text !== `${structuredContent.code}: ${structuredContent.message}`) throw new Error(`the text says something else: ${content[0]!.text}`)
      return { code: structuredContent.code, message: structuredContent.message, details: structuredContent.details ?? {} }
    },
    /** A switch that is on for everybody but this organisation. Null: for everybody again. */
    async offFor(flag: string, orgId: string | null): Promise<void> {
      const rules = { enabled: true, percent: 100, ...(orgId !== null && { denyOrgs: [orgId] }) }
      await a.sql`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      await x.w.deps.flags.refresh()
    },
    /** Whether an administrator lets other AI tools in. */
    letIn: async (otherTools: boolean): Promise<void> => { await a.map(a.admin, 'PATCH', '', { otherTools }) },
    calls: async (tool: string): Promise<Array<{ code: string | null; outcome: string; target: string | null; details: any }>> =>
      (await a.sql`select outcome, target_id as target, details, details->>'code' as code from audit_events where action = 'mcp.tool_called' and details->>'tool' = ${tool} order by occurred_at, id`) as never,
  }
}
export type MapWorld = Awaited<ReturnType<typeof mapWorld>>
