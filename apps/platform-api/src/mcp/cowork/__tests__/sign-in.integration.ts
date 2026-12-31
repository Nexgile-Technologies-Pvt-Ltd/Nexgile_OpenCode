/**
 * DOR-3 (#2308) on PostgreSQL: how another AI tool gets the rights for threads of Cowork: with the MCP SDK's own client, the consent of a person,
 * and what a tool that is connected for Specs has to do to get them too. Nothing that it had goes away.
 */
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { OAuthScope } from '@nexgile/platform-client'
import { COWORK_MCP_TOOL_NAMES } from '@nexgile/platform-client/cowork-mcp-tools'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { approveConsentForTest } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { call, mcpWorld, type McpWorld } from './world.ts'

setDefaultTimeout(60_000)
const MCP_URL = `${BASE}/mcp`
const CALLBACK = 'http://localhost:7777/callback'
const SPECS: OAuthScope[] = ['specs:read', 'specs:write']
const ALL: OAuthScope[] = [...SPECS, 'cowork:read', 'cowork:write']

let T: McpWorld
beforeAll(async () => {
  T = await mcpWorld('dor3s')
}, 120_000)
afterAll(async () => {
  await T?.close()
})

let people = 0
async function newcomer(orgId: string | null = T.A): Promise<Person> {
  const person = await T.w.signIn(`dor3s-${++people}-${Date.now().toString(36)}@a.test`)
  if (orgId) await addMember(T.w, orgId, person, 'editor')
  return person
}
const appFetch = (url: string | URL, init?: RequestInit) => T.app.fetch(String(url), init)

