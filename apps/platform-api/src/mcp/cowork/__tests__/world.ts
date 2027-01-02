/** The world of the threads from outside, called through `/mcp` as another AI tool does (DOR-3): with a sign-in that a person allowed, or with their API token. */
import type { ApiTokenScope, OAuthScope } from '@nexgile/platform-client'
import { COWORK_MCP_TOOLS, type CoworkMcpToolName, type CoworkMcpToolOutput } from '@nexgile/platform-client/cowork-mcp-tools'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { apiWorld, type ApiWorld } from '../../../cowork/threads/api/__tests__/world.ts'
import { INSIDE_THREAD_HEADER } from '../scopes.ts'

/** The name of the made-up tool. */
export const CLIENT_NAME = 'Desk assistant'
export const COWORK: OAuthScope[] = ['cowork:read', 'cowork:write']

export interface SignIn {
  token: string
  /** Whose limits and stored answers a call counts on. */
  key: string
}
export interface McpAnswer {
  status: number
  headers: Headers
  body: any
}
export interface Used<N extends CoworkMcpToolName> {
  /** What the tool answered; its schema was checked. */
  answer: CoworkMcpToolOutput<N>
  text: string
}
export interface Refused {
  code: string
  message: string
  details: Record<string, any>
}

export interface McpWorld extends ApiWorld {
  clientId: string
  signIn(of: Person, scopes?: OAuthScope[]): Promise<SignIn>
  personal(of: Person, scopes?: ApiTokenScope[], o?: { orgId?: string; name?: string }): Promise<SignIn>
  mcp(who: SignIn | null, message: unknown, o?: { headers?: Record<string, string>; signal?: AbortSignal }): Promise<McpAnswer>
  /** The names in the list. */
  tools(who: SignIn): Promise<string[]>
  use<N extends CoworkMcpToolName>(who: SignIn, name: N, args?: Record<string, unknown>, o?: { inside?: string; signal?: AbortSignal }): Promise<Used<N>>
  refused(who: SignIn, name: CoworkMcpToolName, args?: Record<string, unknown>, o?: { inside?: string }): Promise<Refused>
}

let messages = 0
export const call = (name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id: ++messages, method: 'tools/call', params: { name, arguments: args } })

export async function mcpWorld(tag: string): Promise<McpWorld> {
  const T = (await apiWorld(tag)) as McpWorld
  // threads alone: the rights of the company map at the same address have tests of their own (mcp/company-map/__tests__)
  await T.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.company_map', ${{ enabled: false }}::jsonb, now(), 'ops@nexgile.test') on conflict (key) do update set rules = excluded.rules`
  await T.app.deps.flags.reread()
  const registered = await T.app.fetch(`${BASE}/api/v1/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: CLIENT_NAME, redirect_uris: ['http://localhost:7777/callback'], token_endpoint_auth_method: 'none' }),
  })
  if (registered.status !== 201) throw new Error(`the client was not registered: ${registered.status} ${await registered.text()}`)
  T.clientId = ((await registered.json()) as { client_id: string }).client_id
  T.signIn = async (of, scopes = COWORK) => {
    const { accessToken, grantId } = await issueTestGrant({ db: T.w.t.db, userId: of.userId, clientId: T.clientId, scopes, resources: ['/mcp'], now: new Date(T.w.clock.now) })
    return { token: accessToken, key: `oauth:${grantId}` }
  }
  T.personal = async (of, scopes = ['threads:read', 'threads:write'], o = {}) => {
    const { id, token } = await T.token('personal', of, scopes, o)
    return { token, key: `token:${id}` }
  }
  T.mcp = async (who, message, o = {}) => {
    const res = await T.app.fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(who ? { authorization: `Bearer ${who.token}` } : {}), ...o.headers },
      body: typeof message === 'string' ? message : JSON.stringify(message),
      ...(o.signal ? { signal: o.signal } : {}),
    })
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null }
  }
  T.tools = async (who) => ((await T.mcp(who, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).body.result.tools as Array<{ name: string }>).map(({ name }) => name)
  const result = async (who: SignIn, name: CoworkMcpToolName, args: Record<string, unknown>, o: { inside?: string; signal?: AbortSignal } = {}) => {
    const { status, body } = await T.mcp(who, call(name, args), { ...(o.inside === undefined ? {} : { headers: { [INSIDE_THREAD_HEADER]: o.inside } }), ...(o.signal ? { signal: o.signal } : {}) })
    if (status !== 200 || !body.result) throw new Error(`${name}: ${status} ${JSON.stringify(body).slice(0, 600)}`)
    return body.result as { isError?: boolean; content: Array<{ text: string }>; structuredContent: any }
  }
  T.use = async (who, name, args = {}, o = {}) => {
    const { isError, content, structuredContent } = await result(who, name, args, o)
    if (isError) throw new Error(`${name}: ${content[0]!.text}`)
    return { answer: COWORK_MCP_TOOLS[name].output.parse(structuredContent) as never, text: content[0]!.text }
  }
  T.refused = async (who, name, args = {}, o = {}) => {
    const { isError, content, structuredContent } = await result(who, name, args, o)
    if (!isError) throw new Error(`${name} was not refused: ${content[0]!.text.slice(0, 400)}`)
    // a program gives its model one of the two
    if (content[0]!.text !== `${structuredContent.code}: ${structuredContent.message}`) throw new Error(`the text says something else: ${content[0]!.text}`)
    return { code: structuredContent.code, message: structuredContent.message, details: structuredContent.details ?? {} }
  }
  return T
}