/** The other tool, as its maker builds it with the SDK: it keeps its tokens, and sends the person to a page. */
function otherTool() {
  const kept: { info?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier: string; page?: URL } = { verifier: '' }
  const provider: OAuthClientProvider = {
    redirectUrl: CALLBACK,
    clientMetadata: { client_name: 'Desk assistant', redirect_uris: [CALLBACK], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    clientInformation: () => kept.info,
    saveClientInformation: (info) => void (kept.info = info),
    tokens: () => kept.tokens,
    saveTokens: (tokens) => void (kept.tokens = tokens),
    redirectToAuthorization: (url) => void (kept.page = url),
    saveCodeVerifier: (verifier) => void (kept.verifier = verifier),
    codeVerifier: () => kept.verifier,
  }
  const allow = async (person: Person, page: URL, scopes?: OAuthScope[]) => {
    const { redirectTo } = await approveConsentForTest({ baseUrl: BASE, authorizeUrl: page.href, email: person.email, person, fetch: appFetch, ...(scopes ? { decision: { allow: true, scopes } } : {}) })
    expect(await auth(provider, { serverUrl: MCP_URL, authorizationCode: new URL(redirectTo).searchParams.get('code')!, fetchFn: appFetch })).toBe('AUTHORIZED')
  }
  return {
    kept,
    provider,
    scopes: () => kept.tokens?.scope?.split(' '),
    /** `scope`: what a tool asks for that wants no more than that. */
    signIn: async (person: Person, scope?: string, allowed?: OAuthScope[]) => {
      expect(await auth(provider, { serverUrl: MCP_URL, fetchFn: appFetch, ...(scope ? { scope } : {}) })).toBe('REDIRECT')
      await allow(person, kept.page!, allowed)
    },
    allow,
    open: async () => {
      const client = new Client({ name: 'desk-assistant', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { fetch: appFetch, authProvider: provider }))
      return client
    },
  }
}
const namesOf = async (client: Client) => (await client.listTools()).tools.map(({ name }) => name)
const coworkOf = (names: string[]) => names.filter((name) => (COWORK_MCP_TOOL_NAMES as string[]).includes(name))

/** The consent page's request for these scopes, as the web app reads it. */
async function asked(person: Person, clientId: string, scope: string) {
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', scope, state: 'st' })
  const res = await T.app.call(null, 'GET', `/api/v1/oauth/authorize?${query}`)
  const location = res.headers.get('location')!
  const id = /^\/oauth\/consent\?request=(.+)$/.exec(location)?.[1]
  if (!id) return { error: new URL(location).searchParams.get('error') }
  const view = await T.app.call(person, 'GET', `/api/v1/oauth/requests/${id}`)
  const decide = (body: object) => T.app.call(person, 'POST', `/api/v1/oauth/requests/${id}/decision`, body)
  return { id, view: view.body as { scopes: Array<{ scope: OAuthScope; granted: boolean }>; coworkIn?: string[] }, decide }
}

describe('another AI tool gets the rights', () => {
  test('a new one hears of them from the documents, asks for all, and starts a thread at once', async () => {
    for (const path of ['oauth-protected-resource/mcp', 'oauth-authorization-server']) expect((await T.app.call(null, 'GET', `/.well-known/${path}`)).body.scopes_supported).toEqual(ALL)
    expect((await T.app.call(null, 'GET', '/.well-known/oauth-protected-resource/api')).body.scopes_supported).toEqual(SPECS)
    // Some clients ask for what the first refusal names, and for nothing that only the documents list
    const first = await T.mcp(null, { jsonrpc: '2.0', id: 1, method: 'ping' })
    expect([first.status, first.headers.get('www-authenticate')]).toEqual([401, `Bearer scope="${ALL.join(' ')}", resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`])
    const ended = await T.mcp({ token: `ngat_${'a'.repeat(43)}`, key: '' }, { jsonrpc: '2.0', id: 1, method: 'ping' })
    expect(ended.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", scope="${ALL.join(' ')}", resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`)
    const ida = await newcomer()
    await T.workspace(ida, [T.repos.app.id])
    const tool = otherTool()
    await tool.signIn(ida)
    expect(tool.scopes()).toEqual(ALL)
    const client = await tool.open()
    expect(coworkOf(await namesOf(client))).toEqual([...COWORK_MCP_TOOL_NAMES])
    expect(client.getInstructions()).toContain('Nexgile Cowork')
    const started = (await client.callTool({ name: 'start_code_thread', arguments: { task: 'Fix the red test.', repository: T.repos.app.name } })) as { isError?: boolean; structuredContent?: { created: boolean } }
    expect([started.isError, started.structuredContent?.created]).toEqual([undefined, true])
    await client.close()
  })

  test('one that is connected for Specs signs in again once, is asked for the rest beside what it has, and loses nothing: its old token goes on', async () => {
    const jo = await newcomer()
    await T.workspace(jo, [T.repos.app.id])
    const tool = otherTool()
    await tool.signIn(jo, SPECS.join(' '))
    expect(tool.scopes()).toEqual(SPECS)
    const before = tool.kept.tokens!
    const client = await tool.open()
    const specsTools = await namesOf(client)
    expect(coworkOf(specsTools)).toEqual([])
    // A program that follows the specification asks for what the refusal names: what it needs, with what it has
    const refused = await T.mcp({ token: before.access_token, key: '' }, call('start_code_thread', { task: 'Fix it.' }))
    const scope = /error="insufficient_scope", scope="([^"]+)"/.exec(refused.headers.get('www-authenticate') ?? '')?.[1]
    expect([refused.status, scope?.split(' ').sort()]).toEqual([403, [...ALL].sort()])
    // The SDK renews its token first, which gives no right that nobody allowed, and then says that it did not help
    await expect(client.callTool({ name: 'start_code_thread', arguments: { task: 'Fix it.', repository: T.repos.app.name } })).rejects.toThrow('403')
    expect(tool.scopes()).toEqual(SPECS)
    // "Sign in again" in the tool: it forgets its tokens, and a person says yes
    tool.kept.tokens = undefined
    expect(await auth(tool.provider, { serverUrl: MCP_URL, fetchFn: appFetch })).toBe('REDIRECT')
    const page = tool.kept.page!
    expect(page.searchParams.get('scope')!.split(' ')).toEqual(ALL)
    const { view } = await asked(jo, page.searchParams.get('client_id')!, page.searchParams.get('scope')!)
    expect(view!.scopes).toEqual([{ scope: 'specs:read', granted: true }, { scope: 'specs:write', granted: true }, { scope: 'cowork:read', granted: false }, { scope: 'cowork:write', granted: false }])
    expect(view!.coworkIn).toHaveLength(1)
    await tool.allow(jo, page)
    expect(tool.scopes()).toEqual(ALL)
    // the same connection has them now, and the list too
    const started = (await client.callTool({ name: 'start_code_thread', arguments: { task: 'Fix it.', repository: T.repos.app.name } })) as { isError?: boolean }
    expect(started.isError).toBeUndefined()
    expect(await namesOf(client)).toEqual([...specsTools, ...COWORK_MCP_TOOL_NAMES])
    await client.close()
    // What another window of it still has goes on, with the rights of then, and one grant stands in the list
    const old = await T.mcp({ token: before.access_token, key: '' }, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect([old.status, old.body.result.tools.map(({ name }: { name: string }) => name)]).toEqual([200, specsTools])
    const grants = (await T.app.call(jo, 'GET', '/api/v1/me/oauth-grants')).body.grants as Array<{ scopes: string[] }>
    expect(grants.map(({ scopes }) => scopes)).toEqual([ALL])
  })

  test('"Allow read only": it sees threads and starts none, and the refusal names the right that is missing beside those it has', async () => {
    const kim = await newcomer()
    const tool = otherTool()
    await tool.signIn(kim, undefined, ['specs:read', 'cowork:read'])
    expect(tool.scopes()).toEqual(['specs:read', 'cowork:read'])
    const client = await tool.open()
    expect(coworkOf(await namesOf(client))).toEqual(['list_code_workspaces', 'get_code_thread', 'read_code_thread_changes'])
    const refused = await T.mcp({ token: tool.kept.tokens!.access_token, key: '' }, call('start_code_thread', { task: 'Fix it.' }))
    expect([refused.status, refused.body.error.details.requiredScopes]).toEqual([403, ['cowork:read', 'cowork:write', 'specs:read']])
    await client.close()
  })
})

describe('a person who has it nowhere', () => {
  test('is asked for the rest alone and gives the rest alone, whatever the page sends', async () => {
    const lea = await newcomer(null)
    const { view, decide } = await asked(lea, T.clientId, ALL.join(' '))
    expect(view!.scopes.map(({ scope }) => scope)).toEqual(SPECS)
    expect(view).not.toHaveProperty('coworkIn')
    expect((await decide!({ allow: true, scopes: ['specs:read', 'cowork:write'] })).body.error.code).toBe('scope_not_requested')
    const done = await decide!({ allow: true })
    expect(done.status).toBe(200)
    const grants = (await T.app.call(lea, 'GET', '/api/v1/me/oauth-grants')).body.grants as Array<{ scopes: string[] }>
    expect(grants.map(({ scopes }) => scopes)).toEqual([SPECS])
  })

  test('is told that there is nothing to allow when the tool asks for nothing else, and can only refuse', async () => {
    const max = await newcomer(null)
    const { view, decide } = await asked(max, T.clientId, 'cowork:read cowork:write')
    expect([view!.scopes.map(({ scope }) => scope), view!.coworkIn]).toEqual([['cowork:read', 'cowork:write'], []])
    expect((await decide!({ allow: true })).body.error.code).toBe('scope_not_requested')
    const refused = await decide!({ allow: false })
    expect(new URL(refused.body.redirectTo).searchParams.get('error')).toBe('access_denied')
    expect((await T.app.call(max, 'GET', '/api/v1/me/oauth-grants')).body.grants).toEqual([])
  })
})

test('with the switch off for everybody the documents, the sign-in and the answers are those of before', async () => {
  const noa = await newcomer()
  await T.w.t.admin`update feature_flags set rules = jsonb_set(rules, '{enabled}', 'false') where key = 'cloud.start_outside'`
  await T.app.deps.flags.reread()
  try {
    for (const path of ['oauth-protected-resource/mcp', 'oauth-authorization-server']) expect((await T.app.call(null, 'GET', `/.well-known/${path}`)).body.scopes_supported).toEqual(SPECS)
    expect((await T.mcp(null, { jsonrpc: '2.0', id: 1, method: 'ping' })).headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`)
    // One that read the documents an hour ago
    const { view } = await asked(noa, T.clientId, ALL.join(' '))
    expect([view!.scopes.map(({ scope }) => scope), 'coworkIn' in view!]).toEqual([SPECS, false])
    expect(await asked(noa, T.clientId, 'cowork:read')).toEqual({ error: 'invalid_scope' })
    const tool = otherTool()
    await tool.signIn(noa)
    expect(tool.scopes()).toEqual(SPECS)
    const client = await tool.open()
    expect(coworkOf(await namesOf(client))).toEqual([])
    expect(client.getInstructions()).not.toContain('Cowork')
    await client.close()
  } finally {
    await T.w.t.admin`update feature_flags set rules = jsonb_set(rules, '{enabled}', 'true') where key = 'cloud.start_outside'`
    await T.app.deps.flags.reread()
  }
})
